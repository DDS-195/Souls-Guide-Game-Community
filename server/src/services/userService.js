const pool = require('../config/db')
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const withTransaction = require('../utils/withTransaction')
const assetService = require('./assetService')

async function findByUsername(username) {
  const [rows] = await pool.execute('SELECT * FROM users WHERE username = ?', [username])
  return rows[0]
}

async function findById(id) {
  // DATE 没有时区；以纯日期字符串返回，避免 JS Date 序列化成 UTC 后退到前一天。
  const [rows] = await pool.execute(
    "SELECT id, username, nickname, avatar, bio, gender, DATE_FORMAT(birthday, '%Y-%m-%d') AS birthday, role, apply_status, status, created_at FROM users WHERE id = ?",
    [id],
  )
  return rows[0]
}

async function findCredentialsById(id) {
  const [rows] = await pool.execute(
    'SELECT id, password, role, token_version FROM users WHERE id = ?',
    [id],
  )
  return rows[0]
}

async function create({ username, password }) {
  const [result] = await pool.execute('INSERT INTO users (username, password) VALUES (?, ?)', [
    username,
    password,
  ])
  return result.insertId
}

async function changePassword(id, password) {
  const [result] = await pool.execute(
    'UPDATE users SET password=?, token_version=token_version+1 WHERE id=?',
    [password, id],
  )
  return result.affectedRows
}

async function updateProfile(id, { nickname, bio, gender, birthday, avatar }) {
  const fields = []
  const params = []
  if (nickname !== undefined) {
    fields.push('nickname=?')
    params.push(nickname)
  }
  if (bio !== undefined) {
    fields.push('bio=?')
    params.push(bio)
  }
  if (gender !== undefined) {
    fields.push('gender=?')
    params.push(gender)
  }
  if (birthday !== undefined) {
    fields.push('birthday=?')
    params.push(birthday || null)
  }
  if (avatar !== undefined) {
    fields.push('avatar=?')
    params.push(avatar)
  }
  if (!fields.length) {
    return 0
  }
  params.push(id)
  const [result] = await pool.execute(`UPDATE users SET ${fields.join(',')} WHERE id=?`, params)
  return result.affectedRows
}

// 计算文件内容 MD5（文件不存在返回 null）
async function md5OfFile(filePath) {
  const hash = crypto.createHash('md5')
  try {
    for await (const chunk of fs.createReadStream(filePath)) {
      hash.update(chunk)
    }
    return hash.digest('hex')
  } catch (error) {
    if (error.code === 'ENOENT') {
      return null
    }
    throw error
  }
}

// 磁盘绝对路径 → URL：相对 server 根（express.static('uploads') 的根），如 /uploads/images/2026/08/x.jpg
// （与 mediaController / videoService 的 toUrl 同款：file.destination 是绝对路径，不能直接拼进 URL）
function toUrl(absPath) {
  return (
    '/' +
    path
      .relative(path.join(__dirname, '..', '..'), absPath)
      .split(path.sep)
      .join('/')
  )
}

// 头像 URL（/uploads/xxx）→ 磁盘绝对路径（相对 server 根目录解析，不依赖 cwd）
function resolveAvatarPath(url) {
  return path.join(__dirname, '..', '..', url.replace(/^\/+/, ''))
}

/**
 * 上传头像：
 * 1. 若与当前头像内容一致（MD5 相同）→ 删除刚上传的重复文件，返回 { duplicate: true }，不写库
 * 2. 新上传先登记为临时资产；事务串行化换头像并登记旧图清理，失败可由过期任务回收。
 */
async function uploadAvatar(userId, file) {
  const url = toUrl(file.path)
  let asset
  try {
    asset = await assetService.registerUpload(userId, { url, type: 'image' })
    const newHash = await md5OfFile(file.path)
    const result = await withTransaction(
      async (db) => {
        const [[user]] = await db.execute('SELECT avatar FROM users WHERE id=? FOR UPDATE', [
          userId,
        ])
        if (!user) {
          throw Object.assign(new Error('用户不存在'), { statusCode: 404 })
        }
        const old = assetService.isLocalUploadUrl(user.avatar) ? user.avatar : null
        if (old && newHash && (await md5OfFile(resolveAvatarPath(old))) === newHash) {
          return { duplicate: true, url }
        }
        await db.execute('UPDATE users SET avatar=? WHERE id=?', [url, userId])
        await db.execute("UPDATE upload_assets SET status='attached',expires_at=NULL WHERE id=?", [
          asset.id,
        ])
        if (old) {
          await assetService.markUrlsUnreferenced([old], db)
          await db.execute('INSERT IGNORE INTO user_asset_cleanup (url) VALUES (?)', [old])
        }
        return { duplicate: false, url }
      },
      { deadlockRetries: 3 },
    )
    if (result.duplicate) {
      await assetService.expireTemporaryAsset(asset.id, { id: userId })
      await require('./cleanupService').cleanupExpiredAssets({ assetIds: [asset.id] })
    }
    // 旧图延迟回收，不直接 unlink；保护正文、其他用户等仍在使用的共享 URL。
    return result
  } catch (error) {
    if (asset) {
      await assetService.expireTemporaryAsset(asset.id, { id: userId }).catch(() => {})
    } else {
      await fs.promises.unlink(file.path).catch(() => {})
    } // 本请求未返回的新文件，登记失败时回收。
    throw error
  }
}

// 他人主页（4.1：文章数/粉丝数/关注数，不含密码等敏感字段）
// viewerId 存在（请求携带有效 token）时额外返回 is_followed（D19：当前用户是否已关注该用户）
// 2026-08-13 修复（P2-2）：post_count 只统计 published（对外可见口径，与创作者统计一致；旧实现含草稿/驳回虚高）
async function getProfile(id, viewerId) {
  const followsSub = viewerId
    ? ', (SELECT COUNT(*) FROM follows f WHERE f.follower_id = ? AND f.following_id = u.id) AS is_followed'
    : ''
  const params = viewerId ? [viewerId, id] : [id]
  const [rows] = await pool.execute(
    `SELECT u.id, u.username, u.nickname, u.avatar, u.bio, u.role, u.created_at,
      (SELECT COUNT(*) FROM posts p WHERE p.user_id = u.id AND p.status = 'published') AS post_count,
      (SELECT COUNT(*) FROM follows f WHERE f.following_id = u.id) AS follower_count,
      (SELECT COUNT(*) FROM follows f WHERE f.follower_id = u.id) AS following_count${followsSub}
     FROM users u WHERE u.id = ?`,
    params,
  )
  const profile = rows[0]
  if (profile && profile.is_followed !== undefined) {
    profile.is_followed = !!profile.is_followed
  }
  return profile
}

module.exports = {
  findByUsername,
  findById,
  findCredentialsById,
  create,
  changePassword,
  updateProfile,
  uploadAvatar,
  getProfile,
}

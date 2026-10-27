const H = require('./helpers')
const sharp = require('sharp')
const fs = require('node:fs/promises')

module.exports = async () => {
  const actor = await H.mkUser('review_actor', { role: 'creator' })
  const other = await H.mkUser('review_other', { role: 'creator' })
  const token = (id) => H.makeToken(id, 'review', 'creator')
  const admin = await H.adminToken()
  const post = await H.mkPost(other)

  await H.test('互相关注按用户主键顺序加锁，并发切换不丢关系', async () => {
    for (let i = 0; i < 4; i++) {
      const pair = await Promise.all([
        H.http('POST', `/follows/${other}`, { token: token(actor) }),
        H.http('POST', `/follows/${actor}`, { token: token(other) }),
      ])
      pair.forEach((r) => H.assert.equal(r.status, 200, r.data?.message))
      const [[{ n }]] = await H.pool.execute(
        'SELECT COUNT(*) n FROM follows WHERE (follower_id=? AND following_id=?) OR (follower_id=? AND following_id=?)',
        [actor, other, other, actor],
      )
      H.assert.equal(+n, i % 2 === 0 ? 2 : 0)
    }
  })

  await H.test('相同评论并发只保存一次，计数与实际行数相符', async () => {
    const replies = await Promise.all(
      [0, 1].map(() =>
        H.http('POST', `/posts/${post}/comments`, {
          token: token(actor),
          body: { content: '同一个并发评论' },
        }),
      ),
    )
    H.assert.deepEqual(replies.map((r) => r.status).sort(), [200, 409])
    const [[row]] = await H.pool.execute(
      'SELECT comment_count,(SELECT COUNT(*) FROM comments WHERE post_id=?) n FROM posts WHERE id=?',
      [post, post],
    )
    H.assert.equal(+row.comment_count, +row.n)
  })

  await H.test('新回复最多8层；旧的16层树也能从叶子向上完整删除', async () => {
    let parent = null
    for (let depth = 1; depth <= 9; depth++) {
      const result = await H.http('POST', `/posts/${post}/comments`, {
        token: token(actor),
        body: { content: `depth-${depth}`, parent_id: parent },
      })
      H.assert.equal(result.status, depth <= 8 ? 200 : 400, result.data?.message)
      if (depth <= 8) {
        parent = result.data.data.id
      }
    }
    const legacyPost = await H.mkPost(other)
    let root
    parent = null
    for (let i = 0; i < 16; i++) {
      const [r] = await H.pool.execute(
        'INSERT INTO comments(user_id,post_id,content,parent_id) VALUES(?,?,?,?)',
        [actor, legacyPost, 'legacy', parent],
      )
      parent = r.insertId
      root ??= parent
    }
    await H.pool.execute('UPDATE posts SET comment_count=16 WHERE id=?', [legacyPost])
    const removed = await H.http('DELETE', `/comments/${root}`, { token: token(actor) })
    H.assert.equal(removed.status, 200, removed.data?.message)
    H.assert.equal(removed.data.data.comment_count, 0)
    const [[{ n }]] = await H.pool.execute('SELECT COUNT(*) n FROM comments WHERE post_id=?', [
      legacyPost,
    ])
    H.assert.equal(+n, 0)
  })

  await H.test('举报并发防重，处理缺失报告返回404，重复处理返回409', async () => {
    const reports = await Promise.all(
      [0, 1].map(() =>
        H.http('POST', '/reports', {
          token: token(actor),
          body: { target_type: 'post', target_id: post, reason: 'review-report' },
        }),
      ),
    )
    reports.forEach((r) => H.assert.equal(r.status, 200, r.data?.message))
    H.assert.equal(reports[0].data.data.id, reports[1].data.data.id)
    const id = reports[0].data.data.id
    const updates = await Promise.all(
      ['resolved', 'dismissed'].map((status) =>
        H.http('PUT', `/admin/reports/${id}/resolve`, {
          token: admin,
          body: { status, handler_note: 'review' },
        }),
      ),
    )
    H.assert.deepEqual(updates.map((r) => r.status).sort(), [200, 409])
    const missing = await H.http('PUT', '/admin/reports/2147483647/resolve', {
      token: admin,
      body: { status: 'resolved' },
    })
    H.assert.equal(missing.status, 404)
    const invalid = await H.http('POST', '/reports', {
      token: token(other),
      body: { target_type: 'post', target_id: {}, reason: {} },
    })
    H.assert.equal(invalid.status, 400)
  })

  for (const mode of ['post', 'user']) {
    await H.test(
      `历史深层评论不阻塞${mode === 'post' ? '删除文章' : '删除账号'}，不改写其他文章`,
      async () => {
        const owner = await H.mkUser('legacy_delete_' + mode, { role: 'creator' })
        const legacy = await H.mkPost(owner)
        let parent = null
        for (let i = 0; i < 16; i++) {
          const [r] = await H.pool.execute(
            'INSERT INTO comments(user_id,post_id,content,parent_id) VALUES(?,?,?,?)',
            [actor, legacy, 'deep legacy', parent],
          )
          parent = r.insertId
        }
        const [root] = await H.pool.execute(
          'INSERT INTO comments(user_id,post_id,content) VALUES(?,?,?)',
          [other, post, 'unrelated parent'],
        )
        const [child] = await H.pool.execute(
          'INSERT INTO comments(user_id,post_id,content,parent_id) VALUES(?,?,?,?)',
          [actor, post, 'unrelated child', root.insertId],
        )
        try {
          let result
          if (mode === 'post') {
            result = await H.http('DELETE', `/posts/${legacy}`, { token: token(owner) })
          } else {
            const preview = await H.http('GET', `/admin/users/${owner}/deletion-preview`, {
              token: admin,
            })
            const { username, fingerprint } = preview.data.data
            result = await H.http('DELETE', `/admin/users/${owner}`, {
              token: admin,
              body: { username, fingerprint, reason: 'legacy cascade regression' },
            })
          }
          H.assert.equal(result.status, 200, result.data?.message)
          const [[left]] = await H.pool.execute('SELECT COUNT(*) n FROM comments WHERE post_id=?', [
            legacy,
          ])
          H.assert.equal(+left.n, 0)
          const [[untouched]] = await H.pool.execute('SELECT parent_id FROM comments WHERE id=?', [
            child.insertId,
          ])
          H.assert.equal(untouched.parent_id, root.insertId)
        } finally {
          // Even a red regression run must not leave an undeletable test tree behind.
          await H.pool.execute('UPDATE comments SET parent_id=NULL WHERE post_id=?', [legacy])
        }
      },
    )
  }

  await H.test('互动限流按账号和目标生效，同IP其他账号仍可正常操作', async () => {
    for (let i = 0; i < 30; i++) {
      H.assert.equal(
        (await H.http('POST', `/posts/${post}/like`, { token: token(actor) })).status,
        200,
      )
    }
    const blocked = await H.http('POST', `/posts/${post}/like`, { token: token(actor) })
    H.assert.equal(blocked.status, 429)
    H.assert.ok(Number(blocked.headers['retry-after']) > 0)
    H.assert.equal(
      (await H.http('POST', `/posts/${post}/like`, { token: token(other) })).status,
      200,
    )
    H.assert.equal(
      (await H.http('POST', '/posts/not-a-number/like', { token: token(other) })).status,
      400,
    )
  })

  await H.test('作品列表精简接口不传正文，编辑详情仍有正文；可跳过分类统计', async () => {
    const mine = await H.mkPost(actor, { content: '<p>summary retains detail only</p>' })
    const list = await H.http('GET', '/posts/my/list?summary=1', { token: token(actor) })
    H.assert.equal(list.status, 200, list.data?.message)
    const entry = list.data.data.list.find((p) => p.id === mine)
    H.assert.ok(entry)
    for (const field of ['content', 'media', 'guide_info', 'tags']) {
      H.assert.ok(!(field in entry))
    }
    const detail = await H.http('GET', `/posts/manage/${mine}`, { token: token(actor) })
    H.assert.equal(detail.status, 200)
    H.assert.equal(detail.data.data.content, '<p>summary retains detail only</p>')
    const stats = await H.http('GET', '/creator/stats?include_categories=0', {
      token: token(actor),
    })
    H.assert.equal(stats.status, 200, stats.data?.message)
    H.assert.ok(!('category_performance' in stats.data.data))
  })

  await H.test('草稿资产检查覆盖过期、丢文件、他人资源和路径穿越且不续期', async () => {
    const urls = ['valid', 'expired', 'missing', 'other'].map(
      (name) => `/uploads/images/review-${name}-${H.SEQ}.png`,
    )
    const assetService = require('../src/services/assetService')
    const path = require('node:path')
    for (let i = 0; i < urls.length; i++) {
      H.trackFile(urls[i])
      await assetService.registerUpload(i === 3 ? other : actor, { url: urls[i], type: 'image' })
      if (i !== 2) {
        await fs.mkdir(path.dirname(H.urlToAbs(urls[i])), { recursive: true })
        await fs.writeFile(H.urlToAbs(urls[i]), H.PNG_1PX)
      }
    }
    await H.pool.execute(
      'UPDATE upload_assets SET expires_at=DATE_SUB(NOW(),INTERVAL 1 HOUR) WHERE url=?',
      [urls[1]],
    )
    const checked = await H.http('POST', '/media/assets/check', {
      token: token(actor),
      body: { urls },
    })
    H.assert.equal(checked.status, 200, checked.data?.message)
    H.assert.deepEqual(checked.data.data.missing, urls.slice(1))
    const [[expired]] = await H.pool.execute(
      'SELECT expires_at<NOW() AS expired FROM upload_assets WHERE url=?',
      [urls[1]],
    )
    H.assert.equal(+expired.expired, 1)
    H.assert.equal(
      (
        await H.http('POST', '/media/assets/check', {
          token: token(actor),
          body: { urls: ['/uploads/images/../../.env'] },
        })
      ).status,
      400,
    )
    H.assert.equal(
      (
        await H.http('POST', '/media/assets/check', {
          token: token(actor),
          body: { urls: Array(101).fill(urls[0]) },
        })
      ).status,
      400,
    )
    H.assert.equal((await H.http('POST', '/media/assets/check', { body: { urls } })).status, 401)
  })

  await H.test('并发换头像仅当前图保持attached；旧图延迟且引用安全地回收', async () => {
    const avatarUser = await H.mkUser('review_avatar')
    const upload = async (color) => {
      const bytes = await sharp({ create: { width: 8, height: 8, channels: 3, background: color } })
        .png()
        .toBuffer()
      const form = new FormData()
      form.append('image', new Blob([bytes], { type: 'image/png' }), 'avatar.png')
      const result = await H.http('POST', '/users/me/avatar', { token: token(avatarUser), form })
      H.assert.equal(result.status, 200, result.data?.message)
      return H.trackFile(result.data.data.url)
    }
    const old = await upload('#112233')
    // A second account sharing a historical avatar must not lose its image.
    const shared = await H.mkUser('review_avatar_shared')
    await H.pool.execute('UPDATE users SET avatar=? WHERE id=?', [old, shared])
    const uploaded = await Promise.all(['#445566', '#778899'].map(upload))
    const [[current]] = await H.pool.execute('SELECT avatar FROM users WHERE id=?', [avatarUser])
    H.assert.ok(uploaded.includes(current.avatar))
    const [assets] = await H.pool.execute(
      'SELECT id,url,status FROM upload_assets WHERE owner_id=?',
      [avatarUser],
    )
    H.assert.deepEqual(
      assets.filter((a) => a.status === 'attached').map((a) => a.url),
      [current.avatar],
    )
    const previous = assets.find((a) => a.url === old)
    await H.pool.execute(
      'UPDATE upload_assets SET expires_at=DATE_SUB(NOW(),INTERVAL 1 HOUR) WHERE id=?',
      [previous.id],
    )
    await require('../src/services/cleanupService').cleanupExpiredAssets({
      assetIds: [previous.id],
    })
    H.assert.ok((await fs.stat(H.urlToAbs(old))).isFile())
    H.assert.ok((await fs.stat(H.urlToAbs(current.avatar))).isFile())
  })
}

// Production smoke checks: no account/content mutations; short-lived test JWTs remain in memory.
const assert = require('node:assert/strict')
const pool = require('/app/src/config/db')
const jwt = require('/app/node_modules/jsonwebtoken')
const http = require('node:http')
const base = 'http://nginx'
let checks = 0
function request(url, { method = 'GET', headers = {}, body } = {}) {
  // Node fetch does not send the requested Host override here; Nginx correctly rejects
  // the Docker service hostname. Use the HTTP API to preserve the real site Host.
  return new Promise((resolve, reject) => {
    const req = http.request(
      base + url,
      { method, headers: { Host: '116.62.158.251', ...headers }, timeout: 15000 },
      (response) => {
        const chunks = []
        let size = 0
        response.on('data', (chunk) => {
          size += chunk.length
          if (size > 4 * 1024 * 1024) {
            response.destroy(Error('Smoke response exceeded size budget'))
          } else {
            chunks.push(chunk)
          }
        })
        response.on('error', reject)
        response.on('end', () =>
          resolve({ status: response.statusCode, body: Buffer.concat(chunks) }),
        )
      },
    )
    req.on('error', reject)
    req.on('timeout', () => req.destroy(Error('Smoke request timed out')))
    req.end(body)
  })
}
async function api(url, { token, method = 'GET', body, status = 200 } = {}) {
  const headers = { Host: '116.62.158.251', 'User-Agent': 'SoulsGuide-Release-Smoke/20261018' }
  if (token) {
    headers.Authorization = `Bearer ${token}`
  }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
  }
  const response = await request(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  assert.equal(response.status, status, `${method} ${url}`)
  const json = JSON.parse(response.body.toString('utf8'))
  if (status === 200) {
    assert.equal(json.code, 0, url)
  }
  checks++
  return json.data
}
async function main() {
  const [migrations] = await pool.query(
    "SELECT version FROM schema_migrations WHERE version IN ('017_review_guards','018_feed_sort_indexes')",
  )
  assert.equal(migrations.length, 2)
  const [indexes] = await pool.query(
    "SELECT DISTINCT INDEX_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND INDEX_NAME IN ('idx_report_pending_actor_target','idx_comment_actor_recent','idx_posts_feed_latest','idx_posts_game_feed_latest','idx_posts_feed_hot','idx_posts_game_feed_hot')",
  )
  assert.equal(indexes.length, 6)
  await api('/api/games')
  const posts = await api('/api/posts?pageSize=50&sort=latest')
  assert.ok(posts.list.length > 0)
  for (const query of ['sort=latest', 'sort=hot', 'sort=latest&game_id=1', 'sort=hot&game_id=1']) {
    const page = await api('/api/posts?pageSize=15&' + query)
    assert.ok(page.list.length <= 15)
  }
  let media = 0
  let videos = 0
  for (const row of posts.list) {
    const detail = await api('/api/posts/' + row.id)
    assert.equal(detail.id, row.id)
    if (detail.cover?.startsWith('/uploads/')) {
      const response = await request(detail.cover, { method: 'HEAD' })
      assert.equal(response.status, 200, 'Cover post ' + row.id)
      media++
    }
    for (const item of detail.media || []) {
      if (item.type !== 'video' || !item.url?.startsWith('/uploads/')) {
        continue
      }
      const response = await request(item.url, { headers: { Range: 'bytes=0-1023' } })
      assert.equal(response.status, 206, 'Video range post ' + row.id)
      assert.ok(response.body.length <= 1024)
      videos++
    }
  }
  const [accounts] = await pool.query(
    "SELECT id,username,role,token_version FROM users WHERE status=1 AND role IN ('creator','admin') ORDER BY id",
  )
  assert.ok(accounts.length)
  for (const account of accounts) {
    const token = jwt.sign(
      {
        id: account.id,
        username: account.username,
        role: account.role,
        ver: account.token_version,
      },
      process.env.JWT_SECRET,
      { expiresIn: '2m' },
    )
    await api('/api/users/me', { token })
    await api('/api/creator/stats?include_categories=0', { token })
    const summary = await api('/api/posts/my/list?summary=1&pageSize=5', { token })
    assert.ok(summary.list.every((post) => !Object.hasOwn(post, 'content')))
    const checked = await api('/api/media/assets/check', {
      token,
      method: 'POST',
      body: { urls: [] },
    })
    assert.deepEqual(checked.missing, [])
  }
  await api('/api/users/me', { status: 401 })
  await api('/api/admin/users', { status: 401 })
  await api('/api/media/assets/check', { method: 'POST', body: { urls: [] }, status: 401 })
  const [[counts]] = await pool.query(
    'SELECT (SELECT COUNT(*) FROM posts) posts,(SELECT COUNT(*) FROM users) users,(SELECT COUNT(*) FROM upload_assets) upload_assets',
  )
  console.log(
    JSON.stringify({
      result: 'PRODUCTION_SMOKE_OK',
      checks,
      publicPosts: posts.list.length,
      covers: media,
      videos,
      authenticatedAccounts: accounts.length,
      migrations: migrations.map((m) => m.version),
      indexes: indexes.length,
      counts,
    }),
  )
}
main()
  .catch((error) => {
    console.error('SMOKE_FAILED', error.code || error.message)
    process.exitCode = 1
  })
  .finally(() => pool.end())

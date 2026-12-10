const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { EventEmitter } = require('node:events')

function load(name, dependencies, globals = {}) {
  const filename = path.join(__dirname, '../src', name)
  const context = {
    module: { exports: {} },
    __dirname: path.dirname(filename),
    Buffer,
    console,
    process: { env: { NODE_ENV: 'production', JWT_SECRET: 'test-secret-0123456789abcdef0123' } },
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    require: (key) => {
      if (key in dependencies) {
        return dependencies[key]
      }
      throw Error(`Unexpected dependency: ${key}`)
    },
    ...globals,
  }
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), context, { filename })
  return context.module.exports
}

const response = require('../src/utils/response')

function mockRes() {
  return {
    statusCode: 200,
    headersSent: false,
    headers: {},
    status(code) {
      this.statusCode = code
      return this
    },
    json(body) {
      this.body = body
      return this
    },
    set(k, v) {
      this.headers[k] = v
      return this
    },
  }
}

test('errorHandler ignores client aborts, respects headersSent, and tolerates missing message', () => {
  const logs = []
  const handler = load(
    'middlewares/errorHandler.js',
    {
      path,
      '../utils/logWriter': { createLogWriter: () => ({ write: (line) => logs.push(line) }) },
      '../utils/logRedaction': { safePath: (v) => v, redact: (v) => v },
    },
    { console: { error() {} } },
  )
  const req = { method: 'GET', originalUrl: '/uploads/images/a.webp' }

  const abortedRes = mockRes()
  let nextCalled = false
  handler(
    Object.assign(new Error('Request aborted'), { code: 'ECONNABORTED' }),
    req,
    abortedRes,
    () => {
      nextCalled = true
    },
  )
  assert.equal(logs.length, 0)
  assert.equal(abortedRes.body, undefined)
  assert.equal(nextCalled, false)

  const sentRes = mockRes()
  sentRes.headersSent = true
  let forwarded
  const errAfterHeaders = new Error('late failure')
  handler(errAfterHeaders, req, sentRes, (e) => {
    forwarded = e
  })
  assert.equal(forwarded, errAfterHeaders)
  assert.equal(logs.length, 0)

  const nonErrorRes = mockRes()
  handler({ code: 'UNKNOWN' }, req, nonErrorRes, () => {})
  assert.equal(nonErrorRes.statusCode, 500)
  assert.equal(logs.length, 1)
})

test('login verifies password before revealing ban status and runs bcrypt for unknown users', async () => {
  let compareCalls = 0
  const ctrl = load('controllers/userController.js', {
    bcrypt: {
      compare: async (pw, hash) => {
        compareCalls++
        return pw === 'correct-pass' && hash === 'real-hash'
      },
    },
    jsonwebtoken: { sign: () => 'jwt' },
    '../services/userService': {
      findByUsername: async (name) =>
        name === 'banned'
          ? { id: 2, username: 'banned', password: 'real-hash', status: 0, role: 'user' }
          : null,
    },
    '../utils/response': response,
    '../utils/mediaValidation': {},
    '../utils/mediaSession': { issue() {} },
  })

  const unknownOut = mockRes()
  await ctrl.login({ body: { username: 'nobody', password: 'any' } }, unknownOut)
  assert.equal(unknownOut.statusCode, 401)
  assert.equal(unknownOut.body.message, '用户名或密码错误')
  assert.equal(compareCalls, 1)

  const bannedWrongPw = mockRes()
  await ctrl.login({ body: { username: 'banned', password: 'wrong' } }, bannedWrongPw)
  assert.equal(bannedWrongPw.statusCode, 401)
  assert.equal(bannedWrongPw.body.message, '用户名或密码错误')

  const bannedRightPw = mockRes()
  await ctrl.login({ body: { username: 'banned', password: 'correct-pass' } }, bannedRightPw)
  assert.equal(bannedRightPw.statusCode, 403)
  assert.equal(bannedRightPw.body.message, '账号已被封禁')
})

test('auth requires Bearer prefix and pins HS256 algorithm', async () => {
  let verifiedOptions = null
  const auth = load('middlewares/auth.js', {
    jsonwebtoken: {
      verify: (_token, _secret, opts) => {
        verifiedOptions = opts
        return { id: 1, username: 'alice', ver: 0 }
      },
    },
    '../config/db': {
      execute: async () => [[{ status: 1, role: 'user', token_version: 0 }]],
    },
    '../utils/mediaSession': { issue() {} },
  })

  const nonBearerRes = mockRes()
  await auth({ headers: { authorization: 'Basic abc' } }, nonBearerRes, () => {
    throw new Error('should not pass')
  })
  assert.equal(nonBearerRes.statusCode, 401)

  let passed = false
  await auth({ headers: { authorization: 'Bearer valid.jwt.token' } }, mockRes(), () => {
    passed = true
  })
  assert.equal(passed, true)
  assert.deepEqual(JSON.parse(JSON.stringify(verifiedOptions)), { algorithms: ['HS256'] })
})

test('postController validates query parameter types and recordView rejects non-integer post ids', async () => {
  let listCalls = 0
  let viewCalls = 0
  const ctrl = load('controllers/postController.js', {
    '../services/postService': {
      findList: async () => {
        listCalls++
        return { total: 0, page: 1, pageSize: 12, list: [] }
      },
    },
    '../services/gameService': {},
    '../utils/response': response,
    '../utils/pagination': require('../src/utils/pagination'),
    '../services/analyticsService': {
      recordView: async () => {
        viewCalls++
        return { counted: true, view_count: 1 }
      },
    },
    '../utils/guideInfo': require('../src/utils/guideInfo'),
  })

  for (const query of [
    { user_id: ['1', '2'] },
    { user_id: 'abc' },
    { tag_id: ['1'] },
    { tag: ['a', 'b'] },
    { ids: ['1', '2'] },
    { sort: 'invalid' },
  ]) {
    const out = mockRes()
    await ctrl.getList({ query }, out)
    assert.equal(out.statusCode, 400)
  }
  assert.equal(listCalls, 0)

  for (const id of ['abc', '0', '-1', '1.5']) {
    const out = mockRes()
    await ctrl.recordView(
      { params: { id }, body: { visitor_id: 'a'.repeat(16) }, get: () => '' },
      out,
    )
    assert.equal(out.statusCode, 400)
  }
  assert.equal(viewCalls, 0)
})

test('adminController getReports rejects invalid or polluted status query', async () => {
  let called = 0
  const ctrl = load('controllers/adminController.js', {
    '../services/adminService': {
      getReports: async () => {
        called++
        return { total: 0, page: 1, pageSize: 10, list: [] }
      },
    },
    '../services/gameService': {},
    '../services/logService': {},
    '../utils/response': response,
    '../utils/pagination': require('../src/utils/pagination'),
  })

  for (const status of ['invalid', ['pending', 'resolved']]) {
    const out = mockRes()
    await ctrl.getReports({ query: { status } }, out)
    assert.equal(out.statusCode, 400)
  }
  assert.equal(called, 0)
})

test('cleanupService dequeues referenced/removed assets and defers transient I/O retries without head-of-line blocking', async () => {
  const executed = []
  const urls = [
    '/uploads/images/removed.png',
    '/uploads/images/still-used.png',
    '/uploads/images/locked.png',
  ]
  const cleanup = load('services/cleanupService.js', {
    '../config/db': {
      execute: async (sql, params) => {
        executed.push({ sql, params })
        if (sql.startsWith('SELECT url FROM user_asset_cleanup')) {
          return [urls.map((url) => ({ url }))]
        }
        return [{ affectedRows: 1 }]
      },
    },
    '../utils/withTransaction': async (fn) => fn(),
    './mediaService': {
      unlinkUploads: async (url) => url === '/uploads/images/removed.png',
      hasActiveReference: async (url) => url === '/uploads/images/still-used.png',
    },
    './videoService': {},
  })

  await cleanup.cleanupUserAssets()

  const deletes = executed
    .filter((q) => q.sql.startsWith('DELETE FROM user_asset_cleanup'))
    .map((q) => q.params[0])
  const updates = executed
    .filter((q) => q.sql.startsWith('UPDATE user_asset_cleanup SET queued_at=NOW()'))
    .map((q) => q.params[0])

  assert.deepEqual(deletes, ['/uploads/images/removed.png', '/uploads/images/still-used.png'])
  assert.deepEqual(updates, ['/uploads/images/locked.png'])
})

test('gameService attaches local cover uploads in upload_assets on create and update', async () => {
  const queries = []
  const fakeDb = {
    execute: async (sql, params) => {
      queries.push({ sql, params })
      if (sql.includes('SELECT id,sort_order FROM games')) {
        return [[{ id: 1, sort_order: 1 }]]
      }
      if (sql.includes('INSERT INTO games')) {
        return [{ insertId: 9 }]
      }
      if (sql.includes('SELECT * FROM games WHERE id=? FOR UPDATE')) {
        return [[{ id: 9, name: 'G', cover: '/uploads/images/old.png', version: 1, status: 1 }]]
      }
      return [{ affectedRows: 1 }]
    },
  }
  const gameService = load('services/gameService.js', {
    '../config/db': {},
    '../utils/withTransaction': async (fn) => fn(fakeDb),
    './assetService': {
      isLocalUploadUrl: (u) => typeof u === 'string' && u.startsWith('/uploads/images/'),
      markUrlsUnreferenced: async () => {},
    },
    '../utils/auditContext': { record: async () => {} },
  })

  await gameService.create({ name: 'Test', cover: '/uploads/images/new1.png' })
  await gameService.update(9, { version: 1, cover: '/uploads/images/new2.png' })

  const attaches = queries
    .filter((q) => q.sql.includes("UPDATE upload_assets SET status='attached'"))
    .map((q) => q.params[0])
  assert.deepEqual(attaches, ['/uploads/images/new1.png', '/uploads/images/new2.png'])
})

test('interactService addComment with parentId notifies parent author with reply and avoids duplicate notification to post author', async () => {
  const emitted = []
  const makeService = (parentRow) =>
    load('services/interactService.js', {
      '../config/db': {},
      '../utils/withTransaction': async (fn) =>
        fn({
          execute: async (sql) => {
            if (sql.includes('FROM posts WHERE id=?')) {
              return [[{ id: 10, user_id: 100 }]]
            }
            if (sql.includes('SELECT id, user_id FROM comments WHERE id=?')) {
              return [parentRow ? [parentRow] : []]
            }
            if (sql.includes('WITH RECURSIVE ancestors')) {
              return [[{ depth: 1 }]]
            }
            if (sql.includes('DATE_SUB(NOW(),INTERVAL 30 SECOND)')) {
              return [[]]
            }
            if (sql.includes('INSERT INTO comments')) {
              return [{ insertId: 55 }]
            }
            return [{ affectedRows: 1 }]
          },
        }),
      './analyticsService': { recordPostEvent: async () => {} },
      './notificationService': {
        emit: async (_db, receiver, sender, type, targetType, targetId, content, commentId) => {
          emitted.push({ receiver, sender, type, targetType, targetId, content, commentId })
        },
      },
    })

  // Replying to another commenter (user 200) on author 100's post by user 300: notifies both
  const svc1 = makeService({ id: 5, user_id: 200 })
  assert.equal(await svc1.addComment(300, 10, 'hello reply', 5), 55)
  assert.deepEqual(
    emitted.map((e) => [e.receiver, e.type]),
    [
      [100, 'comment'],
      [200, 'reply'],
    ],
  )

  // Replying to post author's own comment (user 100) by user 300: only sends one 'reply' notification
  emitted.length = 0
  const svc2 = makeService({ id: 6, user_id: 100 })
  assert.equal(await svc2.addComment(300, 10, 'hello author', 6), 55)
  assert.deepEqual(
    emitted.map((e) => [e.receiver, e.type]),
    [[100, 'reply']],
  )

  // Missing parent comment returns explicit sentinel
  const svc3 = makeService(null)
  assert.equal(await svc3.addComment(300, 10, 'orphan', 999), 'missing_parent')
})

test('uploadCapacity recognizes trailing slash on merge endpoint and postService extractImages is case-insensitive', async () => {
  const { extractImages } = require('../src/services/postService')
  assert.deepEqual(extractImages('<IMG SRC="/uploads/images/2026/08/a.png">'), [
    '/uploads/images/2026/08/a.png',
  ])

  const createUploadCapacity = require('../src/middlewares/uploadCapacity')
  const mw = createUploadCapacity({
    env: { NODE_ENV: 'production' },
    statfs: async () => ({ bavail: 10000000, bsize: 4096 }),
  })
  const makeReq = () => ({
    method: 'POST',
    path: '/api/media/upload/video/merge/',
    is: () => false,
  })
  const makeRes = () =>
    Object.assign(new EventEmitter(), {
      status(c) {
        this.statusCode = c
        return this
      },
      set() {
        return this
      },
      json() {
        this.emit('finish')
        return this
      },
    })
  let passed = 0
  for (let i = 0; i < 6; i++) {
    await mw(makeReq(), makeRes(), () => passed++)
  }
  const seventh = makeRes()
  await mw(makeReq(), seventh, () => passed++)
  assert.equal(passed, 6)
  assert.equal(seventh.statusCode, 503)
})

test('uploadImage skips WebP variant prebuild for GIF and does not block response on slow variants', async () => {
  let variantCalled = 0
  let resolveSlowVariant
  const ctrl = load('controllers/mediaController.js', {
    path,
    '../utils/response': response,
    '../services/mediaService': { unlinkUploads: async () => true },
    '../services/videoService': {},
    '../services/assetService': { registerUpload: async () => ({ id: 7 }) },
    '../utils/mediaValidation': {
      validateImageFile: async (file) => (file.path.endsWith('.gif') ? 'gif' : 'png'),
    },
    '../services/cleanupService': {},
    '../middlewares/responsiveImage': {
      widths: [480, 640],
      variant: () => {
        variantCalled++
        return new Promise((resolve) => {
          resolveSlowVariant = resolve
        })
      },
    },
  })

  const gifRes = mockRes()
  await ctrl.uploadImage(
    { user: { id: 1 }, file: { path: path.join(__dirname, '../uploads/images/a.gif') } },
    gifRes,
  )
  assert.equal(gifRes.statusCode, 200)
  assert.equal(variantCalled, 0)

  const pngRes = mockRes()
  await ctrl.uploadImage(
    { user: { id: 1 }, file: { path: path.join(__dirname, '../uploads/images/a.png') } },
    pngRes,
  )
  assert.equal(pngRes.statusCode, 200)
  assert.equal(variantCalled, 2)
  if (resolveSlowVariant) {
    resolveSlowVariant()
  }
})

test('019_media_url_indexes migration adds missing URL indexes idempotently', async () => {
  const migration = require('../db/migrations/019_media_url_indexes')
  const added = []
  const existing = new Set(['media:idx_media_url'])
  await migration.up({
    execute: async (sql, params) => {
      if (sql.includes('information_schema.STATISTICS')) {
        return [existing.has(`${params[0]}:${params[1]}`) ? [{ 1: 1 }] : []]
      }
      added.push(sql)
      return [{ affectedRows: 0 }]
    },
  })
  assert.equal(added.length, 3)
  assert.ok(added.some((s) => s.includes('posts ADD INDEX idx_posts_cover_status')))
  assert.ok(added.some((s) => s.includes('users ADD INDEX idx_users_avatar')))
  assert.ok(added.some((s) => s.includes('games ADD INDEX idx_games_cover')))
})

test('sanitizePostContent strips XSS payloads while preserving TinyMCE markup and local media URLs', () => {
  const { sanitizePostContent } = require('../src/utils/sanitizeContent')

  const dangerous =
    '<h2 id="p1">一阶段</h2><script>alert(1)</script><p onclick="evil()">正文</p>' +
    '<img src="/uploads/images/2026/08/boss.png" onerror="alert(2)" alt="boss">' +
    '<img src="javascript:alert(3)"><iframe src="https://evil.test"></iframe>' +
    '<a href="javascript:alert(4)">bad</a>' +
    '<a href="#p1">章节跳转</a>' +
    '<a href="https://example.com" target="_blank">外链</a>'
  const clean = sanitizePostContent(dangerous)

  assert.ok(clean.includes('<h2 id="p1">一阶段</h2>'))
  assert.ok(clean.includes('<p>正文</p>'))
  assert.ok(clean.includes('src="/uploads/images/2026/08/boss.png"'))
  assert.ok(clean.includes('href="#p1"'))
  assert.ok(clean.includes('rel="noopener noreferrer"'))
  assert.equal(/<script|onerror|onclick|javascript:|<iframe/i.test(clean), false)

  assert.equal(sanitizePostContent('<script>alert(1)</script><svg onload=alert(1)></svg>').trim(), '')
})

test('postService rejects script-only content after sanitization with 400', async () => {
  const postService = require('../src/services/postService')
  await assert.rejects(
    postService.createComplete({
      title: 'XSS',
      content: '<script>alert(1)</script>',
      game_id: 1,
      category: 'BOSS攻略',
      user_id: 1,
    }),
    (err) => err.statusCode === 400 && err.message === '内容不能为空',
  )
  await assert.rejects(
    postService.updateComplete(
      1,
      { content: '<iframe src="https://evil.test"></iframe>' },
      { ownerId: 1, version: 1 },
    ),
    (err) => err.statusCode === 400 && err.message === '内容不能为空',
  )
})

test('multer is upgraded to 2.x branch', () => {
  const pkg = require('multer/package.json')
  const major = Number(String(pkg.version).split('.')[0])
  assert.ok(major >= 2, `expected multer >= 2.x, got ${pkg.version}`)
})

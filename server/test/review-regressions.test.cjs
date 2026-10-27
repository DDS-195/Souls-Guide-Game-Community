const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

function load(name, dependencies, globals = {}) {
  const filename = path.join(__dirname, '../src', name)
  const context = {
    module: { exports: {} },
    __dirname: path.dirname(filename),
    Buffer,
    console,
    process: { env: { NODE_ENV: 'production' } },
    setTimeout,
    clearTimeout,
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
function res() {
  return {
    statusCode: 200,
    status(code) {
      this.statusCode = code
      return this
    },
    json(body) {
      this.body = body
      return this
    },
    set() {
      return this
    },
  }
}

test('new passwords are limited by UTF-8 bytes, not JS character count', async () => {
  let hashCalls = 0
  const ctrl = load('controllers/userController.js', {
    bcrypt: {
      hash: async () => {
        hashCalls++
        return 'hash'
      },
    },
    jsonwebtoken: {},
    '../services/userService': { findByUsername: async () => null, create: async () => 1 },
    '../utils/response': response,
    '../utils/mediaValidation': {},
  })
  for (const password of ['中'.repeat(24) + 'A', '😀'.repeat(18) + 'A']) {
    const output = res()
    await ctrl.register({ body: { username: 'review', password } }, output)
    assert.equal(output.statusCode, 400)
  }
  const output = res()
  await ctrl.changePassword(
    { body: { current_password: 'old', new_password: '中'.repeat(24) + 'B' } },
    output,
  )
  assert.equal(output.statusCode, 400)
  assert.equal(hashCalls, 0)
})

test('legacy long Unicode passwords can still log in to change their password', async () => {
  const ctrl = load('controllers/userController.js', {
    bcrypt: { compare: async () => true },
    jsonwebtoken: { sign: () => 'test-token' },
    '../services/userService': {
      findByUsername: async () => ({ id: 1, username: 'review', status: 1, role: 'user' }),
    },
    '../utils/response': response,
    '../utils/mediaValidation': {},
    '../utils/mediaSession': { issue() {} },
  })
  const output = res()
  await ctrl.login({ body: { username: 'review', password: '中'.repeat(24) + 'A' } }, output)
  assert.equal(output.statusCode, 200)
})

test('unexpected chunk and merge failures reach the global error handler', async () => {
  const failure = Object.assign(Error('EACCES /app/private-path'), { code: 'EACCES' })
  const ctrl = load('controllers/mediaController.js', {
    path,
    '../utils/response': response,
    '../services/mediaService': {},
    '../services/videoService': {
      saveChunk: async () => {
        throw failure
      },
      mergeChunks: async () => '/uploads/videos/test.mp4',
    },
    '../services/assetService': {
      registerUpload: async () => {
        throw failure
      },
    },
    '../utils/mediaValidation': {},
    '../services/cleanupService': {},
  })
  const input = {
    body: { hash: 'a'.repeat(32), index: 0, totalChunks: 1 },
    user: { id: 1 },
    file: { buffer: Buffer.alloc(1) },
  }
  await assert.rejects(ctrl.videoChunk(input, res()), (error) => error === failure)
  await assert.rejects(ctrl.videoMerge(input, res()), (error) => error === failure)
})

test('temporary service failures remain retryable without exposing internal error details', () => {
  const logs = []
  const handler = load(
    'middlewares/errorHandler.js',
    {
      path,
      '../utils/logWriter': { createLogWriter: () => ({ write: (line) => logs.push(line) }) },
      '../utils/logRedaction': { safePath: (value) => value, redact: (value) => value },
    },
    { console: { error() {} } },
  )
  const request = { method: 'POST', originalUrl: '/api/media/video/merge' }
  const temporary = res()
  const headers = {}
  temporary.set = (name, value) => {
    headers[name] = value
    return temporary
  }
  handler(
    Object.assign(Error('private storage path /app/private'), { statusCode: 503 }),
    request,
    temporary,
    () => {},
  )
  assert.equal(temporary.statusCode, 503)
  assert.equal(temporary.body.code, 503)
  assert.equal(headers['Retry-After'], '10')
  assert.equal(temporary.body.message, '服务暂时不可用，请稍后重试')

  const unexpected = res()
  handler(Error('database password and private path'), request, unexpected, () => {})
  assert.equal(unexpected.statusCode, 500)
  assert.equal(unexpected.body.message, '服务器内部错误')
  assert.equal(logs.length, 2, 'both failures must still be recorded for diagnosis')
})

test('account-based fixed-window limits do not penalize another account on the same IP', () => {
  const rateLimit = require('../src/utils/rateLimit')
  const limiter = rateLimit({ max: 1, keyGenerator: (req) => `user:${req.user.id}` })
  let allowed = 0
  const next = () => {
    allowed++
  }
  limiter({ ip: '127.0.0.1', user: { id: 1 } }, res(), next)
  const blocked = res()
  limiter({ ip: '127.0.0.1', user: { id: 1 } }, blocked, next)
  limiter({ ip: '127.0.0.1', user: { id: 2 } }, res(), next)
  assert.equal(blocked.statusCode, 429)
  assert.equal(allowed, 2)
})

test('rollback failure does not hide the original transaction failure', async () => {
  const original = Object.assign(Error('deadlock'), { code: 'ER_LOCK_DEADLOCK' })
  let released = 0
  const transact = load('utils/withTransaction.js', {
    '../config/db': {
      getConnection: async () => ({
        beginTransaction: async () => {},
        rollback: async () => {
          throw Error('connection lost')
        },
        release: () => {
          released++
        },
      }),
    },
  })
  await assert.rejects(
    transact(async () => {
      throw original
    }),
    (error) => error === original,
  )
  assert.equal(released, 1)
})

test('reports reject an update to a missing report instead of recording a successful audit', async () => {
  let audited = false
  const service = load('services/adminService.js', {
    '../config/db': {},
    '../utils/withTransaction': async (fn) =>
      fn({ execute: async (sql) => (sql.startsWith('SELECT') ? [[]] : [{ affectedRows: 0 }]) }),
    '../utils/auditContext': {
      record: async () => {
        audited = true
      },
    },
    '../services/analyticsService': {},
    './analyticsService': {},
    './postRevisionService': {},
  })
  await assert.rejects(
    service.resolveReport(99, { status: 'resolved', handler_id: 1 }),
    (error) => error.statusCode === 404,
  )
  assert.equal(audited, false)
})

test('deadlocks retry the entire transaction with fresh connections, bounded to the requested count', async () => {
  let opened = 0
  let rolledBack = 0
  let committed = 0
  let released = 0
  let calls = 0
  const transact = load('utils/withTransaction.js', {
    '../config/db': {
      getConnection: async () => {
        opened++
        return {
          beginTransaction: async () => {},
          rollback: async () => {
            rolledBack++
          },
          commit: async () => {
            committed++
          },
          release: () => {
            released++
          },
        }
      },
    },
  })
  const value = await transact(
    async () => {
      if (++calls < 3) {
        throw Object.assign(Error('deadlock'), { code: 'ER_LOCK_DEADLOCK' })
      }
      return 42
    },
    { deadlockRetries: 2 },
  )
  assert.equal(value, 42)
  assert.deepEqual([opened, rolledBack, committed, released], [3, 2, 1, 3])
  const before = opened
  await assert.rejects(
    transact(
      async () => {
        throw Error('ordinary failure')
      },
      { deadlockRetries: 3 },
    ),
    /ordinary failure/,
  )
  assert.equal(opened, before + 1, 'non-deadlock failures must not be replayed')
  const bounded = opened
  await assert.rejects(
    transact(
      async () => {
        throw Object.assign(Error('deadlock'), { code: 'ER_LOCK_DEADLOCK' })
      },
      { deadlockRetries: 1 },
    ),
    /deadlock/,
  )
  assert.equal(opened, bounded + 2)
})

test('transient analytics cleanup drains bounded batches without deleting permanent facts', async () => {
  const queries = []
  const maintenance = load('services/analyticsMaintenance.js', { '../config/db': {} })
  const result = await maintenance.cleanupTransientAnalytics({
    db: {
      execute: async (sql, params) => {
        queries.push(sql)
        assert.equal(params[0], '500')
        return [{ affectedRows: queries.length <= 2 ? 500 : 20 }]
      },
    },
  })
  assert.equal(result.sessions, 520)
  assert.equal(result.visitors, 520)
  assert.equal(queries.length, 4)
  assert.ok(
    queries.every((sql) => /DELETE FROM analytics_(view_sessions|daily_visitors) /.test(sql)),
  )
  let boundedCalls = 0
  await maintenance.cleanupTransientAnalytics({
    maxBatches: 2,
    db: {
      execute: async () => {
        boundedCalls++
        return [{ affectedRows: 500 }]
      },
    },
  })
  assert.equal(boundedCalls, 4)
})

test('ffprobe cancellation kills the child and rejects with a retryable shutdown status', async () => {
  const { EventEmitter } = require('node:events')
  const child = new EventEmitter()
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  let killed
  child.kill = (signal) => {
    killed = signal
  }
  const signal = new AbortController()
  const probe = require('../src/utils/probeVideo')('test.mp4', {
    spawnProcess: () => child,
    signal: signal.signal,
  })
  const rejected = assert.rejects(probe, (error) => error.statusCode === 503)
  signal.abort()
  await rejected
  assert.equal(killed, 'SIGKILL')
  child.emit('close', 0)
})

const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const createRecovery = require('../src/utils/videoRecovery')

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sg-video-recovery-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const videoRoot = path.join(root, 'uploads/videos')
  const hash = 'a'.repeat(32)
  const ownerId = 7
  const session = path.join(videoRoot, 'tmp', `${ownerId}-${hash}`)
  await fs.mkdir(session, { recursive: true })
  await fs.writeFile(path.join(session, '__owner__'), String(ownerId))
  await fs.writeFile(path.join(session, '0000'), 'original chunk')
  const registered = []
  const recovery = createRecovery({
    videoRoot,
    register: async (owner, item) => registered.push({ owner, ...item }),
  })
  return { root, videoRoot, hash, ownerId, session, recovery, registered }
}
test('interrupted processing deletes only staged output and preserves resumable chunks', async (t) => {
  const f = await fixture(t)
  await f.recovery.begin(f.session, f.ownerId, f.hash)
  await fs.writeFile(path.join(f.session, '.merge-source.mp4'), 'partial')
  await f.recovery.recover(f.session)
  assert.equal(await fs.readFile(path.join(f.session, '0000'), 'utf8'), 'original chunk')
  await assert.rejects(fs.stat(path.join(f.session, '.merge-source.mp4')), { code: 'ENOENT' })
})
test('failed asset registration is recovered from the durable ready manifest', async (t) => {
  const f = await fixture(t)
  await f.recovery.begin(f.session, f.ownerId, f.hash)
  const staged = path.join(f.session, '.merge-source.mp4')
  await fs.writeFile(staged, 'complete video')
  const broken = createRecovery({
    videoRoot: f.videoRoot,
    register: async () => {
      throw Error('database offline')
    },
  })
  await assert.rejects(broken.publish(f.session, staged), /database offline/)
  const url = await f.recovery.recover(f.session)
  assert.match(url, /^\/uploads\/videos\/\d{4}\/\d{2}\//)
  assert.equal(await fs.readFile(path.join(f.root, url), 'utf8'), 'complete video')
  assert.equal(f.registered.length, 1)
  assert.equal(await fs.readFile(path.join(f.session, '__done__'), 'utf8'), url)
  await assert.rejects(fs.stat(path.join(f.session, '0000')), { code: 'ENOENT' })
})
test('recovery rejects a manifest path escaping the videos directory', async (t) => {
  const f = await fixture(t)
  await fs.writeFile(
    path.join(f.session, '__merge__.json'),
    JSON.stringify({
      version: 1,
      ownerId: 7,
      hash: f.hash,
      phase: 'ready',
      staged: '.merge-source.mp4',
      target: '../../outside.mp4',
    }),
  )
  await assert.rejects(f.recovery.recover(f.session), /任务记录/)
  assert.equal(f.registered.length, 0)
})

test('ready manifest before rename recovers into the recorded destination exactly once', async (t) => {
  const f = await fixture(t)
  await fs.writeFile(path.join(f.session, '.merge-source.mp4'), 'verified')
  const target = '2026/10/' + 'b'.repeat(32) + '.mp4'
  await fs.writeFile(
    path.join(f.session, '__merge__.json'),
    JSON.stringify({
      version: 1,
      ownerId: 7,
      hash: f.hash,
      phase: 'ready',
      staged: '.merge-source.mp4',
      size: 8,
      target,
    }),
  )
  assert.equal(await f.recovery.recover(f.session), '/uploads/videos/' + target)
  assert.equal(await f.recovery.recover(f.session), null)
  assert.equal(f.registered.length, 1)
})

test('one corrupt session does not abort recovery of other uploads and is preserved for diagnosis', async (t) => {
  const f = await fixture(t)
  await fs.writeFile(path.join(f.session, '__merge__.json'), '{broken')
  const other = path.join(f.videoRoot, 'tmp', '8-' + 'b'.repeat(32))
  await fs.mkdir(other)
  await fs.writeFile(path.join(other, '__owner__'), '8')
  await f.recovery.begin(other, 8, 'b'.repeat(32))
  await fs.writeFile(path.join(other, '.merge-source.mp4'), 'partial')
  const errors = []
  await createRecovery({
    videoRoot: f.videoRoot,
    register: async () => {},
    onRecoveryError: (...args) => errors.push(args),
  }).recoverAll()
  assert.equal(errors.length, 1)
  assert.equal(await fs.readFile(path.join(f.session, '__merge__.json'), 'utf8'), '{broken')
  await assert.rejects(fs.stat(path.join(other, '.merge-source.mp4')), { code: 'ENOENT' })
})

/* global URL, console */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { fixtureScript } from './helpers/source.mjs'

const source = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')

// 1. compressImage: preserves animated GIFs and falls back when browser cannot encode WebP.
function runCompressFixture(blobType) {
  let blobCalls = 0
  class MockFile {
    constructor(parts, name, opts = {}) {
      this.parts = parts
      this.name = name
      this.type = opts.type || ''
      this.size = 1024
    }
  }
  const ctx = {
    File: MockFile,
    Math,
    Promise,
    Error,
    URL: {
      createObjectURL: () => 'blob:mock',
      revokeObjectURL() {},
    },
    Image: class {
      set src(_value) {
        this.naturalWidth = 800
        this.naturalHeight = 600
        Promise.resolve().then(() => this.onload?.())
      }
    },
    document: {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({ drawImage() {} }),
        toBlob: (cb) => {
          blobCalls++
          cb({ size: 512, type: blobType })
        },
      }),
    },
  }
  vm.createContext(ctx)
  const code = source('../src/utils/image.ts').replace(/^export\s+/gm, '')
  vm.runInContext(
    ts.transpileModule(code + '\nglobalThis.check={compressImage};', {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
    }).outputText,
    ctx,
  )
  return {
    compressImage: ctx.check.compressImage,
    MockFile,
    getBlobCalls: () => blobCalls,
  }
}

{
  const { compressImage, MockFile, getBlobCalls } = runCompressFixture('image/webp')
  const gif = new MockFile(['gif'], 'boss.gif', { type: 'image/gif' })
  const out = await compressImage(gif)
  assert.equal(out, gif, 'GIF uploads must stay untouched to preserve animation')
  assert.equal(getBlobCalls(), 0)
}

{
  const { compressImage, MockFile } = runCompressFixture('image/png')
  const jpg = new MockFile(['jpg'], 'cover.jpg', { type: 'image/jpeg' })
  const out = await compressImage(jpg)
  assert.equal(
    out,
    jpg,
    'PNG fallback from canvas.toBlob must return original file instead of faking .webp',
  )
}

{
  const { compressImage, MockFile } = runCompressFixture('image/webp')
  const jpg = new MockFile(['jpg'], 'cover.jpg', { type: 'image/jpeg' })
  const out = await compressImage(jpg)
  assert.equal(out.name, 'cover.webp')
  assert.equal(out.type, 'image/webp')
}

// 2. Semantic & UI contract regressions across fixed views/components.
const profileSrc = source('../src/views/Profile.vue')
assert.match(profileSrc, /to:\s*'\/admin\/reports'/, 'Profile mobile adminLinks must include reports')
assert.match(profileSrc, /historyKey\(/, 'Profile view history must use shared historyKey helper')

const myPostsSrc = source('../src/views/creator/MyPosts.vue')
assert.match(
  myPostsSrc,
  /v-if="p\.is_revision && p\.public_status === 'published'"/,
  'MyPosts must only show 原文章公开中 on pending/rejected revisions',
)

for (const view of [
  '../src/views/admin/Pending.vue',
  '../src/views/admin/Announcements.vue',
  '../src/views/admin/NotificationBroadcast.vue',
  '../src/views/admin/AdminLogs.vue',
  '../src/views/creator/Stats.vue',
]) {
  assert.doesNotMatch(
    source(view),
    /<main\b/,
    `${view} must not render a nested <main> landmark inside App.vue`,
  )
}

for (const modalView of [
  '../src/components/AnnouncementModal.vue',
  '../src/views/admin/AdminLogs.vue',
  '../src/views/Notifications.vue',
]) {
  const txt = source(modalView)
  assert.match(txt, /acquireScrollLock/, `${modalView} must use shared scroll lock`)
  assert.doesNotMatch(
    txt,
    /document\.body\.style\.overflow/,
    `${modalView} must not mutate document.body.style.overflow directly`,
  )
}

const announcementSrc = source('../src/components/AnnouncementModal.vue')
assert.match(
  announcementSrc,
  /userStore\.token,\s*userStore\.userInfo\?\.id/,
  'AnnouncementModal must refresh when login state or account changes',
)

const avatarSrc = source('../src/components/UserAvatar.vue')
assert.doesNotMatch(
  avatarSrc,
  /url\(\$\{props\.src\}\)/,
  'UserAvatar must not interpolate unquoted URL into CSS background',
)

const registerSrc = source('../src/views/Register.vue')
assert.match(
  registerSrc,
  /path:\s*'\/login',\s*query:\s*route\.query/,
  'Register login switch link must preserve redirect query',
)

const postDetailScript = fixtureScript(source('../src/views/PostDetail.vue'))
assert.match(
  postDetailScript,
  /!Number\.isSafeInteger\(id\)\s*\|\|\s*id\s*<\s*1/,
  'PostDetail must validate numeric post ID before fetching',
)

const userStoreSrc = source('../src/stores/user.ts')
assert.match(
  userStoreSrc,
  /location\.protocol === 'https:' \? '; Secure' : ''/,
  'logout must include Secure attribute when clearing sg_media on HTTPS',
)

console.log(
  'PASS: compressImage GIF/WebP fallback, Profile reports/historyKey, MyPosts tag, no nested main, shared scrollLock, UserAvatar/Register/PostDetail/cookie fixes',
)

/* global console */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { URL } from 'node:url'
import { captureResultLayout, playResultTransition } from '../src/utils/resultMotion.ts'
import { animateComment } from '../src/utils/motion.ts'
import { articleReturnLocation, captureArticleOrigin } from '../src/utils/articleMotion.ts'

let reducedMotion = false
let mobile = false
globalThis.window = {
  innerHeight: 800,
  matchMedia: (query) => ({
    matches: query.includes('prefers-reduced-motion') ? reducedMotion : mobile,
  }),
}

const calls = []
const operations = []
let ownedCancelled = 0
let unrelatedCancelled = 0
const makeTarget = (id) => ({
  isConnected: true,
  dataset: { postId: String(id) },
  getBoundingClientRect: () => {
    operations.push('read')
    return { left: 10, top: 100, bottom: 200, width: 200, height: 100 }
  },
  getAnimations: () => [{ cancel: () => unrelatedCancelled++ }],
  animate: (frames, options) => {
    operations.push('animate')
    calls.push({ id, frames, options })
    return { cancel: () => ownedCancelled++, finished: Promise.resolve() }
  },
})
const cards = Array.from({ length: 9 }, (_, index) => makeTarget(index))
const root = { ...makeTarget('root'), querySelectorAll: () => cards }

playResultTransition(root)
assert.equal(calls.length, 6, 'animate only the first six cards')
assert.deepEqual(
  calls.map((call) => call.options.delay),
  [0, 12, 24, 36, 48, 60],
  'desktop stagger has a small bounded budget',
)
assert.ok(calls.every((call) => call.options.duration <= 200))
assert.ok(calls.every((call) => call.options.fill === 'backwards'))
assert.equal(unrelatedCancelled, 0, 'result feedback must not cancel hover or unrelated animations')

calls.length = 0
operations.length = 0
const previous = cards
  .slice(0, 6)
  .map((card) => ({ id: card.dataset.postId, rect: { left: 20, top: 140 } }))
playResultTransition(root, previous)
assert.equal(ownedCancelled, 6, "rapid updates replace only this helper's active animations")
assert.equal(calls.length, 6)
assert.equal(
  operations.filter((op) => op === 'read').length,
  cards.length,
  'measure each card only once',
)
assert.ok(
  operations.lastIndexOf('read') < operations.indexOf('animate'),
  'batch all layout reads before animation writes',
)

calls.length = 0
mobile = true
playResultTransition(root)
assert.ok(
  calls.every((call) => call.options.delay === 0 && call.options.duration <= 160),
  'mobile results appear together',
)
assert.ok(
  calls.every((call) => call.frames.every((frame) => !('transform' in frame))),
  'mobile feedback is opacity-only',
)
mobile = false

calls.length = 0
const offscreen = {
  ...makeTarget('offscreen'),
  getBoundingClientRect: () => ({ top: 900, bottom: 1000 }),
}
playResultTransition({ ...root, querySelectorAll: () => [offscreen] })
assert.equal(calls.length, 0, 'do not animate offscreen cards or their parent')
const snapshot = captureResultLayout(root)
assert.equal(snapshot.length, cards.length)
assert.ok(
  snapshot.every((item) => !('element' in item)),
  'snapshots must not retain DOM nodes for exit cloning',
)

calls.length = 0
reducedMotion = true
playResultTransition(root)
assert.equal(calls.length, 0, 'respect reduced-motion preference')

reducedMotion = false
playResultTransition({ ...root, isConnected: false })
assert.equal(calls.length, 0, 'do not animate detached results')

playResultTransition({ ...root, querySelectorAll: () => [] })
assert.equal(calls.length, 1, 'animate an empty-result state once')

let completed = 0
reducedMotion = true
calls.length = 0
animateComment(makeTarget('comment'), () => completed++, true)
assert.equal(completed, 1, 'reduced motion still completes the removal lifecycle')
assert.equal(calls.length, 0)

reducedMotion = false
globalThis.getComputedStyle = () => ({
  paddingTop: '12px',
  paddingBottom: '12px',
  marginTop: '0px',
})
let cancel
const comment = {
  ...makeTarget('comment'),
  style: { overflow: 'visible' },
  getBoundingClientRect: () => ({ height: 80 }),
  animate: () => ({
    finished: new Promise((_resolve, reject) => {
      cancel = reject
    }),
  }),
}
animateComment(comment, () => completed++, true, true)
assert.equal(completed, 1, 'do not remove the comment before the animation settles')
cancel(Error('navigation interrupted animation'))
await Promise.resolve()
assert.equal(completed, 2, 'interruption must finish removal without leaving a stuck node')
assert.equal(comment.style.overflow, 'visible')

const titleRect = { left: 20, top: 100, width: 200, height: 24, bottom: 124 }
let titleReads = 0
const title = {
  getBoundingClientRect: () => {
    titleReads++
    return titleRect
  },
}
const click = { button: 0, currentTarget: title }
reducedMotion = true
captureArticleOrigin(click, 19, '/?game=1&sort=views')
assert.equal(
  articleReturnLocation('19'),
  '/?game=1&sort=views',
  'reduced motion must preserve the source location',
)
captureArticleOrigin({ ...click, ctrlKey: true }, 20, '/')
assert.equal(
  articleReturnLocation('19'),
  '/?game=1&sort=views',
  'new-tab clicks must not overwrite the current-tab origin',
)
assert.equal(articleReturnLocation('20'), null)
assert.equal(titleReads, 0, 'recording return navigation needs no layout measurement')
const realNow = Date.now
try {
  Date.now = () => realNow() + 31 * 60 * 1000
  assert.equal(articleReturnLocation('19'), null, 'stale article origins expire')
} finally {
  Date.now = realNow
}

const source = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const appSource = source('../src/App.vue')
assert.doesNotMatch(
  appSource,
  /mode="out-in"|routeTransition/,
  'page swaps must not wait for an exit animation',
)
assert.match(
  appSource,
  /:key="viewRoute\.path"\s+class="route-stage"/,
  'a new page remounts its accent; query-only filtering does not',
)

// CSS contract checks, not a substitute for browser rendering verification.
function cssBlock(css, marker) {
  const start = css.indexOf(marker)
  assert.notEqual(start, -1, `Missing CSS rule: ${marker}`)
  const open = css.indexOf('{', start + marker.length)
  let depth = 1
  let end = open + 1
  while (end < css.length && depth > 0) {
    if (css[end] === '{') {
      depth++
    } else if (css[end] === '}') {
      depth--
    }
    end++
  }
  assert.equal(depth, 0, `Unclosed CSS rule: ${marker}`)
  return css.slice(open + 1, end - 1)
}
const motionCss = source('../src/assets/motion.css')
const optInMotion = cssBlock(motionCss, '@media (prefers-reduced-motion: no-preference)')
const accent = cssBlock(optInMotion, '.route-stage::before')
assert.match(
  accent,
  /animation:\s*route-accent\s+320ms\s+var\(--motion-ease\)\s+both/,
  'restore the short gold sweep independently of the page fade',
)
assert.match(accent, /pointer-events:\s*none/, 'the decorative line must never intercept clicks')
assert.match(accent, /position:\s*absolute/, 'the accent must not shift page layout')
assert.match(accent, /height:\s*2px/, 'keep the gold accent small')
assert.match(accent, /width:\s*min\(180px,\s*45%\)/, 'bound the gold accent on small screens')
assert.match(
  accent,
  /background:\s*linear-gradient\(90deg,\s*transparent,\s*var\(--amber\),\s*transparent\)/,
  'use the active theme gold, not a hard-coded light color',
)
assert.match(accent, /opacity:\s*0/, 'the line is invisible outside its animation')
const accentFrames = cssBlock(optInMotion, '@keyframes route-accent')
assert.deepEqual(
  [...new Set([...accentFrames.matchAll(/([a-z-]+)\s*:/g)].map((match) => match[1]))].sort(),
  ['opacity', 'transform'],
  'the sweep must animate only opacity and transform, not layout or expensive effects',
)
assert.match(accentFrames, /to\s*{\s*opacity:\s*0/, 'the line must disappear at the end')
assert.equal(
  motionCss.match(/\.route-stage::before\s*{/g)?.length,
  1,
  'the accent must only exist in the no-preference media query',
)
assert.doesNotMatch(
  cssBlock(motionCss, '.route-stage'),
  /transform\s*:/,
  'do not re-anchor fixed dialogs or bottom bars',
)
assert.doesNotMatch(
  source('../src/utils/articleMotion.ts'),
  /clone|animate\(|getBoundingClientRect/,
  'navigation must not stage a title flight',
)
assert.doesNotMatch(
  source('../src/views/Home.vue'),
  /animation:\s*journal-/,
  'decorative masthead motion must not replay on every return',
)
assert.doesNotMatch(
  source('../src/components/PostCard.vue'),
  /box-shadow\s+\d+ms|transform 600ms/,
  'hover must not animate large shadows or use a slow cover transition',
)

console.log(
  'PASS: bounded/batched motion, independent gold route accent, reduced-motion CSS, navigation origins and interrupted comment cleanup',
)

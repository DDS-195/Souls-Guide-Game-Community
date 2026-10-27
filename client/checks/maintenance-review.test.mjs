/* global console, URL */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import ts from 'typescript'
import prettier from 'prettier'
import { parse, compileTemplate } from '@vue/compiler-sfc'
import { templateElements } from './helpers/source.mjs'
import { draftAssetUrls } from '../src/utils/draftAssets.ts'

const source = readFileSync(new URL('../src/utils/scrollLock.ts', import.meta.url), 'utf8').replace(/^export /gm, '')
const root = { style: { overflow: 'clip' } }
const context = { document: { documentElement: root } }
vm.runInNewContext(
  ts.transpileModule(source + '\nglobalThis.lock=acquireScrollLock;', {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText,
  context,
)
const parent = context.lock()
const child = context.lock()
assert.equal(root.style.overflow, 'hidden')
child()
child()
assert.equal(root.style.overflow, 'hidden', 'releasing a nested modal twice must not unlock the parent')
parent()
assert.equal(root.style.overflow, 'clip', 'last modal restores the original overflow')
const again = context.lock()
again()
assert.equal(root.style.overflow, 'clip')
const modal = readFileSync(new URL('../src/components/AppModal.vue', import.meta.url), 'utf8')
assert.match(modal, /max-height: calc\(100dvh - 40px\)/)
assert.match(modal, /overflow-y: auto/)
assert.match(modal, /onUnmounted\(\(\) => \{\s*releaseScroll\?\.\(\)/)
assert.deepEqual(
  draftAssetUrls(
    '<IMG src="/uploads/images/a.webp"><img src="https://outside.test/a.png"><img src="/uploads/images/../private">',
    '/uploads/images/a.webp',
    '/uploads/videos/b.mp4',
  ),
  ['/uploads/images/a.webp', '/uploads/videos/b.mp4'],
)
console.log('PASS: nested modal scroll locks, bounded dialog height and local draft asset extraction')

// 仅在内存里调用项目原有格式器，防止多语句事件丢失分号后破坏下一次构建。
const pageSource = (file) => readFileSync(new URL(file, import.meta.url), 'utf8')
const eventPages = ['../src/views/admin/UserManage.vue', '../src/views/PostDetail.vue']
const formattingResults = []
for (const file of eventPages) {
  const filename = fileURLToPath(new URL(file, import.meta.url))
  const options = await prettier.resolveConfig(filename)
  const formatted = await prettier.format(pageSource(file), { ...options, parser: 'vue' })
  const { descriptor, errors } = parse(formatted, { filename })
  assert.deepEqual(errors, [])
  const compiled = compileTemplate({
    source: descriptor.template.content,
    filename,
    id: 'maintenance-events',
    compilerOptions: { expressionPlugins: ['typescript'] },
  })
  formattingResults.push({ file, errors: compiled.errors.map((error) => error.message || error) })
}
assert.deepEqual(
  formattingResults,
  eventPages.map((file) => ({ file, errors: [] })),
  '原有格式命令处理页面后，事件表达式必须仍能正常编译',
)

// 执行真实处理函数，确认从模板抽出函数没有改变状态重置或调用顺序。
function eventHandler(file, name, context) {
  const script = parse(pageSource(file)).descriptor.scriptSetup.content
  const tree = ts.createSourceFile('events.ts', script, ts.ScriptTarget.Latest, true)
  const handler = tree.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === name)
  assert.ok(handler, `缺少事件处理函数 ${name}`)
  const code = ts.transpileModule(handler.getText(tree), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText
  return vm.runInNewContext(code + `\n${name};`, context)
}
const selected = { id: 17, username: 'player', status: 1 }
const banState = {
  banTarget: { value: null },
  reason: { value: '旧原因' },
  formError: { value: '旧错误' },
}
eventHandler(eventPages[0], 'openBan', banState)(selected)
assert.equal(banState.banTarget.value.id, selected.id)
assert.notEqual(banState.banTarget.value, selected, '弹窗保留用户快照，不直接引用列表对象')
assert.equal(banState.reason.value, '')
assert.equal(banState.formError.value, '')
const deleteCalls = []
const deleteState = {
  moreId: { value: selected.id },
  openDel: (user) => deleteCalls.push({ user, menu: deleteState.moreId.value }),
}
eventHandler(eventPages[0], 'openDelete', deleteState)(selected)
assert.equal(deleteCalls[0].user, selected)
assert.equal(deleteCalls[0].menu, selected.id)
assert.equal(deleteState.moreId.value, null)
const overlays = { menuOpen: { value: true }, reporting: { value: true } }
eventHandler(eventPages[1], 'closeArticleOverlays', overlays)()
assert.equal(overlays.menuOpen.value, false)
assert.equal(overlays.reporting.value, false)
for (const expression of ['openBan(u)', 'openDelete(u)']) {
  assert.ok(
    templateElements(pageSource(eventPages[0]), 'button').some((node) =>
      node.props.some((prop) => prop.type === 7 && prop.name === 'on' && prop.exp?.content === expression),
    ),
    `用户操作按钮必须绑定 ${expression}`,
  )
}
assert.ok(
  templateElements(pageSource(eventPages[1]), 'div').some((node) =>
    node.props.some((prop) => prop.type === 7 && prop.name === 'on' && prop.exp?.content === 'closeArticleOverlays'),
  ),
)
console.log('PASS: existing formatter preserves event compilation; named handlers retain behavior')

import assert from 'node:assert/strict'
import ts from 'typescript'
import { parse } from '@vue/compiler-sfc'
import { baseParse } from '@vue/compiler-dom'

// 测试执行实际业务脚本，但由 fixture 注入依赖；按语法节点删除导入，兼容多行 import。
export function fixtureScript(source) {
  let script = source
  if (source.includes('<script')) {
    const { descriptor, errors } = parse(source)
    assert.equal(errors.length, 0, '组件源码必须能够正常解析')
    script = descriptor.scriptSetup?.content || descriptor.script?.content || ''
  }
  const tree = ts.createSourceFile('fixture.ts', script, ts.ScriptTarget.Latest, true)
  const edits = []
  for (const statement of tree.statements) {
    if (ts.isImportDeclaration(statement) || ts.isExportAssignment(statement)) {
      edits.push({ start: statement.getStart(tree), end: statement.end })
      continue
    }
    for (const modifier of statement.modifiers || []) {
      if (
        modifier.kind === ts.SyntaxKind.ExportKeyword ||
        modifier.kind === ts.SyntaxKind.DefaultKeyword
      ) {
        edits.push({ start: modifier.getStart(tree), end: modifier.end })
      }
    }
  }
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    script = script.slice(0, edit.start) + script.slice(edit.end)
  }
  return script
}

// 验证组件和指令的关系，不让模板属性的换行或排序影响业务断言。
export function templateElements(source, tag) {
  const { descriptor, errors } = parse(source)
  assert.equal(errors.length, 0, '组件模板必须能够正常解析')
  const root = baseParse(descriptor.template?.content || '')
  const matches = []
  function visit(node) {
    if (node.type === 1 && node.tag === tag) {
      matches.push(node)
    }
    for (const child of node.children || []) {
      visit(child)
    }
  }
  visit(root)
  return matches
}

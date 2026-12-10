const sanitizeHtml = require('sanitize-html')

// 与前端 TinyMCE 插件（advlist/lists/link/image/table/code）及 PostBody 渲染契约对齐的富文本白名单。
// 后端落库前统一消毒，避免未来新消费端或管理端视图漏消毒引发存储型 XSS。
const ALLOWED_TAGS = [
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'br',
  'hr',
  'blockquote',
  'pre',
  'code',
  'ul',
  'ol',
  'li',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'del',
  'ins',
  'sub',
  'sup',
  'mark',
  'span',
  'div',
  'a',
  'img',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'caption',
  'colgroup',
  'col',
  'figure',
  'figcaption',
  'details',
  'summary',
]

const SANITIZE_OPTIONS = {
  allowedTags: ALLOWED_TAGS,
  allowedAttributes: {
    a: ['href', 'name', 'target', 'rel', 'title'],
    img: ['src', 'alt', 'title', 'width', 'height', 'loading', 'decoding'],
    h1: ['id'],
    h2: ['id'],
    h3: ['id'],
    h4: ['id'],
    h5: ['id'],
    h6: ['id'],
    td: ['colspan', 'rowspan', 'scope'],
    th: ['colspan', 'rowspan', 'scope'],
    col: ['span'],
    colgroup: ['span'],
    ol: ['start', 'type'],
    li: ['value'],
    code: ['class'],
    pre: ['class'],
  },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowedSchemesByTag: {
    img: ['http', 'https'],
  },
  allowProtocolRelative: false,
  disallowedTagsMode: 'discard',
  transformTags: {
    a: (tagName, attribs) => {
      const next = { ...attribs }
      if (next.target === '_blank') {
        const rel = new Set(String(next.rel || '').split(/\s+/).filter(Boolean))
        rel.add('noopener')
        rel.add('noreferrer')
        next.rel = [...rel].join(' ')
      }
      return { tagName, attribs: next }
    },
  },
}

function sanitizePostContent(html) {
  if (typeof html !== 'string') {
    return ''
  }
  // 保持 HTML5 空元素写法（与 TinyMCE 输出一致），避免把 <img ...> 改写为 <img ... />
  return sanitizeHtml(html, SANITIZE_OPTIONS).replace(/<(img|br|hr|col)(\b[^>]*?)\s*\/>/g, '<$1$2>')
}

module.exports = { sanitizePostContent, ALLOWED_TAGS, SANITIZE_OPTIONS }

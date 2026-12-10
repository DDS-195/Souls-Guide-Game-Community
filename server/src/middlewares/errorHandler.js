const path = require('path')
const { createLogWriter } = require('../utils/logWriter')
const { safePath, redact } = require('../utils/logRedaction')

// D23 日志体系（10.8）：5xx 系统异常落盘（时间戳 + 请求行 + 完整堆栈）；4xx 业务拒绝不落盘（正常流程）
const errorWriter = createLogWriter(path.join(__dirname, '..', '..', 'logs', 'error'), 'error')

function errorHandler(err, req, res, next) {
  if (res.headersSent) {
    return next(err)
  }
  if (
    err &&
    (err.code === 'ECONNABORTED' ||
      err.code === 'ECONNRESET' ||
      err.code === 'EPIPE' ||
      err.type === 'request.aborted')
  ) {
    return
  }

  const message = typeof err?.message === 'string' ? err.message : ''
  console.error('Server Error:', redact(message || String(err)))

  if (message.includes('只允许上传')) {
    return res.status(400).json({ code: 400, message, data: null })
  }
  if (err && err.code === 'LIMIT_FILE_SIZE') {
    return res.status(400).json({ code: 400, message: '文件大小不能超过 5MB', data: null })
  }
  // 2026-08-13 修复（P1-4）：body 超限 / JSON 语法错误 / multer 其他限制类错误按 400 返回，不再兜成 500
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ code: 413, message: '请求体过大', data: null })
  }
  if (err && (err.type === 'entity.parse.failed' || (err instanceof SyntaxError && err.status === 400))) {
    return res.status(400).json({ code: 400, message: '请求体 JSON 格式错误', data: null })
  }
  if (err && typeof err.code === 'string' && err.code.startsWith('LIMIT_')) {
    return res.status(400).json({ code: 400, message: message || '上传内容不合法', data: null })
  }

  if (err && err.statusCode && err.statusCode < 500) {
    return res
      .status(err.statusCode)
      .json({ code: err.code || err.statusCode, message, data: null })
  }

  // 5xx：写错误日志（含堆栈 + 请求上下文），再响应。
  const line = `[${new Date().toISOString()}] [${req.id || '-'}] ${req.method} ${safePath(req.originalUrl)}\n${redact(err?.stack || message || String(err))}\n`
  errorWriter.write(line)

  // 容量保护和停机中的任务允许稍后重试；不把内部路径或原始错误返回给客户端。
  if (err && err.statusCode === 503) {
    return res.status(503).set('Retry-After', '10').json({
      code: 503,
      message: '服务暂时不可用，请稍后重试',
      data: null,
    })
  }

  res.status(500).json({
    code: 500,
    message: process.env.NODE_ENV === 'production' ? '服务器内部错误' : message || '服务器内部错误',
    data: null,
  })
}

module.exports = errorHandler

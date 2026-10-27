// 2026-08-13（P2-7）：简易内存限流（零依赖，R2 合规）——防登录/注册暴力破解。
// 固定窗口：key → { count, resetAt }；默认按 IP，也支持认证后的账号/目标维度。
// 边界说明：单实例内存态，重启即清零；生产多实例部署需换共享存储（redis 等）——当前 Docker 单容器够用。
// 响应必须手写（本中间件在 response.js 输出链之外），格式与 4.0 信封一致。
/**
 * @param {{ windowMs?: number, max?: number, message?: string, keyGenerator?: (req: object) => string, maxKeys?: number }} opts
 * windowMs：窗口时长（默认 60s）；max：窗口内最大次数（默认 20）；message：超限提示
 */
function rateLimit({
  windowMs = 60 * 1000,
  max = 20,
  message = '操作过于频繁，请稍后再试',
  keyGenerator,
  maxKeys = 10000,
} = {}) {
  // 每个 limiter 独立计数，避免登录和阅读上报等不同业务互相消耗额度。
  const hits = new Map()
  setInterval(
    () => {
      const now = Date.now()
      for (const [key, value] of hits) {
        if (value.resetAt <= now) {
          hits.delete(key)
        }
      }
    },
    Math.min(windowMs, 60 * 1000),
  ).unref()
  return (req, res, next) => {
    const ip = keyGenerator ? keyGenerator(req) : req.ip || req.socket?.remoteAddress || 'unknown'
    const now = Date.now()
    const hit = hits.get(ip)
    if (!hit || hit.resetAt <= now) {
      if (!hit && hits.size >= maxKeys) {
        for (const [key, value] of hits) {
          if (value.resetAt <= now) {
            hits.delete(key)
          }
        }
        if (hits.size >= maxKeys) {
          res.set('Retry-After', String(Math.ceil(windowMs / 1000)))
          return res.status(429).json({ code: 429, message, data: null })
        }
      }
      hits.set(ip, { count: 1, resetAt: now + windowMs })
      return next()
    }
    hit.count += 1
    if (hit.count > max) {
      res.set('Retry-After', String(Math.max(1, Math.ceil((hit.resetAt - now) / 1000))))
      return res.status(429).json({ code: 429, message, data: null })
    }
    next()
  }
}

module.exports = rateLimit

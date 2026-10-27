const rateLimit = require('../utils/rateLimit')

// 单实例内存限流；账号总额度防换目标刷写，目标额度防反复切换同一关系。
const policies = { reaction: [120, 30], follow: [60, 15], comment: [60, 30], report: [10, 3] }
module.exports = function interactionLimit(action) {
  const [accountMax, targetMax] = policies[action]
  return [
    rateLimit({ max: accountMax, keyGenerator: (req) => String(req.user.id) }),
    rateLimit({
      max: targetMax,
      keyGenerator: (req) =>
        `${req.user.id}:${req.params.commentId ? `comment:${req.params.commentId}` : req.params.postId ? `post:${req.params.postId}` : req.params.id ? `${action}:${req.params.id}` : `${req.body?.target_type}:${req.body?.target_id}`}`,
    }),
  ]
}

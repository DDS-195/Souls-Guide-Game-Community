const express = require('express')
const router = express.Router()
const auth = require('../middlewares/auth')
const authorize = require('../middlewares/authorize')
const ah = require('../utils/asyncHandler')
const creatorController = require('../controllers/creatorController')
const statsLimit = require('../utils/rateLimit')({
  windowMs: 60 * 1000,
  max: 30,
  keyGenerator: (req) => String(req.user.id),
  message: '统计查询过于频繁，请稍后再试',
})

// 创作者数据统计（★前端已声明 creatorApi.getStats，契约见设计文档 4.1「创作者统计」）
router.get('/stats', auth, authorize('creator', 'admin'), statsLimit, ah(creatorController.getStats))

module.exports = router

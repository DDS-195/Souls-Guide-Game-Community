const express = require('express')
const router = express.Router()
const auth = require('../middlewares/auth')
const ah = require('../utils/asyncHandler')
const ctrl = require('../controllers/interactController')
const limit = require('../middlewares/interactionLimit')
const reactions = limit('reaction')
const follows = limit('follow')
const comments = limit('comment')
const reports = limit('report')
for (const name of ['id', 'postId', 'commentId']) {
  router.param(name, (req, res, next, value) => {
    if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
      return require('../utils/response').error(res, '编号无效', 400, 400)
    }
    next()
  })
}

router.post('/posts/:id/like', auth, reactions, ah(ctrl.like))
router.post('/posts/:id/favorite', auth, reactions, ah(ctrl.favorite))
router.post('/follows/:id', auth, follows, ah(ctrl.follow))
router.get('/posts/:postId/comments', ah(ctrl.getComments))
router.post('/posts/:postId/comments', auth, comments, ah(ctrl.addComment))
router.post('/comments/:commentId/reply', auth, comments, ah(ctrl.replyComment))
router.delete('/comments/:commentId', auth, ah(ctrl.deleteComment))
router.get('/favorites', auth, ah(ctrl.getFavorites))
router.get('/following-feed', auth, ah(ctrl.getFollowingFeed))
router.get('/notifications', auth, ah(ctrl.getNotifications))
router.get(
  '/notifications/summary',
  auth,
  ah(async (req, res) =>
    require('../utils/response').success(
      res,
      await require('../services/notificationService').summary(req.user.id),
    ),
  ),
)
router.get(
  '/notifications/:id/target',
  auth,
  ah(async (req, res) =>
    require('../utils/response').success(
      res,
      await require('../services/notificationService').target(req.user.id, req.params.id),
    ),
  ),
)
router.put('/notifications/read-all', auth, ah(ctrl.markRead))
router.put('/notifications/:id/read', auth, ah(ctrl.markRead))
router.get('/users/:id/followers', ah(ctrl.getFollowers))
router.post('/reports', auth, reports, ah(ctrl.report)) // body {target_type, target_id, reason}
router.get('/users/:id/following', ah(ctrl.getFollowing))

module.exports = router

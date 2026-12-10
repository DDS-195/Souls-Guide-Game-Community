<script setup lang="ts">
import { ref, reactive, provide, watch, onMounted, onUnmounted, nextTick } from 'vue'
import { commentStateKey, type CommentState } from '../composables/commentState'
import { useRoute, useRouter } from 'vue-router'
import { useUserStore } from '../stores/user'
import { postApi, interactApi } from '../api'
import PostBody from '../components/PostBody.vue'
import CommentItem from '../components/CommentItem.vue'
import { toast } from '../utils/toast'
import { errorMessage, errorStatus } from '../utils/errors'
import { getAnalyticsVisitorId } from '../utils/analytics'
import { historyKey } from '../utils/history'
import { copyText } from '../utils/clipboard'
import { animateComment, playFeedback } from '../utils/motion'
import type { Comment, HistorySnapshot, Post } from '../types/api'
import AppPagination from '../components/AppPagination.vue'
import { usePagination } from '../composables/usePagination'
import MotionCount from '../components/MotionCount.vue'
import FollowLabel from '../components/FollowLabel.vue'

const route = useRoute()
const router = useRouter()
const userStore = useUserStore()
const commentStates = reactive(new Map<number, CommentState>())
provide(commentStateKey, commentStates)
let statePostId = ''
const post = ref<Post | null>(null)
const loadError = ref('')
const liked = ref(false)
const favorited = ref(false)
const likeIcon = ref<SVGElement | null>(null)
const favoriteIcon = ref<SVGElement | null>(null)
const comments = ref<Comment[]>([])
const animateComments = ref(false)
let commentMotionTimer: number | undefined
const commentText = ref('')
const followed = ref(false)
const avatarFailed = ref(false)
let viewTimer: number | null = null
const {
  page: commentPage,
  total: commentTotal,
  pageCount: commentPageCount,
  pageSize: commentPageSize,
  reset: resetComments,
  go: goCommentPage,
} = usePagination(20)

let detailSequence = 0
let commentsSequence = 0
const commentsLoading = ref(false)
const commentsError = ref('')
const busy = ref<Record<string, boolean>>({})
const statusReady = ref(false)
const statusLoading = ref(false)
const statusError = ref(false)
let viewReported = false
function scheduleView() {
  if (viewTimer !== null) {
    window.clearTimeout(viewTimer)
  }
  viewTimer = null
  if (!post.value || viewReported || document.visibilityState !== 'visible') {
    return
  }
  const id = post.value.id
  const seq = detailSequence
  viewTimer = window.setTimeout(async () => {
    if (seq !== detailSequence || document.visibilityState !== 'visible') {
      return
    }
    viewReported = true
    try {
      const result = await postApi.recordView(id, getAnalyticsVisitorId())
      if (seq === detailSequence && post.value?.id === id) {
        post.value.view_count = result.data.view_count
      }
    } catch {
      /* 统计失败不影响阅读，也不自动重复提交。 */
    }
  }, 1500)
}
function login() {
  return router.push({ path: '/login', query: { redirect: route.fullPath } })
}
async function loadStatus(id: number, seq: number) {
  if (statusLoading.value) {
    return
  }
  statusLoading.value = true
  statusError.value = false
  try {
    if (!userStore.token) {
      statusReady.value = true
      return
    }
    const res = await postApi.getStatus(id)
    if (seq !== detailSequence) {
      return
    }
    liked.value = res.data.liked
    favorited.value = res.data.favorited
    followed.value = res.data.is_followed
    statusReady.value = true
  } catch {
    if (seq === detailSequence) {
      statusError.value = true
    }
  } finally {
    if (seq === detailSequence) {
      statusLoading.value = false
    }
  }
}
async function loadDetail() {
  animateComments.value = false
  if (statePostId !== String(route.params.id)) {
    commentStates.clear()
    statePostId = String(route.params.id)
  }
  const seq = ++detailSequence
  viewReported = false
  ++commentsSequence
  if (viewTimer !== null) {
    window.clearTimeout(viewTimer)
  }
  post.value = null
  loadError.value = ''
  comments.value = []
  commentText.value = ''
  commentTotal.value = 0
  commentPage.value = 1
  liked.value = favorited.value = followed.value = false
  avatarFailed.value = false
  statusReady.value = false
  statusLoading.value = false
  statusError.value = false
  const rawId = String(route.params.id || '')
  const id = /^[1-9]\d*$/.test(rawId) ? Number(rawId) : NaN
  if (!Number.isSafeInteger(id) || id < 1) {
    loadError.value = '文章不存在或已被删除'
    return
  }
  const targetPage = Number(route.query.comment_page)
  if (Number.isSafeInteger(targetPage) && targetPage > 0) {
    commentPage.value = targetPage
  }
  try {
    const postRes = await postApi.getDetail(id)
    if (seq !== detailSequence) {
      return
    }
    post.value = postRes.data
    void loadStatus(id, seq)
    void loadComments(Number(route.query.comment_id)).then(async () => {
      if (seq !== detailSequence) {
        return
      }
      const targetComment = Number(route.query.comment_id)
      if (Number.isSafeInteger(targetComment) && targetComment > 0) {
        await nextTick()
        const element = document.getElementById('comment-' + targetComment)
        if (element) {
          element.scrollIntoView({ block: 'center' })
          element.focus({ preventScroll: true })
        } else if (!commentsError.value) {
          toast('评论位置已变化或暂不可定位，请在评论区查看', 'info')
        }
      }
    })
    // 内容成功渲染并停留后再上报有效阅读；详情 GET 本身不再产生统计副作用。
    await nextTick()
    if (seq !== detailSequence) {
      return
    }
    scheduleView()
  } catch (error: unknown) {
    // 文章不存在（404）/网络错误：显示错误态而非永久白屏（原实现无 catch）
    if (seq !== detailSequence) {
      return
    }
    loadError.value =
      errorStatus(error) === 404 ? '文章不存在或已被删除' : '加载失败，请检查网络后重试'
    return
  }
}
function recordHistory() {
  const d = post.value
  if (!d || (userStore.token && !userStore.userInfo?.id)) {
    return
  }
  const id = d.id
  const historyAccount = userStore.userInfo?.id
  // 登录资料尚未恢复时不写游客历史，恢复后由 watcher 补记。
  try {
    const raw = localStorage.getItem(historyKey(historyAccount))
    const history = (raw ? JSON.parse(raw) : []) as HistorySnapshot[]
    const filtered = history.filter((item) => item.id !== id)
    // 历史卡片化（2026-08-09 用户批准方案）：存卡片字段快照（不含 content），供历史页渲染兜底；
    // 头像/封面等实时数据由历史页用 GET /posts?ids= 批量补齐（发布者换头像后仍显示当前头像）
    filtered.unshift({
      id,
      title: d.title,
      time: new Date().toLocaleString(),
      cover: d.cover,
      game_id: d.game_id,
      game_name: d.game_name,
      category: d.category,
      tags: d.tags || [],
      view_count: d.view_count,
      like_count: d.like_count,
      comment_count: d.comment_count,
      username: d.username || '匿名',
      user_id: d.user_id,
      avatar: d.avatar || null,
    })
    localStorage.setItem(historyKey(historyAccount), JSON.stringify(filtered.slice(0, 50)))
  } catch {
    /* 历史写入失败不影响详情展示 */
  }
}
watch(() => [post.value?.id, userStore.userInfo?.id, userStore.token], recordHistory)
watch(() => [route.params.id, route.query.comment_page, route.query.comment_id], loadDetail, {
  immediate: true,
})

async function loadComments(focus?: number) {
  if (!post.value) {
    return
  }
  const seq = ++commentsSequence
  const id = post.value.id
  commentsLoading.value = true
  commentsError.value = ''
  try {
    const r = await postApi.getComments(id, {
      page: commentPage.value,
      pageSize: commentPageSize,
      focus_id: focus && Number.isSafeInteger(focus) && focus > 0 ? focus : undefined,
    })
    if (seq !== commentsSequence || post.value?.id !== id) {
      return
    }
    commentTotal.value = r.data.total
    commentPage.value = r.data.page
    if (commentPage.value > commentPageCount.value) {
      commentPage.value = commentPageCount.value
      await loadComments()
      return
    }
    comments.value = r.data.list
  } catch (e) {
    if (seq === commentsSequence) {
      commentsError.value = errorMessage(e, '评论加载失败，请重试')
    }
  } finally {
    if (seq === commentsSequence) {
      commentsLoading.value = false
    }
  }
}
async function runAction(key: string, action: (id: number) => Promise<void>) {
  if (!userStore.token) {
    await login()
    return
  }
  if (!post.value || busy.value[key]) {
    return
  }
  busy.value[key] = true
  try {
    await action(post.value.id)
  } catch (e) {
    toast(errorMessage(e, '操作失败，请重试'), 'error')
  } finally {
    busy.value[key] = false
  }
}
async function refreshCommentsWithMotion(focus?: number) {
  animateComments.value = true
  window.clearTimeout(commentMotionTimer)
  try {
    await loadComments(focus)
  } finally {
    await nextTick()
    commentMotionTimer = window.setTimeout(() => {
      animateComments.value = false
    }, 350)
  }
}
async function replyToComment(commentId: number, content: string, done: (ok: boolean) => void) {
  let success = false
  await runAction('reply-' + commentId, async (id) => {
    const result = await postApi.replyComment(commentId, content)
    success = true
    done(true)
    if (post.value?.id !== id) {
      return
    }
    post.value.comment_count += 1
    await refreshCommentsWithMotion(result.data.id)
    if (post.value?.id === id) {
      toast('回复已发送', 'success')
    }
  })
  if (!success) {
    done(false)
  }
}

async function toggleLike() {
  await runAction('like', async (id) => {
    const res = await postApi.like(id)
    if (post.value?.id !== id) {
      return
    }
    liked.value = res.data.liked
    post.value.like_count = res.data.like_count
    if (res.data.liked) {
      playFeedback(likeIcon.value, 'confirm')
    }
  })
}
async function toggleFav() {
  await runAction('favorite', async (id) => {
    const res = await postApi.favorite(id)
    if (post.value?.id !== id) {
      return
    }
    favorited.value = res.data.favorited
    post.value.favorite_count = res.data.favorite_count
    if (res.data.favorited) {
      playFeedback(favoriteIcon.value, 'confirm')
    }
  })
}
async function toggleFollow() {
  await runAction('follow', async (id) => {
    const res = await interactApi.follow(post.value!.user_id)
    if (post.value?.id === id) {
      followed.value = res.data.following
    }
  })
}
async function submitComment() {
  if (!userStore.token) {
    await login()
    return
  }
  const content = commentText.value.trim()
  if (!content) {
    return
  }
  await runAction('comment', async (id) => {
    const result = await postApi.addComment(id, { content })
    if (post.value?.id !== id) {
      return
    }
    if (commentText.value.trim() === content) {
      commentText.value = ''
    }
    post.value.comment_count += 1
    resetComments()
    await refreshCommentsWithMotion(result.data.id)
  })
}
function focusComments() {
  document.querySelector<HTMLInputElement>('.comment-input-wrap input')?.focus()
  document.querySelector('.comments-section')?.scrollIntoView({ block: 'start' })
}
function changeCommentPage(n: number) {
  if (goCommentPage(n)) {
    void loadComments()
  }
}
async function deleteComment(commentId: number) {
  if (!window.confirm('确认删除这条评论及其回复吗？')) {
    return
  }
  await runAction('delete-' + commentId, async (id) => {
    const result = await postApi.deleteComment(commentId)
    if (post.value?.id !== id) {
      return
    }
    post.value.comment_count = result.data.comment_count
    commentStates.delete(commentId)
    await refreshCommentsWithMotion()
    toast('评论已删除', 'success')
  })
}
/* —— 正文右上角「...」菜单：举报（2026-08-08 新增，契约 POST /api/reports） —— */
const menuOpen = ref(false)
const reporting = ref(false)
const reportType = ref('')
const reportReason = ref('')
const reportTypes = ['广告营销', '色情低俗', '谩骂攻击', '虚假信息', '侵权盗用', '其他']
const menuRef = ref<HTMLElement | null>(null)

function closeArticleOverlays() {
  menuOpen.value = false
  reporting.value = false
}

// 点击菜单外部任意处关闭（菜单内部点击已被 @click.stop 截停，不会走到这里）
function onDocClick(e: MouseEvent) {
  if (menuRef.value && !menuRef.value.contains(e.target as Node)) {
    menuOpen.value = false
    reporting.value = false
  }
}
onMounted(() => {
  document.addEventListener('click', onDocClick)
  document.addEventListener('visibilitychange', scheduleView)
})
onUnmounted(() => {
  window.clearTimeout(commentMotionTimer)
  ++detailSequence
  ++commentsSequence
  document.removeEventListener('click', onDocClick)
  document.removeEventListener('visibilitychange', scheduleView)
  if (viewTimer !== null) {
    window.clearTimeout(viewTimer)
  }
})

function toggleMenu() {
  menuOpen.value = !menuOpen.value
}

function openReport() {
  reporting.value = true
}

// 分享：复制当前文章页链接（2026-08-08 新增，纯前端功能）
// 链接 = 地址栏当前完整 URL（协议+域名/IP+端口+部署子路径+路由），与浏览器地址栏 100% 一致；
// 项目部署上线后自动跟随公网环境，不写死任何固定地址
async function sharePost() {
  const url = window.location.href
  try {
    await copyText(url)
    toast('链接已复制，快去分享吧', 'success')
  } catch {
    toast('复制失败，请手动复制地址栏链接', 'error')
  } finally {
    menuOpen.value = false
  }
}

async function submitReport() {
  if (!reportType.value) {
    return toast('请选择举报类型', 'error')
  }
  if (!reportReason.value.trim()) {
    return toast('请填写举报原因', 'error')
  }
  if (!userStore.token) {
    return router.push({ path: '/login', query: { redirect: route.fullPath } })
  }
  if (!post.value) {
    return
  }
  await runAction('report', async (id) => {
    // 类型以 [类型] 前缀合入 reason 提交（reports 表冻结，不加列，R4）
    await interactApi.report({
      target_type: 'post',
      target_id: id,
      reason: `[${reportType.value}] ${reportReason.value.trim()}`,
    })
    toast('举报已提交，感谢你的反馈', 'success')
    if (post.value?.id !== id) {
      return
    }
    reportType.value = ''
    reportReason.value = ''
    reporting.value = false
    menuOpen.value = false
  })
}
</script>

<template>
  <div v-if="post" class="detail-page">
    <!-- 正文区 -->
    <div class="content-wrapper">
      <article class="article-column">
        <!-- 右上角「...」菜单：举报 -->
        <!-- @click.stop：菜单内部的点击不冒泡到 document，避免 onDocClick 误关（2026-08-08 修复） -->
        <div ref="menuRef" class="post-menu" @click.stop @keydown.esc.stop="closeArticleOverlays">
          <button
            type="button"
            class="more-btn"
            aria-label="更多文章操作"
            :aria-expanded="menuOpen"
            :class="{ active: menuOpen }"
            @click="toggleMenu"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
            >
              <circle
                cx="12"
                cy="5"
                r="1.2"
              />
              <circle
                cx="12"
                cy="12"
                r="1.2"
              />
              <circle
                cx="12"
                cy="19"
                r="1.2"
              />
            </svg>
          </button>
          <Transition name="anchored-menu">
            <div v-if="menuOpen" class="more-dropdown" :class="{ wide: reporting }">
              <template v-if="!reporting">
                <button type="button" class="more-item" @click="sharePost">分享链接</button>
                <button type="button" class="more-item" @click="openReport">举报文章</button>
              </template>
              <template v-else>
                <div id="article-report-label" class="report-panel-title">举报类型</div>
                <div class="report-types" role="radiogroup" aria-labelledby="article-report-label">
                  <label v-for="t in reportTypes" :key="t" class="report-type" :class="{ selected: reportType === t }">
                    <input
                      v-model="reportType"
                      type="radio"
                      name="article-report-type"
                      :value="t"
                      class="report-choice"
                    />
                    <span>{{ t }}</span>
                  </label>
                </div>
                <div class="report-panel-title">举报原因</div>
                <textarea
                  v-model="reportReason"
                  class="report-input"
                  rows="3"
                  maxlength="480"
                  placeholder="请描述具体原因（必填）"
                  @click.stop
                />
                <div class="more-actions">
                  <button
                    type="button"
                    class="more-action-btn primary"
                    :disabled="busy.report"
                    @click="submitReport"
                  >
                    {{ busy.report ? '提交中…' : '提交举报' }}
                  </button>
                  <button type="button" class="more-action-btn" @click="reporting = false">取消</button>
                </div>
              </template>
            </div>
          </Transition>
        </div>
        <p class="article-kind">
          {{ post.game_name || post.game_id }}
          <span v-if="post.category" class="article-category">{{ post.category }}</span>
        </p>
        <h1 data-article-title class="title">{{ post.title }}</h1>
        <!-- 作者信息区：头像 + 昵称（可点击进主页）+ 浏览/时间 + 关注按钮 -->
        <div class="author-bar">
          <router-link :to="`/user/${post.user_id}`" class="author-link">
            <div class="author-avatar">
              <img v-if="post.avatar && !avatarFailed" :src="post.avatar" alt="作者头像" @error="avatarFailed = true" />
              <span v-else>{{ (post.username || 'U').charAt(0) }}</span>
            </div>
            <span class="author-info">
              <span class="author-name">{{ post.nickname || post.username }}</span>
              <span class="article-meta">
                <time :datetime="post.published_at || post.created_at">{{
                  new Date(post.published_at || post.created_at || '').toLocaleDateString('zh-CN')
                }}</time>
                <span>{{ post.view_count }} 次浏览</span>
              </span>
            </span>
          </router-link>
          <button
            v-if="post.user_id !== userStore.userInfo?.id"
            class="follow-btn"
            :disabled="busy.follow || !statusReady"
            :class="{ followed }"
            :aria-pressed="followed"
            @click="toggleFollow"
          >
            <FollowLabel :followed="followed" />
          </button>
        </div>
        <PostBody :post="post" reading-tools />

        <p v-if="statusError" class="interaction-error">
          <button :disabled="statusLoading" @click="loadStatus(post.id, detailSequence)">
            互动状态加载失败，点击重试
          </button>
        </p>
        <div class="comments-section" :aria-busy="commentsLoading">
          <h2>评论</h2>
          <p v-if="commentsLoading">评论加载中…</p>
          <p v-if="commentsError">{{ commentsError }} <button @click="loadComments()">重试</button></p>
          <div v-if="!commentsLoading && !commentsError && !comments.length" class="comments-empty">暂无评论</div>
          <TransitionGroup
            tag="div"
            class="comment-list"
            :css="false"
            @enter="(el, done) => animateComment(el, done, animateComments)"
            @leave="(el, done) => animateComment(el, done, animateComments, true)"
          >
            <CommentItem
              v-for="c in comments"
              :key="c.id"
              :comment="c"
              :current-user-id="userStore.userInfo?.id"
              :is-admin="userStore.role === 'admin'"
              :animate-changes="animateComments"
              @reply="replyToComment"
              @delete="deleteComment"
            />
          </TransitionGroup>
          <AppPagination :page="commentPage" :page-count="commentPageCount" @change="changeCommentPage" />
        </div>
      </article>
    </div>

    <!-- 底部操作栏 -->
    <div class="article-actions">
      <div class="comment-input-wrap">
        <input
          v-model="commentText"
          maxlength="2000"
          aria-label="评论内容"
          :disabled="busy.comment"
          placeholder="写评论"
          @keyup.enter="submitComment"
        />
        <button class="send-btn" :disabled="busy.comment" @click="submitComment">发送</button>
      </div>
      <div class="actions">
        <button
          aria-label="点赞"
          :disabled="busy.like || !statusReady"
          :aria-pressed="liked"
          class="action-item"
          :class="{ active: liked }"
          @click="toggleLike"
        >
          <svg
            ref="likeIcon"
            class="interaction-icon heart-icon"
            :class="{ selected: liked }"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.7"
            aria-hidden="true"
          >
            <path
              d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z"
            />
          </svg>
          <MotionCount class="action-num" :value="post.like_count" />
        </button>
        <button
          aria-label="收藏"
          :disabled="busy.favorite || !statusReady"
          :aria-pressed="favorited"
          class="action-item"
          :class="{ active: favorited }"
          @click="toggleFav"
        >
          <svg
            ref="favoriteIcon"
            class="interaction-icon bookmark-icon"
            :class="{ selected: favorited }"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.7"
            aria-hidden="true"
          >
            <path d="M6 3h12v18l-6-4-6 4V3Z" />
          </svg>
          <MotionCount class="action-num" :value="post.favorite_count || 0" />
        </button>
        <button aria-label="查看评论" class="action-item" @click="focusComments">
          <svg
            class="interaction-icon"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.7"
            aria-hidden="true"
          >
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v10Z" />
          </svg>
          <MotionCount class="action-num" :value="post.comment_count" />
        </button>
      </div>
    </div>
  </div>

  <div v-else-if="loadError" class="detail-state">
    <p>{{ loadError }}</p>
    <div class="detail-state-actions">
      <button type="button" @click="loadDetail">重新加载</button>
      <RouterLink to="/">返回首页</RouterLink>
    </div>
  </div>
  <div v-else role="status" class="detail-state">文章加载中…</div>
</template>

<style scoped>
.detail-page {
  --article-width: 720px;
  --action-height: 60px;
  min-height: calc(100vh - var(--sub-topbar-height));
  background: var(--bg-deep);
}
.content-wrapper {
  padding: 24px 16px calc(var(--action-height) + 24px + env(safe-area-inset-bottom));
}
.article-column {
  position: relative;
  max-width: var(--article-width);
  margin: 0 auto;
}
.article-kind {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 8px;
  min-height: 24px;
  padding-right: 48px;
  color: var(--text-secondary);
  font-size: 0.8rem;
  overflow-wrap: anywhere;
}
.article-category {
  padding-left: 8px;
  border-left: 1px solid var(--border-subtle);
  color: var(--text-muted);
}
.title {
  font-family: var(--font-display);
  font-size: clamp(1.5rem, 2.6vw, 2.125rem);
  font-weight: 600;
  color: var(--text-primary);
  margin: 8px 0 20px;
  line-height: 1.4;
  overflow-wrap: anywhere;
  text-wrap: balance;
}

/* 正文右上角「...」菜单（举报） */
.post-menu {
  position: absolute;
  top: -8px;
  right: 0;
  z-index: 20;
}
.more-btn {
  width: 44px;
  height: 40px;
  color: var(--text-muted);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: color var(--transition-fast);
}
.more-btn:hover {
  color: var(--text-primary);
}
.more-btn.active {
  color: var(--amber);
}
.more-btn svg {
  width: 20px;
  height: 20px;
}
.more-dropdown {
  position: absolute;
  top: 44px;
  right: 0;
  min-width: 150px; /* 菜单态窄版（分享/举报两行）；举报面板态加 .wide 恢复 240px */
  background: var(--bg-card);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  padding: 8px;
  z-index: 30;
}
.more-dropdown.wide {
  min-width: 240px;
}
.more-item {
  display: block;
  width: 100%;
  text-align: left;
  border: 0;
  background: none;
  font-family: inherit;
  padding: 8px 12px;
  min-height: 40px;
  border-radius: var(--radius-sm);
  font-size: 0.82rem;
  color: var(--text-primary);
  cursor: pointer;
  transition: background-color var(--transition-fast);
}
.more-item:hover {
  background: var(--bg-hover);
}
.report-panel-title {
  font-size: 0.72rem;
  color: var(--text-muted);
  font-weight: 600;
  margin: 8px 4px 6px;
}
.report-types {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.report-type {
  padding: 8px 12px;
  border-radius: var(--radius-sm);
  font-size: 0.8rem;
  cursor: pointer;
  border: 1px solid var(--border-subtle);
  color: var(--text-secondary);
}
.report-choice {
  position: absolute;
  width: 1px;
  height: 1px;
  clip-path: inset(50%);
  overflow: hidden;
  white-space: nowrap;
}
.report-type:has(.report-choice:focus-visible) {
  outline: 2px solid var(--amber);
  outline-offset: 2px;
}
.report-type:hover {
  color: var(--text-primary);
  border-color: var(--text-muted);
}
.report-type.selected {
  background: var(--amber-glow);
  border-color: var(--amber);
  color: var(--amber);
}
.report-input {
  width: 100%;
  box-sizing: border-box;
  padding: 8px 10px;
  background: var(--bg-sidebar);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  color: var(--text-primary);
  font-size: 0.8rem;
  font-family: inherit;
  resize: vertical;
  outline: none;
}
.report-input:focus {
  border-color: var(--amber);
}
.more-actions {
  display: flex;
  gap: 8px;
  margin-top: 8px;
}
.more-action-btn {
  flex: 1;
  min-height: 36px;
  padding: 4px 8px;
  border-radius: var(--radius-sm);
  background: var(--bg-hover);
  border: 1px solid var(--border-subtle);
  color: var(--text-secondary);
  font-size: 0.78rem;
  cursor: pointer;
  font-family: inherit;
}
.more-action-btn:hover {
  color: var(--text-primary);
}
.more-action-btn.primary {
  background: var(--amber);
  border-color: var(--amber);
  color: var(--on-amber);
  font-weight: 600;
}
.more-action-btn.primary:hover {
  background: var(--amber-dim);
  color: var(--on-amber);
}
.author-bar {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 24px;
}
.author-link {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1;
  min-width: 0;
  text-decoration: none;
  transition: opacity var(--transition-fast);
}
.author-link:hover .author-name {
  color: var(--amber);
}
.author-avatar {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  overflow: hidden;
  flex-shrink: 0;
  background: var(--bg-hover);
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 600;
  font-size: 0.875rem;
  color: var(--text-secondary);
}
.author-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.author-info {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0 12px;
  min-width: 0;
}
.author-name {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.875rem;
  font-weight: 600;
  color: var(--text-primary);
}
.article-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 0 12px;
  color: var(--text-muted);
  font-size: 0.8rem;
  font-variant-numeric: tabular-nums;
}
.follow-btn {
  min-height: 36px;
  padding: 4px 12px;
  border-radius: var(--radius-sm);
  font-size: 0.8rem;
  font-weight: 500;
  color: var(--text-primary);
  border: 1px solid var(--border-subtle);
  cursor: pointer;
  flex-shrink: 0;
  transition:
    background-color var(--transition-fast),
    color var(--transition-fast);
  font-family: inherit;
}
.follow-btn:hover:not(:disabled) {
  background: var(--bg-hover);
}
.follow-btn.followed {
  color: var(--text-secondary);
}
.interaction-error {
  margin: 16px 0;
}
.interaction-error button {
  color: var(--amber);
  font: inherit;
}

/* 评论区 */
.comments-section {
  margin-top: 32px;
  border-top: 1px solid var(--border-subtle);
  padding-top: 20px;
  scroll-margin-top: calc(var(--sub-topbar-height) + 16px);
}
.comments-section h2 {
  font-size: 1rem;
  margin-bottom: 12px;
}
.comments-empty {
  color: var(--text-muted);
  padding: 8px 0;
  font-size: 0.875rem;
}
.article-actions {
  position: fixed;
  z-index: 10;
  inset-inline: 0;
  bottom: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
  padding: 8px 12px calc(8px + env(safe-area-inset-bottom));
  background: var(--bg-card);
  border-top: 1px solid var(--border-subtle);
}
@media (min-width: 768px) {
  .content-wrapper {
    padding: 32px 24px calc(var(--action-height) + 40px);
  }
  .article-actions {
    bottom: 16px;
    width: min(var(--article-width), calc(100% - 48px));
    margin-inline: auto;
    gap: 16px;
    padding-inline: 16px;
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-md);
  }
}
.follow-btn:disabled,
.article-actions button:disabled {
  cursor: not-allowed;
  opacity: 0.55;
}
.comment-input-wrap {
  display: flex;
  align-items: center;
  gap: 4px;
  background: var(--bg-deep);
  border-radius: var(--radius-sm);
  box-shadow: inset 0 0 0 1px var(--border-subtle);
  padding-inline: 12px 4px;
  min-width: 0;
}
.comment-input-wrap input {
  flex: 1;
  min-height: 44px;
  background: none;
  border: none;
  color: var(--text-primary);
  font-size: 1rem;
  font-family: inherit;
  min-width: 0;
}
.comment-input-wrap input::placeholder {
  color: var(--text-muted);
}
.send-btn {
  min-width: 44px;
  min-height: 44px;
  color: var(--amber);
  font-size: 0.875rem;
  cursor: pointer;
  flex-shrink: 0;
}
.actions {
  display: grid;
  grid-template-columns: repeat(3, auto);
}
.action-item {
  min-width: 44px;
  min-height: 44px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: var(--text-secondary);
  cursor: pointer;
  transition: color var(--transition-fast);
}
.action-item:hover:not(:disabled) {
  color: var(--text-primary);
}
.action-item.active,
.action-item:hover:not(:disabled) .action-num {
  color: var(--amber);
}
.action-item .interaction-icon {
  width: 18px;
  height: 18px;
}
.action-num {
  font-size: 0.75rem;
  font-variant-numeric: tabular-nums;
  color: var(--text-muted);
}
.action-item.active .action-num {
  color: var(--amber);
}
.detail-state {
  min-height: 60vh;
  display: grid;
  place-content: center;
  gap: 12px;
  padding: 24px;
  color: var(--text-secondary);
  text-align: center;
}
.detail-state-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
}
.detail-state-actions > * {
  padding: 8px 12px;
  color: var(--text-primary);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  font: inherit;
}
@media (max-width: 767px) {
  .more-btn,
  .follow-btn {
    min-height: 44px;
  }
  .author-name {
    flex-basis: 100%;
  }
}
</style>

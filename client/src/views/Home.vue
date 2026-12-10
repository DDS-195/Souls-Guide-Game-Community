<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted, nextTick } from 'vue'
import { useRoute, useRouter, onBeforeRouteLeave } from 'vue-router'
import { gameApi, postApi } from '../api'
import PostCard from '../components/PostCard.vue'
import PostCardSkeleton from '../components/PostCardSkeleton.vue'
import { captureResultLayout, playResultTransition, type ResultSnapshot } from '../utils/resultMotion'
import AppPagination from '../components/AppPagination.vue'
import { useLatestRequest } from '../composables/useLatestRequest'
import { homeScroll, rememberHomeScroll } from '../composables/homeScroll'
import type { Game, Post, PostListQuery } from '../types/api'
import { homeLayout } from '../utils/homeLayout'
import { CATEGORIES } from '../utils/guide'
import { useSelectionIndicator } from '../composables/useSelectionIndicator'
import { useHorizontalDrag } from '../composables/useHorizontalDrag'

// 容器宽度决定整行卡片与分页容量；视口和容器变化统一合并到下一帧测量。
const viewportWidth = ref(window.innerWidth)
const clientWidth = ref(document.documentElement.clientWidth)
const feedContainer = ref<HTMLElement | null>(null)
const measuredWidth = ref<number>()
const imageLayout = computed(() => homeLayout(viewportWidth.value, clientWidth.value, measuredWidth.value))
let resizeFrame = 0
let layoutObserver: ResizeObserver | undefined
function updateLayout() {
  if (resizeFrame) {
    return
  }
  resizeFrame = requestAnimationFrame(() => {
    const oldSize = imageLayout.value.pageSize
    const anchor = captureResizeAnchor()
    viewportWidth.value = window.innerWidth
    clientWidth.value = document.documentElement.clientWidth
    measuredWidth.value = feedContainer.value?.getBoundingClientRect().width
    if (imageLayout.value.pageSize !== oldSize) {
      resizeAnchor ??= anchor
    }
    resizeFrame = 0
  })
}
onMounted(() => {
  window.addEventListener('resize', updateLayout, { passive: true })
  if (typeof ResizeObserver !== 'undefined' && feedContainer.value) {
    layoutObserver = new ResizeObserver(updateLayout)
    layoutObserver.observe(feedContainer.value)
  }
  updateLayout()
})
onUnmounted(() => {
  window.removeEventListener('resize', updateLayout)
  cancelAnimationFrame(resizeFrame)
  layoutObserver?.disconnect()
})

const route = useRoute()
const router = useRouter()
const scalar = (v: unknown) => (typeof v === 'string' ? v : '')
const activeGame = computed(() => (/^[1-9]\d*$/.test(scalar(route.query.game)) ? String(route.query.game) : 'all'))
const activeSort = computed(() => (route.query.sort === 'hot' ? 'hot' : 'latest'))
const appliedKeyword = computed(() => scalar(route.query.q).trim().slice(0, 200))
const activeCategory = computed(() =>
  CATEGORIES.includes(scalar(route.query.category)) ? scalar(route.query.category) : '',
)
const page = computed(() => {
  const n = Number(route.query.page)
  return Number.isSafeInteger(n) && n > 0 ? n : 1
})
const keyword = ref('')
const games = ref<Game[]>([])
const gameTabs = ref<HTMLElement | null>(null)
const gameIndicator = useSelectionIndicator(gameTabs, [activeGame, games])
const sortTabs = ref<HTMLElement | null>(null)
const sortIndicator = useSelectionIndicator(sortTabs, [activeSort])
const gameDrag = useHorizontalDrag(gameTabs, [games, activeGame])
const posts = ref<Post[]>([])
const cards = computed(() => posts.value.map(parsePost))
const loading = ref(true)
const results = ref<HTMLElement | null>(null)
let animateNextResults = false
const loadingMessage = computed(() =>
  loading.value ? (posts.value.length ? '正在更新，暂显示上一组结果…' : '正在加载攻略…') : '',
)
const error = ref('')
const gameError = ref('')
const total = ref(0)
const selectedGameName = computed(
  () => games.value.find((game) => String(game.id) === activeGame.value)?.name || '全部游戏',
)
const hasFilters = computed(() => !!appliedKeyword.value || !!activeCategory.value || activeGame.value !== 'all')
const pageSize = computed(() => imageLayout.value.pageSize)
const pageCount = computed(() => Math.max(1, Math.ceil(total.value / pageSize.value)))
// 改变每页容量时保留当前可见文章的位置，避免 resize 后跳到另一段内容。
type ResizeAnchor = { id: string; top: number; index: number }
let resizeAnchor: ResizeAnchor | undefined
let resizeLocation: string | undefined
let displayedPage = 1
let displayedPageSize = pageSize.value
function captureResizeAnchor(): ResizeAnchor | undefined {
  const elements = results.value?.querySelectorAll<HTMLElement>('[data-post-id]')
  const element = elements && Array.from(elements).find((card) => card.getBoundingClientRect().bottom > 0)
  const index = posts.value.findIndex((post) => String(post.id) === element?.dataset.postId)
  if (!element || index < 0) {
    return
  }
  return {
    id: element.dataset.postId!,
    top: element.getBoundingClientRect().top,
    index: (displayedPage - 1) * displayedPageSize + index,
  }
}
const { next, isLatest, signal } = useLatestRequest()
onUnmounted(() => next())
onBeforeRouteLeave(() => {
  rememberHomeScroll(route.fullPath)
})
async function loadGames() {
  gameError.value = ''
  try {
    games.value = (await gameApi.getList()).data
  } catch {
    gameError.value = '游戏分类加载失败，仍可浏览全部文章。'
  }
}
onMounted(loadGames)
async function navigate(changes: Record<string, string | undefined>) {
  resizeAnchor = undefined
  resizeLocation = undefined
  rememberHomeScroll(route.fullPath)
  animateNextResults = true
  try {
    const failure = await router.push({ path: '/', query: { ...route.query, ...changes } })
    if (failure) {
      animateNextResults = false
    }
  } catch {
    animateNextResults = false
  }
}
function handleGameChange(game: string) {
  navigate({ game: game === 'all' ? undefined : game, page: undefined })
}
function handleSearch() {
  keyword.value = keyword.value.trim().slice(0, 200)
  if (keyword.value === appliedKeyword.value && page.value === 1) {
    refreshPosts()
    return
  }
  navigate({ q: keyword.value || undefined, page: undefined })
}
function chooseSort(sort: string) {
  navigate({ sort: sort === 'hot' ? 'hot' : undefined, page: undefined })
}
function goPage(n: number) {
  if (n >= 1 && n <= pageCount.value) {
    navigate({ page: n === 1 ? undefined : String(n) })
  }
}
function clearFilters() {
  navigate({ game: undefined, category: undefined, q: undefined, sort: undefined, page: undefined })
}
function refreshPosts() {
  animateNextResults = true
  void fetchPosts()
}
// 请求序号控制提交权：过期响应不能覆盖列表、滚动位置或新请求的 loading。
async function fetchPosts() {
  const seq = next()
  const animateResults = animateNextResults
  animateNextResults = false
  let committed = false
  let previousLayout: ResultSnapshot[] = []
  const location = route.fullPath
  loading.value = true
  error.value = ''
  try {
    const params: PostListQuery = {
      sort: activeSort.value,
      page: page.value,
      pageSize: pageSize.value,
    }
    if (activeGame.value !== 'all') {
      params.game_id = activeGame.value
    }
    if (appliedKeyword.value) {
      params.keyword = appliedKeyword.value
    }
    if (activeCategory.value) {
      params.category = activeCategory.value
    }
    const res = await postApi.getList(params, signal())
    if (!isLatest(seq)) {
      return
    }
    total.value = res.data.total
    if (page.value > pageCount.value) {
      await router.replace({
        query: { ...route.query, page: pageCount.value > 1 ? String(pageCount.value) : undefined },
      })
      return
    }
    if (animateResults) {
      previousLayout = captureResultLayout(results.value)
    }
    posts.value = res.data.list
    displayedPage = params.page!
    displayedPageSize = params.pageSize!
    committed = true
  } catch {
    if (isLatest(seq)) {
      error.value = '文章加载失败，请重试'
    }
  } finally {
    if (isLatest(seq)) {
      loading.value = false
      await nextTick()
      if (isLatest(seq)) {
        if (resizeAnchor) {
          const element = results.value?.querySelector<HTMLElement>(`[data-post-id="${resizeAnchor.id}"]`)
          if (element && committed) {
            window.scrollTo({
              left: 0,
              top: window.scrollY + element.getBoundingClientRect().top - resizeAnchor.top,
              behavior: 'instant',
            })
          }
          if (committed) {
            resizeAnchor = undefined
          }
        } else {
          window.scrollTo({ left: 0, top: homeScroll.get(location) ?? 0, behavior: 'instant' })
        }
        if (committed && animateResults) {
          playResultTransition(results.value, previousLayout)
        }
      }
    }
  }
}
watch(
  [() => route.fullPath, pageSize],
  ([location, size], [previousLocation, previousSize]) => {
    if (previousLocation === location && previousSize && previousSize !== size) {
      const index = resizeAnchor?.index ?? (page.value - 1) * previousSize
      const targetPage = Math.floor(index / size) + 1
      if (targetPage !== page.value) {
        next()
        const target = {
          path: '/',
          query: { ...route.query, page: targetPage > 1 ? String(targetPage) : undefined },
        }
        resizeLocation = router.resolve(target).fullPath
        void router.replace(target).catch(() => {
          resizeLocation = undefined
          resizeAnchor = undefined
          void fetchPosts()
        })
        return
      }
    } else if (previousLocation !== location) {
      if (location !== resizeLocation) {
        resizeAnchor = undefined
      }
      resizeLocation = undefined
    }
    keyword.value = appliedKeyword.value
    fetchPosts()
  },
  { immediate: true },
)
function parsePost(p: Post) {
  const date = new Date(p.published_at || p.created_at || '')
  return {
    id: p.id,
    title: p.title,
    game: p.game_name || '未分类',
    category: p.category,
    tags: p.tags || [],
    views: p.view_count || 0,
    likes: p.like_count || 0,
    comments: p.comment_count || 0,
    time: Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('zh-CN'),
    author: p.nickname || p.username || '匿名',
    user_id: p.user_id,
    cover: p.cover || '',
    avatar: p.avatar || '',
    has_video: p.has_video === true,
  }
}
</script>

<template>
  <div
    ref="feedContainer"
    class="home-page"
    :class="{ 'home-page--narrow': imageLayout.stackToolbar }"
    :style="{ '--home-columns': imageLayout.columns, '--home-gap': `${imageLayout.gap}px` }"
  >
    <header class="feed-heading">
      <h1>{{ activeGame === 'all' ? '全部攻略' : selectedGameName }}</h1>
      <span class="feed-count">{{ loading || error ? '—' : `${total} 篇` }}</span>
      <button v-if="hasFilters" class="clear-filters" type="button" @click="clearFilters">清除筛选</button>
    </header>
    <section class="discovery-panel" aria-label="查找攻略">
      <div class="game-tabs-wrapper">
        <div
          ref="gameTabs"
          class="game-tabs"
          :class="{
            'is-dragging': gameDrag.dragging.value,
            'has-indicator': gameIndicator.ready.value,
          }"
          role="group"
          aria-label="游戏分类，可横向拖动"
          @pointerdown="gameDrag.start"
          @click.capture="gameDrag.guardClick"
          @focusin="gameDrag.focus"
          @dragstart.prevent
        >
          <span
            v-if="gameIndicator.ready.value"
            class="selection-indicator"
            :class="{ 'is-moving': gameIndicator.moving.value }"
            :style="gameIndicator.style.value"
            aria-hidden="true"
          />
          <button
            class="game-tab"
            :aria-pressed="activeGame === 'all'"
            :class="{ active: activeGame === 'all' }"
            @click="handleGameChange('all')"
          >
            <span>全部游戏</span>
          </button>
          <button
            v-for="g in games"
            :key="g.id"
            class="game-tab"
            :aria-pressed="activeGame === String(g.id)"
            :class="{ active: activeGame === String(g.id) }"
            @click="handleGameChange(String(g.id))"
          >
            <span>{{ g.name }}</span>
          </button>
        </div>
      </div>

      <p v-if="gameError" class="game-error">{{ gameError }} <button @click="loadGames">重试</button></p>
      <form class="search-row" @submit.prevent="handleSearch">
        <div class="search-input-wrap">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
            <circle cx="11" cy="11" r="8" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          <input
            v-model="keyword"
            type="search"
            maxlength="200"
            aria-label="搜索攻略标题或标签"
            placeholder="搜索攻略标题或标签"
          />
          <button class="search-submit" type="submit">搜索</button>
        </div>
        <select
          class="category-filter"
          aria-label="攻略分类"
          :value="activeCategory"
          @change="
            navigate({
              category: ($event.target as HTMLSelectElement).value || undefined,
              page: undefined,
            })
          "
        >
          <option value="">全部分类</option>
          <option v-for="c in CATEGORIES" :key="c" :value="c">{{ c }}</option>
        </select>
        <div
          ref="sortTabs"
          class="sort-tabs"
          :class="{ 'has-indicator': sortIndicator.ready.value }"
          role="group"
          aria-label="排序方式"
        >
          <span
            v-if="sortIndicator.ready.value"
            class="selection-indicator"
            :class="{ 'is-moving': sortIndicator.moving.value }"
            :style="sortIndicator.style.value"
            aria-hidden="true"
          />
          <button
            v-for="sort in [
              { key: 'latest', label: '最新发布' },
              { key: 'hot', label: '最多浏览' },
            ]"
            :key="sort.key"
            type="button"
            :class="{ active: activeSort === sort.key }"
            :aria-pressed="activeSort === sort.key"
            @click="chooseSort(sort.key)"
          >
            {{ sort.label }}
          </button>
        </div>
      </form>
    </section>

    <p
      class="loading-status"
      :class="{ 'loading-status--hidden': !appliedKeyword || !!error }"
      role="status"
      aria-live="polite"
    >
      {{ loadingMessage || (!error && appliedKeyword ? `搜索结果：${appliedKeyword}` : '') }}
    </p>
    <div class="results-shell" :aria-busy="loading">
      <div v-if="loading && !posts.length" class="article-feed" aria-hidden="true">
        <PostCardSkeleton v-for="n in imageLayout.columns * 2" :key="n" />
      </div>
      <div v-else-if="error" class="feed-error" role="alert">
        <div style="color: var(--text-muted); margin-bottom: 12px">{{ error }}</div>
        <button
          style="
            padding: 6px 16px;
            background: var(--bg-card);
            border: 1px solid var(--border-subtle);
            border-radius: 6px;
            color: var(--text-secondary);
            cursor: pointer;
            font-size: 0.8rem;
            font-family: inherit;
          "
          @click="refreshPosts"
        >
          重新加载
        </button>
      </div>
      <div v-else ref="results" :inert="loading || undefined" :class="{ 'results-stale': loading }">
        <div v-if="!posts.length" class="empty-state" role="status">
          <h2>暂无匹配文章</h2>
          <p>
            {{
              appliedKeyword || activeCategory || activeGame !== 'all'
                ? '试试其他关键词、游戏或攻略分类'
                : '新的攻略发布后会显示在这里'
            }}
          </p>
          <button v-if="appliedKeyword || activeCategory || activeGame !== 'all'" @click="clearFilters">
            清除筛选
          </button>
        </div>
        <div v-else class="article-feed">
          <PostCard
            v-for="(p, index) in cards"
            :key="p.id"
            :post="p"
            :image-sizes="imageLayout.imageSizes"
            :max-image-width="imageLayout.maxImageWidth"
            :eager="index < imageLayout.eagerCount"
            :priority="index < imageLayout.priorityCount"
            compact
          />
        </div>
        <AppPagination v-if="total > 0" :page="page" :page-count="pageCount" @change="goPage" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.home-page {
  min-width: 0;
}
.feed-heading {
  display: flex;
  align-items: baseline;
  gap: 12px;
  margin-bottom: 8px;
}
.feed-heading h1 {
  min-width: 0;
  font-family: var(--font-display);
  font-size: clamp(1.5rem, 2vw, 1.875rem);
  font-weight: 600;
  line-height: 1.35;
  overflow-wrap: anywhere;
}
.feed-count {
  flex: none;
  color: var(--text-muted);
  font-size: 0.75rem;
  font-variant-numeric: tabular-nums;
}
.clear-filters {
  align-self: center;
  min-height: 36px;
  margin-left: auto;
  color: var(--text-secondary);
  font: inherit;
  font-size: 0.8rem;
  white-space: nowrap;
}
.clear-filters:hover {
  color: var(--amber);
}
.discovery-panel {
  margin-bottom: 20px;
}
.game-tabs-wrapper {
  margin-bottom: 12px;
  border-bottom: 1px solid var(--border-subtle);
}
.game-tabs {
  position: relative;
  display: flex;
  gap: 8px;
  overflow-x: auto;
  scrollbar-width: none;
  user-select: none;
  cursor: grab;
  overscroll-behavior-x: contain;
}
.game-tabs::-webkit-scrollbar {
  display: none;
}
.game-tabs.is-dragging,
.game-tabs.is-dragging .game-tab {
  cursor: grabbing;
}
.game-tab {
  position: relative;
  flex: none;
  min-height: 44px;
  padding: 0 12px;
  color: var(--text-secondary);
  font: inherit;
  font-size: 0.8125rem;
  white-space: nowrap;
  cursor: grab;
  transition: color var(--transition-fast);
}
.game-tab:hover {
  color: var(--text-primary);
}
.game-tab.active {
  color: var(--amber);
}
.game-tab:focus-visible {
  outline-offset: -4px;
  border-radius: var(--radius-sm);
}
.game-tabs .selection-indicator {
  background: transparent;
}
.game-tabs .selection-indicator::after,
.game-tabs:not(.has-indicator) .game-tab.active::after {
  content: '';
  position: absolute;
  inset: auto 8px 0;
  height: 2px;
  background: var(--amber);
}
.search-row {
  display: flex;
  align-items: stretch;
  flex-wrap: wrap;
  gap: 8px;
}
.search-input-wrap,
.category-filter,
.sort-tabs {
  min-height: 44px;
  min-width: 0;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  background: var(--bg-card);
}
.search-input-wrap {
  display: flex;
  align-items: center;
  flex: 1 1 220px;
  gap: 8px;
  padding: 0 12px;
}
.search-input-wrap:focus-within {
  border-color: var(--amber);
}
.search-input-wrap input {
  flex: 1;
  min-width: 0;
  align-self: stretch;
  background: transparent;
  border: 0;
  outline: 0;
  color: var(--text-primary);
  font: inherit;
  font-size: 0.875rem;
}
.search-input-wrap input::placeholder {
  color: var(--text-muted);
}
.search-input-wrap svg {
  width: 16px;
  height: 16px;
  flex: none;
  color: var(--text-muted);
}
.search-submit,
.empty-state button,
.game-error button {
  color: var(--amber);
  white-space: nowrap;
  font: inherit;
  font-size: 0.8125rem;
}
.search-submit {
  align-self: stretch;
  padding-left: 8px;
  border-left: 1px solid var(--border-subtle);
}
.category-filter {
  padding: 0 12px;
  color: var(--text-primary);
  font: inherit;
  font-size: 0.8125rem;
}
.sort-tabs {
  position: relative;
  display: flex;
  flex: none;
  padding: 2px;
  background: transparent;
}
.sort-tabs button {
  position: relative;
  z-index: 1;
  padding: 0 8px;
  border-radius: 4px;
  color: var(--text-muted);
  font: inherit;
  font-size: 0.8125rem;
  white-space: nowrap;
  transition: color var(--transition-fast);
}
.sort-tabs button.active {
  background: var(--bg-hover);
  color: var(--text-primary);
}
.sort-tabs.has-indicator button.active {
  background: transparent;
}
.sort-tabs .selection-indicator {
  background: var(--bg-hover);
  border-radius: 4px;
}
.home-page--narrow .search-input-wrap {
  flex-basis: 100%;
}
.home-page--narrow .category-filter {
  flex: 1;
}
.article-feed {
  display: grid;
  grid-template-columns: repeat(var(--home-columns), minmax(0, 1fr));
  gap: var(--home-gap);
}
.game-error,
.loading-status {
  margin-bottom: 8px;
  color: var(--text-secondary);
  font-size: 0.8125rem;
  overflow-wrap: anywhere;
}
.feed-error,
.empty-state {
  padding: 48px 16px;
  text-align: center;
  color: var(--text-secondary);
}
.empty-state p {
  margin: 8px 0 16px;
}
.results-shell {
  position: relative;
}
.loading-status--hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.results-stale {
  opacity: 0.65;
  pointer-events: none;
}
@media (max-width: 767px) {
  .feed-heading {
    align-items: center;
    gap: 8px;
    margin-bottom: 4px;
  }
  .feed-heading h1 {
    font-size: 1.25rem;
  }
  .clear-filters {
    min-height: 44px;
  }
  .discovery-panel {
    margin-bottom: 12px;
  }
  .game-tabs-wrapper {
    margin-bottom: 8px;
  }
  .game-tab {
    padding-inline: 8px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .game-tab,
  .sort-tabs button {
    transition: none;
  }
}
</style>

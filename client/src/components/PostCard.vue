<script setup lang="ts">
import { ref, watch } from 'vue'
import UserAvatar from './UserAvatar.vue'
import VideoCoverBadge from './VideoCoverBadge.vue'
import { imageVariant, imageSrcset } from '../utils/responsiveImage'
import { playFeedback } from '../utils/motion'
import { useRoute } from 'vue-router'
import { captureArticleOrigin } from '../utils/articleMotion'

const route = useRoute()

const props = defineProps<{
  compact?: boolean
  eager?: boolean
  priority?: boolean
  imageSizes?: string
  maxImageWidth?: number
  post: {
    id?: number
    title: string
    game: string
    category: string
    tags: string[]
    views: number
    likes: number
    comments: number
    time: string
    author: string
    user_id?: number
    cover?: string
    avatar?: string
    has_video?: boolean
  }
}>()
const coverFailed = ref(false)
function coverLoaded(event: Event) {
  if (!props.eager && !props.priority) {
    playFeedback(event.target as HTMLImageElement, 'image')
  }
}
watch(
  () => props.post.cover,
  () => {
    coverFailed.value = false
  },
)
function fmt(n: number): string {
  if (n >= 1000) {
    return (n / 1000).toFixed(1) + 'k'
  }
  return String(n)
}
</script>

<template>
  <article class="card" :data-post-id="post.id" :class="{ 'card--compact': compact }">
    <div class="card-cover" :class="{ 'card-cover--empty': !post.cover || coverFailed }">
      <img
        v-if="post.cover && !coverFailed"
        class="card-cover-img"
        :src="imageVariant(post.cover, 800)"
        :srcset="imageSrcset(post.cover, maxImageWidth)"
        :sizes="imageSizes || '(max-width: 767px) calc(100vw - 30px), (max-width: 1100px) 45vw, 360px'"
        width="1280"
        height="720"
        alt=""
        :loading="eager ? 'eager' : 'lazy'"
        :fetchpriority="priority ? 'high' : 'auto'"
        decoding="async"
        @load="coverLoaded"
        @error="coverFailed = true"
      />
      <svg
        v-else
        class="cover-placeholder"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M6 3h10l3 3v15H6zM15 3v5h4M9 12h7m-7 4h7" />
      </svg>
      <VideoCoverBadge v-if="post.has_video" />
    </div>
    <div class="card-body">
      <p class="card-context">
        <span v-if="post.game" :title="post.game">{{ post.game }}</span>
        <span v-if="post.category">{{ post.category }}</span>
      </p>
      <h3 class="card-title">
        <router-link :to="`/post/${post.id}`" @click="captureArticleOrigin($event, post.id, route.fullPath)">{{
          post.title
        }}</router-link>
      </h3>
      <div class="card-tags">
        <span v-for="t in post.tags" :key="t" class="tag">#{{ t }}</span>
      </div>
      <div class="card-meta">
        <span class="meta-item" :aria-label="`浏览 ${fmt(post.views)} 次`">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
            <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
            <circle cx="12" cy="12" r="3" />
          </svg>
          {{ fmt(post.views) }}
        </span>
        <span class="meta-item" :aria-label="`点赞 ${fmt(post.likes)} 次`">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
            <path
              d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"
            />
          </svg>
          {{ fmt(post.likes) }}
        </span>
        <span class="meta-item" :aria-label="`评论 ${post.comments} 条`">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          </svg>
          {{ post.comments }}
        </span>
      </div>
      <div class="card-bottom">
        <router-link v-if="post.user_id" :to="`/user/${post.user_id}`" class="card-author" @click.stop>
          <UserAvatar :src="post.avatar" :name="post.author" :size="22" />
          <span class="author-name" :title="post.author">{{ post.author }}</span>
        </router-link>
        <div v-else class="card-author">
          <UserAvatar :src="post.avatar" :name="post.author" :size="22" />
          <span class="author-name" :title="post.author">{{ post.author }}</span>
        </div>
        <span class="card-time">{{ post.time }}</span>
      </div>
    </div>
  </article>
</template>

<style scoped>
.card {
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  background: var(--bg-card);
  cursor: pointer;
  transition: border-color var(--transition-fast);
}
.card-cover {
  position: relative;
  display: grid;
  place-items: center;
  flex: none;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  background: var(--bg-main);
}
.cover-placeholder {
  width: 36px;
  height: 36px;
  color: var(--text-muted);
}
.card-cover-img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.card-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  padding: 12px 16px;
}
.card-context {
  display: flex;
  align-items: center;
  min-width: 0;
  min-height: 16px;
  margin-bottom: 4px;
  color: var(--text-secondary);
  font-size: 0.75rem;
  line-height: 1.35;
  white-space: nowrap;
}
.card-context span:first-child {
  overflow: hidden;
  text-overflow: ellipsis;
}
.card-context span + span {
  flex: none;
  color: var(--text-muted);
}
.card-context span + span::before {
  content: '·';
  margin-inline: 6px;
}
.card-title {
  display: -webkit-box;
  overflow: hidden;
  margin-bottom: 4px;
  color: var(--text-primary);
  font-size: 1rem;
  font-weight: 600;
  line-height: 1.5;
  overflow-wrap: anywhere;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
.card-title a {
  color: inherit;
}
.card-title a::after {
  content: '';
  position: absolute;
  z-index: 1;
  inset: 0;
}
.card-title a:focus-visible {
  outline: none;
}
.card-title a:focus-visible::after {
  outline: 2px solid var(--amber);
  outline-offset: -3px;
  border-radius: var(--radius-md);
}
.card-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 8px;
  margin-bottom: 8px;
}
.card-tags:empty {
  display: none;
}
.tag {
  color: var(--text-muted);
  font-size: 0.75rem;
  line-height: 1.35;
  overflow-wrap: anywhere;
}
.card-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 12px;
  margin-bottom: 8px;
  color: var(--text-muted);
  font-size: 0.75rem;
  font-variant-numeric: tabular-nums;
}
.meta-item {
  display: flex;
  align-items: center;
  gap: 4px;
}
.meta-item svg {
  width: 14px;
  height: 14px;
}
.card-bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: auto;
  padding-top: 8px;
  border-top: 1px solid var(--border-subtle);
  font-size: 0.75rem;
}
.card-author {
  position: relative;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  color: var(--text-secondary);
}
.card-author:hover {
  color: var(--amber);
}
.author-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.card-time {
  flex: none;
  color: var(--text-muted);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
/* Preserve aligned editorial rows even if a title or tag list is short. */
.card--compact .card-cover {
  aspect-ratio: 2;
}
.card--compact .card-title {
  height: 3em;
  flex-shrink: 0;
}
.card--compact .card-tags {
  display: flex;
  flex-wrap: nowrap;
  height: 16px;
  overflow: hidden;
}
.card--compact .tag {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
@media (max-width: 767px) {
  .card--compact .card-cover {
    aspect-ratio: 2.5;
  }
  .card--compact .card-body {
    padding: 12px;
  }
  .card--compact .card-title {
    height: auto;
  }
  .card--compact .card-tags:empty {
    display: none;
  }
}
@media (hover: hover) and (pointer: fine) {
  .card:hover {
    border-color: var(--text-muted);
  }
}
@media (prefers-reduced-motion: reduce) {
  .card {
    transition: none;
  }
}
</style>

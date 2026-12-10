<script setup lang="ts">
import { safeStorage } from '../utils/storage'
import { nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { announcementApi } from '../api'
import { useUserStore } from '../stores/user'
import { acquireScrollLock } from '../utils/scrollLock'
import type { Announcement } from '../types/api'

const STORAGE_KEY = 'dismissedAnnouncementVersions'
const MAX_LOCAL_DISMISSALS = 100
const REFRESH_INTERVAL_MS = 5 * 60 * 1000

const userStore = useUserStore()
const visible = ref(false)
const announcement = ref<Announcement | null>(null)
const closeButton = ref<HTMLButtonElement | null>(null)
let refreshTimer: number | undefined
let loadSequence = 0
let previousFocus: HTMLElement | null = null
let releaseScroll: (() => void) | undefined

function dismissalStorageKey() {
  const uid = userStore.userInfo?.id
  if (uid) {
    return `${STORAGE_KEY}:u:${uid}`
  }
  return userStore.token ? `${STORAGE_KEY}:auth` : `${STORAGE_KEY}:guest`
}

function announcementKey(item: Announcement) {
  return `${item.id}:${item.version}`
}

function readLocalDismissals() {
  const key = dismissalStorageKey()
  try {
    const parsed: unknown = JSON.parse(safeStorage.getItem(key) || '[]')
    if (!Array.isArray(parsed)) {
      return []
    }
    return parsed
      .filter((item): item is string => typeof item === 'string')
      .slice(-MAX_LOCAL_DISMISSALS)
  } catch {
    safeStorage.removeItem(key)
    return []
  }
}

function rememberLocalDismissal(key: string) {
  const storageKey = dismissalStorageKey()
  const next = readLocalDismissals().filter((item) => item !== key)
  next.push(key)
  safeStorage.setItem(storageKey, JSON.stringify(next.slice(-MAX_LOCAL_DISMISSALS)))
}

async function loadLatest() {
  if (document.hidden) {
    return
  }
  const seq = ++loadSequence
  const session = userStore.token
  try {
    const response = await announcementApi.getLatest()
    if (seq !== loadSequence || session !== userStore.token) {
      return
    }
    const latest = response.data
    if (!latest) {
      announcement.value = null
      visible.value = false
      return
    }
    const dismissedLocally = readLocalDismissals().includes(announcementKey(latest))
    announcement.value = latest
    visible.value = !dismissedLocally && latest.is_read !== 1
  } catch {
    // 公告不可用不应阻断站点主体功能。
  }
}

function dismiss() {
  const current = announcement.value
  visible.value = false
  if (!current) {
    return
  }
  rememberLocalDismissal(announcementKey(current))
  if (userStore.isLoggedIn) {
    announcementApi.markRead(current.id, current.version).catch(() => {})
  }
}

function onKeydown(event: KeyboardEvent) {
  if (visible.value && event.key === 'Escape') {
    dismiss()
  }
}

function onFocus() {
  loadLatest()
}

function onVisibilityChange() {
  if (document.visibilityState === 'visible') {
    loadLatest()
  }
}

watch(
  () => [userStore.token, userStore.userInfo?.id],
  () => {
    visible.value = false
    void loadLatest()
  },
)

watch(visible, async (isVisible) => {
  if (isVisible) {
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    releaseScroll ??= acquireScrollLock()
    await nextTick()
    if (visible.value) {
      closeButton.value?.focus()
    }
  } else {
    releaseScroll?.()
    releaseScroll = undefined
    if (previousFocus?.isConnected) {
      previousFocus.focus({ preventScroll: true })
    }
    previousFocus = null
  }
})

onMounted(() => {
  loadLatest()
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('focus', onFocus)
  document.addEventListener('visibilitychange', onVisibilityChange)
  refreshTimer = window.setInterval(loadLatest, REFRESH_INTERVAL_MS)
})

onUnmounted(() => {
  loadSequence++
  releaseScroll?.()
  releaseScroll = undefined
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('focus', onFocus)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  if (refreshTimer !== undefined) {
    window.clearInterval(refreshTimer)
  }
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="visible"
      class="modal-overlay"
      @click.self="dismiss"
    >
      <section
        class="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="announcement-dialog-title"
        aria-describedby="announcement-dialog-content"
      >
        <header class="modal-header">
          <h2 id="announcement-dialog-title">{{ announcement?.title }}</h2>
          <button
            ref="closeButton"
            class="modal-close"
            type="button"
            aria-label="关闭公告"
            @click="dismiss"
            >✕</button
          >
        </header>
        <div
          id="announcement-dialog-content"
          class="modal-body"
          >{{ announcement?.content }}</div
        >
        <footer class="modal-footer">
          <span
            v-if="announcement?.published_at"
            class="published-time"
          >
            发布于 {{ announcement.published_at.replace('T', ' ').slice(0, 16) }}
          </span>
          <button
            type="button"
            @click="dismiss"
            >我知道了</button
          >
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.modal-overlay {
  position: fixed;
  inset: 0;
  z-index: 9999;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgba(0, 0, 0, 0.55);
}
.modal-card {
  width: 100%;
  max-width: 460px;
  overflow: hidden;
  background: var(--bg-card);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md, 12px);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.22);
}
.modal-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 16px 8px 20px;
  color: var(--text-primary);
}
.modal-header h2 {
  margin-top: 8px;
  font: inherit;
  font-size: 1.05rem;
  font-weight: 600;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.modal-close {
  flex: none;
  width: 44px;
  height: 44px;
  padding: 0;
  color: var(--text-muted);
  background: transparent;
  border: 0;
  border-radius: 6px;
  cursor: pointer;
  font-size: 1rem;
}
.modal-close:hover {
  color: var(--text-primary);
  background: var(--bg-hover);
}
.modal-body {
  max-height: min(55dvh, 520px);
  overflow-y: auto;
  padding: 0 20px 20px;
  color: var(--text-secondary);
  font-size: 0.9rem;
  line-height: 1.75;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.modal-footer {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 20px 16px;
  border-top: 1px solid var(--border-subtle);
}
.published-time {
  flex: 1;
  color: var(--text-muted);
  font-size: 0.75rem;
  font-variant-numeric: tabular-nums;
}
.modal-footer button {
  margin-left: auto;
  min-height: 44px;
  padding: 8px 16px;
  color: var(--text-primary);
  background: var(--bg-hover);
  border: 1px solid var(--border-subtle);
  border-radius: 8px;
  cursor: pointer;
  font: inherit;
  font-size: 0.86rem;
  white-space: nowrap;
}
.modal-footer button:hover {
  border-color: var(--text-muted);
}
</style>

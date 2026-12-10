<script setup lang="ts">
import { computed, ref, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { useUserStore } from '../stores/user'
import { userApi, interactApi } from '../api'
import { useTheme } from '../utils/theme'
import ThemeSwitch from '../components/ThemeSwitch.vue'
import AppModal from '../components/AppModal.vue'
import UserAvatar from '../components/UserAvatar.vue'
import { errorMessage } from '../utils/errors'
import { historyKey } from '../utils/history'

const userStore = useUserStore()
const router = useRouter()
const { isDark } = useTheme()
const themeSwitch = ref<InstanceType<typeof ThemeSwitch>>()
const applying = ref(false)
const applyMsg = ref('')
const favTotal = ref(0)
const historyCount = ref(0)
const followTotal = ref(0)
const followerTotal = ref(0)

onMounted(async () => {
  await refreshMe()
  try {
    const r = await interactApi.getFavorites()
    favTotal.value = r.data.total
  } catch {
    /* 统计失败显示 0 */
  }
  try {
    historyCount.value = JSON.parse(
      localStorage.getItem(historyKey(userStore.userInfo?.id)) || '[]',
    ).length
  } catch {
    /* 本地历史损坏显示 0 */
  }
  // 关注/粉丝实时数：GET /users/:id（D18 公开契约，统计为实时 COUNT）
  try {
    const userId = userStore.userInfo?.id
    if (!userId) {
      return
    }
    const me = await userApi.getProfile(userId)
    followTotal.value = me.data.following_count || 0
    followerTotal.value = me.data.follower_count || 0
  } catch {
    /* 统计失败显示 0 */
  }
})

// 申请创作者：弹窗填写申请理由后提交（POST /users/apply-creator body { reason }）
const applyOpen = ref(false)
const applyReason = ref('')
const applyOk = ref(false)
const statusError = ref('')
const statusLoading = ref(true)

async function refreshMe() {
  statusLoading.value = true
  statusError.value = ''
  try {
    userStore.setUserInfo((await userApi.getMe()).data)
  } catch (error) {
    statusError.value = errorMessage(error, '申请状态加载失败，请重试')
  } finally {
    statusLoading.value = false
  }
}

function openApply() {
  applyOpen.value = true
  applyReason.value = userStore.userInfo?.application?.reason || ''
  applyMsg.value = ''
}

async function submitApply() {
  if (applying.value) {
    return
  }
  if (!applyReason.value.trim() || applyReason.value.trim().length > 500) {
    applyOk.value = false
    applyMsg.value = '请填写 1–500 字的申请理由'
    return
  }
  applying.value = true
  applyMsg.value = ''
  try {
    const res = await userApi.applyCreator(applyReason.value.trim())
    applyOk.value = true
    applyMsg.value = res.message
    applyOpen.value = false
    applyReason.value = ''
    await refreshMe()
  } catch (error: unknown) {
    applyOk.value = false
    applyMsg.value = errorMessage(error, '申请失败')
  } finally {
    applying.value = false
  }
}

const roleLabel: Record<string, string> = { admin: '管理员', creator: '创作者', user: '普通用户' }

const displayName = computed(() => userStore.userInfo?.nickname || userStore.userInfo?.username || '个人资料')
const applicationStatus = computed(() => userStore.userInfo?.apply_status)
const metrics = computed(() => [
  { to: '/me/following', label: '关注', count: followTotal.value },
  { to: '/me/followers', label: '粉丝', count: followerTotal.value },
  { to: '/me/favorites', label: '收藏', count: favTotal.value },
  { to: '/me/history', label: '浏览', count: historyCount.value },
])
const writeIcon = 'M12 20h9M16 3l5 5L9 20l-6 1 1-6zM13 6l5 5'
const creatorLinks = [
  { to: '/creator/write', label: '写攻略', icon: writeIcon },
  {
    to: '/creator/posts',
    label: '我的作品',
    icon: 'M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M8 13h8m-8 4h8',
  },
  { to: '/creator/stats', label: '数据统计', icon: 'M3 3v18h18M8 16v-4m5 4V8m5 8V5' },
]
const adminLinks = [
  { to: '/admin/pending', label: '内容审核', icon: 'M12 3l8 3v5c0 5-3 8-8 10-5-2-8-5-8-10V6zM9 12l2 2 4-4' },
  {
    to: '/admin/applications',
    label: '创作者申请',
    icon: 'M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M8 13h8m-8 4h6',
  },
  {
    to: '/admin/reports',
    label: '举报管理',
    icon: 'M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1zM4 22v-7',
  },
  {
    to: '/admin/games',
    label: '游戏管理',
    icon: 'M7 8h10c2 0 3 2 4 5l1 4a2 2 0 0 1-3 2l-4-4H9l-4 4a2 2 0 0 1-3-2l1-4c1-3 2-5 4-5zM8 10v4m-2-2h4m5 0h.01m3 1h.01',
  },
  { to: '/admin/announcements', label: '公告管理', icon: 'M4 9h5l10-5v16l-10-5H4V9zM9 16l2 5H7l-2-6' },
  {
    to: '/admin/notifications-send',
    label: '系统通知',
    icon: 'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4',
  },
  {
    to: '/admin/users',
    label: '用户管理',
    icon: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M22 21v-2a4 4 0 0 0-3-4M16 3a4 4 0 0 1 0 8M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z',
  },
  {
    to: '/admin/logs',
    label: '日志管理',
    icon: 'M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm2 5h8m-8 4h8m-8 4h5',
  },
]

/** 退出登录：清态并回首页（多语句抽方法——内联多语句 handler 会被 Prettier 换行拆坏表达式） */
function handleLogout() {
  userStore.logout()
  router.push('/')
}
</script>

<template>
  <div class="profile-page">
    <router-link class="profile-identity" to="/me/edit">
      <UserAvatar :src="userStore.userInfo?.avatar" :name="displayName" :size="56" />
      <div class="profile-copy">
        <h1>{{ displayName }}</h1>
        <p class="profile-role">{{ roleLabel[userStore.role] || userStore.role }}</p>
        <p v-if="userStore.userInfo?.bio" class="profile-bio">{{ userStore.userInfo.bio }}</p>
      </div>
      <span class="profile-edit">编辑<span aria-hidden="true">›</span></span>
    </router-link>

    <nav class="profile-metrics" aria-label="个人记录">
      <router-link v-for="metric in metrics" :key="metric.to" class="stat" :to="metric.to">
        <span class="stat-num">{{ metric.count }}</span>
        <span class="stat-label">{{ metric.label }}</span>
      </router-link>
    </nav>

    <section aria-labelledby="profile-creator">
      <h2 id="profile-creator">创作</h2>
      <div class="profile-list">
        <template v-if="userStore.role === 'user'">
          <button v-if="statusError" type="button" class="profile-row" @click="refreshMe">
            <span>{{ statusError }}</span>
            <span class="row-detail">重试 <span aria-hidden="true">›</span></span>
          </button>
          <p
            v-else-if="statusLoading || applicationStatus === 'pending'"
            class="profile-row profile-status"
            role="status"
          >
            {{ statusLoading ? '加载申请状态…' : '创作者申请审核中' }}
          </p>
          <button v-else type="button" class="profile-row profile-row--accent" @click="openApply">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path :d="writeIcon" />
            </svg>
            <span>{{ applicationStatus === 'rejected' ? '重新申请创作者' : '申请成为创作者' }}</span>
            <span class="row-arrow" aria-hidden="true">›</span>
          </button>
          <p v-if="applicationStatus === 'rejected'" class="application-status">
            驳回原因：{{ userStore.userInfo?.application?.reject_reason || '历史记录未保存原因' }}
          </p>
          <p
            v-if="applyMsg && !applyOpen"
            class="application-status"
            :class="applyOk ? 'application-status--success' : 'application-status--error'"
            :role="applyOk ? 'status' : 'alert'"
          >
            {{ applyMsg }}
          </p>
        </template>

        <template v-else-if="userStore.role === 'creator' || userStore.role === 'admin'">
          <router-link
            v-for="entry in creatorLinks"
            :key="entry.to"
            class="profile-row"
            :class="{ 'profile-row--accent': entry.to === '/creator/write' }"
            :to="entry.to"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path :d="entry.icon" />
            </svg>
            <span>{{ entry.label }}</span>
            <span class="row-arrow" aria-hidden="true">›</span>
          </router-link>
        </template>
      </div>
    </section>

    <section v-if="userStore.role === 'admin'" aria-labelledby="profile-admin">
      <h2 id="profile-admin">管理后台</h2>
      <div class="profile-list">
        <router-link v-for="entry in adminLinks" :key="entry.to" class="profile-row" :to="entry.to">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path :d="entry.icon" />
          </svg>
          <span>{{ entry.label }}</span>
          <span class="row-arrow" aria-hidden="true">›</span>
        </router-link>
      </div>
    </section>

    <section aria-labelledby="profile-settings">
      <h2 id="profile-settings">设置</h2>
      <div class="profile-list">
        <button type="button" class="profile-row" @click="themeSwitch?.open()">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M20.9 13.35A8.75 8.75 0 0 1 10.65 3.1a9 9 0 1 0 10.25 10.25Z" />
          </svg>
          <span>显示模式</span>
          <span class="row-detail">{{ isDark ? '深色' : '浅色' }}</span>
          <span class="row-arrow" aria-hidden="true">›</span>
        </button>
        <button type="button" class="profile-row profile-row--danger" @click="handleLogout">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M11 4H5v16h6m-2-8h12m-4-4 4 4-4 4" />
          </svg>
          <span>退出登录</span>
        </button>
      </div>
    </section>

    <ThemeSwitch ref="themeSwitch" />

    <AppModal :open="Boolean(applyOpen)" title="申请成为创作者" @close="!applying && (applyOpen = false)">
      <template v-if="applyOpen">
        <p class="apply-help">请介绍你熟悉的游戏和想分享的攻略方向</p>
        <textarea
          v-model="applyReason"
          class="apply-input"
          rows="4"
          :disabled="applying"
          maxlength="500"
          aria-label="申请理由"
          placeholder="申请理由（必填，最多 500 字）"
        ></textarea>
        <p v-if="applyMsg && !applyOk" class="application-status--error" role="alert">{{ applyMsg }}</p>
        <div class="apply-actions">
          <button type="button" class="apply-btn" :disabled="applying" @click="applyOpen = false">取消</button>
          <button type="button" class="apply-btn primary" :disabled="applying" @click="submitApply">
            {{ applying ? '提交中…' : '提交申请' }}
          </button>
        </div>
      </template>
    </AppModal>
  </div>
</template>

<style scoped>
.profile-page {
  max-width: 640px;
  margin-inline: auto;
  padding: 24px 16px 40px;
  color: var(--text-primary);
}
.profile-identity {
  display: flex;
  gap: 16px;
  align-items: center;
  padding: 0 0 24px;
  color: inherit;
}
.profile-copy {
  min-width: 0;
  flex: 1;
}
.profile-copy h1 {
  font-size: 1.4rem;
  font-weight: 600;
  line-height: 1.35;
  overflow-wrap: anywhere;
}
.profile-role,
.profile-bio,
.profile-edit {
  color: var(--text-secondary);
  font-size: 0.82rem;
}
.profile-role {
  margin-top: 4px;
}
.profile-bio {
  margin-top: 8px;
  overflow-wrap: anywhere;
}
.profile-edit {
  flex: none;
  display: flex;
  gap: 8px;
  align-items: center;
  white-space: nowrap;
}
.profile-identity:hover .profile-edit {
  color: var(--amber);
}
.profile-metrics {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  border-block: 1px solid var(--border-subtle);
}
.stat {
  min-width: 0;
  display: grid;
  justify-items: center;
  gap: 4px;
  padding: 12px 4px;
  color: inherit;
  text-align: center;
}
.stat + .stat {
  border-inline-start: 1px solid var(--border-subtle);
}
.stat:hover {
  background: var(--bg-hover);
}
.stat-num {
  font-size: 1.15rem;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}
.stat-label {
  font-size: 0.78rem;
  color: var(--text-secondary);
}
.profile-page section {
  margin-top: 32px;
}
.profile-page h2 {
  margin: 0 0 8px;
  font-size: 0.82rem;
  font-weight: 600;
  color: var(--text-secondary);
}
.profile-list {
  border-block-start: 1px solid var(--border-subtle);
}
.profile-row {
  min-height: 44px;
  width: 100%;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 8px;
  border-block-end: 1px solid var(--border-subtle);
  color: var(--text-primary);
  font: inherit;
  font-size: 0.9rem;
  text-align: start;
}
:is(button, a).profile-row:hover {
  background: var(--bg-hover);
}
.profile-row svg {
  flex: none;
  width: 18px;
  height: 18px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
  color: var(--text-secondary);
}
.profile-row--accent,
.profile-row--accent svg {
  color: var(--amber);
}
.profile-row--danger,
.profile-row--danger svg {
  color: var(--red);
}
.row-detail,
.row-arrow {
  color: var(--text-muted);
  flex: none;
}
.row-detail {
  margin-inline-start: auto;
  font-size: 0.8rem;
}
.row-arrow {
  margin-inline-start: auto;
  font-size: 1.15rem;
  line-height: 1;
}
.row-detail + .row-arrow {
  margin-inline-start: 0;
}
.profile-status,
.application-status {
  color: var(--text-secondary);
}
.application-status {
  margin: 8px 8px 12px;
  font-size: 0.85rem;
  overflow-wrap: anywhere;
}
.application-status--success {
  color: var(--green);
}
.application-status--error {
  color: var(--red);
}
.apply-help {
  margin-bottom: 8px;
  font-size: 0.84rem;
  color: var(--text-secondary);
}
.apply-input {
  width: 100%;
  padding: 8px 12px;
  background: var(--bg-sidebar);
  border: 1px solid var(--border-subtle);
  border-radius: 6px;
  color: var(--text-primary);
  font: inherit;
  font-size: 0.88rem;
  resize: vertical;
}
.apply-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 12px;
}
.apply-btn {
  min-height: 44px;
  padding: 8px 16px;
  border-radius: 6px;
  border: 1px solid var(--border-subtle);
  color: var(--text-primary);
  font: inherit;
  font-size: 0.84rem;
}
.apply-btn:hover:not(:disabled) {
  background: var(--bg-hover);
}
.apply-btn.primary {
  border-color: var(--amber);
  color: var(--on-amber);
  background: var(--amber);
}
.apply-btn.primary:hover:not(:disabled) {
  background: var(--amber-dim);
}
.apply-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>

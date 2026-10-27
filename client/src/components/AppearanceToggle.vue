<script setup lang="ts">
import { useTheme } from '../utils/theme'
defineProps<{ compact?: boolean }>()
const { isDark, setDark } = useTheme()
</script>

<template>
  <button
    type="button"
    class="appearance-toggle"
    :class="{ 'appearance-toggle--compact': compact }"
    :aria-label="isDark ? '切换到浅色模式' : '切换到深色模式'"
    :title="isDark ? '切换到浅色模式' : '切换到深色模式'"
    @click="setDark(!isDark)"
  >
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      aria-hidden="true"
    >
      <template v-if="isDark">
        <circle
          cx="12"
          cy="12"
          r="4"
        />
        <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" />
      </template>
      <path
        v-else
        d="M20 15.5A8.5 8.5 0 0 1 8.5 4a8.5 8.5 0 1 0 11.5 11.5Z"
      />
    </svg>
    <span v-if="!compact"
      >{{ isDark ? '夜色' : '日光' }}<span class="appearance-hint">切换外观</span></span
    >
  </button>
</template>

<style scoped>
.appearance-toggle {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 44px;
  padding: 8px 10px;
  color: var(--text-secondary);
  border: 1px solid var(--border-subtle);
  border-radius: 8px;
  font: inherit;
  font-size: 0.76rem;
  transition:
    color 160ms ease,
    background-color 160ms ease;
}
.appearance-toggle:hover {
  color: var(--text-primary);
  background: var(--bg-hover);
}
.appearance-toggle svg {
  width: 18px;
  height: 18px;
  flex: none;
  transition: rotate 280ms var(--motion-ease);
}
.appearance-toggle:hover svg {
  rotate: 18deg;
}
.appearance-toggle > span {
  flex: 1;
  display: flex;
  justify-content: space-between;
  gap: 8px;
}
.appearance-hint {
  color: var(--text-muted);
  font-size: 0.68rem;
}
.appearance-toggle--compact {
  width: 40px;
  min-height: 40px;
  justify-content: center;
  padding: 8px;
}
@media (prefers-reduced-motion: reduce) {
  .appearance-toggle,
  .appearance-toggle svg {
    transition: none;
  }
  .appearance-toggle:hover svg {
    rotate: none;
  }
}
</style>

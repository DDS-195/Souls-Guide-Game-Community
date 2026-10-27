<script setup lang="ts">
/**
 * AppPagination — 统一分页控件（2026-08-16 组件复用改造）
 * 收编此前 5 份复制粘贴的「‹ 上一页 / x 页 / 下一页 ›」。
 * 用法：<AppPagination :page="page" :page-count="pageCount" @change="goPage" />
 */
defineProps<{
  page: number
  pageCount: number
}>()

defineEmits<{ (e: 'change', page: number): void }>()
</script>

<template>
  <nav
    v-if="pageCount > 1"
    class="pg"
    aria-label="文章分页"
  >
    <button
      type="button"
      class="pg-btn"
      :disabled="page <= 1"
      @click="$emit('change', page - 1)"
      >← 上一页</button
    >
    <span
      class="pg-info"
      :aria-label="`第 ${page} 页，共 ${pageCount} 页`"
      ><strong>{{ String(page).padStart(2, '0') }}</strong
      ><span aria-hidden="true"> / </span>{{ String(pageCount).padStart(2, '0') }}</span
    >
    <button
      type="button"
      class="pg-btn"
      :disabled="page >= pageCount"
      @click="$emit('change', page + 1)"
      >下一页 →</button
    >
  </nav>
</template>

<style scoped>
.pg {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 14px;
  margin-top: 24px;
  padding-top: 20px;
  border-top: 1px solid var(--border-subtle);
}
.pg-info {
  font-size: 0.8rem;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}
.pg-info strong {
  color: var(--text-primary);
  font-weight: 600;
}
.pg-btn {
  padding: 8px 15px;
  min-height: 40px;
  border-radius: 6px;
  font-size: 0.78rem;
  cursor: pointer;
  background: var(--bg-card);
  border: 1px solid var(--border-subtle);
  color: var(--text-secondary);
  font-family: inherit;
  transition:
    color 160ms ease,
    border-color 160ms ease,
    background-color 160ms ease;
}
.pg-btn:hover:not(:disabled) {
  color: var(--text-primary);
  border-color: var(--text-muted);
}
.pg-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
</style>

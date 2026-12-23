<template>
  <nav class="tab-bar">
    <router-link
      v-for="tab in tabs"
      :key="tab.path"
      :to="tab.path"
      class="tab-item"
      :class="{ active: isActive(tab.path) }"
    >
      <span class="tab-icon" v-html="tab.icon"></span>
      <span class="tab-label">{{ tab.label }}</span>
    </router-link>
  </nav>
</template>

<script setup>
import { useRoute } from 'vue-router'

const route = useRoute()

// 线性 SVG 图标替代 emoji，底栏质感更统一（stroke 跟随 currentColor）
const svg = (paths) => `<svg viewBox="0 0 24 24" aria-hidden="true">${paths}</svg>`

const tabs = [
  {
    path: '/',
    label: '首页',
    icon: svg('<path d="M3.5 10.6 12 3.5l8.5 7.1"/><path d="M5.5 9.6V20h13V9.6"/><path d="M9.6 20v-5.4h4.8V20"/>')
  },
  {
    path: '/accounts',
    label: '账户',
    icon: svg('<path d="M4.2 7.6A2.6 2.6 0 0 1 6.8 5H17v3"/><rect x="4" y="8" width="16.5" height="11" rx="3.2"/><circle cx="16.4" cy="13.5" r="1.1" fill="currentColor" stroke="none"/>')
  },
  {
    path: '/statistics',
    label: '报表',
    icon: svg('<path d="M5 20v-8.5"/><path d="M12 20V4"/><path d="M19 20v-5.5"/>')
  },
  {
    path: '/budgets',
    label: '预算',
    icon: svg('<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.4"/><circle cx="12" cy="12" r="1" fill="currentColor" stroke="none"/>')
  },
  {
    path: '/settings',
    label: '设置',
    icon: svg('<path d="M4 8h8.6"/><circle cx="15.6" cy="8" r="2.4"/><path d="M20 16h-8.6"/><circle cx="8.4" cy="16" r="2.4"/>')
  }
]

function isActive(path) {
  if (path === '/') return route.path === '/'
  return route.path.startsWith(path)
}
</script>

<style scoped>
/* 悬浮胶囊底栏：毛玻璃 + 大圆角 + 柔和投影 */
.tab-bar {
  position: fixed;
  left: 14px;
  right: 14px;
  bottom: calc(10px + env(safe-area-inset-bottom, 0px));
  height: var(--tab-height);
  padding: 0 6px;
  display: flex;
  align-items: center;
  background: var(--glass);
  backdrop-filter: saturate(180%) blur(20px);
  -webkit-backdrop-filter: saturate(180%) blur(20px);
  border: 1px solid var(--border);
  border-radius: 24px;
  box-shadow: 0 14px 34px -14px rgba(10, 18, 32, 0.35), 0 1px 2px rgba(10, 18, 32, 0.05);
  z-index: 90;
}
.tab-item {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-decoration: none;
  color: var(--text-tertiary);
  transition: color 0.2s;
  gap: 3px;
  padding: 5px 0;
}
.tab-item.active {
  color: var(--primary);
}
.tab-icon {
  width: 46px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 14px;
  transition: background 0.22s, transform 0.24s cubic-bezier(0.34, 1.56, 0.64, 1);
}
.tab-icon :deep(svg) {
  width: 21px;
  height: 21px;
  display: block;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.tab-item.active .tab-icon {
  background: var(--primary-light);
  transform: translateY(-1px);
}
.tab-label {
  font-size: 10px;
  font-weight: 550;
  letter-spacing: 0.2px;
  transition: font-weight 0.2s;
}
.tab-item.active .tab-label {
  font-weight: 700;
}
</style>

<template>
  <div class="icon-picker">
    <button type="button" class="picker-trigger" :class="{ open: expanded }" @click="expanded = !expanded">
      <span class="trigger-preview">
        <template v-if="raw">{{ modelValue }}</template>
        <AppIcon v-else :icon="modelValue" />
      </span>
      <span class="trigger-text">
        <span class="trigger-name">{{ currentLabel }}</span>
        <span class="trigger-hint">{{ currentGroup ? currentGroup.label : '点击更换图标' }}</span>
      </span>
      <span class="trigger-arrow" :class="{ open: expanded }">›</span>
    </button>

    <transition name="picker">
      <div v-if="expanded" class="picker-panel">
        <div v-if="groups.length > 1" class="picker-tabs" role="tablist">
          <button
            v-for="tab in groups"
            :key="tab.key"
            type="button"
            class="picker-tab"
            :class="{ active: activeTab === tab.key }"
            role="tab"
            :aria-selected="activeTab === tab.key"
            @click="activeTab = tab.key"
          >{{ tab.label }}</button>
        </div>
        <div class="picker-grid">
          <button
            v-for="item in activeItems"
            :key="item.value"
            type="button"
            class="picker-cell"
            :class="{ selected: modelValue === item.value }"
            @click="choose(item)"
          >
            <span class="picker-cell-icon">
              <template v-if="raw">{{ item.value }}</template>
              <AppIcon v-else :icon="item.value" />
            </span>
            <span class="picker-cell-label">{{ item.label }}</span>
            <span v-if="modelValue === item.value" class="picker-check">✓</span>
          </button>
        </div>
      </div>
    </transition>
  </div>
</template>

<script setup>
import { ref, computed, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import { resolveIconLabel } from '../utils/icons'

const props = defineProps({
  modelValue: { type: String, default: '' },
  // [{ key, label, items: [{ value, label }] }]
  groups: { type: Array, default: () => [] },
  // true 时直接渲染原始文本（分类 emoji 不做图标映射）
  raw: { type: Boolean, default: false }
})
const emit = defineEmits(['update:modelValue'])

const expanded = ref(false)
const activeTab = ref(props.groups[0]?.key || '')

// 当前图标所在的组：外部切换编辑对象时自动把 tab 定位过去
const currentGroup = computed(() =>
  props.groups.find(g => g.items.some(item => item.value === props.modelValue)) || null
)
watch(currentGroup, (group) => {
  if (group) activeTab.value = group.key
}, { immediate: true })

const activeItems = computed(() =>
  props.groups.find(g => g.key === activeTab.value)?.items || props.groups[0]?.items || []
)

const currentLabel = computed(() =>
  currentGroup.value?.items.find(item => item.value === props.modelValue)?.label
  || resolveIconLabel(props.modelValue)
  || '未选择'
)

// 选完即收起回到表单，符合点选即完成的直觉
function choose(item) {
  emit('update:modelValue', item.value)
  expanded.value = false
}
</script>

<style scoped>
.picker-trigger {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 9px 12px;
  border: 1.5px solid transparent;
  border-radius: 12px;
  background: #F2F4F9;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition: border-color 0.2s, background 0.2s, box-shadow 0.2s;
}
.picker-trigger:active {
  background: #EAEFF7;
}
.picker-trigger.open {
  border-color: var(--primary);
  background: var(--card);
  box-shadow: 0 0 0 3px rgba(47, 107, 255, 0.12);
}
.trigger-preview {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  font-size: 22px;
  flex-shrink: 0;
}
.trigger-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.trigger-name {
  font-size: 14px;
  font-weight: 600;
  color: var(--text);
  line-height: 1.2;
}
.trigger-hint {
  font-size: 11px;
  color: var(--text-secondary);
}
.trigger-arrow {
  width: 20px;
  height: 20px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 18px;
  line-height: 1;
  color: var(--text-tertiary);
  flex-shrink: 0;
  transition: transform 0.2s, color 0.2s;
}
.trigger-arrow.open {
  transform: rotate(90deg);
  color: var(--primary);
}

.picker-panel {
  margin-top: 8px;
  padding: 10px;
  border-radius: 14px;
  background: var(--bg);
  border: 1px solid var(--border);
}
.picker-tabs {
  display: flex;
  gap: 4px;
  padding: 3px;
  margin-bottom: 10px;
  border-radius: 10px;
  background: #E9EDF5;
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
}
.picker-tab {
  flex: 1 0 auto;
  min-width: 0;
  padding: 7px 10px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--text-secondary);
  font-family: inherit;
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}
.picker-tab.active {
  background: var(--card);
  color: var(--primary);
  font-weight: 600;
  box-shadow: 0 1px 3px rgba(16, 24, 40, 0.1);
}

.picker-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 8px;
  padding: 2px;
}
.picker-cell {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 8px 2px 6px;
  border: 1.5px solid transparent;
  border-radius: 12px;
  background: var(--card);
  font-family: inherit;
  cursor: pointer;
  transition: border-color 0.15s, background 0.15s, transform 0.12s;
}
.picker-cell:active {
  transform: scale(0.96);
}
.picker-cell.selected {
  border-color: var(--primary);
  background: var(--primary-light);
}
.picker-cell-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  font-size: 24px;
  line-height: 1;
}
.picker-cell-icon :deep(.glyph-icon),
.picker-cell-icon :deep(.biz-icon) {
  width: 32px;
  height: 32px;
  border-radius: 10px;
  vertical-align: 0;
  box-shadow: none;
}
.picker-cell-icon :deep(svg) {
  width: 64%;
  height: 64%;
}
.picker-cell-icon :deep(.biz-text) {
  font-size: 13px;
}
.picker-cell-label {
  max-width: 100%;
  font-size: 10px;
  line-height: 1.2;
  color: var(--text-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.picker-cell.selected .picker-cell-label {
  color: var(--primary);
  font-weight: 600;
}
.picker-check {
  position: absolute;
  top: 4px;
  right: 4px;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: var(--primary);
  color: #fff;
  font-size: 9px;
  line-height: 1;
  display: flex;
  align-items: center;
  justify-content: center;
}

.picker-enter-active,
.picker-leave-active {
  transition: opacity 0.15s ease, transform 0.15s ease;
}
.picker-enter-from,
.picker-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}
</style>

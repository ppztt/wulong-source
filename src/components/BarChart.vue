<template>
  <div class="bar-chart-wrap">
    <!-- 点选读数：默认不选，点某根柱子后在顶部显示该期数值 -->
    <div class="bc-info" :class="{ on: activeItem }">
      <template v-if="activeItem">
        <span class="bc-label">{{ activeItem.label }}</span>
        <span class="bc-value">¥{{ fmtFull(activeItem.value) }}</span>
      </template>
      <span v-else class="bc-hint">点柱子看当期金额</span>
    </div>
    <div class="bar-chart-scroll">
      <svg :width="svgWidth" :height="height" class="bar-chart" @click="onTap">
        <!-- 基线 -->
        <line :x1="0" :y1="baseY" :x2="svgWidth" :y2="baseY" stroke="var(--border)" stroke-width="1" />

        <g v-for="(item, i) in data" :key="item.key || i">
          <rect
            :x="i * slot + (slot - barWidth) / 2"
            :y="barY(item.value)"
            :width="barWidth"
            :height="barHeight(item.value)"
            rx="3"
            :fill="color"
            :opacity="barOpacity(item, i)"
          />
          <text
            v-if="showValue(i)"
            :x="i * slot + slot / 2"
            :y="barY(item.value) - 4"
            text-anchor="middle"
            class="value-label"
          >{{ shortValue(item.value) }}</text>
          <text
            v-if="showLabel(i)"
            :x="i * slot + slot / 2"
            :y="height - 4"
            text-anchor="middle"
            class="axis-label"
          >{{ item.label }}</text>
        </g>
      </svg>
    </div>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue'

const props = defineProps({
  data: { type: Array, default: () => [] },
  height: { type: Number, default: 140 },
  color: { type: String, default: 'var(--primary)' }
})

const slot = 28
const barWidth = 14
const labelArea = 18
const topPad = 16

// 点选中的柱子；数据变化时重置，避免指到旧期
const activeIndex = ref(-1)
watch(() => props.data, () => { activeIndex.value = -1 })
const activeItem = computed(() =>
  activeIndex.value >= 0 ? props.data[activeIndex.value] : null
)

function onTap(event) {
  const rect = event.currentTarget.getBoundingClientRect()
  if (!rect.width) return
  const x = (event.clientX - rect.left) * (svgWidth.value / rect.width)
  const i = Math.floor(x / slot)
  activeIndex.value = (i >= 0 && i < props.data.length) ? i : -1
}

function barOpacity(item, i) {
  if (!(Number(item.value) > 0)) return 0.18
  if (activeIndex.value === -1 || activeIndex.value === i) return 1
  return 0.35
}

function fmtFull(value) {
  return (Number(value) || 0).toFixed(2)
}

const svgWidth = computed(() => Math.max(props.data.length * slot, 240))

const maxValue = computed(() =>
  props.data.reduce((max, d) => Math.max(max, Number(d.value) || 0), 0)
)

const baseY = computed(() => props.height - labelArea)
const plotHeight = computed(() => baseY.value - topPad)

function barHeight(value) {
  const v = Number(value) || 0
  if (!maxValue.value || v <= 0) return 0
  return Math.max(1, (v / maxValue.value) * plotHeight.value)
}
function barY(value) {
  return baseY.value - barHeight(value)
}

// 柱子多时隔几个显示一个标签，避免文字重叠
const labelStep = computed(() => Math.ceil(props.data.length / 7))

function showLabel(index) {
  if (props.data.length <= 8) return true
  return index % labelStep.value === 0
}
// 柱子不多时直接在柱顶标数值；选中的那根无论多少都标
function showValue(index) {
  if (index === activeIndex.value) return Number(props.data[index]?.value) > 0
  if (props.data.length > 10) return false
  const item = props.data[index]
  return item && Number(item.value) > 0
}
function shortValue(value) {
  const v = Number(value) || 0
  if (v >= 10000) return `${(v / 10000).toFixed(1)}w`
  if (v >= 1000) return `${(v / 1000).toFixed(1)}k`
  return String(Math.round(v))
}
</script>

<style scoped>
.bar-chart-wrap {
  width: 100%;
}
.bc-info {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-height: 20px;
  margin-bottom: 4px;
  font-size: 12px;
}
.bc-hint {
  color: var(--text-tertiary);
  font-size: 11px;
}
.bc-label {
  color: var(--text-secondary);
}
.bc-value {
  font-weight: 700;
  color: var(--text);
  letter-spacing: -0.2px;
}
.bar-chart-scroll {
  width: 100%;
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
}
.bar-chart {
  display: block;
  min-width: 100%;
  cursor: pointer;
}
.axis-label {
  font-size: 9px;
  fill: var(--text-secondary);
}
.value-label {
  font-size: 9px;
  fill: var(--text-secondary);
}
</style>

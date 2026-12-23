<template>
  <div class="line-chart-wrap">
    <!-- 选中点的读数：默认落在最新一点，点图上任意位置切到最近的点 -->
    <div class="lc-info">
      <span class="lc-date">{{ activeItem ? activeItem.date : '' }}</span>
      <span class="lc-readout">
        <span
          v-if="showDelta && activeDelta !== null"
          class="lc-delta"
          :class="{ up: activeDelta > 0, down: activeDelta < 0 }"
        >{{ fmtDelta(activeDelta) }}</span>
        <span class="lc-value" :class="{ down: activeValue < 0 }">{{ fmtFull(activeValue) }}</span>
      </span>
    </div>
    <svg
      :viewBox="`0 0 ${W} ${height}`"
      class="lc-svg"
      role="img"
      @click="onTap"
    >
      <defs>
        <linearGradient :id="gradId" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" :stop-color="color" stop-opacity="0.24" />
          <stop offset="100%" :stop-color="color" stop-opacity="0.02" />
        </linearGradient>
      </defs>

      <!-- 横向参考线与刻度 -->
      <g v-for="g in gridLines" :key="g.key">
        <line
          :x1="pad.left"
          :x2="W - pad.right"
          :y1="g.y"
          :y2="g.y"
          stroke="var(--divider)"
          stroke-width="1"
          stroke-dasharray="3 3"
        />
        <text :x="pad.left - 5" :y="g.y + 3" text-anchor="end" class="lc-axis">{{ g.label }}</text>
      </g>

      <!-- 零轴：净资产为负时能一眼看出正负分界 -->
      <line
        v-if="zeroLine !== null"
        :x1="pad.left"
        :x2="W - pad.right"
        :y1="zeroLine"
        :y2="zeroLine"
        stroke="var(--border)"
        stroke-width="1"
      />

      <path v-if="areaPath" :d="areaPath" :fill="`url(#${gradId})`" />
      <polyline
        v-if="linePoints"
        :points="linePoints"
        fill="none"
        :stroke="color"
        stroke-width="2"
        stroke-linejoin="round"
        stroke-linecap="round"
      />

      <!-- 选中点的竖线与圆点 -->
      <template v-if="activePoint">
        <line
          :x1="activePoint.x"
          :x2="activePoint.x"
          :y1="pad.top"
          :y2="height - pad.bottom"
          stroke="var(--border)"
          stroke-width="1"
        />
        <circle
          :cx="activePoint.x"
          :cy="activePoint.y"
          r="4"
          :fill="color"
          stroke="#fff"
          stroke-width="1.5"
        />
      </template>

      <circle
        v-for="(p, i) in points"
        :key="i"
        :cx="p.x"
        :cy="p.y"
        r="2.2"
        :fill="color"
        :opacity="i === activeIndex ? 0 : 0.85"
      />

      <text
        v-for="p in xLabels"
        :key="p.index"
        :x="p.x"
        :y="height - 5"
        text-anchor="middle"
        class="lc-xlabel"
      >{{ p.label }}</text>
    </svg>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue'

const props = defineProps({
  // 每一项：{ key?, label, value, date? }，按时间从早到晚
  data: { type: Array, default: () => [] },
  height: { type: Number, default: 150 },
  color: { type: String, default: 'var(--primary)' },
  // 读数条里额外显示当前点较上一点的变动（明细页用）
  showDelta: { type: Boolean, default: false }
})

const W = 320
const pad = { left: 40, right: 10, top: 10, bottom: 20 }
const gradId = `lc-grad-${Math.random().toString(36).slice(2, 8)}`

const activeIndex = ref(-1)
watch(() => props.data.length, (len) => {
  activeIndex.value = len ? len - 1 : -1
}, { immediate: true })

const values = computed(() => props.data.map(d => Number(d.value) || 0))

// 上下各留一点余量，曲线不贴边；只有一个水平值时人为撑开范围
const bounds = computed(() => {
  const vals = values.value
  if (!vals.length) return { min: 0, max: 0 }
  let min = Math.min(...vals)
  let max = Math.max(...vals)
  if (min === max) {
    const padV = Math.max(Math.abs(min) * 0.05, 1)
    min -= padV
    max += padV
  } else {
    const padV = (max - min) * 0.12
    min -= padV
    max += padV
  }
  return { min, max }
})

const plotW = W - pad.left - pad.right
const plotH = computed(() => props.height - pad.top - pad.bottom)

function yOf(v) {
  const { min, max } = bounds.value
  const ratio = max === min ? 0.5 : (v - min) / (max - min)
  return pad.top + (1 - ratio) * plotH.value
}
function xOf(i) {
  const n = props.data.length
  if (n <= 1) return pad.left + plotW / 2
  return pad.left + (i / (n - 1)) * plotW
}

const points = computed(() =>
  values.value.map((v, i) => ({ x: xOf(i), y: yOf(v), value: v }))
)

const linePoints = computed(() =>
  points.value.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
)

const areaPath = computed(() => {
  const pts = points.value
  if (pts.length < 2) return ''
  const baseY = pad.top + plotH.value
  const first = pts[0]
  const last = pts[pts.length - 1]
  return `M ${first.x.toFixed(1)} ${first.y.toFixed(1)} `
    + pts.slice(1).map(p => `L ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ')
    + ` L ${last.x.toFixed(1)} ${baseY.toFixed(1)} L ${first.x.toFixed(1)} ${baseY.toFixed(1)} Z`
})

// 净资产的上下限可能跨 0，画一条零轴更直观
const zeroLine = computed(() => {
  const { min, max } = bounds.value
  if (min >= 0 || max <= 0) return null
  return yOf(0)
})

const gridLines = computed(() => {
  const { min, max } = bounds.value
  if (!values.value.length) return []
  const mid = (min + max) / 2
  return [
    { key: 'max', y: yOf(max), label: fmtAxis(max) },
    { key: 'mid', y: yOf(mid), label: fmtAxis(mid) },
    { key: 'min', y: yOf(min), label: fmtAxis(min) }
  ]
})

// 横轴标签：点多时隔几个显示一个，并始终保留最后一个
const xLabels = computed(() => {
  const list = props.data
  const n = list.length
  if (!n) return []
  if (n <= 8) {
    return list.map((d, i) => ({ index: i, x: xOf(i), label: d.label || '' }))
  }
  const step = Math.max(2, Math.ceil((n - 1) / 4))
  const picked = []
  for (let i = 0; i < n; i += step) picked.push(i)
  if (picked[picked.length - 1] !== n - 1) picked.push(n - 1)
  return picked.map(i => ({ index: i, x: xOf(i), label: list[i].label || '' }))
})

const activeItem = computed(() => props.data[activeIndex.value] || null)
const activeValue = computed(() => Number(activeItem.value?.value) || 0)
const activePoint = computed(() => points.value[activeIndex.value] || null)
const activeDelta = computed(() => {
  const i = activeIndex.value
  if (i <= 0) return null
  const cur = values.value[i]
  const prev = values.value[i - 1]
  if (cur === undefined || prev === undefined) return null
  return cur - prev
})

function fmtAxis(v) {
  const n = Number(v) || 0
  const abs = Math.abs(n)
  if (abs >= 10000) return `${(n / 10000).toFixed(abs >= 100000 ? 0 : 1)}万`
  return String(Math.round(n))
}
function fmtFull(v) {
  const n = Number(v) || 0
  return (n < 0 ? '-¥' : '¥') + Math.abs(n).toFixed(2)
}
function fmtDelta(v) {
  const n = Number(v) || 0
  if (Math.abs(n) < 0.005) return '持平'
  return `${n > 0 ? '+' : '-'}¥${Math.abs(n).toFixed(2)}`
}

function onTap(event) {
  const n = props.data.length
  if (!n) return
  const rect = event.currentTarget.getBoundingClientRect()
  if (!rect.width) return
  const x = ((event.clientX - rect.left) / rect.width) * W
  let best = 0
  let bestDist = Infinity
  points.value.forEach((p, i) => {
    const dist = Math.abs(p.x - x)
    if (dist < bestDist) {
      bestDist = dist
      best = i
    }
  })
  activeIndex.value = best
}
</script>

<style scoped>
.line-chart-wrap {
  width: 100%;
  /* 宽屏下限制图宽，避免按比例把折线拉得过高 */
  max-width: 520px;
  margin: 0 auto;
}
.lc-info {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 4px;
  font-size: 11px;
  color: var(--text-secondary);
}
.lc-readout {
  display: flex;
  align-items: baseline;
  gap: 8px;
}
.lc-delta {
  font-size: 11px;
  color: var(--text-secondary);
}
.lc-delta.up { color: var(--success); }
.lc-delta.down { color: var(--danger); }
.lc-value {
  font-size: 14px;
  font-weight: 700;
  color: var(--text);
  letter-spacing: -0.2px;
}
.lc-value.down {
  color: var(--danger);
}
.lc-svg {
  display: block;
  width: 100%;
  height: auto;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}
.lc-axis {
  font-size: 9px;
  fill: var(--text-secondary);
}
.lc-xlabel {
  font-size: 9px;
  fill: var(--text-secondary);
}
</style>

<template>
  <div class="nw-page">
    <div class="page-header">
      <span class="back-btn" @click="goBack">← 返回</span>
      <span>净资产趋势</span>
    </div>

    <div v-if="!loaded" class="empty-state">
      <div class="emoji">📈</div>
      <div class="text">加载中…</div>
    </div>

    <template v-else>
      <div v-if="!valuedAccounts.length" class="empty-state">
        <div class="emoji">💳</div>
        <div class="text">还没有账户</div>
        <div class="empty-hint">先在账户页添加账户，就能看到净资产趋势</div>
      </div>

      <template v-else>
        <!-- 区间概览：期末净资产 + 区间变化 + 最高最低 -->
        <div v-if="summary" class="nw-hero">
          <div class="nw-hero-label">
            <span>{{ periodValueLabel }}</span>
            <span class="nw-hero-date">{{ summary.latest.date }}</span>
          </div>
          <div class="nw-hero-value" :class="{ negative: summary.latest.value < 0 }">
            {{ moneyText(summary.latest.value) }}
          </div>
          <div class="nw-hero-change">
            <span class="change-label">较区间期初</span>
            <span class="change-num" :class="deltaClass(summary.diff)">{{ deltaText(summary.diff) }}</span>
            <span v-if="summary.pct !== null" :class="deltaClass(summary.diff)">{{ pctText(summary.pct) }}</span>
          </div>
          <div v-if="summary.latest.date !== today && netNow !== null" class="nw-hero-current">
            当前净资产 {{ moneyText(netNow) }}
          </div>
          <div class="nw-hero-grid">
            <div class="nw-stat">
              <span class="k">区间最高</span>
              <span class="v">{{ moneyText(summary.high.value) }}</span>
              <span class="d">{{ summary.high.date }}</span>
            </div>
            <div class="nw-stat">
              <span class="k">区间最低</span>
              <span class="v">{{ moneyText(summary.low.value) }}</span>
              <span class="d">{{ summary.low.date }}</span>
            </div>
            <div class="nw-stat">
              <span class="k">统计点数</span>
              <span class="v">{{ series.length }}</span>
              <span class="d">{{ granularityLabel }}</span>
            </div>
          </div>
        </div>

        <!-- 粒度与区间切换：按日看月、按月看年、按年看全部 -->
        <div class="nw-controls">
          <div class="gran-seg">
            <button
              v-for="opt in granularityOptions"
              :key="opt.key"
              type="button"
              class="gran-btn"
              :class="{ active: granularity === opt.key }"
              @click="granularity = opt.key"
            >{{ opt.label }}</button>
          </div>
          <div class="period-nav">
            <button
              v-if="granularity !== 'year'"
              type="button"
              class="period-arrow"
              :disabled="!windowRange.canPrev"
              :aria-label="'上一' + periodUnit"
              @click="shiftPeriod(-1)"
            >‹</button>
            <span class="period-label">{{ windowRange.label }}</span>
            <button
              v-if="granularity !== 'year'"
              type="button"
              class="period-arrow"
              :disabled="!windowRange.canNext"
              :aria-label="'下一' + periodUnit"
              @click="shiftPeriod(1)"
            >›</button>
          </div>
        </div>

        <!-- 趋势图 -->
        <div class="card">
          <div class="card-title">
            <span>净资产余额趋势</span>
            <span class="card-sub">{{ actualRangeLabel }}</span>
          </div>
          <LineChart v-if="series.length" :data="series" :height="230" show-delta />
          <div v-else class="chart-empty">暂无数据</div>
          <div class="nw-hint">
            点图上任意位置看该点日期与金额；以当前净资产倒推：某期净资产 = 当前净资产 − 之后净收支，转账不计，投资市值以当前行情为锚
          </div>
        </div>

        <!-- 逐期余额明细 -->
        <div v-if="rows.length" class="card nw-list-card">
          <div class="card-title">
            <span>余额明细</span>
            <span class="card-sub">从新到旧 · 较上期</span>
          </div>
          <div v-for="row in rows" :key="row.key" class="nw-row">
            <div class="nw-row-left">
              <span class="nw-row-main">{{ row.main }}</span>
              <span class="nw-row-date">{{ row.date }}</span>
            </div>
            <div class="nw-row-right">
              <span class="nw-row-val" :class="{ negative: row.value < 0 }">{{ moneyText(row.value) }}</span>
              <span class="nw-row-delta" :class="deltaClass(row.delta)">{{ deltaText(row.delta) }}</span>
            </div>
          </div>
        </div>
      </template>
    </template>

    <div v-if="toastMsg" class="toast">{{ toastMsg }}</div>
  </div>
</template>

<script setup>
import { ref, computed, watch, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import LineChart from '../components/LineChart.vue'
import { getTransactions, getAccounts } from '../db'
import { valueAccounts, summarizeAccounts, buildNetWorthSeries, netWorthAtDate } from '../utils/accountValuation'
import { todayStr, fmtMoney } from '../utils/finance'
import { goBack as navigateBack } from '../utils/backNavigation'

const route = useRoute()
const router = useRouter()

const loaded = ref(false)
const toastMsg = ref('')
const transactions = ref([])
const valuedAccounts = ref([])
const netReady = ref(false)

const today = todayStr()
const currentYear = Number(today.slice(0, 4))
const currentYM = today.slice(0, 7)

const granularityOptions = [
  { key: 'day', label: '按日' },
  { key: 'month', label: '按月' },
  { key: 'year', label: '按年' }
]

function initialGranularity() {
  const raw = String(route.query.granularity || '')
  return ['day', 'month', 'year'].includes(raw) ? raw : 'month'
}
const granularity = ref(initialGranularity())
watch(() => route.query.granularity, () => {
  granularity.value = initialGranularity()
})
// 切换粒度同步回地址栏，刷新或分享后仍停在同一视角
watch(granularity, (g) => {
  if (String(route.query.granularity || '') !== g) {
    router.replace({ query: { ...route.query, granularity: g } })
  }
})

// 各粒度分别记住自己翻到的位置
const dayMonth = ref(currentYM) // 按日：看哪个月的每一天
const monthYear = ref(currentYear) // 按月：看哪一年的各月

const netNow = computed(() =>
  valuedAccounts.value.length ? summarizeAccounts(valuedAccounts.value).net : null
)

// 有流水的最早年份；没有流水时按近 5 年兜底，最多看近 10 年
const earliestYear = computed(() => {
  let min = currentYear
  for (const t of transactions.value) {
    if (!t || (t.type !== 'income' && t.type !== 'expense')) continue
    const y = Number(String(t.date || '').slice(0, 4))
    if (y > 1900 && y < min) min = y
  }
  return min
})
const minYear = computed(() => {
  const base = Math.min(earliestYear.value, currentYear - 4)
  return Math.max(base, currentYear - 9)
})

const windowRange = computed(() => {
  const g = granularity.value
  if (g === 'day') {
    const [y, m] = dayMonth.value.split('-').map(Number)
    const endDay = new Date(y, m, 0).getDate()
    return {
      start: `${y}-${pad2(m)}-01`,
      end: `${y}-${pad2(m)}-${pad2(endDay)}`,
      label: `${y}年${m}月`,
      canPrev: dayMonth.value > `${minYear.value}-01`,
      canNext: dayMonth.value < currentYM
    }
  }
  if (g === 'month') {
    const y = monthYear.value
    return {
      start: `${y}-01-01`,
      end: `${y}-12-31`,
      label: `${y}年`,
      canPrev: y > minYear.value,
      canNext: y < currentYear
    }
  }
  const sy = minYear.value
  const label = sy === currentYear ? `${currentYear}年` : `${sy}–${currentYear}年`
  return {
    start: `${sy}-01-01`,
    end: `${currentYear}-12-31`,
    label,
    canPrev: false,
    canNext: false
  }
})

const series = computed(() => {
  if (!netReady.value || netNow.value === null || !valuedAccounts.value.length) return []
  return buildNetWorthSeries({
    accounts: valuedAccounts.value,
    transactions: transactions.value,
    netNow: netNow.value,
    today,
    granularity: granularity.value,
    startDate: windowRange.value.start,
    endDate: windowRange.value.end
  })
})

// 区间开始日前一天的净资产，作为「较区间期初」的基准
const beforeValue = computed(() => {
  if (!netReady.value || netNow.value === null) return null
  return netWorthAtDate({
    transactions: transactions.value,
    netNow: netNow.value,
    today,
    date: addDays(windowRange.value.start, -1)
  })
})

const summary = computed(() => {
  const list = series.value
  if (!list.length) return null
  let high = list[0]
  let low = list[0]
  for (const p of list) {
    if (p.value > high.value) high = p
    if (p.value < low.value) low = p
  }
  const latest = list[list.length - 1]
  const base = beforeValue.value
  const diff = base === null || base === undefined ? null : latest.value - base
  const pct = base && diff !== null ? (diff / Math.abs(base)) * 100 : null
  return { latest, high, low, diff, pct }
})

const rows = computed(() => {
  const list = series.value
  return list.map((p, i) => {
    const prev = i === 0 ? beforeValue.value : list[i - 1].value
    const delta = prev === null || prev === undefined ? null : p.value - prev
    return { ...p, delta, main: pointMainLabel(p) }
  }).reverse()
})

const actualRangeLabel = computed(() => {
  if (!series.value.length) return ''
  const first = series.value[0].date
  const last = series.value[series.value.length - 1].date
  return first === last ? first : `${first} ~ ${last}`
})

const granularityLabel = computed(() => ({
  day: '按日',
  month: '按月',
  year: '按年'
}[granularity.value] || ''))

const periodUnit = computed(() => (granularity.value === 'day' ? '月' : '年'))
const periodValueLabel = computed(() => ({
  day: '当日净资产',
  month: '月末净资产',
  year: '年末净资产'
}[granularity.value] || '净资产'))

function pad2(n) {
  return String(n).padStart(2, '0')
}

function addDays(dateStr, delta) {
  const [y, m, d] = String(dateStr).split('-').map(Number)
  const dt = new Date(y, m - 1, d + delta)
  return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`
}

function shiftMonthStr(ym, delta) {
  const [y, m] = ym.split('-').map(Number)
  const dt = new Date(y, m - 1 + delta, 1)
  return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}`
}

function pointMainLabel(point) {
  if (granularity.value === 'day') {
    const [, m, d] = point.date.split('-').map(Number)
    return `${m}月${d}日`
  }
  if (granularity.value === 'month') {
    return `${Number(point.date.slice(5, 7))}月`
  }
  return `${point.key}年`
}

function shiftPeriod(delta) {
  if (granularity.value === 'day') {
    const next = shiftMonthStr(dayMonth.value, delta)
    if (next <= currentYM && next >= `${minYear.value}-01`) dayMonth.value = next
  } else if (granularity.value === 'month') {
    const next = monthYear.value + delta
    if (next <= currentYear && next >= minYear.value) monthYear.value = next
  }
}

function moneyText(v) {
  const n = Number(v) || 0
  return (n < 0 ? '-¥' : '¥') + fmtMoney(Math.abs(n))
}

function deltaText(delta) {
  if (delta === null || delta === undefined) return '—'
  if (Math.abs(delta) < 0.005) return '持平'
  return `${delta > 0 ? '+' : '-'}¥${fmtMoney(Math.abs(delta))}`
}

function deltaClass(delta) {
  if (delta === null || delta === undefined || Math.abs(delta) < 0.005) return 'flat'
  return delta > 0 ? 'up' : 'down'
}

function pctText(pct) {
  const v = Number(pct) || 0
  return `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`
}

function showToast(msg) {
  toastMsg.value = msg
  setTimeout(() => { toastMsg.value = '' }, 2000)
}

function goBack() {
  if (!navigateBack(router, route.path)) router.replace('/statistics')
}

onMounted(async () => {
  try {
    transactions.value = await getTransactions()
  } catch (e) {
    showToast('加载失败: ' + e.message)
  }
  try {
    valuedAccounts.value = await valueAccounts(await getAccounts())
    netReady.value = true
  } catch {
    netReady.value = false
  }
  loaded.value = true
})
</script>

<style scoped>
.nw-page {
  min-height: 100%;
  padding-bottom: 24px;
}
/* 二级页统一模式：标题居中、返回固定在左侧 */
.page-header {
  position: relative;
}
.back-btn {
  position: absolute;
  left: 12px;
  top: 50%;
  transform: translateY(-50%);
  font-size: 14px;
  font-weight: 400;
  cursor: pointer;
  padding: 4px 8px;
}

/* 概览：与账户页净资产呼应，但用浅色卡承载区间统计 */
.nw-hero {
  margin: 4px 16px 12px;
  padding: 18px;
  border-radius: var(--radius-lg);
  background: var(--card);
  border: 1px solid var(--border);
  box-shadow: 0 1px 2px rgba(16, 24, 40, 0.03);
}
.nw-hero-label {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  font-size: 12px;
  color: var(--text-secondary);
}
.nw-hero-date {
  font-size: 11px;
  color: var(--text-tertiary);
}
.nw-hero-value {
  margin-top: 6px;
  font-size: 29px;
  font-weight: 750;
  letter-spacing: -0.7px;
  line-height: 1.15;
}
.nw-hero-value.negative {
  color: var(--danger);
}
.nw-hero-change {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
  font-size: 12px;
}
.change-label {
  color: var(--text-secondary);
}
.change-num {
  font-weight: 700;
  font-size: 13px;
}
.nw-hero-change .up { color: var(--success); }
.nw-hero-change .down { color: var(--danger); }
.nw-hero-change .flat { color: var(--text-secondary); }
.nw-hero-current {
  margin-top: 4px;
  font-size: 11px;
  color: var(--text-tertiary);
}
.nw-hero-grid {
  display: flex;
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--divider);
}
.nw-stat {
  flex: 1;
  min-width: 0;
  padding: 0 6px;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.nw-stat:first-child { padding-left: 0; }
.nw-stat + .nw-stat {
  border-left: 1px solid var(--divider);
}
.nw-stat .k {
  font-size: 11px;
  color: var(--text-secondary);
}
.nw-stat .v {
  font-size: 13px;
  font-weight: 700;
  letter-spacing: -0.2px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.nw-stat .d {
  font-size: 10px;
  color: var(--text-tertiary);
}

/* 粒度与区间切换 */
.nw-controls {
  margin: 0 16px 12px;
  padding: 12px;
  border-radius: var(--radius-lg);
  background: var(--card);
  border: 1px solid var(--border);
  box-shadow: 0 1px 2px rgba(16, 24, 40, 0.03);
}
.gran-seg {
  display: flex;
  padding: 3px;
  border-radius: 12px;
  background: var(--bg);
}
.gran-btn {
  flex: 1;
  padding: 8px 4px;
  border: none;
  border-radius: 9px;
  background: transparent;
  color: var(--text-secondary);
  font-family: inherit;
  font-size: 13px;
  cursor: pointer;
  transition: background 0.18s, color 0.18s, box-shadow 0.18s;
}
.gran-btn.active {
  background: var(--card);
  color: var(--primary);
  font-weight: 650;
  box-shadow: 0 1px 4px rgba(16, 24, 40, 0.1);
}
.period-nav {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 10px;
}
.period-arrow {
  width: 36px;
  height: 34px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--card);
  color: var(--text);
  font-family: inherit;
  font-size: 20px;
  line-height: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background 0.15s, opacity 0.15s;
}
.period-arrow:active:not(:disabled) {
  background: var(--bg);
}
.period-arrow:disabled {
  opacity: 0.35;
  cursor: default;
}
.period-label {
  flex: 1;
  text-align: center;
  font-size: 15px;
  font-weight: 650;
  letter-spacing: -0.2px;
}

/* 图表与明细卡 */
.card-title {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  font-size: 14px;
  font-weight: 600;
  margin-bottom: 12px;
}
.card-sub {
  font-size: 11px;
  font-weight: 400;
  color: var(--text-secondary);
  white-space: nowrap;
}
.chart-empty {
  text-align: center;
  padding: 24px 0;
  font-size: 12px;
  color: var(--text-secondary);
}
.nw-hint {
  margin-top: 6px;
  font-size: 10px;
  line-height: 1.5;
  color: var(--text-tertiary);
}
.nw-list-card {
  padding-bottom: 6px;
}
.nw-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 0;
  border-top: 1px solid var(--divider);
}
.nw-row-left {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.nw-row-main {
  font-size: 13px;
  font-weight: 600;
  color: var(--text);
}
.nw-row-date {
  font-size: 11px;
  color: var(--text-tertiary);
}
.nw-row-right {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
}
.nw-row-val {
  font-size: 14px;
  font-weight: 700;
  letter-spacing: -0.2px;
}
.nw-row-val.negative {
  color: var(--danger);
}
.nw-row-delta {
  font-size: 11px;
}
.nw-row-delta.up { color: var(--success); }
.nw-row-delta.down { color: var(--danger); }
.nw-row-delta.flat { color: var(--text-tertiary); }
</style>

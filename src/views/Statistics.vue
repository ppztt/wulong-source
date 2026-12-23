<template>
  <div class="stats-page">
    <div class="page-header tab-header">报表</div>

    <!-- 区间切换 -->
    <div class="range-bar">
      <span
        v-for="preset in presets"
        :key="preset.key"
        class="range-chip"
        :class="{ active: activePreset === preset.key }"
        @click="selectPreset(preset)"
      >{{ preset.label }}</span>
      <span class="range-chip" :class="{ active: activePreset === 'custom' }" @click="activePreset = 'custom'">自定义</span>
    </div>

    <div v-if="activePreset === 'custom'" class="custom-range">
      <input class="form-input" type="date" v-model="customStart" />
      <span class="range-sep">至</span>
      <input class="form-input" type="date" v-model="customEnd" />
    </div>

    <div class="range-hint">{{ range.start }} ~ {{ range.end }}</div>

    <!-- 收支概览 -->
    <div v-if="loading" class="skeleton sk-summary"></div>
    <div v-else class="summary">
      <div class="summary-item">
        <div class="label">支出</div>
        <div class="value expense">¥{{ fmt(totals.expense) }}</div>
        <div class="delta" :class="deltaClass(compare.expense.diff, true)">
          {{ compareText(compare.expense, true) }}
        </div>
      </div>
      <div class="summary-item">
        <div class="label">收入</div>
        <div class="value income">¥{{ fmt(totals.income) }}</div>
        <div class="delta" :class="deltaClass(compare.income.diff, false)">
          {{ compareText(compare.income, false) }}
        </div>
      </div>
      <div class="summary-item">
        <div class="label">结余</div>
        <div class="value" :class="totals.balance >= 0 ? 'income' : 'expense'">
          ¥{{ fmt(totals.balance) }}
        </div>
        <div class="delta muted">日均支出 ¥{{ fmt(dailyAverage) }}</div>
      </div>
    </div>

    <!-- 自动入账的盈亏会进收支统计，但预算里不算消费，这里点明，避免两边数字对不上 -->
    <div v-if="autoSummary" class="auto-note">
      含自动入账的基金盈亏：收入 ¥{{ fmt(autoSummary.income) }}、支出 ¥{{ fmt(autoSummary.expense) }}，这部分不计入预算
    </div>

    <!-- 投资已实现盈亏：卖出交易已存 realized_pnl，按当前区间汇总 -->
    <div v-if="!loading && hasRealizedPnl" class="card realized-card">
      <div class="card-title">
        <span>投资已实现盈亏</span>
        <span class="card-sub">{{ range.start }} ~ {{ range.end }}</span>
      </div>
      <div class="realized-row">
        <div class="realized-item">
          <span class="k">区间已实现</span>
          <span class="v" :class="realizedPnl.total > 0 ? 'income' : realizedPnl.total < 0 ? 'expense' : ''">
            {{ realizedPnl.total >= 0 ? '+' : '-' }}¥{{ fmt(Math.abs(realizedPnl.total)) }}
          </span>
        </div>
        <div class="realized-item">
          <span class="k">盈利 / 亏损</span>
          <span class="v">{{ realizedPnl.profitCount }} / {{ realizedPnl.lossCount }} 笔</span>
        </div>
        <div class="realized-item">
          <span class="k">卖出笔数</span>
          <span class="v">{{ realizedPnl.count }} 笔</span>
        </div>
      </div>
      <div class="net-hint">按卖出时平均成本价与赎回费估算，不计入收支统计与预算</div>
    </div>

    <!-- 投资组合概览：当前持仓市值 / 成本 / 浮动盈亏 / 累计已实现 + 持仓占比 -->
    <div v-if="!loading && hasPortfolio" class="card portfolio-card">
      <div class="card-title">
        <span>投资组合</span>
        <span class="card-sub">按当前行情 · {{ portfolio.rows.length }} 个账户</span>
      </div>
      <div class="portfolio-grid">
        <div class="pf-item">
          <span class="k">总市值</span>
          <span class="v">¥{{ fmt(portfolio.totalValue) }}</span>
        </div>
        <div class="pf-item">
          <span class="k">持仓成本</span>
          <span class="v">¥{{ fmt(portfolio.totalCost) }}</span>
        </div>
        <div class="pf-item">
          <span class="k">浮动盈亏</span>
          <span class="v" :class="profitClass(portfolio.floating)">
            {{ signedMoney(portfolio.floating) }}<em v-if="portfolio.floatingRate !== null"> {{ signedPercent(portfolio.floatingRate) }}</em>
          </span>
        </div>
        <div class="pf-item">
          <span class="k">累计已实现</span>
          <span class="v" :class="profitClass(portfolio.realizedAll)">{{ signedMoney(portfolio.realizedAll) }}</span>
        </div>
      </div>
      <div class="holding-list">
        <div
          v-for="row in portfolio.rows"
          :key="row.id"
          class="holding-row"
          @click="router.push(`/accounts/${row.id}`)"
        >
          <div class="holding-head">
            <span class="holding-name">{{ row.name }} <em>{{ row.market === 'gold' ? '黄金' : '基金' }}</em></span>
            <span class="holding-val">¥{{ fmt(row.value) }}</span>
          </div>
          <div class="holding-bar">
            <div class="holding-fill" :style="{ width: Math.min(row.weight, 100) + '%' }"></div>
          </div>
          <div class="holding-foot">
            <span>{{ row.weight.toFixed(1) }}% 仓位</span>
            <span :class="profitClass(row.profit)">
              {{ signedMoney(row.profit) }}<template v-if="row.rate !== null && row.rate !== undefined"> · {{ signedPercent(row.rate) }}</template>
            </span>
          </div>
        </div>
      </div>
      <div v-if="portfolio.totalCost <= 0" class="net-hint">部分账户还没填成本价，浮动盈亏与收益率为 0</div>
    </div>

    <!-- 异常波动：只在看本月时出现，其他区间没有「上月同期」可比 -->
    <div v-if="spikes.length" class="spike-card">
      <div class="spike-head">
        <span>比上月同期多花了</span>
        <span class="spike-sub">按分类</span>
      </div>
      <div v-for="row in spikes" :key="row.name" class="spike-row">
        <span class="spike-name">{{ row.name }}</span>
        <span class="spike-diff">+¥{{ fmt(row.diff) }}</span>
        <span class="spike-ratio">{{ spikeRatioText(row) }}</span>
      </div>
    </div>

    <!-- 净资产趋势：按日 / 月 / 年粒度回溯，末点与当前净资产一致；点标题或底部入口进详情页 -->
    <div class="card">
      <div class="card-title net-head tappable" @click="openNetWorthDetail">
        <span>净资产趋势</span>
        <span class="card-sub net-more">{{ netRangeLabel }} · 详情<span class="net-chevron">›</span></span>
      </div>
      <div class="net-granularity">
        <span
          v-for="opt in netGranularityOptions"
          :key="opt.key"
          class="net-chip"
          :class="{ active: netGranularity === opt.key }"
          @click="netGranularity = opt.key"
        >{{ opt.label }}</span>
      </div>
      <LineChart v-if="!loading && netWorthSeries.length" :data="netWorthSeries" :height="150" />
      <div v-else-if="loading" class="skeleton sk-chart"></div>
      <div v-else class="chart-empty">暂无数据</div>
      <div class="net-hint">以当前净资产倒推：某期净资产 = 当前净资产 − 之后净收支；转账不计，投资市值以当前行情为锚</div>
      <div class="net-detail-link tappable" @click="openNetWorthDetail">
        <span>查看详细趋势 · 可按日 / 按月 / 按年翻看</span>
        <span class="net-chevron">›</span>
      </div>
    </div>

    <!-- 支出趋势 -->
    <div class="card">
      <div class="card-title">
        <span>支出趋势</span>
        <span class="card-sub">{{ trendUnit }}<template v-if="trend.length > 9"> · 左右滑动</template></span>
      </div>
      <BarChart v-if="!loading && trend.length" :data="trend" :height="150" />
      <div v-else-if="loading" class="skeleton sk-chart"></div>
      <div v-else class="chart-empty">暂无数据</div>
    </div>

    <!-- 支出构成 -->
    <div class="card">
      <div class="card-title">
        <span>支出构成</span>
        <span class="card-sub">按分类 · 点一行看明细</span>
      </div>
      <div v-if="!loading && categoryRows.length" class="donut-row">
        <DonutChart :data="categoryRows" :size="130" center-label="支出合计" @select="onDonutSelect" />
        <div class="legend">
          <div
            v-for="(row, i) in categoryRows.slice(0, 6)"
            :key="row.id"
            class="legend-item tappable"
            @click="drillInto('category', row)"
          >
            <span class="legend-dot" :style="{ background: colorOf(i) }"></span>
            <span class="legend-name">{{ row.icon }} {{ row.name }}</span>
            <span class="legend-pct">{{ percentOf(row.total) }}%</span>
          </div>
        </div>
      </div>
      <div v-else-if="loading" class="skeleton sk-chart"></div>
      <div v-else class="chart-empty">暂无支出</div>
    </div>

    <!-- 排行列表 -->
    <div class="card">
      <div class="card-title">
        <span>分类排行</span>
        <span class="card-sub">前 10 项 · 点一行看明细</span>
      </div>
      <div v-if="categoryRows.length === 0" class="chart-empty">暂无数据</div>
      <div
        v-for="(row, i) in categoryRows.slice(0, 10)"
        :key="row.id"
        class="rank-row tappable"
        @click="drillInto('category', row)"
      >
        <span class="rank-index">{{ i + 1 }}</span>
        <span class="rank-icon"><AppIcon :icon="row.icon" /></span>
        <div class="rank-info">
          <div class="rank-top">
            <span class="rank-name">{{ row.name }}</span>
            <span class="rank-amount">¥{{ fmt(row.total) }}</span>
          </div>
          <div class="rank-track">
            <div class="rank-fill" :style="{ width: percentOf(row.total) + '%' }"></div>
          </div>
        </div>
        <span class="rank-pct">{{ percentOf(row.total) }}%</span>
        <span class="rank-arrow">›</span>
      </div>
    </div>

    <!-- 账户排行 -->
    <div class="card">
      <div class="card-title">
        <span>账户支出</span>
        <span class="card-sub">按账户</span>
      </div>
      <div v-if="accountRows.length === 0" class="chart-empty">暂无数据</div>
      <div
        v-for="(row, i) in accountRows.slice(0, 10)"
        :key="row.id"
        class="rank-row tappable"
        @click="drillInto('account', row)"
      >
        <span class="rank-index">{{ i + 1 }}</span>
        <span class="rank-icon"><AppIcon :icon="row.icon" /></span>
        <div class="rank-info">
          <div class="rank-top">
            <span class="rank-name">{{ row.name }}</span>
            <span class="rank-amount">¥{{ fmt(row.total) }}</span>
          </div>
          <div class="rank-track">
            <div class="rank-fill account" :style="{ width: accountPercent(row.total) + '%' }"></div>
          </div>
        </div>
        <span class="rank-pct">{{ accountPercent(row.total) }}%</span>
        <span class="rank-arrow">›</span>
      </div>
    </div>

    <!-- 标签排行 -->
    <div v-if="tagRows.length" class="card">
      <div class="card-title">
        <span>标签支出</span>
        <span class="card-sub">多标签账单会重复计入</span>
      </div>
      <div
        v-for="(row, i) in tagRows.slice(0, 10)"
        :key="row.id"
        class="rank-row tappable"
        @click="drillInto('tag', row)"
      >
        <span class="rank-index">{{ i + 1 }}</span>
        <span class="rank-icon">🏷️</span>
        <div class="rank-info">
          <div class="rank-top">
            <span class="rank-name">{{ row.name }}</span>
            <span class="rank-amount">¥{{ fmt(row.total) }}</span>
          </div>
          <div class="rank-track">
            <div class="rank-fill tag" :style="{ width: tagPercent(row.total) + '%' }"></div>
          </div>
        </div>
        <span class="rank-pct">{{ tagPercent(row.total) }}%</span>
        <span class="rank-arrow">›</span>
      </div>
    </div>

    <div v-if="toastMsg" class="toast">{{ toastMsg }}</div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import BarChart from '../components/BarChart.vue'
import DonutChart from '../components/DonutChart.vue'
import LineChart from '../components/LineChart.vue'
import AppIcon from '../components/AppIcon.vue'
import { getTransactions, getAccounts } from '../db'
import { valueAccounts, summarizeAccounts, buildNetWorthSeries } from '../utils/accountValuation'
import {
  presetRanges, rangeTotals, trendSeries, groupByDimension, compareTotals,
  dayCount, shiftPeriod, todayStr, parseDate, toDateStr, dateOf,
  fmtMoney, fmtPercent, findCategorySpikes
} from '../utils/finance'

const transactions = ref([])
const toastMsg = ref('')
const loading = ref(true)
const router = useRouter()
// 净资产现值：要先把投资账户按行情算成市值，否则和账户页的「净资产」对不上
const valuedAccounts = ref([])
const netReady = ref(false)
const netGranularity = ref('month')
const netGranularityOptions = [
  { key: 'day', label: '按日' },
  { key: 'month', label: '按月' },
  { key: 'year', label: '按年' }
]
const NET_RANGE_LABELS = {
  day: '近 30 天 · 按日',
  month: '近 12 个月 · 按月',
  year: '近 5 年 · 按年'
}
const presets = presetRanges()
const activePreset = ref('thisMonth')
const customStart = ref(shiftPeriod({ start: todayStr(), end: todayStr() }, 'monthly', 0).start)
const customEnd = ref(todayStr())

const range = computed(() => {
  if (activePreset.value === 'custom') {
    return { start: customStart.value || todayStr(), end: customEnd.value || todayStr() }
  }
  return presets.find(p => p.key === activePreset.value)?.range || presets[0].range
})

// 环比区间：与当前区间等长、紧邻的前一段
const previousRange = computed(() => {
  const days = dayCount(range.value)
  const start = parseDate(range.value.start)
  const prevEnd = new Date(start.getFullYear(), start.getMonth(), start.getDate() - 1)
  const prevStart = new Date(prevEnd.getFullYear(), prevEnd.getMonth(), prevEnd.getDate() - (days - 1))
  return { start: toDateStr(prevStart), end: toDateStr(prevEnd) }
})

const totals = computed(() => rangeTotals(transactions.value, range.value))

// 净资产趋势：以当前净资产为锚，按所选粒度（日 / 月 / 年）倒推
const netNow = computed(() =>
  valuedAccounts.value.length ? summarizeAccounts(valuedAccounts.value).net : null
)
const netWorthSeries = computed(() => {
  if (!netReady.value || netNow.value === null) return []
  return buildNetWorthSeries({
    accounts: valuedAccounts.value,
    transactions: transactions.value,
    netNow: netNow.value,
    granularity: netGranularity.value
  })
})
const netRangeLabel = computed(() => NET_RANGE_LABELS[netGranularity.value] || '')

const previousTotals = computed(() => rangeTotals(transactions.value, previousRange.value))
const compare = computed(() => compareTotals(totals.value, previousTotals.value))

const trend = computed(() => trendSeries(transactions.value, range.value))
const trendUnit = computed(() => (trend.value.length > 62 ? '按月' : '按天'))

const categoryRows = computed(() => groupByDimension(transactions.value, range.value, 'category', 'expense'))
const accountRows = computed(() => groupByDimension(transactions.value, range.value, 'account', 'expense'))
const tagRows = computed(() => groupByDimension(transactions.value, range.value, 'tag', 'expense'))

const dailyAverage = computed(() => {
  const days = dayCount(range.value)
  return days > 0 ? totals.value.expense / days : 0
})

// 投资卖出已实现盈亏（按当前区间汇总）
const realizedPnl = computed(() => {
  const { start, end } = range.value
  let total = 0
  let count = 0
  let profitCount = 0
  let lossCount = 0
  for (const t of transactions.value) {
    const value = Number(t.realized_pnl) || 0
    if (!value) continue
    const d = dateOf(t)
    if (d < start || d > end) continue
    total += value
    count++
    if (value > 0) profitCount++
    else if (value < 0) lossCount++
  }
  return {
    total: Math.round(total * 100) / 100,
    count,
    profitCount,
    lossCount
  }
})
const hasRealizedPnl = computed(() => transactions.value.some(t => Number(t.realized_pnl)))

// 投资组合：持仓市值 / 成本 / 浮动盈亏 + 累计已实现（含历史全部卖出）
const investmentAccounts = computed(() => valuedAccounts.value.filter(a => a.type === 'investment'))
const hasPortfolio = computed(() => investmentAccounts.value.length > 0)
const portfolio = computed(() => {
  const list = investmentAccounts.value
  const totalValue = list.reduce((sum, a) => sum + (Number(a.display_value) || 0), 0)
  const totalCost = list.reduce((sum, a) => sum + (Number(a.cost_value) || 0), 0)
  const floating = list.reduce((sum, a) => sum + (Number(a.profit) || 0), 0)
  const floatingRate = totalCost > 0 ? Math.round((floating / totalCost) * 1000) / 10 : null
  const realizedAll = Math.round(transactions.value.reduce((sum, t) => sum + (Number(t.realized_pnl) || 0), 0) * 100) / 100
  const rows = list.map(a => {
    const value = Number(a.display_value) || 0
    return {
      id: Number(a.id),
      name: a.name,
      market: a.market || 'fund',
      value,
      cost: Number(a.cost_value) || 0,
      profit: Number(a.profit) || 0,
      rate: a.profit_rate,
      weight: totalValue > 0 ? (value / totalValue) * 100 : 0
    }
  }).sort((a, b) => b.value - a.value)
  return {
    totalValue: Math.round(totalValue * 100) / 100,
    totalCost: Math.round(totalCost * 100) / 100,
    floating: Math.round(floating * 100) / 100,
    floatingRate,
    realizedAll,
    rows
  }
})

function profitClass(n) {
  const v = Number(n) || 0
  if (v > 0.004) return 'income'
  if (v < -0.004) return 'expense'
  return ''
}
function signedMoney(n) {
  const v = Number(n) || 0
  return `${v >= 0 ? '+' : '-'}¥${fmt(Math.abs(v))}`
}
function signedPercent(n) {
  const v = Number(n) || 0
  return `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`
}

// 区间内自动生成的盈亏：报表算进去、预算不算，两处口径不同，明确标出来
const autoSummary = computed(() => {
  const { start, end } = range.value
  let income = 0
  let expense = 0
  for (const t of transactions.value) {
    if (!t.auto_source) continue
    const d = dateOf(t)
    if (d < start || d > end) continue
    if (t.type === 'income') income += Number(t.amount) || 0
    else if (t.type === 'expense') expense += Number(t.amount) || 0
  }
  if (!income && !expense) return null
  return { income, expense }
})

// 异常波动只在「本月」视图给：这是唯一有明确"上月同期"参照的区间
const spikes = computed(() =>
  activePreset.value === 'thisMonth' ? findCategorySpikes(transactions.value, { limit: 3 }) : []
)

// 上期没有这个分类时没有基数，说"翻倍"没有意义，直接标新增
function spikeRatioText(row) {
  if (row.ratio === null) return '上期没有'
  return `+${Math.round(row.ratio * 100)}%`
}

function fmt(n) { return fmtMoney(n) }

// 报表只做聚合：看到某个分类 / 账户 / 标签花了多少，点一行就把它们带到搜索页看具体账单。
// 区间一起带过去，明细合计才能和这里看到的金额对上；报表这些维度都只算支出，所以固定带 type
function drillInto(dimension, row) {
  const id = rowIdOf(row)
  if (id == null) {
    showToast('未指定分类 / 账户的账单没法按这一行筛，可在搜索页按日期查看')
    return
  }
  const query = { type: 'expense', startDate: range.value.start, endDate: range.value.end }
  if (dimension === 'category') query.categoryId = id
  else if (dimension === 'account') query.accountId = id
  else query.tagId = id
  router.push({ path: '/search', query })
}

// 环形图点扇区：和点图例 / 排行一样下钻到分类明细；「其他」合并行没有 id，不响应
function onDonutSelect(row) {
  if (row && row.id) drillInto('category', row)
}

// groupByDimension 的行 id 形如 cat-12 / acc-3 / tag-5；没有关联对象时是 *-none（分类的还能筛未分类）
function rowIdOf(row) {
  const key = String(row.id || '')
  const raw = key.replace(/^[a-z]+-/, '')
  if (raw === 'none') return key.startsWith('cat-') ? 'none' : null
  const num = Number(raw)
  return Number.isFinite(num) && num > 0 ? num : null
}

function showToast(msg) {
  toastMsg.value = msg
  setTimeout(() => { toastMsg.value = '' }, 2000)
}

function percentOf(value) {
  const total = totals.value.expense
  return total > 0 ? Math.round((value / total) * 1000) / 10 : 0
}
function accountPercent(value) {
  const total = accountRows.value.reduce((sum, r) => sum + r.total, 0)
  return total > 0 ? Math.round((value / total) * 1000) / 10 : 0
}
function tagPercent(value) {
  const total = tagRows.value.reduce((sum, r) => sum + r.total, 0)
  return total > 0 ? Math.round((value / total) * 1000) / 10 : 0
}

const PALETTE = [
  '#2F6BFF', '#10B981', '#F59E0B', '#EF6A6A', '#8B5CF6',
  '#06B6D4', '#F97316', '#64748B', '#14B8A6', '#EC4899'
]
function colorOf(index) { return PALETTE[index % PALETTE.length] }

function selectPreset(preset) {
  activePreset.value = preset.key
}

// 带上当前粒度进详情页，点进去看到的是同一个视角的展开明细
function openNetWorthDetail() {
  router.push({ path: '/net-worth', query: { granularity: netGranularity.value } })
}

// 支出涨了是坏消息用红色，收入涨了是好消息用绿色
function deltaClass(diff, inverse) {
  if (!diff) return 'muted'
  const positive = diff > 0
  return (positive !== inverse) ? 'up-bad' : 'down-good'
}
function compareText(item, inverse) {
  if (item.percent === null) {
    return item.diff === 0 ? '较上期持平' : '上期无数据'
  }
  return `较上期 ${fmtPercent(item.percent)}`
}

onMounted(async () => {
  try {
    transactions.value = await getTransactions()
  } catch (e) {
    showToast('加载失败: ' + e.message)
  }
  // 净资产现值需要行情（取不到会退回成本价/缓存），失败就不出图，不挡住报表其它内容
  try {
    valuedAccounts.value = await valueAccounts(await getAccounts())
    netReady.value = true
  } catch {
    netReady.value = false
  }
  loading.value = false
})
</script>

<style scoped>
.stats-page {
  min-height: 100%;
  padding-bottom: 16px;
}

/* 区间切换：选中的胶囊用主色实心，和未选的描边胶囊拉开层级 */
.range-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 6px 16px 8px;
}
.range-chip {
  flex-shrink: 0;
  padding: 6px 14px;
  border-radius: 16px;
  background: var(--card);
  font-size: 13px;
  color: var(--text-secondary);
  border: 1px solid var(--border);
  cursor: pointer;
  transition: all 0.2s;
}
.range-chip.active {
  border-color: var(--primary);
  background: var(--primary);
  color: #fff;
  font-weight: 600;
  box-shadow: 0 6px 14px -6px rgba(47, 107, 255, 0.5);
}
.custom-range {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 16px 8px;
}
.custom-range .form-input {
  flex: 1;
  min-width: 0;
  padding: 9px 10px;
  font-size: 13px;
}
.range-sep {
  font-size: 12px;
  color: var(--text-secondary);
  flex-shrink: 0;
}
.range-hint {
  padding: 0 16px 10px;
  font-size: 11px;
  color: var(--text-secondary);
}

/* 概览：三列并在一张卡里，用竖线分隔 */
.summary {
  display: flex;
  margin: 4px 16px 12px;
  padding: 14px 4px;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  box-shadow: 0 1px 2px rgba(16, 24, 40, 0.03);
}

/* 投资已实现盈亏卡：三列小汇总 */
.realized-card {
  padding-bottom: 14px;
}
.realized-row {
  display: flex;
  gap: 8px;
}
.realized-item {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.realized-item .k {
  font-size: 11px;
  color: var(--text-secondary);
}
.realized-item .v {
  font-size: 15px;
  font-weight: 700;
  letter-spacing: -0.2px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.realized-item .v.income { color: var(--success); }
.realized-item .v.expense { color: var(--danger); }

/* 投资组合卡：四格指标 + 持仓占比条 */
.portfolio-card {
  padding-bottom: 12px;
}
.portfolio-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  margin: 4px 0 12px;
}
.pf-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  background: var(--fill);
}
.pf-item .k {
  font-size: 11px;
  color: var(--text-secondary);
}
.pf-item .v {
  font-size: 15px;
  font-weight: 700;
  letter-spacing: -0.2px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.pf-item .v em {
  font-style: normal;
  font-size: 11px;
  font-weight: 600;
  margin-left: 2px;
}
.pf-item .v.income { color: var(--success); }
.pf-item .v.expense { color: var(--danger); }
.holding-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.holding-row {
  cursor: pointer;
}
.holding-head, .holding-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}
.holding-name {
  font-weight: 600;
  color: var(--text);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.holding-name em {
  font-style: normal;
  font-size: 10px;
  font-weight: 500;
  color: var(--text-tertiary);
  margin-left: 4px;
}
.holding-val {
  flex-shrink: 0;
  font-weight: 600;
}
.holding-bar {
  height: 6px;
  border-radius: 3px;
  background: var(--fill);
  overflow: hidden;
  margin: 6px 0 5px;
}
.holding-fill {
  height: 100%;
  border-radius: 3px;
  background: linear-gradient(90deg, var(--primary), var(--mint, #5EEAD4));
}
.holding-foot {
  font-size: 11px;
  color: var(--text-tertiary);
}
.holding-foot .income { color: var(--success); }
.holding-foot .expense { color: var(--danger); }

/* 自动入账口径说明：弱化的注释行，不抢统计卡的注意力 */
.auto-note {
  margin: 8px 16px 0;
  font-size: 11px;
  line-height: 1.6;
  color: var(--text-tertiary);
}

/* 异常波动卡片：用警示色边框区分于普通统计卡 */
.spike-card {
  margin: 10px 16px;
  padding: 12px 14px;
  border-radius: var(--radius-md);
  background: var(--warning-light);
  border: 1px solid var(--warning-border);
}
.spike-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  font-size: 12px;
  font-weight: 600;
  color: var(--warning-text);
  margin-bottom: 8px;
}
.spike-sub {
  font-size: 11px;
  font-weight: 400;
  opacity: 0.7;
}
.spike-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 3px 0;
  font-size: 12px;
  color: var(--warning-text);
}
.spike-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.spike-diff {
  font-weight: 700;
  flex-shrink: 0;
}
.spike-ratio {
  flex-shrink: 0;
  min-width: 52px;
  text-align: right;
  font-size: 11px;
  opacity: 0.75;
}
.summary-item {
  flex: 1;
  min-width: 0;
  padding: 0 6px;
  text-align: center;
}
.summary-item + .summary-item {
  border-left: 1px solid var(--divider);
}
.summary-item .label {
  font-size: 11px;
  color: var(--text-secondary);
  margin-bottom: 5px;
}
.summary-item .value {
  font-size: 16px;
  font-weight: 700;
  letter-spacing: -0.3px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.summary-item .value.expense { color: var(--danger); }
.summary-item .value.income { color: var(--success); }
.summary-item .delta {
  font-size: 10px;
  margin-top: 4px;
}
.delta.up-bad { color: var(--danger); }
.delta.down-good { color: var(--success); }
.delta.muted { color: var(--text-secondary); }

/* 卡片 */
.card {
  background: var(--card);
  border-radius: var(--radius-lg);
  border: 1px solid var(--border);
  margin: 12px 16px;
  padding: 16px;
  box-shadow: 0 1px 2px rgba(16, 24, 40, 0.03);
}
.card-title {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  font-size: 14px;
  font-weight: 600;
  margin-bottom: 12px;
}
.card-sub {
  font-size: 11px;
  font-weight: 400;
  color: var(--text-secondary);
}
.chart-empty {
  text-align: center;
  padding: 24px 0;
  font-size: 12px;
  color: var(--text-secondary);
}
/* 骨架占位：汇总卡与图表区 */
.sk-summary {
  height: 78px;
  margin: 4px 16px 12px;
  border-radius: var(--radius-lg);
}
.sk-chart {
  height: 150px;
  border-radius: 12px;
}

/* 净资产趋势：粒度切换 + 倒推口径说明 */
.net-head {
  margin-bottom: 10px;
}
.net-more {
  color: var(--primary);
  font-weight: 500;
}
.net-chevron {
  margin-left: 2px;
  font-size: 14px;
  line-height: 1;
  vertical-align: -1px;
}
.net-granularity {
  display: flex;
  gap: 6px;
  margin-bottom: 10px;
}
.net-chip {
  padding: 3px 12px;
  border-radius: 12px;
  background: var(--bg);
  color: var(--text-secondary);
  font-size: 12px;
  cursor: pointer;
  transition: all 0.2s;
}
.net-chip.active {
  background: var(--primary-light);
  color: var(--primary);
  font-weight: 500;
}
.net-hint {
  margin-top: 6px;
  font-size: 10px;
  line-height: 1.5;
  color: var(--text-tertiary);
}
.net-detail-link {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--divider);
  font-size: 12px;
  font-weight: 500;
  color: var(--primary);
}

/* 环形图与图例 */
.donut-row {
  display: flex;
  align-items: center;
  gap: 14px;
}
.legend {
  flex: 1;
  min-width: 0;
}
.legend-item {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  margin-bottom: 6px;
}
.legend-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}
.legend-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.legend-pct {
  color: var(--text-secondary);
  flex-shrink: 0;
}

/* 排行 */
/* 能点进明细的行：图例和排行行都要给出手感和点击反馈 */
.tappable {
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}
.tappable:active {
  opacity: 0.55;
}
.rank-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 0;
}
.rank-index {
  width: 16px;
  font-size: 12px;
  color: var(--text-secondary);
  flex-shrink: 0;
  text-align: center;
}
.rank-icon {
  font-size: 16px;
  flex-shrink: 0;
}
/* 品牌 / 线性图标自带底块，比 emoji 胖一圈，单独压小一点才不会把行高顶开 */
.rank-icon .biz-icon,
.rank-icon .glyph-icon {
  width: 1.05em;
  height: 1.05em;
  vertical-align: -0.16em;
}
.rank-info {
  flex: 1;
  min-width: 0;
}
.rank-top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}
.rank-name {
  font-size: 13px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rank-amount {
  font-size: 13px;
  font-weight: 600;
  flex-shrink: 0;
}
.rank-track {
  height: 5px;
  border-radius: 3px;
  background: var(--fill);
  overflow: hidden;
  margin-top: 5px;
}
.rank-fill {
  height: 100%;
  border-radius: 3px;
  background: var(--primary);
}
.rank-fill.account { background: #10B981; }
.rank-fill.tag { background: #F59E0B; }
.rank-pct {
  width: 44px;
  text-align: right;
  font-size: 11px;
  color: var(--text-secondary);
  flex-shrink: 0;
}
.rank-arrow {
  flex-shrink: 0;
  font-size: 15px;
  line-height: 1;
  color: var(--text-tertiary);
}
</style>

<template>
  <div class="home-page">
    <!-- 顶部：月份切换 + 搜索 / AI 入口 -->
    <header class="home-head">
      <div class="month-nav">
        <button class="month-arrow" aria-label="上个月" @click="shiftMonth(-1)">‹</button>
        <button class="month-pill" @click="showMonthPicker = true">
          {{ displayMonth }}
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
        </button>
        <button class="month-arrow" aria-label="下个月" @click="shiftMonth(1)">›</button>
      </div>
      <div class="head-actions">
        <button class="icon-btn" aria-label="搜索" @click="$router.push('/search')">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.2 4.2" /></svg>
        </button>
        <button class="icon-btn ai" aria-label="小乌 AI 助手" @click="$router.push('/assistant')">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5 13.9 9l5.6 1.9-5.6 1.9L12 18.4l-1.9-5.6L4.5 10.9 10.1 9z" /><path d="M18.5 16.5 19.3 19l2.2.8-2.2.8-.8 2.4-.8-2.4-2.2-.8 2.2-.8z" /></svg>
        </button>
      </div>
    </header>

    <!-- 月度概览：深色 Hero 卡，支出为主数字 -->
    <section class="hero">
      <div class="hero-label">{{ heroLabel }}</div>
      <div class="hero-amount"><span class="cur">¥</span>{{ totals.expense.toFixed(2) }}</div>
      <div class="hero-meta">
        <div class="hero-meta-item">
          <span class="k">收入</span>
          <span class="v mint">+¥{{ totals.income.toFixed(2) }}</span>
        </div>
        <span class="meta-sep"></span>
        <div class="hero-meta-item">
          <span class="k">结余</span>
          <span class="v">¥{{ (totals.income - totals.expense).toFixed(2) }}</span>
        </div>
      </div>

      <!-- 预算提示：只在同时存在总预算时出现 -->
      <div
        v-if="budgetTip"
        class="hero-tip"
        :class="budgetTipLevel"
        @click="$router.push('/budgets')"
      >
        <span>{{ budgetTipText }}</span>
        <span class="budget-pct">{{ budgetTip.percent.toFixed(0) }}% ›</span>
      </div>

      <!-- 待报销汇总：垫付的钱总要收回来，别沉在流水里 -->
      <div v-if="pendingReimburse.count" class="hero-tip" @click="$router.push('/search?reimburse=pending')">
        <span>待报销 {{ pendingReimburse.count }} 笔 · ¥{{ pendingReimburse.total.toFixed(2) }}</span>
        <span class="reimburse-more">去处理 ›</span>
      </div>
    </section>

    <!-- 交易列表 -->
    <div class="transaction-list">
      <div v-if="loading" class="sk-list">
        <div v-for="i in 4" :key="i" class="skeleton sk-row"></div>
      </div>
      <div v-else-if="groupedTransactions.length === 0" class="empty-state">
        <div class="emoji">📝</div>
        <div class="text">暂无记录，点击右下角 + 开始记账</div>
      </div>

      <template v-for="group in groupedTransactions" :key="group.date">
        <div class="day-section">
          <div class="date-header">
            <span>{{ group.dateLabel }}</span>
            <span class="day-total">
              <template v-if="group.expense > 0">支出 ¥{{ group.expense.toFixed(2) }}</template>
              <template v-if="group.expense > 0 && group.refund > 0"> · </template>
              <template v-if="group.refund > 0">退款 ¥{{ group.refund.toFixed(2) }}</template>
              <template v-if="(group.expense > 0 || group.refund > 0) && group.income > 0"> · </template>
              <template v-if="group.income > 0">收入 ¥{{ group.income.toFixed(2) }}</template>
              <template v-if="group.expense === 0 && group.refund === 0 && group.income === 0">仅转账</template>
            </span>
          </div>
          <div class="day-card">
            <SwipeRow
              v-for="item in group.items"
              :key="item.id"
              @copy="copyTransaction(item)"
              @delete="askDelete(item)"
            >
              <div class="list-item" @click="goEdit(item.id)">
                <div class="icon" :style="{ background: iconBg(item) }">
                  {{ iconOf(item) }}
                </div>
                <div class="info">
                  <div class="title">
                    {{ titleOf(item) }}
                    <span
                      v-if="item.type === 'expense' && item.reimburse_status !== 'none'"
                      class="reimburse-tag"
                      :class="item.reimburse_status"
                    >{{ item.reimburse_status === 'pending' ? '待报销' : '已报销' }}</span>
                    <span v-if="item.auto_source" class="auto-tag">自动</span>
                    <span v-if="item.split_group" class="auto-tag">拆分</span>
                    <span v-if="isRefund(item)" class="refund-tag">退款</span>
                  </div>
                  <div class="subtitle">
                    {{ subtitleOf(item) }}
                    <template v-if="item.note"> · {{ item.note }}</template>
                  </div>
                  <div v-if="item.tags && item.tags.length" class="tag-row">
                    <span v-for="tag in item.tags" :key="tag.id" class="mini-tag">{{ tag.name }}</span>
                  </div>
                </div>
                <div class="amount-box">
                  <div class="amount" :class="amountClassOf(item)">
                    {{ amountOf(item) }}
                  </div>
                  <div v-if="balanceAfterText(item)" class="balance-after">
                    {{ balanceAfterText(item) }}
                  </div>
                </div>
              </div>
            </SwipeRow>
          </div>
        </div>
      </template>
    </div>

    <!-- FAB -->
    <button class="fab" @click="$router.push('/add')">+</button>

    <!-- 月份选择弹窗 -->
    <div v-if="showMonthPicker" class="modal-overlay" @click.self="showMonthPicker = false">
      <div class="modal-content" style="max-height: 50vh;">
        <div class="modal-title">选择月份</div>
        <div class="month-grid">
          <div
            v-for="m in monthOptions"
            :key="m"
            class="month-option"
            :class="{ selected: m === currentMonth }"
            @click="selectMonth(m)"
          >{{ formatMonthLabel(m) }}</div>
        </div>
      </div>
    </div>

    <!-- 删除确认 -->
    <div v-if="pendingDelete" class="confirm-dialog" @click.self="pendingDelete = null">
      <div class="confirm-box">
        <div class="msg">
          删除这笔「{{ pendingDelete.category_name || (pendingDelete.type === 'transfer' ? '转账' : '未分类') }} ¥{{ (Number(pendingDelete.amount) || 0).toFixed(2) }}」吗？
        </div>
        <div class="actions">
          <button class="btn btn-outline" @click="pendingDelete = null">取消</button>
          <button class="btn btn-danger" @click="doDelete">删除</button>
        </div>
      </div>
    </div>

    <!-- Toast -->
    <div v-if="toastMsg" class="toast">{{ toastMsg }}</div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import { useRouter } from 'vue-router'
import {
  getAccounts, getTransactions, getMonthlyTotals, runRecurringRules, getBudgets,
  deleteTransaction, RECURRING_DIRTY_KEY
} from '../db'
import { budgetProgress } from '../utils/finance'
import { buildBalanceAfterMap, balanceAfterOf, formatBalanceAfter } from '../utils/balanceAfter'
import { transferOpTitle } from '../utils/accountOperations'
import { isRefundTransaction, refundAmount, transactionTitle } from '../utils/refund'
import { syncDailyEarnings } from '../utils/dailyEarnings'
import SwipeRow from '../components/SwipeRow.vue'

const router = useRouter()
const transactions = ref([])
// 每笔流水变化后的余额：由账户期初 + 全量流水重放得到
const balanceAfterMap = ref(new Map())
const loading = ref(true)
const totals = ref({ expense: 0, income: 0 })
const currentMonth = ref(getCurrentMonth())
const showMonthPicker = ref(false)
const toastMsg = ref('')
const budgetTip = ref(null)
const pendingDelete = ref(null)
// 待报销汇总：跨月统计，和当前看的是哪个月无关
const pendingReimburse = ref({ count: 0, total: 0 })

// 预算用掉八成开始提醒、超支变红：只给同一个提示条换配色，不额外占纵向空间
const budgetTipLevel = computed(() => {
  const p = budgetTip.value?.percent
  if (p === undefined || p === null) return ''
  if (p > 100) return 'over'
  if (p >= 80) return 'warn'
  return ''
})

const budgetTipText = computed(() => {
  const tip = budgetTip.value
  if (!tip) return ''
  const remain = Math.abs(tip.remaining).toFixed(2)
  if (tip.percent > 100) return `本期预算已超支 ¥${remain}`
  if (tip.percent >= 80) return `本期预算快用完了，还剩 ¥${remain}`
  return `本期预算剩余 ¥${remain} · 日均可用 ¥${(Number(tip.dailyAvailable) || 0).toFixed(2)}`
})

function getCurrentMonth() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

const displayMonth = computed(() => formatMonthLabel(currentMonth.value))

// 看当月时简化为“本月支出”，翻到历史月份才带上年月，避免和顶部月份重复
const heroLabel = computed(() =>
  currentMonth.value === getCurrentMonth() ? '本月支出' : `${displayMonth.value}支出`
)

function formatMonthLabel(ym) {
  const [y, m] = ym.split('-')
  return `${y}年${parseInt(m)}月`
}

// 生成近12个月选项
const monthOptions = computed(() => {
  const opts = []
  const d = new Date()
  for (let i = 0; i < 12; i++) {
    const y = d.getFullYear()
    const m = String(d.getMonth() + 1).padStart(2, '0')
    opts.push(`${y}-${m}`)
    d.setMonth(d.getMonth() - 1)
  }
  return opts
})

function selectMonth(m) {
  currentMonth.value = m
  showMonthPicker.value = false
}

// 顶部左右箭头直接翻月，点中间月份才弹选择器
function shiftMonth(delta) {
  const [y, m] = currentMonth.value.split('-').map(Number)
  const d = new Date(y, (m || 1) - 1 + delta, 1)
  currentMonth.value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

// 按月日分组
const groupedTransactions = computed(() => {
  const groups = {}
  for (const t of transactions.value) {
    const date = t.date?.split(' ')[0] || t.date
    if (!groups[date]) {
      groups[date] = { date, dateLabel: formatDateLabel(date), items: [], expense: 0, refund: 0, income: 0 }
    }
    groups[date].items.push(t)
    // 转账只是账户间挪钱，不计入当日收支小计；退款单独列出，不把当天支出冲成负数
    if (t.type === 'expense') {
      if (isRefundTransaction(t)) groups[date].refund += refundAmount(t)
      else groups[date].expense += Number(t.amount) || 0
    } else if (t.type === 'income') groups[date].income += Number(t.amount) || 0
  }
  return Object.values(groups).sort((a, b) => b.date.localeCompare(a.date))
})

// ========== 流水展示 ==========
function isRefund(item) { return isRefundTransaction(item) }
function iconOf(item) {
  if (item.type === 'transfer') return '↔️'
  if (isRefundTransaction(item)) return '↩️'
  return item.category_icon || '📌'
}
function iconBg(item) {
  if (item.type === 'transfer') return 'var(--primary-light)'
  if (isRefundTransaction(item)) return 'var(--success-light)'
  return item.type === 'expense' ? 'var(--danger-light)' : 'var(--success-light)'
}
function titleOf(item) {
  if (item.type === 'transfer') return transferOpTitle(item) || '转账'
  return transactionTitle(item)
}
function subtitleOf(item) {
  if (item.type === 'transfer') {
    return `${item.account_name || '未知账户'} → ${item.to_account_name || '未知账户'}`
  }
  return item.account_name || ''
}
function amountClassOf(item) {
  if (isRefundTransaction(item)) return 'income'
  return item.type
}
function amountOf(item) {
  if (isRefundTransaction(item)) return `+¥${refundAmount(item).toFixed(2)}`
  const value = `¥${(Number(item.amount) || 0).toFixed(2)}`
  if (item.type === 'expense') return `-${value}`
  if (item.type === 'income') return `+${value}`
  return value
}
function balanceAfterText(item) {
  const value = balanceAfterOf(balanceAfterMap.value, item)
  return value === null ? '' : formatBalanceAfter(value)
}

function formatDateLabel(dateStr) {
  const today = new Date().toISOString().split('T')[0]
  const yesterday = new Date(Date.now() - 86400000).toISOString().split('T')[0]
  if (dateStr === today) return '今天'
  if (dateStr === yesterday) return '昨天'
  const [, m, d] = dateStr.split('-')
  return `${parseInt(m)}月${parseInt(d)}日`
}

// 周期记账：进入应用扫一次即可，但规则刚被新建/修改时要立刻再扫一次，
// 否则在对话或周期页建完规则回首页看不到账单，要等重启
let recurringChecked = false

async function loadData() {
  try {
    const dirty = localStorage.getItem(RECURRING_DIRTY_KEY) === '1'
    if (!recurringChecked || dirty) {
      recurringChecked = true
      const created = await runRecurringRules()
      // 成功跑完才清标记：中途异常时保留，下次进入还能补
      if (dirty) localStorage.removeItem(RECURRING_DIRTY_KEY)
      if (created > 0) showToast(`已自动生成 ${created} 笔周期账单`)
    }
    const [trans, tot, accounts, allTx] = await Promise.all([
      getTransactions({ yearMonth: currentMonth.value }),
      getMonthlyTotals(currentMonth.value),
      getAccounts(),
      getTransactions()
    ])
    transactions.value = trans
    totals.value = tot
    balanceAfterMap.value = buildBalanceAfterMap(accounts, allTx)
  } catch (e) {
    showToast('加载失败: ' + e.message)
  } finally {
    loading.value = false
  }
}

function goEdit(id) {
  router.push(`/edit/${id}`)
}

// 右滑复制：带上原记录跳到记一笔，日期换成今天，金额留给用户改
function copyTransaction(item) {
  if (isRefundTransaction(item)) {
    showToast('退款记录不能直接复制，请到原支出里登记退款')
    return
  }
  router.push({
    path: '/add',
    state: {
      copy: {
        type: item.type,
        amount: Number(item.amount) || 0,
        category_id: item.category_id ?? null,
        account_id: item.account_id ?? null,
        to_account_id: item.to_account_id ?? null,
        merchant: item.merchant || '',
        note: item.note || '',
        reimburse_status: item.reimburse_status || 'none',
        tag_ids: (item.tags || []).map(t => Number(t.id))
      }
    }
  })
}

function askDelete(item) {
  pendingDelete.value = item
}

async function doDelete() {
  const target = pendingDelete.value
  if (!target) return
  pendingDelete.value = null
  try {
    await deleteTransaction(target.id)
    await Promise.all([loadData(), loadBudgetTip(), loadReimburseTip()])
    showToast('已删除')
  } catch (e) {
    showToast('删除失败: ' + e.message)
  }
}

function showToast(msg) {
  toastMsg.value = msg
  setTimeout(() => { toastMsg.value = '' }, 2000)
}

// 总预算进度提示，与月份选择无关，始终看当前周期
async function loadBudgetTip() {
  try {
    const budgets = await getBudgets()
    const total = budgets.find(b => b.scope === 'total' && b.enabled)
    if (!total) {
      budgetTip.value = null
      return
    }
    // 不做日期预筛：预算可能在本周期中途创建，本周期更早的支出同样要计入
    // 自动生成的盈亏账单由 budgetProgress 内部排除
    const trans = await getTransactions({ type: 'expense' })
    const progress = budgetProgress(total, trans)
    budgetTip.value = {
      remaining: progress.remaining,
      percent: progress.percent,
      daysLeft: progress.daysLeft,
      dailyAvailable: progress.dailyAvailable
    }
  } catch (e) {
    budgetTip.value = null
  }
}

// 待报销：跨月汇总，点进去直接在搜索页筛出待报销那批
async function loadReimburseTip() {
  try {
    const list = await getTransactions({ type: 'expense', reimburseStatus: 'pending' })
    pendingReimburse.value = {
      count: list.length,
      total: list.reduce((sum, t) => sum + (Number(t.amount) || 0), 0)
    }
  } catch (e) {
    pendingReimburse.value = { count: 0, total: 0 }
  }
}

// 每日收益同步：要联网且可能慢，放到后台跑，有新增再回头刷新列表
let syncingEarnings = false

async function syncEarnings() {
  if (syncingEarnings) return
  syncingEarnings = true
  try {
    const res = await syncDailyEarnings()
    if (res.created > 0) {
      await loadData()
      await loadBudgetTip()
      showToast(`已自动记录 ${res.created} 笔收益`)
    }
    if (res.errors?.length) {
      console.warn('[收益] 部分账户同步失败:', res.errors.join('；'))
    }
  } catch (e) {
    // 联网失败不影响记账主流程，静默降级
    console.warn('[收益] 同步失败:', e.message)
  } finally {
    syncingEarnings = false
  }
}

onMounted(async () => {
  await loadData()
  await Promise.all([loadBudgetTip(), loadReimburseTip()])
  syncEarnings()
})
watch(currentMonth, loadData)

// 页面重新激活时刷新
const stopAfterEach = router.afterEach((to) => {
  if (to.path === '/') {
    loadData()
    loadBudgetTip()
    loadReimburseTip()
    // 跨天回到首页时补一次收益；内部按日期判重，同日直接跳过
    syncEarnings()
  }
})
onUnmounted(() => stopAfterEach())
</script>

<style scoped>
/* 顶部导航：月份切换 + 圆角图标按钮 */
.home-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 16px 8px;
}
.month-nav {
  display: flex;
  align-items: center;
  gap: 2px;
}
.month-arrow {
  width: 32px;
  height: 32px;
  border: none;
  background: transparent;
  color: var(--text-secondary);
  font-size: 20px;
  line-height: 1;
  border-radius: 50%;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
}
.month-arrow:active {
  background: var(--active);
}
.month-pill {
  display: flex;
  align-items: center;
  gap: 5px;
  border: none;
  background: transparent;
  font-family: inherit;
  font-size: 17px;
  font-weight: 700;
  color: var(--text);
  padding: 4px 6px;
  border-radius: 10px;
  cursor: pointer;
  letter-spacing: -0.2px;
}
.month-pill svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: var(--text-tertiary);
  stroke-width: 2.2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.head-actions {
  display: flex;
  gap: 8px;
}
.icon-btn {
  width: 40px;
  height: 40px;
  padding: 0;
  border-radius: 13px;
  border: 1px solid var(--border);
  background: var(--card);
  color: var(--text-secondary);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: transform 0.12s ease, background 0.15s;
}
.icon-btn:active {
  transform: scale(0.94);
}
.icon-btn svg {
  width: 19px;
  height: 19px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}
/* AI 入口沿用乌龟品牌绿，作为整体蓝色界面里的小亮点 */
.icon-btn.ai {
  background: linear-gradient(135deg, #00C48E 0%, #00A87A 100%);
  border-color: transparent;
  color: #fff;
  box-shadow: 0 8px 18px -8px rgba(0, 196, 142, 0.6);
}

/* 深色 Hero 卡：主数字突出，收入 / 结余降级为次级信息 */
.hero {
  margin: 4px 16px 18px;
  padding: 20px 20px 18px;
  border-radius: 26px;
  background: var(--hero-grad);
  color: #fff;
  box-shadow: var(--shadow-hero);
  position: relative;
  overflow: hidden;
}
.hero::after {
  content: '';
  position: absolute;
  right: -70px;
  top: -90px;
  width: 190px;
  height: 190px;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(94, 234, 212, 0.28) 0%, rgba(94, 234, 212, 0) 70%);
  pointer-events: none;
}
.hero-label {
  font-size: 12px;
  color: rgba(255, 255, 255, 0.6);
  letter-spacing: 0.3px;
}
.hero-amount {
  display: flex;
  align-items: baseline;
  gap: 5px;
  margin-top: 6px;
  font-size: 36px;
  font-weight: 750;
  letter-spacing: -1.4px;
  line-height: 1.15;
}
.hero-amount .cur {
  font-size: 20px;
  font-weight: 600;
  opacity: 0.72;
  letter-spacing: 0;
}
.hero-meta {
  display: flex;
  align-items: center;
  gap: 18px;
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px solid rgba(255, 255, 255, 0.1);
}
.hero-meta-item {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.hero-meta .k {
  font-size: 11px;
  color: rgba(255, 255, 255, 0.55);
}
.hero-meta .v {
  font-size: 15px;
  font-weight: 600;
  letter-spacing: -0.2px;
}
.hero-meta .v.mint {
  color: #7BF0C8;
}
.meta-sep {
  width: 1px;
  height: 24px;
  background: rgba(255, 255, 255, 0.12);
}

/* 卡内提示条（预算 / 待报销 / 待报销夹条） */
.hero-tip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 12px;
  padding: 10px 12px;
  border-radius: 14px;
  background: rgba(255, 255, 255, 0.1);
  font-size: 12px;
  color: rgba(255, 255, 255, 0.92);
  cursor: pointer;
}
.budget-pct {
  flex-shrink: 0;
  font-weight: 600;
  opacity: 0.9;
}
/* 用掉八成：换成琥珀色，提醒但还不至于报警 */
.hero-tip.warn {
  background: rgba(245, 158, 11, 0.22);
  box-shadow: inset 0 0 0 1px rgba(251, 191, 36, 0.35);
}
/* 已超支：换成红色，和超支金额形成一致的警示语义 */
.hero-tip.over {
  background: rgba(229, 72, 77, 0.26);
  box-shadow: inset 0 0 0 1px rgba(248, 113, 113, 0.4);
}
.reimburse-more {
  flex-shrink: 0;
  font-weight: 600;
  opacity: 0.9;
}

/* 流水分组：按日一张圆角卡片 */
.transaction-list {
  padding-bottom: 8px;
}
.day-section {
  margin-bottom: 4px;
}
.date-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 12px 20px 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
}
.day-total {
  font-size: 11px;
  font-weight: 400;
  color: var(--text-tertiary);
}
.day-card {
  margin: 0 16px;
  border-radius: var(--radius-lg);
  overflow: hidden;
  background: var(--card);
  border: 1px solid var(--border);
  box-shadow: 0 1px 2px rgba(16, 24, 40, 0.03);
}
/* 金额列：金额在上、变化后的余额在右下角 */
.amount-box {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  flex-shrink: 0;
  margin-left: 8px;
}
.amount-box .amount {
  margin-left: 0;
}
.balance-after {
  margin-top: 2px;
  font-size: 11px;
  line-height: 1.2;
  color: var(--text-tertiary);
  white-space: nowrap;
}
/* 首屏骨架：数据未回时占位，避免空态闪一下再跳出列表 */
.sk-list {
  margin: 8px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.sk-row {
  height: 64px;
  border-radius: var(--radius-lg);
}

/* 报销状态与标签 */
.reimburse-tag {
  font-size: 10px;
  font-weight: 500;
  padding: 1px 6px;
  border-radius: 4px;
  margin-left: 6px;
  vertical-align: middle;
}
.reimburse-tag.pending {
  background: var(--warning-light);
  color: var(--warning-text);
}
.reimburse-tag.done {
  background: var(--success-light);
  color: var(--success);
}
/* 系统自动生成的收益账单 */
.auto-tag {
  font-size: 10px;
  font-weight: 500;
  padding: 1px 6px;
  border-radius: 4px;
  margin-left: 6px;
  vertical-align: middle;
  background: var(--primary-light);
  color: var(--primary);
}
.refund-tag {
  font-size: 10px;
  font-weight: 500;
  padding: 1px 6px;
  border-radius: 4px;
  margin-left: 6px;
  vertical-align: middle;
  background: var(--success-light);
  color: var(--success);
}
.tag-row {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 4px;
}
.mini-tag {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--fill);
  color: var(--text-secondary);
}

.month-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
}
.month-option {
  text-align: center;
  padding: 12px 8px;
  border-radius: 10px;
  background: var(--bg);
  font-size: 14px;
  cursor: pointer;
  transition: all 0.2s;
}
.month-option.selected {
  background: var(--primary);
  color: #fff;
}
</style>

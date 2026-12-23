<template>
  <div class="account-detail">
    <div class="page-header">
      <span class="back-btn" @click="goBack">← 返回</span>
      <span>{{ account?.name || '账户明细' }}</span>
      <span v-if="account" class="edit-btn" @click="goEditAccount">编辑</span>
    </div>

    <div v-if="loaded && !account" class="empty-state">
      <div class="emoji">💳</div>
      <div class="text">这个账户已经不在了</div>
    </div>

    <template v-else-if="account">
      <!-- 账户概览：金额口径按 type 走，投资账户报市值而不是流水余额 -->
      <div class="acc-card">
        <div class="acc-top">
          <div class="acc-icon" :style="{ background: iconBg }">
            <AppIcon :icon="account.icon" />
          </div>
          <div class="acc-meta">
            <div class="acc-name">{{ account.name }}</div>
            <div class="acc-tags">
              <span class="tag type-tag">{{ typeLabel }}</span>
              <span v-if="account.type === 'investment'" class="tag">{{ account.market === 'gold' ? '黄金' : '基金' }}</span>
              <span v-if="account.symbol" class="tag">{{ account.symbol }}</span>
            </div>
          </div>
        </div>
        <div class="acc-value">{{ valueText }}</div>
        <div v-if="subText" class="acc-sub">{{ subText }}</div>

        <div class="acc-stats">
          <template v-if="account.type === 'investment'">
            <div class="stat">
              <div class="label">浮动盈亏</div>
              <div class="num" :class="profitClass(account.profit)">{{ signedMoney(account.profit) }}</div>
            </div>
            <div class="stat">
              <div class="label">持仓收益率</div>
              <div class="num" :class="profitClass(account.profit_rate)">
                {{ account.profit_rate === null || account.profit_rate === undefined ? '--' : signedPercent(account.profit_rate) }}
              </div>
            </div>
            <div class="stat">
              <div class="label">累计已实现</div>
              <div class="num" :class="profitClass(realizedPnl)">{{ signedMoney(realizedPnl) }}</div>
            </div>
          </template>
          <template v-else>
            <div class="stat">
              <div class="label">本月支出</div>
              <div class="num expense">¥{{ money(month.expense) }}</div>
            </div>
            <div class="stat">
              <div class="label">本月收入</div>
              <div class="num income">¥{{ money(month.income) }}</div>
            </div>
            <div class="stat">
              <div class="label">本月笔数</div>
              <div class="num">{{ month.count }}</div>
            </div>
          </template>
        </div>
      </div>

      <div class="section-title">
        <span>最近明细</span>
        <span class="section-action" @click="goSearch">按账户筛选全部</span>
      </div>

      <div v-if="!items.length" class="empty-state">
        <div class="emoji">📝</div>
        <div class="text">这个账户还没有流水</div>
        <div class="empty-hint">点右下角「记一笔」添加第一笔</div>
      </div>

      <template v-for="group in groups" :key="group.date">
        <div class="date-header">
          <span>{{ group.dateLabel }}</span>
          <span class="day-total">
            <template v-if="group.expense > 0">支出 ¥{{ money(group.expense) }}</template>
            <template v-if="group.expense > 0 && group.refund > 0"> · </template>
            <template v-if="group.refund > 0">退款 ¥{{ money(group.refund) }}</template>
            <template v-if="(group.expense > 0 || group.refund > 0) && group.income > 0"> · </template>
            <template v-if="group.income > 0">收入 ¥{{ money(group.income) }}</template>
            <template v-if="group.expense === 0 && group.refund === 0 && group.income === 0">仅转账</template>
          </span>
        </div>
        <div v-for="item in group.items" :key="item.id" class="list-item" @click="goEdit(item.id)">
          <div class="icon" :style="{ background: iconBgOf(item) }">{{ iconOf(item) }}</div>
          <div class="info">
            <div class="title">
              {{ titleOf(item) }}
              <span v-if="item.type === 'expense' && item.reimburse_status !== 'none'" class="reimburse-tag" :class="item.reimburse_status">
                {{ item.reimburse_status === 'pending' ? '待报销' : '已报销' }}
              </span>
              <span v-if="item.auto_source" class="auto-tag">自动</span>
              <span v-if="item.split_group" class="auto-tag">拆分</span>
              <span v-if="isRefund(item)" class="auto-tag">退款</span>
            </div>
            <div class="subtitle">
              {{ subtitleOf(item) }}<template v-if="item.note"> · {{ item.note }}</template>
            </div>
          </div>
          <div class="amount-box">
            <div class="amount" :class="amountClass(item)">{{ amountText(item) }}</div>
            <div v-if="balanceAfterText(item)" class="balance-after">{{ balanceAfterText(item) }}</div>
          </div>
        </div>
      </template>

      <div v-if="hasMore" class="load-more" @click="loadMore">加载更多</div>
      <div v-else-if="items.length" class="list-end">共 {{ items.length }} 笔，没有更多了</div>
    </template>

    <!-- 直接给这个账户记一笔：带上账户 id 跳到记账页，那边会预选好账户 -->
    <button v-if="account" class="add-fab" @click="goAdd">
      <span class="plus">+</span>记一笔
    </button>

    <div v-if="toastMsg" class="toast">{{ toastMsg }}</div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { getAccounts, getTransactions } from '../db'
import { valueAccounts } from '../utils/accountValuation'
import { goBack as navigateBack } from '../utils/backNavigation'
import { periodRange, todayStr } from '../utils/finance'
import { buildBalanceAfterMap, balanceAfterOf, formatBalanceAfter } from '../utils/balanceAfter'
import { transferOpTitle } from '../utils/accountOperations'
import { isRefundTransaction, refundAmount, transactionTitle } from '../utils/refund'
import AppIcon from '../components/AppIcon.vue'
import { isTileIcon } from '../utils/icons'

const props = defineProps({ id: [String, Number] })
const route = useRoute()
const router = useRouter()

const accountId = computed(() => Number(props.id) || 0)
const account = ref(null)
const loaded = ref(false)
const items = ref([])
// 当前账户的全量流水（用于算投资账户累计已实现盈亏）
const allAccountTx = ref([])
// 每笔流水变化后的余额：由账户期初 + 该账户全量流水重放得到
const balanceAfterMap = ref(new Map())
const month = ref({ expense: 0, income: 0, count: 0 })
const toastMsg = ref('')

// 一次拉一屏，点「加载更多」再往后取：最近的几十笔就够看，全量留给搜索页
const PAGE_SIZE = 30
const limit = ref(PAGE_SIZE)
const hasMore = ref(false)

const TYPE_LABELS = { cash: '普通账户', credit: '信用账户', borrow: '借入账户', lend: '借出账户', investment: '投资账户' }
const typeLabel = computed(() => account.value?.type_name || TYPE_LABELS[account.value?.type] || '账户')

const iconBg = computed(() => {
  const acc = account.value
  if (!acc) return 'var(--primary-light)'
  if (isTileIcon(acc.icon)) return 'transparent'
  if (acc.type === 'investment') return 'var(--success-light)'
  if (acc.type === 'borrow') return 'var(--danger-light)'
  if (acc.type === 'lend') return 'var(--warning-light)'
  return 'var(--primary-light)'
})

function money(n) {
  return (Number(n) || 0).toFixed(2)
}

function trimNum(n) {
  const v = Number(n) || 0
  return Number.isInteger(v) ? String(v) : String(parseFloat(v.toFixed(4)))
}

// 金额口径：普通账户看余额、负债看欠款、借出看未收回、投资看市值
const valueText = computed(() => {
  const acc = account.value
  if (!acc) return ''
  if (acc.type === 'investment') return `市值 ¥${money(acc.display_value ?? acc.balance)}`
  if (acc.type === 'credit' || acc.type === 'borrow') {
    const v = Number(acc.balance) || 0
    if (v < 0) return `欠款 ¥${money(-v)}`
    if (v > 0) return `${acc.type === 'credit' ? '溢缴' : '多还'} ¥${money(v)}`
    return '无欠款'
  }
  if (acc.type === 'lend') {
    const v = Number(acc.balance) || 0
    if (v < 0) return `多收回 ¥${money(-v)}`
    return `借出未收回 ¥${money(v)}`
  }
  return `余额 ¥${money(acc.balance)}`
})

const subText = computed(() => {
  const acc = account.value
  if (!acc) return ''
  if (acc.type === 'investment') {
    const parts = [`持仓 ${trimNum(acc.shares)}${acc.market === 'gold' ? '克' : '份'}`]
    if (Number(acc.price) > 0) parts.push(`${acc.price_label || '单价'} ${trimNum(acc.price)}`)
    if (Number(acc.cost_value) > 0) parts.push(`成本 ¥${money(acc.cost_value)}`)
    if (Math.abs(Number(acc.profit)) >= 0.005) {
      parts.push(`浮${acc.profit > 0 ? '盈' : '亏'} ¥${money(Math.abs(acc.profit))}`)
    }
    return parts.join(' · ')
  }
  if (acc.type === 'credit') {
    const extra = Number(acc.credit_limit) > 0 ? ` · 额度 ¥${money(acc.credit_limit)}` : ''
    return `账单日 ${acc.bill_day || 1} 号 · 还款日 ${acc.repay_day || 1} 号${extra}`
  }
  if (acc.type === 'borrow') return '借入账户'
  if (acc.type === 'lend') return '借出账户'
  return `期初 ¥${money(acc.initial_balance)}`
})

// ========== 流水 ==========
async function loadItems() {
  const list = await getTransactions({ accountId: accountId.value, limit: limit.value })
  items.value = list
  hasMore.value = list.length >= limit.value
}

async function loadBalanceMap() {
  if (!account.value) return
  const all = await getTransactions({ accountId: accountId.value })
  allAccountTx.value = all
  balanceAfterMap.value = buildBalanceAfterMap([account.value], all)
}

// 投资账户累计已实现盈亏：卖出时写在转出方流水上的 realized_pnl
const realizedPnl = computed(() => Math.round(allAccountTx.value
  .filter(t => t.type === 'transfer' && Number(t.account_id) === accountId.value)
  .reduce((sum, t) => sum + (Number(t.realized_pnl) || 0), 0) * 100) / 100)

function profitClass(n) {
  const v = Number(n) || 0
  if (v > 0.004) return 'income'
  if (v < -0.004) return 'expense'
  return ''
}
function signedMoney(n) {
  const v = Number(n) || 0
  return `${v >= 0 ? '+' : '-'}¥${money(Math.abs(v))}`
}
function signedPercent(n) {
  const v = Number(n) || 0
  return `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`
}

async function loadMonthStats() {
  const range = periodRange(todayStr(), 'monthly')
  const list = await getTransactions({
    accountId: accountId.value,
    startDate: range.start,
    endDate: range.end
  })
  let expense = 0
  let income = 0
  for (const t of list) {
    if (t.type === 'expense') expense += Number(t.amount) || 0
    else if (t.type === 'income') income += Number(t.amount) || 0
  }
  month.value = { expense, income, count: list.length }
}

async function loadMore() {
  limit.value += PAGE_SIZE
  await loadItems()
}

const groups = computed(() => {
  const map = {}
  for (const t of items.value) {
    const date = String(t.date || '').split(' ')[0]
    if (!map[date]) map[date] = { date, dateLabel: dateLabel(date), items: [], expense: 0, refund: 0, income: 0 }
    map[date].items.push(t)
    // 这里的小计只是这个账户当天的进出，转账不计入收支；退款单独列出
    if (t.type === 'expense') {
      if (isRefundTransaction(t)) map[date].refund += refundAmount(t)
      else map[date].expense += Number(t.amount) || 0
    } else if (t.type === 'income') map[date].income += Number(t.amount) || 0
  }
  return Object.values(map).sort((a, b) => b.date.localeCompare(a.date))
})

function dateLabel(dateStr) {
  const today = todayStr()
  const yesterday = new Date(Date.now() - 86400000)
  const y = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`
  if (dateStr === today) return '今天'
  if (dateStr === y) return '昨天'
  const [, m, d] = dateStr.split('-')
  return `${parseInt(m)}月${parseInt(d)}日`
}

function isRefund(item) { return isRefundTransaction(item) }
function iconOf(item) {
  if (item.type === 'transfer') return '↔️'
  if (isRefundTransaction(item)) return '↩️'
  return item.category_icon || '📌'
}

function iconBgOf(item) {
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

// 站在「这个账户」的角度看进出：支出与转出是负数，收入与转入是正数
function signedAmount(item) {
  const amount = Number(item.amount) || 0
  if (item.type === 'expense') return -amount
  if (item.type === 'income') return amount
  return Number(item.account_id) === accountId.value ? -amount : amount
}

function amountClass(item) {
  return signedAmount(item) >= 0 ? 'income' : 'expense'
}

function amountText(item) {
  const v = signedAmount(item)
  return `${v >= 0 ? '+' : '-'}¥${money(Math.abs(v))}`
}
function balanceAfterText(item) {
  // 投资账户按市值显示，流水重放出来的账面余额会与实际金额对不上
  if (account.value?.type === 'investment') return ''
  const value = balanceAfterOf(balanceAfterMap.value, item, accountId.value)
  return value === null ? '' : formatBalanceAfter(value)
}

// ========== 导航 ==========
function showToast(msg) {
  toastMsg.value = msg
  setTimeout(() => { toastMsg.value = '' }, 2000)
}

function goEdit(id) {
  router.push(`/edit/${id}`)
}

// 账户编辑仍在账户页的弹窗里，带一个 query 过去让那边打开，避免两处维护同一套表单
function goEditAccount() {
  router.replace({ path: '/accounts', query: { edit: accountId.value } })
}

function goSearch() {
  router.push({ path: '/search', query: { accountId: accountId.value } })
}

// 记一笔：账户从明细页带过去，用户只要输金额、挑分类
function goAdd() {
  router.push({ path: '/add', query: { accountId: accountId.value } })
}

function goBack() {
  navigateBack(router, route.path)
}

onMounted(async () => {
  if (!accountId.value) {
    loaded.value = true
    showToast('账户不存在')
    return
  }
  try {
    // 投资账户要补行情价才能算市值，取不到就退回账面余额，不算失败
    const valued = await valueAccounts(await getAccounts())
    account.value = valued.find(a => Number(a.id) === accountId.value) || null
  } catch (e) {
    showToast('加载账户失败: ' + e.message)
  }
  loaded.value = true
  if (!account.value) return
  try {
    await Promise.all([loadItems(), loadMonthStats(), loadBalanceMap()])
  } catch (e) {
    showToast('加载明细失败: ' + e.message)
  }
})
</script>

<style scoped>
.account-detail {
  min-height: 100%;
  background: var(--bg);
  /* 给右下角「记一笔」留出位置，免得盖住最后一笔流水 */
  padding-bottom: 84px;
}
/* 明细页不显示底部 Tab，悬浮按钮贴底摆放；写成胶囊带文字，避免和「新建账户」的 + 混淆 */
.add-fab {
  position: fixed;
  right: 18px;
  bottom: calc(20px + env(safe-area-inset-bottom, 0px));
  height: 50px;
  padding: 0 20px 0 16px;
  border: none;
  border-radius: 16px;
  background: var(--primary);
  color: #fff;
  font-family: inherit;
  font-size: 14px;
  font-weight: 600;
  display: flex;
  align-items: center;
  gap: 4px;
  box-shadow: 0 12px 24px -10px rgba(47, 107, 255, 0.65);
  cursor: pointer;
  z-index: 50;
  transition: transform 0.16s cubic-bezier(0.34, 1.56, 0.64, 1);
}
.add-fab:active {
  transform: scale(0.94);
}
.add-fab .plus {
  font-size: 20px;
  font-weight: 400;
  line-height: 1;
}
.empty-hint {
  margin-top: 6px;
  font-size: 12px;
  color: var(--text-tertiary);
}
.back-btn,
.edit-btn {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  font-size: 14px;
  font-weight: 500;
  padding: 4px 8px;
}
.back-btn { left: 10px; }
.edit-btn { right: 10px; }

/* 账户概览：深色 Hero 卡，突出金额与月度进出 */
.acc-card {
  position: relative;
  overflow: hidden;
  margin: 6px 16px 14px;
  padding: 20px;
  border-radius: 26px;
  background: var(--hero-grad);
  color: #fff;
  box-shadow: var(--shadow-hero);
}
.acc-card::after {
  content: '';
  position: absolute;
  right: -64px;
  top: -84px;
  width: 180px;
  height: 180px;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(94, 234, 212, 0.26) 0%, rgba(94, 234, 212, 0) 70%);
  pointer-events: none;
}
.acc-top {
  display: flex;
  align-items: center;
  gap: 12px;
}
.acc-icon {
  width: 44px;
  height: 44px;
  border-radius: var(--radius-md);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 22px;
  flex-shrink: 0;
}
.acc-meta {
  min-width: 0;
}
.acc-name {
  font-size: 17px;
  font-weight: 600;
  color: #fff;
}
.acc-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
}
.acc-value {
  margin-top: 16px;
  font-size: 30px;
  font-weight: 750;
  letter-spacing: -1px;
  color: #fff;
}
.acc-sub {
  margin-top: 5px;
  font-size: 12px;
  line-height: 1.6;
  color: rgba(255, 255, 255, 0.62);
}
.acc-stats {
  display: flex;
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px solid rgba(255, 255, 255, 0.1);
}
.acc-stats .stat {
  flex: 1;
  text-align: center;
}
.acc-stats .label {
  font-size: 11px;
  color: rgba(255, 255, 255, 0.52);
}
.acc-stats .num {
  margin-top: 4px;
  font-size: 14px;
  font-weight: 600;
  color: #fff;
}
.acc-stats .num.expense { color: #FF9E9E; }
.acc-stats .num.income { color: #7BF0C8; }

.date-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 20px 6px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
}
.date-header .day-total {
  font-size: 11px;
  color: var(--text-tertiary);
}
.section-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 16px 16px 6px;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-secondary);
}
.section-action {
  font-size: 12px;
  font-weight: 500;
  color: var(--primary);
}
/* 账户类型 / 投资品种小标签 */
.tag {
  font-size: 10px;
  font-weight: 500;
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--success-light);
  color: var(--success);
}
.type-tag {
  background: var(--bg);
  color: var(--text-secondary);
}
.list-item .info .title .reimburse-tag,
.list-item .info .title .auto-tag {
  font-size: 10px;
  font-weight: 500;
  padding: 1px 6px;
  border-radius: 4px;
  margin-left: 2px;
  flex-shrink: 0;
}
.list-item .info .title .reimburse-tag.pending {
  background: var(--warning-light);
  color: var(--warning-text);
}
.list-item .info .title .reimburse-tag.done {
  background: var(--success-light);
  color: var(--success);
}
.list-item .info .title .auto-tag {
  background: var(--primary-light);
  color: var(--primary);
}
.load-more,
.list-end {
  text-align: center;
  padding: 14px;
  font-size: 12px;
  color: var(--text-tertiary);
}
.load-more {
  color: var(--primary);
  font-weight: 500;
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
</style>

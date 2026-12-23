<template>
  <div class="search-page" :class="{ selecting: selectionMode }">
    <div class="page-header">
      <span class="back-btn" @click="$router.back()">← 返回</span>
      <span>搜索筛选</span>
      <span class="reset-btn" @click="resetFilters">重置</span>
    </div>

    <!-- 从报表等页面带条件跳进来时，筛选面板默认折叠成一行摘要，避免明细被挤到下方 -->
    <div v-if="filterCollapsed" class="filter-summary" @click="filterCollapsed = false">
      <span class="filter-summary-label">筛选</span>
      <span class="filter-summary-text">{{ filterSummary || '全部流水' }}</span>
      <span class="filter-summary-toggle">展开修改 ▾</span>
    </div>

    <!-- 筛选条件 -->
    <div v-else class="filter-panel">
      <div v-if="fromPreset" class="filter-collapse-bar" @click="filterCollapsed = true">
        <span>收起筛选条件</span>
        <span>▴</span>
      </div>
      <div class="form-group">
        <label class="form-label">关键词</label>
        <input class="form-input" v-model="filters.keyword" placeholder="备注或商家" />
      </div>

      <div class="section-title">类型</div>
      <div class="chip-row">
        <span
          v-for="opt in typeOptions"
          :key="opt.value"
          class="chip"
          :class="{ 'chip-active': filters.type === opt.value }"
          @click="filters.type = opt.value"
        >{{ opt.label }}</span>
      </div>

      <div class="section-title">账户</div>
      <div class="chip-row">
        <span class="chip" :class="{ 'chip-active': !filters.accountId }" @click="filters.accountId = null">全部</span>
        <span
          v-for="acc in accounts"
          :key="acc.id"
          class="chip"
          :class="{ 'chip-active': filters.accountId === acc.id }"
          @click="filters.accountId = acc.id"
        ><AppIcon :icon="acc.icon" /> {{ acc.name }}</span>
      </div>

      <div class="section-title">分类</div>
      <div class="chip-row">
        <span class="chip" :class="{ 'chip-active': !filters.categoryId }" @click="filters.categoryId = null">全部</span>
        <span class="chip" :class="{ 'chip-active': filters.categoryId === 'none' }" @click="filters.categoryId = 'none'">未分类</span>
        <span
          v-for="cat in categories"
          :key="cat.id"
          class="chip"
          :class="{ 'chip-active': filters.categoryId === cat.id }"
          @click="filters.categoryId = cat.id"
        >{{ cat.icon }} {{ cat.name }}</span>
      </div>

      <div class="section-title">标签</div>
      <div class="chip-row">
        <span class="chip" :class="{ 'chip-active': !filters.tagId }" @click="filters.tagId = null">全部</span>
        <span
          v-for="tag in tags"
          :key="tag.id"
          class="chip"
          :class="{ 'chip-active': filters.tagId === tag.id }"
          @click="filters.tagId = tag.id"
        >{{ tag.name }}</span>
        <span v-if="tags.length === 0" class="inline-tip">还没有标签</span>
      </div>

      <div class="section-title">报销状态</div>
      <div class="chip-row">
        <span
          v-for="opt in reimburseOptions"
          :key="opt.value"
          class="chip"
          :class="{ 'chip-active': filters.reimburseStatus === opt.value }"
          @click="filters.reimburseStatus = opt.value"
        >{{ opt.label }}</span>
      </div>

      <div class="section-title">日期范围</div>
      <div class="date-row">
        <input class="form-input" type="date" v-model="filters.startDate" />
        <span class="date-sep">至</span>
        <input class="form-input" type="date" v-model="filters.endDate" />
      </div>

      <div class="section-title">金额区间</div>
      <div class="date-row">
        <input
          class="form-input"
          type="text"
          inputmode="decimal"
          :value="filters.minAmount"
          placeholder="最低"
          @input="onAmountInput('minAmount', $event)"
        />
        <span class="date-sep">—</span>
        <input
          class="form-input"
          type="text"
          inputmode="decimal"
          :value="filters.maxAmount"
          placeholder="最高"
          @input="onAmountInput('maxAmount', $event)"
        />
      </div>
    </div>

    <!-- 结果汇总 -->
    <div class="result-bar">
      <div class="result-left">
        <span v-if="selectionMode" class="select-all" @click="toggleSelectAll">
          {{ allSelected ? '取消全选' : '全选' }}
        </span>
        <span>共 {{ results.length }} 笔</span>
      </div>
      <div class="result-right">
        <span class="result-totals">
          支出 ¥{{ totals.expense.toFixed(2) }} · 收入 ¥{{ totals.income.toFixed(2) }}<template v-if="totals.refund > 0"> · 退款 ¥{{ totals.refund.toFixed(2) }}</template>
        </span>
        <span v-if="results.length" class="batch-toggle" @click="toggleSelectionMode">
          {{ selectionMode ? '退出批量' : '批量操作' }}
        </span>
      </div>
    </div>

    <!-- 待报销批量处理：一次报销一批，不用逐笔进编辑页 -->
    <div v-if="!selectionMode && filters.reimburseStatus === 'pending' && results.length" class="bulk-bar">
      <span>待报销合计 ¥{{ pendingTotals.toFixed(2) }}</span>
      <span class="bulk-action" @click="pendingMark = true">全部标记已报销</span>
    </div>

    <!-- 结果列表 -->
    <div v-if="results.length === 0" class="empty-state">
      <div class="emoji">🔍</div>
      <div class="text">没有符合条件的记录</div>
    </div>

    <div v-if="results.length" class="result-card">
      <div
        v-for="item in results"
        :key="item.id"
        class="list-item"
        :class="{ selected: selectionMode && selectedIds.includes(item.id) }"
        @click="onItemClick(item)"
      >
        <div v-if="selectionMode" class="select-box" :class="{ checked: selectedIds.includes(item.id) }">✓</div>
        <div class="icon" :style="{ background: iconBg(item) }">{{ iconOf(item) }}</div>
        <div class="info">
          <div class="title">
            {{ titleOf(item) }}
            <span v-if="isRefund(item)" class="refund-tag">退款</span>
            <span
              v-if="item.type === 'expense' && !item.refund_of && item.reimburse_status !== 'none'"
              class="reimburse-tag"
              :class="item.reimburse_status"
            >{{ item.reimburse_status === 'pending' ? '待报销' : '已报销' }}</span>
          </div>
          <div class="subtitle">
            {{ formatDate(item.date) }} · {{ subtitleOf(item) }}
            <template v-if="item.merchant"> · {{ item.merchant }}</template>
          </div>
          <div v-if="item.tags && item.tags.length" class="tag-row">
            <span v-for="tag in item.tags" :key="tag.id" class="mini-tag">{{ tag.name }}</span>
          </div>
        </div>
        <div class="amount-box">
          <div class="amount" :class="amountClassOf(item)">{{ amountOf(item) }}</div>
          <div v-if="balanceAfterText(item)" class="balance-after">{{ balanceAfterText(item) }}</div>
        </div>
      </div>
    </div>

    <!-- 批量操作底部栏 -->
    <div v-if="selectionMode" class="batch-bar">
      <div class="batch-bar-info">已选 {{ selectedIds.length }} 笔</div>
      <div class="batch-bar-actions">
        <button class="batch-btn" :disabled="!selectedIds.length" @click="openBatch('category')">改分类</button>
        <button class="batch-btn" :disabled="!selectedIds.length" @click="openBatch('account')">改账户</button>
        <button class="batch-btn" :disabled="!selectedIds.length" @click="openBatch('tag')">加标签</button>
        <button class="batch-btn" :disabled="!selectedIds.length" @click="openBatch('reimburse')">报销</button>
        <button class="batch-btn danger" :disabled="!selectedIds.length" @click="batchConfirmDelete = true">删除</button>
      </div>
    </div>

    <!-- 批量操作弹窗 -->
    <div v-if="batchDialog" class="modal-overlay" @click.self="batchDialog = null">
      <div class="modal-content batch-modal">
        <div class="modal-title">{{ batchTitle }}</div>
        <div class="modal-body">
          <template v-if="batchDialog.kind === 'category'">
            <div class="inline-tip">只修改支出 / 收入账单，转账与退款记录会自动跳过</div>
            <div class="chip-row batch-chips">
              <span
                v-for="cat in batchCategoryOptions"
                :key="cat.id"
                class="chip"
                :class="{ 'chip-active': batchValue === cat.id }"
                @click="batchValue = cat.id"
              >{{ cat.icon }} {{ cat.name }}</span>
            </div>
            <div v-if="!batchCategoryOptions.length" class="inline-tip">所选账单没有可用的分类</div>
          </template>
          <template v-else-if="batchDialog.kind === 'account'">
            <div class="inline-tip">把所选账单的账户统一改为普通或信用账户</div>
            <div class="chip-row batch-chips">
              <span
                v-for="acc in batchAccountOptions"
                :key="acc.id"
                class="chip"
                :class="{ 'chip-active': batchValue === acc.id }"
                @click="batchValue = acc.id"
              ><AppIcon :icon="acc.icon" /> {{ acc.name }}</span>
            </div>
            <div v-if="!batchAccountOptions.length" class="inline-tip">还没有普通或信用账户</div>
          </template>
          <template v-else-if="batchDialog.kind === 'tag'">
            <div class="inline-tip">给所选账单追加标签，已有标签会自动跳过</div>
            <div class="chip-row batch-chips">
              <span
                v-for="tag in tags"
                :key="tag.id"
                class="chip"
                :class="{ 'chip-active': batchTagIds.includes(tag.id) }"
                @click="toggleBatchTag(tag.id)"
              >{{ tag.name }}</span>
            </div>
            <div v-if="!tags.length" class="inline-tip">还没有标签，请先到标签页新建</div>
          </template>
          <template v-else-if="batchDialog.kind === 'reimburse'">
            <div class="inline-tip">只修改支出账单；标记已报销会把金额回补到原账户余额</div>
            <div class="segmented">
              <div class="seg" :class="{ active: batchReimburseStatus === 'none' }" @click="batchReimburseStatus = 'none'">不报销</div>
              <div class="seg" :class="{ active: batchReimburseStatus === 'pending' }" @click="batchReimburseStatus = 'pending'">待报销</div>
              <div class="seg" :class="{ active: batchReimburseStatus === 'done' }" @click="batchReimburseStatus = 'done'">已报销</div>
            </div>
          </template>
        </div>
        <div class="modal-actions">
          <button class="btn btn-outline" @click="batchDialog = null">取消</button>
          <button class="btn btn-primary" :disabled="batchBusy" @click="applyBatch">应用到 {{ selectedIds.length }} 笔</button>
        </div>
      </div>
    </div>

    <!-- 批量删除确认 -->
    <div v-if="batchConfirmDelete" class="confirm-dialog" @click.self="batchConfirmDelete = false">
      <div class="confirm-box">
        <div class="msg">
          确定删除选中的 {{ selectedIds.length }} 笔账单吗？<br/>删除投资转账会同步恢复持仓，操作不可撤销。
        </div>
        <div class="actions">
          <button class="btn btn-outline" @click="batchConfirmDelete = false">取消</button>
          <button class="btn btn-danger" :disabled="batchBusy" @click="applyBatchDelete">删除</button>
        </div>
      </div>
    </div>

    <!-- 批量标记确认 -->
    <div v-if="pendingMark" class="confirm-dialog" @click.self="pendingMark = false">
      <div class="confirm-box">
        <div class="msg">
          把这 {{ pendingCount }} 笔待报销全部标记为「已报销」吗？<br/>合计 ¥{{ pendingTotals.toFixed(2) }}，标记后金额会回补到原账户余额，之后仍可逐笔改回。
        </div>
        <div class="actions">
          <button class="btn btn-outline" @click="pendingMark = false">取消</button>
          <button class="btn btn-primary" @click="doMarkDone">标记已报销</button>
        </div>
      </div>
    </div>

    <div v-if="toastMsg" class="toast">{{ toastMsg }}</div>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted, watch, onUnmounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  getTransactions, getAccounts, getCategories, getTags, markTransactionsReimbursed,
  batchAddTransactionTags, batchDeleteTransactions, batchSetTransactionAccount,
  batchSetTransactionCategory, setTransactionsReimburseStatus
} from '../db'
import AppIcon from '../components/AppIcon.vue'
import { buildBalanceAfterMap, balanceAfterOf, formatBalanceAfter } from '../utils/balanceAfter'
import { transferOpTitle } from '../utils/accountOperations'
import { isRefundTransaction, refundAmount, transactionTitle } from '../utils/refund'

const route = useRoute()
const router = useRouter()
const accounts = ref([])
const categories = ref([])
const tags = ref([])
const results = ref([])
// 每笔流水变化后的余额：由账户期初 + 全量流水重放得到
const balanceAfterMap = ref(new Map())
const toastMsg = ref('')
const pendingMark = ref(false)
const pendingCount = computed(() => results.value.filter(t => t.type === 'expense' && t.reimburse_status === 'pending').length)
// 批量多选：勾选结果列表后统一改分类 / 账户 / 标签 / 报销状态 / 删除
const selectionMode = ref(false)
const selectedIds = ref([])
const batchDialog = ref(null)
const batchValue = ref(null)
const batchTagIds = ref([])
const batchReimburseStatus = ref('done')
const batchBusy = ref(false)
const batchConfirmDelete = ref(false)
// 折叠态与来源标记：从报表 / 账户明细等带预设条件跳进来时默认收起筛选面板
const filterCollapsed = ref(false)
const fromPreset = ref(false)

const filters = reactive({
  keyword: '',
  type: '',
  accountId: null,
  categoryId: null,
  tagId: null,
  reimburseStatus: '',
  startDate: '',
  endDate: '',
  minAmount: '',
  maxAmount: ''
})

const typeOptions = [
  { value: '', label: '全部' },
  { value: 'expense', label: '支出' },
  { value: 'income', label: '收入' },
  { value: 'transfer', label: '转账' }
]

const reimburseOptions = [
  { value: '', label: '全部' },
  { value: 'pending', label: '待报销' },
  { value: 'done', label: '已报销' }
]

const totals = computed(() => {
  let expense = 0
  let income = 0
  let refund = 0
  for (const t of results.value) {
    if (t.type === 'expense') {
      if (isRefundTransaction(t)) {
        expense -= refundAmount(t)
        refund += refundAmount(t)
      } else {
        expense += Number(t.amount) || 0
      }
    } else if (t.type === 'income') {
      income += Number(t.amount) || 0
    }
  }
  return { expense, income, refund }
})

const pendingTotals = computed(() => results.value
  .filter(t => t.type === 'expense' && !t.refund_of && t.reimburse_status === 'pending')
  .reduce((sum, t) => sum + (Number(t.amount) || 0), 0))

const allSelected = computed(() => results.value.length > 0 &&
  results.value.every(t => selectedIds.value.includes(Number(t.id))))
const selectedTransactions = computed(() =>
  results.value.filter(t => selectedIds.value.includes(Number(t.id))))
const batchCategoryOptions = computed(() => {
  const types = new Set(selectedTransactions.value
    .filter(t => t.type !== 'transfer' && !t.refund_of)
    .map(t => t.type))
  if (!types.size) return []
  return categories.value.filter(c => types.has(c.type))
})
const batchAccountOptions = computed(() =>
  accounts.value.filter(a => a.type === 'cash' || a.type === 'credit'))
const batchTitle = computed(() => ({
  category: '批量改分类',
  account: '批量改账户',
  tag: '批量加标签',
  reimburse: '批量改报销状态'
}[batchDialog.value?.kind] || '批量操作'))

// 折叠态下用一行文字交代当前生效的筛选条件，让用户知道明细是按什么筛出来的
const filterSummary = computed(() => {
  const parts = []
  if (filters.keyword.trim()) parts.push(`“${filters.keyword.trim()}”`)
  if (filters.type) parts.push(typeOptions.find(o => o.value === filters.type)?.label || filters.type)
  if (filters.accountId) {
    const acc = accounts.value.find(a => a.id === filters.accountId)
    parts.push(acc ? acc.name : '指定账户')
  }
  if (filters.categoryId === 'none') parts.push('未分类')
  else if (filters.categoryId) {
    const cat = categories.value.find(c => c.id === filters.categoryId)
    parts.push(cat ? cat.name : '指定分类')
  }
  if (filters.tagId) {
    const tag = tags.value.find(t => t.id === filters.tagId)
    parts.push(tag ? `#${tag.name}` : '指定标签')
  }
  if (filters.reimburseStatus) parts.push(filters.reimburseStatus === 'pending' ? '待报销' : '已报销')
  if (filters.startDate || filters.endDate) parts.push(`${filters.startDate || '最早'} 至 ${filters.endDate || '最新'}`)
  if (filters.minAmount || filters.maxAmount) parts.push(`¥${filters.minAmount || '0'} ~ ¥${filters.maxAmount || '不限'}`)
  return parts.join(' · ')
})

function onAmountInput(field, event) {
  let cleaned = String(event.target.value || '').replace(/[^\d.]/g, '')
  const dot = cleaned.indexOf('.')
  if (dot >= 0) cleaned = `${cleaned.slice(0, dot)}.${cleaned.slice(dot + 1).replace(/\./g, '').slice(0, 2)}`
  if (event.target.value !== cleaned) event.target.value = cleaned
  filters[field] = cleaned
}

function buildQuery() {
  const query = {}
  if (filters.keyword.trim()) query.keyword = filters.keyword.trim()
  if (filters.type) query.type = filters.type
  if (filters.accountId) query.accountId = filters.accountId
  // categoryId 为 'none' 时代表「未分类」（分类被删过的账单），走另一条筛选条件
  if (filters.categoryId === 'none') query.uncategorized = true
  else if (filters.categoryId) query.categoryId = filters.categoryId
  if (filters.tagId) query.tagId = filters.tagId
  if (filters.reimburseStatus) query.reimburseStatus = filters.reimburseStatus
  if (filters.startDate) query.startDate = filters.startDate
  if (filters.endDate) query.endDate = filters.endDate
  if (filters.minAmount) query.minAmount = Number(filters.minAmount)
  if (filters.maxAmount) query.maxAmount = Number(filters.maxAmount)
  return query
}

async function runSearch() {
  try {
    results.value = await getTransactions(buildQuery())
    // 筛选结果变了以后把不在结果里的选中项干掉，避免误操作看不见的账单
    const visible = new Set(results.value.map(t => Number(t.id)))
    selectedIds.value = selectedIds.value.filter(id => visible.has(id))
  } catch (e) {
    showToast('查询失败: ' + e.message)
  }
}

// 报销状态变化会改变账户余额，重新取全量流水重算逐笔余额
async function refreshBalanceMap() {
  const [accs, allTx] = await Promise.all([getAccounts(), getTransactions()])
  accounts.value = accs
  balanceAfterMap.value = buildBalanceAfterMap(accs, allTx)
}

function resetFilters() {
  filters.keyword = ''
  filters.type = ''
  filters.accountId = null
  filters.categoryId = null
  filters.tagId = null
  filters.reimburseStatus = ''
  filters.startDate = ''
  filters.endDate = ''
  filters.minAmount = ''
  filters.maxAmount = ''
  // 重置后展开面板，方便直接重新选条件
  if (fromPreset.value) filterCollapsed.value = false
}

function showToast(msg) {
  toastMsg.value = msg
  setTimeout(() => { toastMsg.value = '' }, 2000)
}

// 首页「待报销」条带过来的预设筛选：?reimburse=pending
function applyRoutePreset() {
  let preset = false
  const reimburse = route.query.reimburse
  if (reimburse === 'pending' || reimburse === 'done') {
    filters.reimburseStatus = reimburse
    preset = true
  }
  // 账户明细页「按账户筛选全部」带过来的预设：?accountId=12
  const accId = Number(route.query.accountId)
  if (accId > 0) {
    filters.accountId = accId
    preset = true
  }
  // 报表里点分类 / 账户 / 标签的行跳过来：?type=expense&categoryId=3&startDate=..&endDate=..
  // 区间和类型一起带，明细合计才能和报表那一行对上
  const type = String(route.query.type || '')
  if (type === 'expense' || type === 'income' || type === 'transfer') {
    filters.type = type
    preset = true
  }
  const catId = String(route.query.categoryId || '')
  if (catId === 'none') {
    filters.categoryId = 'none'
    preset = true
  } else if (Number(catId) > 0) {
    filters.categoryId = Number(catId)
    preset = true
  }
  const tagId = Number(route.query.tagId)
  if (tagId > 0) {
    filters.tagId = tagId
    preset = true
  }
  if (route.query.startDate) {
    filters.startDate = String(route.query.startDate)
    preset = true
  }
  if (route.query.endDate) {
    filters.endDate = String(route.query.endDate)
    preset = true
  }
  // 带了预设条件才折叠面板：直接点进搜索页仍保持完整筛选面板
  if (preset) {
    fromPreset.value = true
    filterCollapsed.value = true
  }
}

async function doMarkDone() {
  const ids = results.value.filter(t => t.reimburse_status === 'pending').map(t => Number(t.id))
  pendingMark.value = false
  if (!ids.length) return
  try {
    await markTransactionsReimbursed(ids)
    await Promise.all([runSearch(), refreshBalanceMap()])
    showToast(`已标记 ${ids.length} 笔为已报销，金额已回补到原账户`)
  } catch (e) {
    showToast('标记失败: ' + e.message)
  }
}

// 条件变化即重查，关键字输入做 200ms 防抖
let searchTimer = null
watch(filters, () => {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(runSearch, 200)
}, { deep: true })
onUnmounted(() => clearTimeout(searchTimer))

// ========== 批量操作 ==========
function toggleSelectionMode() {
  selectionMode.value = !selectionMode.value
  selectedIds.value = []
  batchDialog.value = null
}

function toggleSelectAll() {
  if (allSelected.value) selectedIds.value = []
  else selectedIds.value = results.value.map(t => Number(t.id))
}

function toggleSelect(id) {
  const n = Number(id)
  const idx = selectedIds.value.indexOf(n)
  if (idx >= 0) selectedIds.value.splice(idx, 1)
  else selectedIds.value.push(n)
}

function onItemClick(item) {
  if (selectionMode.value) {
    toggleSelect(item.id)
    return
  }
  router.push(`/edit/${item.id}`)
}

function openBatch(kind) {
  if (!selectedIds.value.length) return showToast('请先选择要操作的账单')
  batchDialog.value = { kind }
  batchValue.value = null
  batchTagIds.value = []
  batchReimburseStatus.value = 'done'
}

function toggleBatchTag(id) {
  const idx = batchTagIds.value.indexOf(id)
  if (idx >= 0) batchTagIds.value.splice(idx, 1)
  else batchTagIds.value.push(id)
}

async function applyBatch() {
  const kind = batchDialog.value?.kind
  const ids = [...selectedIds.value]
  if (!ids.length) return
  batchBusy.value = true
  try {
    let count = 0
    let label = ''
    if (kind === 'category') {
      if (!batchValue.value) throw new Error('请选择分类')
      count = await batchSetTransactionCategory(ids, batchValue.value)
      label = '分类'
    } else if (kind === 'account') {
      if (!batchValue.value) throw new Error('请选择账户')
      count = await batchSetTransactionAccount(ids, batchValue.value)
      label = '账户'
    } else if (kind === 'tag') {
      if (!batchTagIds.value.length) throw new Error('请至少选择一个标签')
      count = await batchAddTransactionTags(ids, batchTagIds.value)
      label = '标签'
    } else if (kind === 'reimburse') {
      count = await setTransactionsReimburseStatus(ids, batchReimburseStatus.value)
      label = '报销状态'
    }
    batchDialog.value = null
    selectionMode.value = false
    selectedIds.value = []
    await Promise.all([runSearch(), refreshBalanceMap()])
    showToast(`已批量更新 ${count} 笔${label}`)
  } catch (e) {
    showToast('批量操作失败: ' + e.message)
  } finally {
    batchBusy.value = false
  }
}

async function applyBatchDelete() {
  const ids = [...selectedIds.value]
  if (!ids.length) return
  batchBusy.value = true
  try {
    const count = await batchDeleteTransactions(ids)
    batchConfirmDelete.value = false
    selectionMode.value = false
    selectedIds.value = []
    await Promise.all([runSearch(), refreshBalanceMap()])
    showToast(`已删除 ${count} 笔账单`)
  } catch (e) {
    showToast('批量删除失败: ' + e.message)
  } finally {
    batchBusy.value = false
  }
}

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
function formatDate(date) {
  return String(date || '').split(' ')[0]
}
function balanceAfterText(item) {
  const value = balanceAfterOf(balanceAfterMap.value, item)
  return value === null ? '' : formatBalanceAfter(value)
}

onMounted(async () => {
  try {
    applyRoutePreset()
    const [accs, cats, tgs, allTx] = await Promise.all([
      getAccounts(), getCategories(), getTags(), getTransactions()
    ])
    accounts.value = accs
    categories.value = cats
    tags.value = tgs
    balanceAfterMap.value = buildBalanceAfterMap(accs, allTx)
    await runSearch()
  } catch (e) {
    showToast('加载失败: ' + e.message)
  }
})
</script>

<style scoped>
.search-page {
  min-height: 100%;
  padding-bottom: 24px;
}
.search-page.selecting {
  padding-bottom: 118px;
}
/* 顶栏保持吸顶，返回/重置在滚动过程中始终可达 */
.page-header {
  display: flex;
  align-items: center;
  justify-content: center;
  position: sticky;
  top: 0;
  z-index: 20;
}
.back-btn, .reset-btn {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  font-size: 14px;
  font-weight: 400;
  cursor: pointer;
  padding: 4px 8px;
}
.back-btn { left: 12px; }
.reset-btn { right: 12px; }

.filter-panel {
  margin: 4px 16px 0;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  padding-bottom: 10px;
  box-shadow: 0 1px 2px rgba(16, 24, 40, 0.03);
}
/* 折叠态的一行筛选摘要 */
.filter-summary {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 4px 16px 0;
  padding: 10px 16px;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  box-shadow: 0 1px 2px rgba(16, 24, 40, 0.03);
  cursor: pointer;
}
.filter-summary-label {
  flex-shrink: 0;
  font-size: 12px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--primary-light);
  color: var(--primary);
}
.filter-summary-text {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.filter-summary-toggle {
  flex-shrink: 0;
  font-size: 12px;
  color: var(--primary);
}
.filter-collapse-bar {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  padding: 8px 16px 0;
  font-size: 12px;
  color: var(--text-tertiary);
  cursor: pointer;
}
.filter-panel .form-group {
  padding: 12px 16px 0;
  margin-bottom: 0;
}
.section-title {
  font-size: 13px;
  color: var(--text-secondary);
  padding: 12px 16px 4px;
  font-weight: 500;
}
.chip-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 4px 16px 8px;
}
.inline-tip {
  font-size: 12px;
  color: var(--text-secondary);
  padding: 6px 0;
}
.date-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 16px 8px;
}
.date-row .form-input {
  flex: 1;
  min-width: 0;
  padding: 10px 12px;
  font-size: 14px;
}
.date-sep {
  font-size: 13px;
  color: var(--text-secondary);
  flex-shrink: 0;
}

.result-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 14px 20px 8px;
  background: transparent;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-secondary);
}
.result-left, .result-right {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.result-left { flex-shrink: 0; }
.result-right {
  flex: 1;
  justify-content: flex-end;
}
.select-all {
  font-size: 12px;
  font-weight: 600;
  color: var(--primary);
  padding: 2px 6px;
  border-radius: 6px;
  background: var(--primary-light);
  cursor: pointer;
}
.batch-toggle {
  flex-shrink: 0;
  font-size: 12px;
  font-weight: 600;
  color: var(--primary);
  padding: 3px 8px;
  border-radius: 8px;
  background: var(--primary-light);
  cursor: pointer;
}
.result-totals {
  font-size: 12px;
  font-weight: 400;
  color: var(--text-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.result-card {
  margin: 0 16px 16px;
  border-radius: var(--radius-lg);
  overflow: hidden;
  background: var(--card);
  border: 1px solid var(--border);
  box-shadow: 0 1px 2px rgba(16, 24, 40, 0.03);
}
/* 批量多选态 */
.list-item.selected {
  background: var(--primary-light);
}
.select-box {
  width: 20px;
  height: 20px;
  margin-right: 8px;
  flex-shrink: 0;
  border-radius: 50%;
  border: 1.5px solid var(--border-strong, var(--border));
  background: var(--card);
  color: transparent;
  font-size: 12px;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
}
.select-box.checked {
  background: var(--primary);
  border-color: var(--primary);
  color: #fff;
}
.batch-bar {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 60;
  padding: 10px 12px calc(10px + env(safe-area-inset-bottom, 0px));
  background: var(--glass, var(--card));
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  border-top: 1px solid var(--border);
  box-shadow: 0 -8px 24px rgba(10, 18, 32, 0.08);
}
.batch-bar-info {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
  margin-bottom: 8px;
  padding-left: 4px;
}
.batch-bar-actions {
  display: flex;
  gap: 8px;
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
  padding-bottom: 2px;
}
.batch-btn {
  flex: 1 0 auto;
  min-width: 60px;
  border: 1px solid var(--border);
  background: var(--card);
  color: var(--text);
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  padding: 9px 10px;
  border-radius: 12px;
  cursor: pointer;
}
.batch-btn:active { background: var(--active); }
.batch-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.batch-btn.danger {
  color: var(--danger);
  border-color: var(--danger-light);
}
.batch-modal {
  display: flex;
  flex-direction: column;
  max-height: 82vh;
  overflow: hidden;
}
.batch-modal .modal-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 4px 0;
}
.batch-modal .modal-actions {
  flex-shrink: 0;
  display: flex;
  gap: 12px;
  padding-top: 12px;
  margin-top: 8px;
  border-top: 1px solid var(--border);
}
.batch-modal .modal-actions .btn { flex: 1; }
.batch-chips {
  padding: 10px 0 0;
}
.batch-modal .segmented { margin-top: 12px; }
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
/* 待报销批量标记条 */
.bulk-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 16px;
  background: var(--warning-light);
  color: var(--warning-text);
  font-size: 12px;
}
.bulk-action {
  flex-shrink: 0;
  font-weight: 600;
  text-decoration: underline;
  cursor: pointer;
}

.reimburse-tag {
  font-size: 10px;
  font-weight: 500;
  padding: 1px 6px;
  border-radius: 4px;
  margin-left: 6px;
  vertical-align: middle;
}
.reimburse-tag.pending { background: var(--warning-light); color: var(--warning-text); }
.reimburse-tag.done { background: var(--success-light); color: var(--success); }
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
</style>

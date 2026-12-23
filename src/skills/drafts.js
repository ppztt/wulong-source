// skill 的纯逻辑层：把模型返回的 JSON 归一化成「确认卡草稿」
// 只做数据整形与校验，不 import 数据库、不 import 网络，方便单测

import { todayStr, parseDate, toDateStr, periodRange, shiftPeriod } from '../utils/finance'
import { matchByName } from '../utils/aiAssistant'
// 账户类型口径常量：自定义类型只能挂靠内置五种口径
import { ACCOUNT_KINDS, ACCOUNT_KIND_LABEL } from '../utils/accountTypes'
// 份额换算与记账页、确认卡共用同一套口径，避免两处算出不同的份额
import { clampRate, planBuy, planRedeem } from '../utils/investmentMath'
import { getAccountOp } from '../utils/accountOperations'

const PERIODS = ['weekly', 'monthly', 'yearly']
const FREQS = ['daily', 'weekly', 'monthly', 'yearly']
const TYPES = ['expense', 'income', 'transfer']

export const PERIOD_LABEL = { weekly: '每周', monthly: '每月', yearly: '每年' }
export const FREQ_LABEL = { daily: '每天', weekly: '每周', monthly: '每月', yearly: '每年' }
export const TYPE_LABEL = { expense: '支出', income: '收入', transfer: '转账' }

function num(v) {
  return Math.abs(Number(v) || 0)
}

function dateStr(v) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : ''
}

function addMonths(dateStrValue, delta) {
  const d = parseDate(dateStrValue)
  return toDateStr(new Date(d.getFullYear(), d.getMonth() + delta, d.getDate()))
}

// ================= 预算 =================

function nameList(value) {
  if (Array.isArray(value)) return value.map(v => String(v || '').trim()).filter(Boolean)
  const raw = String(value ?? '').trim()
  if (!raw) return []
  return raw.split(/[,，、/和及]/).map(v => v.trim()).filter(Boolean)
}

function sameIdSet(a = [], b = []) {
  const left = [...new Set(a.map(Number))].sort((x, y) => x - y).join(',')
  const right = [...new Set(b.map(Number))].sort((x, y) => x - y).join(',')
  return left === right
}

/**
 * 预算草稿（支持一个预算覆盖多个分类，也支持删除）
 * 同一 scope + 同一分类集合只能有一条预算，命中已有条目就走修改
 */
export function budgetDraft(parsed = {}, ctx = {}) {
  const categories = ctx.categories || []
  const budgets = ctx.budgets || []
  const today = ctx.today || todayStr()
  const parsedMode = String(parsed.mode || '').trim()
  const isDelete = parsedMode === 'delete' || parsedMode === 'remove'

  const rawNames = nameList(parsed.categories ?? parsed.category ?? parsed.categoryNames)
  const expenseCats = categories.filter(c => c.type === 'expense')
  const matchedPairs = rawNames.map(n => ({ name: n, hit: matchByName(expenseCats, n) }))
  const unresolvedNames = matchedPairs.filter(p => !p.hit).map(p => p.name)
  // 同名去重，顺序按用户说法保留
  const resolvedCats = []
  for (const p of matchedPairs) {
    const c = p.hit
    if (c && !resolvedCats.some(x => Number(x.id) === Number(c.id))) resolvedCats.push(c)
  }
  let scope = parsed.scope === 'category' ? 'category' : 'total'
  if (parsed.scope !== 'category' && parsed.scope !== 'total') {
    scope = rawNames.length ? 'category' : 'total'
  }
  if (scope === 'total') resolvedCats.length = 0

  const amount = num(parsed.amount)
  const period = PERIODS.includes(parsed.period) ? parsed.period : 'monthly'
  const targetById = Number(parsed.budgetId ?? parsed.budget_id ?? parsed.id) || 0
  let existing = targetById
    ? budgets.find(b => Number(b.id) === targetById)
    : null
  if (!existing && scope === 'total') {
    existing = budgets.find(b => b.scope === 'total') || null
  }
  if (!existing && scope === 'category' && resolvedCats.length) {
    const ids = resolvedCats.map(c => Number(c.id))
    existing = budgets.find(b => b.scope === 'category' && sameIdSet(b.category_ids || [], ids)) || null
  }
  // 按用户给的预算名/描述兜底匹配
  const hintName = String(parsed.budget || parsed.budgetName || parsed.name || '').trim()
  if (!existing && hintName && (isDelete || parsedMode === 'update')) {
    existing = budgets.find(b =>
      String(b.name || '').trim() === hintName || String(b.category_name || '').trim() === hintName
    ) || null
  }

  let mode = 'create'
  if (isDelete) mode = 'delete'
  else if (parsedMode === 'update' || parsedMode === 'edit') mode = 'update'
  else if (existing) mode = 'update'

  // 修改时没给的新值用原预算补上，避免只改金额把周期和分类冲掉
  const base = mode === 'update' && existing ? existing : null
  const categoryProvided = rawNames.length > 0
  const finalScope = base && !categoryProvided
    ? (base.scope === 'category' ? 'category' : 'total')
    : (parsed.scope === 'total' ? 'total' : (scope === 'category' || categoryProvided ? 'category' : (base?.scope || 'total')))
  const baseCats = base
    ? (base.category_ids || []).map(id => categories.find(c => Number(c.id) === Number(id))).filter(Boolean)
    : []
  const finalCats = finalScope === 'total'
    ? []
    : (categoryProvided || !base ? resolvedCats : baseCats)
  const finalCatsNames = finalCats.map(c => c.name)
  const existingLabel = base
    ? (base.name || (base.scope === 'category' ? (base.category_name || '分类预算') : '总预算'))
    : (hintName || (finalScope === 'category' ? finalCatsNames.join('、') : '总预算'))

  return {
    kind: 'budget',
    mode,
    existingId: existing ? Number(existing.id) : null,
    existingLabel: existing ? existingLabel : '',
    scope: finalScope,
    category_ids: finalCats.map(c => Number(c.id)),
    category_names: finalCatsNames,
    unresolved_categories: unresolvedNames,
    category_id: finalCats[0] ? Number(finalCats[0].id) : null,
    category_name: finalCatsNames.join('、'),
    category_resolved: finalScope === 'total' || finalCats.length > 0,
    amount: amount > 0 ? amount : (base ? Number(base.amount) || 0 : 0),
    period: parsed.period && PERIODS.includes(parsed.period) ? parsed.period : (base?.period || period),
    carry_over: parsed.carryOver !== undefined
      ? (parsed.carryOver ? 1 : 0)
      : (base ? (Number(base.carry_over) ? 1 : 0) : (parsed.carryOver ? 1 : 0)),
    name: parsed.name !== undefined ? String(parsed.name || '').trim() : (base?.name || ''),
    // 修改时保留原起始日，否则结转的期数会从头重算
    start_date: base?.start_date || today,
    enabled: base ? (Number(base.enabled) === 0 ? 0 : 1) : 1,
    reply: String(parsed.reply || '').trim()
  }
}

export function budgetValidate(draft) {
  if (draft.mode === 'delete') {
    return draft.existingId ? '' : '没找到要删除的预算，请说清楚是总预算还是哪类预算'
  }
  if (!(Number(draft.amount) > 0)) return '金额要大于 0'
  if (draft.scope === 'category' && !(draft.category_ids || []).length) return '请选择一个分类'
  return ''
}

export function budgetFields(draft, ctx = {}) {
  if (draft.mode === 'delete') return []
  const cats = (ctx.categories || []).filter(c => c.type === 'expense')
  return [
    {
      key: 'scope',
      label: '范围',
      type: 'select',
      options: [
        { value: 'total', label: '总预算' },
        { value: 'category', label: '分类预算' }
      ]
    },
    {
      key: 'category_ids',
      label: '分类（可多选）',
      type: 'multi',
      showWhen: { key: 'scope', value: 'category' },
      options: cats.map(c => ({ value: Number(c.id), label: `${c.icon || ''} ${c.name}` }))
    },
    { key: 'amount', label: '金额', type: 'number', unit: '元' },
    {
      key: 'period',
      label: '周期',
      type: 'select',
      options: PERIODS.map(p => ({ value: p, label: PERIOD_LABEL[p] }))
    },
    { key: 'name', label: '名称', type: 'text', optional: true },
    { key: 'carry_over', label: '结余结转', type: 'switch', desc: '没花完的额度叠加到下期' }
  ]
}

// ================= 周期记账 =================

/**
 * 周期规则草稿
 * startDate 的语义要特别小心：它决定"保存后会不会立刻补一笔"
 * 这里按「本月该日」推导，并把是否已过标注出来，让用户在卡片上看得见
 */
export function recurringDraft(parsed = {}, ctx = {}) {
  const accounts = ctx.accounts || []
  const categories = ctx.categories || []
  const today = ctx.today || todayStr()

  const type = TYPES.includes(parsed.type) ? parsed.type : 'expense'
  const parsedMode = String(parsed.mode || '').trim()
  const isDelete = parsedMode === 'delete' || parsedMode === 'remove'
  const isToggle = parsedMode === 'toggle' || parsedMode === 'enable' || parsedMode === 'disable'
  const isUpdate = parsedMode === 'update' || parsedMode === 'edit'
  const rules = ctx.rules || []
  const targetId = Number(parsed.ruleId ?? parsed.rule_id ?? parsed.id) || 0
  let target = targetId ? rules.find(r => Number(r.id) === targetId) : null
  if (!target) {
    const hint = String(parsed.rule || parsed.ruleName || parsed.target || parsed.name || '').trim()
    if (hint) target = matchByName(rules, hint)
  }
  const base = target || null

  const finalType = base && (isUpdate || isToggle)
    ? (TYPES.includes(parsed.type) ? parsed.type : base.type)
    : type
  const category = finalType === 'transfer'
    ? null
    : (parsed.category !== undefined && parsed.category !== ''
      ? matchByName(categories.filter(c => c.type === finalType), parsed.category)
      : (base?.category_id ? { id: base.category_id, name: base.category_name || '' } : null))
  const account = parsed.account !== undefined && parsed.account !== ''
    ? matchByName(accounts, parsed.account)
    : (base?.account_id ? { id: base.account_id, name: base.account_name || '' } : null)
  const toAccount = finalType === 'transfer'
    ? (parsed.toAccount !== undefined && parsed.toAccount !== ''
      ? matchByName(accounts, parsed.toAccount)
      : (base?.to_account_id ? { id: base.to_account_id, name: base.to_account_name || '' } : null))
    : null

  const startDate = dateStr(parsed.startDate) || (base?.start_date || today)
  const amount = parsed.amount !== undefined && parsed.amount !== null && String(parsed.amount).trim() !== '' && Number(parsed.amount) > 0
    ? num(parsed.amount)
    : (base ? Number(base.amount) || 0 : 0)
  const name = String(parsed.name || '').trim() || (base?.name || '周期记账')
  let mode = 'create'
  if (isDelete) mode = 'delete'
  else if (isToggle) mode = 'toggle'
  else if (isUpdate) mode = 'update'

  // 和已有规则比对：完全一致的会被 saveRecurringRule 复用；
  // 只有同名但参数不同的，保存后确实会多出一条，必须提前告诉用户
  const sameName = mode === 'create' ? rules.filter(r => String(r.name || '').trim() === name) : []
  const exact = sameName.find(r =>
    r.type === finalType &&
    Number(r.amount) === amount &&
    r.frequency === (FREQS.includes(parsed.frequency) ? parsed.frequency : 'monthly') &&
    String(r.start_date || '') === startDate
  )
  const duplicate = exact ? 'exact' : (sameName.length ? 'name' : '')

  // 开关模式：用户明说启用/停用就按他说的，否则取反
  let enabled
  if (isToggle) {
    if (/停用|关闭|禁用|暂停/.test(String(parsed.action || ''))) enabled = 0
    else if (/启用|开启|打开|恢复/.test(String(parsed.action || ''))) enabled = 1
    else if (parsed.enabled !== undefined) enabled = Number(parsed.enabled) ? 1 : 0
    else enabled = base ? (Number(base.enabled) ? 0 : 1) : 1
  } else if (parsed.enabled !== undefined) {
    enabled = Number(parsed.enabled) ? 1 : 0
  } else {
    enabled = base ? (Number(base.enabled) === 0 ? 0 : 1) : 1
  }

  return {
    kind: 'recurring',
    mode,
    rule_id: base ? Number(base.id) : null,
    rule_resolved: !!base || mode === 'create',
    rule_label: base ? `${base.name}（${TYPE_LABEL[base.type] || '支出'} ${Number(base.amount) || 0} 元）` : '',
    name,
    type: finalType,
    amount,
    category_id: category ? Number(category.id) : null,
    category_name: category ? (category.name || '') : String(parsed.category || '').trim(),
    account_id: account ? Number(account.id) : null,
    account_name: account ? (account.name || '') : String(parsed.account || '').trim(),
    to_account_id: toAccount ? Number(toAccount.id) : null,
    to_account_name: toAccount ? (toAccount.name || '') : '',
    note: parsed.note !== undefined ? String(parsed.note || '').trim() : (base?.note || ''),
    merchant: parsed.merchant !== undefined ? String(parsed.merchant || '').trim() : (base?.merchant || ''),
    frequency: parsed.frequency && FREQS.includes(parsed.frequency)
      ? parsed.frequency
      : (base?.frequency || 'monthly'),
    start_date: startDate,
    end_date: parsed.endDate !== undefined ? dateStr(parsed.endDate) : (base?.end_date || ''),
    duplicate,
    enabled,
    // 保存后能否马上看到账单：起始日不晚于今天就会立刻补一笔
    startsInPast: startDate <= today,
    reply: String(parsed.reply || '').trim()
  }
}

export function recurringValidate(draft) {
  if (draft.mode === 'delete' || draft.mode === 'toggle') {
    return draft.rule_resolved && draft.rule_id ? '' : '没找到要操作的周期规则，请说清楚规则名称'
  }
  if (draft.mode === 'update' && (!draft.rule_resolved || !draft.rule_id)) {
    return '没找到要修改的周期规则，请说清楚规则名称'
  }
  if (!(Number(draft.amount) > 0)) return '金额要大于 0'
  if (!draft.start_date) return '请选择开始日期'
  if (draft.type === 'transfer') {
    if (!draft.account_id || !draft.to_account_id) return '转账需要转出和转入账户'
    if (Number(draft.account_id) === Number(draft.to_account_id)) return '转出和转入不能是同一个账户'
  } else if (!draft.account_id) {
    return '请选择账户'
  }
  return ''
}

export function recurringFields(draft, ctx = {}) {
  if (draft.mode === 'delete') return []
  if (draft.mode === 'toggle') {
    return [{ key: 'enabled', label: '启用规则', type: 'switch', desc: '停用后不再自动生成账单' }]
  }
  const cats = (ctx.categories || []).filter(c => c.type === draft.type)
  const accs = (ctx.accounts || []).map(a => ({ value: Number(a.id), label: a.name }))
  const base = [
    { key: 'name', label: '名称', type: 'text' },
    {
      key: 'type',
      label: '类型',
      type: 'select',
      options: TYPES.map(t => ({ value: t, label: TYPE_LABEL[t] }))
    },
    { key: 'amount', label: '金额', type: 'number', unit: '元' }
  ]

  if (draft.type !== 'transfer') {
    base.push({ key: 'category_id', label: '分类', type: 'select', options: cats.map(c => ({ value: Number(c.id), label: `${c.icon || ''} ${c.name}` })) })
  }
  base.push({ key: 'account_id', label: draft.type === 'transfer' ? '转出账户' : '账户', type: 'select', options: accs })
  if (draft.type === 'transfer') {
    base.push({ key: 'to_account_id', label: '转入账户', type: 'select', options: accs })
  }
  base.push(
    {
      key: 'frequency',
      label: '频率',
      type: 'select',
      options: FREQS.map(f => ({ value: f, label: FREQ_LABEL[f] }))
    },
    { key: 'start_date', label: '开始日期', type: 'date' },
    { key: 'end_date', label: '结束日期', type: 'date', optional: true },
    { key: 'note', label: '备注', type: 'text', optional: true },
    { key: 'merchant', label: '商家', type: 'text', optional: true },
    { key: 'enabled', label: '启用规则', type: 'switch', desc: '停用后不再自动生成账单' }
  )
  return base
}

// ================= 分类 =================

const ICON_FALLBACK = ['🏷️', '📌', '💡', '🎁', '🐾', '🧾', '🎨', '🎵', '🌱', '☕']

export function categoryDraft(parsed = {}, ctx = {}) {
  const categories = ctx.categories || []
  const parsedMode = String(parsed.mode || '').trim()
  const isDelete = parsedMode === 'delete' || parsedMode === 'remove'
  const isUpdate = parsedMode === 'update' || parsedMode === 'edit'
  const targetId = Number(parsed.categoryId ?? parsed.category_id ?? parsed.id) || 0
  const targetHint = String(parsed.category || parsed.target || '').trim()
  let target = targetId ? categories.find(c => Number(c.id) === targetId) : null
  if (!target && targetHint) {
    const pool = parsed.type ? categories.filter(c => c.type === parsed.type) : categories
    target = matchByName(pool, targetHint)
  }

  const mode = isDelete ? 'delete' : (isUpdate ? 'update' : 'create')
  const rawName = String(parsed.name || '').trim()
  const name = mode === 'update'
    ? (rawName || target?.name || '')
    : (rawName || targetHint)
  const type = mode === 'update' && target
    ? target.type
    : (parsed.type === 'income' ? 'income' : 'expense')
  const icon = String(parsed.icon || '').trim() || target?.icon || ICON_FALLBACK[name.length % ICON_FALLBACK.length]
  const duplicate = mode !== 'delete'
    ? categories.some(c => c.name === name && (c.type || 'expense') === type && Number(c.id) !== Number(target?.id || 0))
    : false

  return {
    kind: 'category',
    mode,
    category_id: target ? Number(target.id) : null,
    category_resolved: !!target || mode === 'create',
    category_label: target ? target.name : '',
    name,
    type,
    icon,
    sort_order: target ? Number(target.sort_order) || 0 : 0,
    // 同名同类型已存在时不重复建
    duplicate,
    existingId: target ? Number(target.id) : null,
    reply: String(parsed.reply || '').trim()
  }
}

export function categoryValidate(draft) {
  if (draft.mode === 'delete') return draft.category_resolved && draft.category_id ? '' : '没找到要删除的分类，请说清楚分类名称'
  if (draft.mode === 'update' && (!draft.category_resolved || !draft.category_id)) {
    return '没找到要修改的分类，请说清楚原来的分类名称'
  }
  if (!draft.name) return '分类名称不能为空'
  if (draft.name.length > 12) return '分类名称别超过 12 个字'
  if (draft.duplicate) return '这个分类已经有了'
  return ''
}

export function categoryFields(draft = {}) {
  if (draft.mode === 'delete') return []
  if (draft.mode === 'update') {
    return [
      { key: 'name', label: '新名称', type: 'text' },
      { key: 'icon', label: '图标', type: 'text', desc: '填一个 emoji 即可' }
    ]
  }
  return [
    { key: 'name', label: '名称', type: 'text' },
    {
      key: 'type',
      label: '类型',
      type: 'select',
      options: [
        { value: 'expense', label: '支出' },
        { value: 'income', label: '收入' }
      ]
    },
    { key: 'icon', label: '图标', type: 'text', desc: '填一个 emoji 即可' }
  ]
}

// ================= 标签 =================

export function tagDraft(parsed = {}, ctx = {}) {
  const tags = ctx.tags || []
  const parsedMode = String(parsed.mode || '').trim()
  const isDelete = parsedMode === 'delete' || parsedMode === 'remove'
  const isUpdate = parsedMode === 'update' || parsedMode === 'edit'
  const targetId = Number(parsed.tagId ?? parsed.tag_id ?? parsed.id) || 0
  const targetHint = String(parsed.tag || parsed.target || '').trim()
  let target = targetId ? tags.find(t => Number(t.id) === targetId) : null
  if (!target && targetHint) target = matchByName(tags, targetHint)

  const mode = isDelete ? 'delete' : (isUpdate ? 'update' : 'create')
  const rawName = String(parsed.name || '').trim()
  const name = mode === 'update' ? (rawName || target?.name || '') : (rawName || targetHint)
  const duplicate = mode !== 'delete'
    ? tags.some(t => t.name === name && Number(t.id) !== Number(target?.id || 0))
    : false
  return {
    kind: 'tag',
    mode,
    tag_id: target ? Number(target.id) : null,
    tag_resolved: !!target || mode === 'create',
    tag_label: target ? target.name : '',
    name,
    sort_order: target ? Number(target.sort_order) || 0 : 0,
    duplicate,
    existingId: target ? Number(target.id) : null,
    reply: String(parsed.reply || '').trim()
  }
}

export function tagValidate(draft) {
  if (draft.mode === 'delete') return draft.tag_resolved && draft.tag_id ? '' : '没找到要删除的标签，请说清楚标签名称'
  if (draft.mode === 'update' && (!draft.tag_resolved || !draft.tag_id)) {
    return '没找到要修改的标签，请说清楚原来的标签名称'
  }
  if (!draft.name) return '标签名称不能为空'
  if (draft.name.length > 10) return '标签别超过 10 个字'
  if (draft.duplicate) return '这个标签已经有了'
  return ''
}

export function tagFields(draft = {}) {
  if (draft.mode === 'delete') return []
  return [{ key: 'name', label: draft.mode === 'update' ? '新名称' : '名称', type: 'text' }]
}

// ================= 账户 =================

export const ACCOUNT_TYPE_LABEL = { cash: '普通', credit: '信用', borrow: '借入', lend: '借出', investment: '投资' }

const ACCOUNT_TYPES = ['cash', 'credit', 'borrow', 'lend', 'investment']
// 旧口径别名：模型可能还说 debt，统一当借入处理
const ACCOUNT_TYPE_ALIAS = { debt: 'borrow' }
const LOAN_OP_KEYS = ['lend_out', 'lend_repay', 'borrow_in', 'borrow_repay']
const ACCOUNT_MODES = [
  'create', 'update', 'balance', 'delete', 'redeem', 'buy', 'move', 'settle',
  ...LOAN_OP_KEYS
]
// 模型偶尔会把「赎回」说成卖出/转出，统一按 redeem 处理
const REDEEM_MODES = ['redeem', 'sell', 'transfer_out', 'transferOut', 'sellOut']
// 加仓/申购：模型可能说 buy / add / purchase / subscribe，统一按 buy 处理
const BUY_MODES = ['buy', 'add', 'purchase', 'subscribe', 'buyIn', 'buy_in']

// 负债类账户（信用 / 借入）余额为负表示欠款，界面上一律用「欠款正数」
export function isLiabilityType(type) {
  return type === 'credit' || type === 'borrow' || type === 'debt'
}

function displayBalance(acc) {
  const value = Number(acc?.balance) || 0
  return isLiabilityType(acc?.type) ? -value : value
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100
}

/**
 * 加仓草稿：从一个付款账户转钱进投资账户，按确认净值折成份额
 *
 * 为什么要同时动两个账户：支付宝里加仓是「银行卡扣钱 → 基金公司确认份额」，
 * 只加份额不记转账，银行卡余额就对不上了；只记转账不加份额，市值又不会变。
 */
function buyDraft(parsed = {}, ctx = {}) {
  const accounts = ctx.accounts || []
  const acc = matchByName(accounts, String(parsed.account || parsed.name || '').trim()) || null
  const fromHint = String(parsed.fromAccount || parsed.from_account || parsed.payFrom || '').trim()
  const from = matchByName(accounts, fromHint) || null

  const held = acc ? Math.max(Number(acc.shares) || 0, 0) : 0
  const cost = acc ? Number(acc.cost_price) || 0 : 0
  const quoted = acc ? Number(acc.price) > 0 && !acc.price_is_fallback : false
  // 申购按「确认净值」成交：用户报了就用它，否则先用当前估值占位，卡片上标明待确认
  const price = Number(parsed.price) > 0 ? Number(parsed.price) : (acc ? Number(acc.price) || 0 : 0)
  const gold = acc?.market === 'gold'
  const digits = gold ? 4 : 2
  const feeRate = clampRate(parsed.feeRate ?? parsed.fee_rate)
  const amount = Math.abs(Number(parsed.amount) || 0)

  const plan = planBuy({ amount, price, feeRate, held, cost, digits })

  return {
    kind: 'account',
    mode: 'buy',
    account_id: acc ? Number(acc.id) : null,
    account_name: acc ? acc.name : String(parsed.account || parsed.name || '').trim(),
    account_resolved: !!acc,
    is_investment: !!acc && acc.type === 'investment',
    from_account_id: from ? Number(from.id) : null,
    from_account_name: from ? from.name : fromHint,
    from_account_resolved: !!from,
    held_shares: held,
    unit: gold ? '克' : '份',
    price,
    price_is_fallback: !(Number(parsed.price) > 0) && !quoted,
    fee_rate: feeRate,
    amount: plan.amount,
    net_amount: plan.netAmount,
    fee: plan.fee,
    shares_in: plan.shares,
    new_shares: plan.newShares,
    cost_price: cost,
    new_cost_price: plan.newCost,
    date: ctx.today || todayStr(),
    reply: String(parsed.reply || '').trim()
  }
}

/**
 * 赎回草稿：把投资账户的持仓卖出一部分 / 全部，钱转到另一个账户
 *
 * 为什么必须以「份额」落地：投资账户的市值是 份额 × 行情价，
 * 只把金额从流水里挪走、份额不动的话，用户会看到投资市值一分没少，
 * 转入账户却凭空多了钱。所以金额和份额互为换算，卡片上让用户改金额，
 * 保存时再按库里真实持仓重算份额。
 */
function redeemDraft(parsed = {}, ctx = {}) {
  const accounts = ctx.accounts || []
  const acc = matchByName(accounts, String(parsed.account || parsed.name || '').trim()) || null
  const toHint = String(parsed.toAccount || parsed.to_account || '').trim()
  const to = matchByName(accounts, toHint) || null

  const held = acc ? Math.max(Number(acc.shares) || 0, 0) : 0
  // acc.price 是 valueAccounts 附上的当前行情；取不到时才退到成本价，并在卡片上标出来
  const quoted = acc ? Number(acc.price) > 0 && !acc.price_is_fallback : false
  const price = acc ? (Number(acc.price) || Number(acc.cost_price) || 0) : 0
  const marketValue = acc ? Number(acc.display_value) || 0 : 0
  const gold = acc?.market === 'gold'
  const digits = gold ? 4 : 2

  const amountIn = Math.abs(Number(parsed.amount) || 0)
  const sharesIn = Math.abs(Number(parsed.shares) || 0)
  // 「全部/清仓/都卖了」以及「金额已经不小于市值」都按清仓处理
  const wantsAll = parsed.all === true || Number(parsed.all) > 0 ||
    String(parsed.shares || '').toLowerCase() === 'all' ||
    (amountIn > 0 && marketValue > 0 && amountIn >= marketValue - 0.01)

  // 用户说的是份额时先折成金额：卡片上统一以金额为主口径，份额由它算出来
  let amount = amountIn
  if (!amount && sharesIn > 0 && price > 0) amount = round2(sharesIn * price)
  if (wantsAll) amount = round2(marketValue)

  const plan = planRedeem({ amount, price, held, all: wantsAll, digits })
  const cost = acc ? Number(acc.cost_price) || 0 : 0
  // 赎回费按成交金额收取，到账金额 = 成交金额 × (1 − 费率)
  const feeRate = clampRate(parsed.feeRate ?? parsed.fee_rate)
  const gross = plan.amount || amount
  const realized = cost > 0 && price > 0 && plan.shares > 0
    ? round2((price - cost) * plan.shares)
    : null

  return {
    kind: 'account',
    mode: 'redeem',
    account_id: acc ? Number(acc.id) : null,
    account_name: acc ? acc.name : String(parsed.account || parsed.name || '').trim(),
    account_resolved: !!acc,
    to_account_id: to ? Number(to.id) : null,
    to_account_name: to ? to.name : toHint,
    to_account_resolved: !!to,
    // 卡片上改金额或单价后要实时重算，所以把持仓和品种一起带上
    held_shares: held,
    unit: gold ? '克' : '份',
    price,
    price_is_fallback: !!acc && !quoted,
    market_value: round2(marketValue),
    amount: plan.amount || amount,
    shares_out: plan.shares,
    remaining_shares: plan.remaining,
    redeem_all: plan.shares > 0 && plan.remaining <= 0 ? 1 : 0,
    cost_price: cost,
    realized_profit: realized,
    fee_rate: feeRate,
    net_amount: round2(gross * (1 - feeRate / 100)),
    date: ctx.today || todayStr(),
    reply: String(parsed.reply || '').trim()
  }
}

/**
 * 借贷操作草稿：借出 / 收回还款 / 借入 / 还款
 *
 * 这些操作在数据层是一笔或两笔普通交易：本金走转账，利息单独记收支，
 * 跟手动记账页的「账户操作」同一个口径；确认卡上可以改金额、对方账户与利息。
 */
function loanOpDraft(parsed = {}, ctx = {}, mode = '') {
  const op = getAccountOp(mode)
  const accounts = ctx.accounts || []
  const specialPool = accounts.filter(a => a && a.type === op.type)
  const counterPool = accounts.filter(a => a && (a.type === 'cash' || a.type === 'credit'))
  const accountHint = String(parsed.account || parsed.name || parsed.loanAccount || '').trim()
  const acc = matchByName(specialPool, accountHint) ||
    (!accountHint && specialPool.length === 1 ? specialPool[0] : null)
  const counterHint = String(
    parsed.counterAccount || parsed.counter_account || parsed.fromAccount || parsed.toAccount ||
    parsed.sourceAccount || parsed.payFrom || parsed.cashAccount || ''
  ).trim()
  const counter = counterHint
    ? matchByName(counterPool, counterHint)
    : (counterPool.length === 1 ? counterPool[0] : null)
  const total = round2(Math.abs(Number(parsed.amount) || 0))
  const split = op.key === 'lend_repay' || op.key === 'borrow_repay'
  const interest = split
    ? round2(Math.max(0, Number(parsed.interest ?? parsed.interestAmount ?? parsed.interest_amount ?? 0) || 0))
    : 0
  const principal = round2(Math.max(total - interest, 0))

  return {
    kind: 'account',
    mode: op.key,
    op_label: op.label,
    direction: op.direction,
    account_type: op.type,
    account_label: op.accountLabel,
    counter_label: op.counterLabel,
    amount_label: split ? (op.type === 'borrow' ? '还款总额' : '收款总额') : `${op.label}金额`,
    split_enabled: split ? 1 : 0,
    account_id: acc ? Number(acc.id) : null,
    account_name: acc ? acc.name : accountHint,
    account_resolved: !!acc,
    counter_account_id: counter ? Number(counter.id) : null,
    counter_account_name: counter ? counter.name : counterHint,
    counter_account_resolved: !!counter,
    amount: total,
    interest_amount: interest,
    principal_amount: principal,
    date: dateStr(parsed.date) || ctx.today || todayStr(),
    note: parsed.note !== undefined ? String(parsed.note || '').trim() : '',
    reply: String(parsed.reply || '').trim()
  }
}

/**
 * 账户草稿
 *
 * 四种模式共用一张卡：
 *   create  —— 新建账户
 *   update  —— 改名称/图标/类型/额度/账单日/持仓
 *   balance —— 调余额（差额按「直接校准」或「记为账目调整账单」落地）
 *   delete  —— 删除账户
 * 余额刻意不与 update 混在一起：改名称和改余额是两件事，
 * 合并会出现「我只是想改个名，结果期初被改掉」这种难查的问题
 */
export function accountDraft(parsed = {}, ctx = {}) {
  const parsedMode = String(parsed.mode || '').trim()
  // 借贷操作 / 赎回 / 加仓单独成一条分支：它们还要动另一个账户，和「改这个账户的资料」不是一回事
  if (LOAN_OP_KEYS.includes(parsedMode)) return loanOpDraft(parsed, ctx, parsedMode)
  if (REDEEM_MODES.includes(parsedMode)) return redeemDraft(parsed, ctx)
  if (BUY_MODES.includes(parsedMode)) return buyDraft(parsed, ctx)

  const accounts = ctx.accounts || []

  // 账户置顶 / 置底：只在同类型分区内调整顺序，与账户页拖拽排序共用 saveAccountOrder
  if (['move', 'pin', 'sort'].includes(parsedMode)) {
    const acc = matchByName(accounts, String(parsed.account || parsed.name || '').trim())
    const posRaw = String(parsed.position || parsed.action || '').toLowerCase()
    const position = /bottom|底|最后|末尾/.test(posRaw) ? 'bottom' : 'top'
    return {
      kind: 'account',
      mode: 'move',
      account_id: acc ? Number(acc.id) : null,
      account_name: acc ? acc.name : String(parsed.account || parsed.name || '').trim(),
      account_resolved: !!acc,
      position,
      reply: String(parsed.reply || '').trim()
    }
  }

  // 余额宝 / 零钱通手动收益入账：只靠账户名，金额由服务端按行情与流水重算
  if (['settle', 'interest', 'settle_interest'].includes(parsedMode)) {
    const acc = matchByName(accounts, String(parsed.account || parsed.name || '').trim())
    return {
      kind: 'account',
      mode: 'settle',
      account_id: acc ? Number(acc.id) : null,
      account_name: acc ? acc.name : String(parsed.account || parsed.name || '').trim(),
      account_resolved: !!acc,
      reply: String(parsed.reply || '').trim()
    }
  }
  const rawName = String(parsed.name || '').trim()
  const accountHint = String(parsed.account || rawName || '').trim()
  const matched = matchByName(accounts, accountHint)
  const acc = matched || null

  let mode = ACCOUNT_MODES.includes(parsed.mode) ? parsed.mode : ''
  if (!mode) mode = acc ? 'update' : 'create'
  // 说"新建"但名字撞上了已有账户：这是要改而不是要建，别生成重复账户
  if (mode === 'create' && acc) mode = 'update'

  const rawType = ACCOUNT_TYPE_ALIAS[parsed.type] || parsed.type
  // 已有账户的类型创建后锁定：换口径会让历史流水、负债方向和持仓全部错位
  const type = acc ? acc.type : (ACCOUNT_TYPES.includes(rawType) ? rawType : 'cash')

  // 投资账户没有「余额」这个概念：钱是份额 × 行情价。
  // 拿「改成 X 元」去校准它的流水余额，市值一分钱都不会动，用户会以为操作没生效；
  // 所以这种请求一律转成改持仓，让用户去调份额 / 成本单价
  const balanceRequested = mode === 'balance'
  const isInvestmentTarget = acc ? acc.type === 'investment' : type === 'investment'
  if (mode === 'balance' && isInvestmentTarget) mode = 'update'
  const name = (mode === 'create' ? (rawName || accountHint) : rawName || acc?.name || '').trim()
  const icon = String(parsed.icon || '').trim() || acc?.icon || ICON_FALLBACK[name.length % ICON_FALLBACK.length]

  const targetRaw = parsed.balance ?? parsed.targetBalance ?? parsed.amount
  const hasTarget = targetRaw !== undefined && targetRaw !== null && String(targetRaw).trim() !== ''
  const targetBalance = hasTarget ? round2(Math.abs(Number(targetRaw) || 0)) : null
  const currentBalance = acc ? round2(displayBalance(acc)) : 0
  const delta = targetBalance === null ? 0 : round2(targetBalance - currentBalance)

  // 投资账户的「现在值 5000」按当前价折算成份额：市值是份额驱动的，
  // 只改流水余额市值一分钱都不会动。算不出价（没填份额、没行情）就保留原份额，让用户自己填
  let shares = Number(parsed.shares ?? acc?.shares ?? 0) || 0
  let sharesFromTarget = false
  if (balanceRequested && mode === 'update' && isInvestmentTarget && targetBalance !== null && targetBalance > 0) {
    const price = Number(acc?.price) > 0
      ? Number(acc.price)
      : (Number(acc?.shares) > 0 ? Number(acc.display_value) / Number(acc.shares) : 0)
    if (price > 0) {
      shares = Math.round((targetBalance / price) * 10000) / 10000
      sharesFromTarget = true
    }
  }

  // 投资品种决定行情怎么取：黄金按克看金价，基金按代码看净值。
  // 认错会让市值永远按成本价算，所以只在有明确说法时才改，其余沿用原账户设置
  const market = type !== 'investment'
    ? ''
    : (parsed.market === 'gold' || parsed.market === 'fund'
        ? parsed.market
        : (acc?.type === 'investment' && acc?.market ? acc.market : 'fund'))

  return {
    kind: 'account',
    mode,
    account_id: acc ? Number(acc.id) : null,
    account_name: acc ? acc.name : accountHint,
    account_resolved: !!acc,
    name,
    type,
    prev_type: acc ? acc.type : '',
    type_changed: false,
    icon,
    // 期初余额只在新建时有意义；改余额一律走 balance 模式
    initial_balance: mode === 'create' ? round2(Math.abs(Number(parsed.balance ?? 0))) : 0,
    credit_limit: round2(Math.abs(Number(parsed.creditLimit ?? acc?.credit_limit ?? 0))),
    bill_day: String(parsed.billDay ?? acc?.bill_day ?? 1),
    repay_day: String(parsed.repayDay ?? acc?.repay_day ?? 1),
    symbol: String(parsed.symbol || acc?.symbol || '').trim(),
    market,
    shares,
    cost_price: Number(parsed.costPrice ?? acc?.cost_price ?? 0) || 0,
    target_balance: targetBalance,
    // 用户本来是想改余额，但因为投资账户没有余额口径而转成改持仓：卡片上要解释清楚
    balance_requested: balanceRequested && mode === 'update',
    // 份额是按目标市值折算出来的，卡片要说明是建议值，用户可以再改
    shares_from_target: sharesFromTarget,
    // 差额怎么处理必须由用户来定：AI 只负责算差额，
    // 要不要记进流水是会影响当月收支和预算的事，不能替用户默认
    balance_mode: parsed.balanceMode === 'bill' || parsed.balanceMode === 'offset'
      ? parsed.balanceMode
      : '',
    current_balance: currentBalance,
    delta,
    reply: String(parsed.reply || '').trim()
  }
}

/**
 * 适配账户名长度：产品全称往往超过 12 字（招商中证白酒指数(LOF)C），
 * 直接拿它建账户会被校验拦下，用户还不知道为什么。先去掉后缀括号再截断，用户可再改
 */
function shortAccountName(raw) {
  const stripped = String(raw || '').replace(/[（(][^）)]*[）)]/g, '').trim()
  const base = stripped || String(raw || '').trim()
  return base.length > 12 ? base.slice(0, 12) : base
}

/**
 * 持仓截图草稿：一张「持仓详情」截图 → 更新已有投资账户，或新建投资账户
 *
 * 截图给的是当前持仓，所以份额是**全量覆盖**而不是加减：现有份额加一遍会直接翻倍。
 * 名称和图标沿用账户原值——截图里是产品全称（招商中证白酒指数C），用户在账本里
 * 起的名字是「白酒基金」，覆盖掉的话账户列表里就认不出是哪个了。
 * 字段口径与账户页的「AI 识别持仓截图」共用 buildHoldingScanPrompt / parseHoldingScan。
 */
export function holdingDraft(holding = {}, ctx = {}) {
  const invests = (ctx.accounts || []).filter(a => a && a.type === 'investment')
  const name = String(holding.name || '').trim()
  const market = holding.market === 'gold' ? 'gold' : 'fund'
  const symbol = /^\d{6}$/.test(String(holding.symbol || '')) ? String(holding.symbol) : ''
  const shares = Math.max(Number(holding.shares) || 0, 0)
  const costPrice = Math.max(Number(holding.cost_price) || 0, 0)
  const amount = Math.max(Number(holding.amount) || 0, 0)
  const unit = market === 'gold' ? '克' : '份'

  // 先按模型给的账户名找，再按基金代码找：账户名是人起的，和截图里的产品全称经常对不上，
  // 而代码唯一，是对不齐名字时最可靠的锚点
  const hint = String(holding.account || '').trim()
  let acc = hint ? matchByName(invests, hint) : null
  if (!acc && symbol) acc = invests.find(a => String(a.symbol || '') === symbol) || null
  // 品种对不上说明匹配错了：金币数写进基金份额，市值和盈亏会一起错，这时宁可当没匹配到
  if (acc && (acc.market === 'gold' ? 'gold' : 'fund') !== market) acc = null

  const base = {
    kind: 'account',
    type: 'investment',
    market,
    symbol,
    from_holding: true,
    scan_name: name,
    scan_shares: shares,
    scan_cost_price: costPrice,
    scan_amount: amount,
    scan_unit: unit,
    initial_balance: 0,
    target_balance: null,
    current_balance: 0,
    delta: 0,
    balance_requested: false,
    shares_from_target: false,
    balance_mode: '',
    credit_limit: 0,
    reply: String(holding.reply || '').trim()
  }

  if (acc) {
    return {
      ...base,
      mode: 'update',
      account_id: Number(acc.id),
      account_name: acc.name,
      account_resolved: true,
      name: acc.name,
      icon: acc.icon,
      // 截图里没认出来的字段保留原值：识别失败不该把用户已有的持仓清零
      shares: shares > 0 ? shares : Number(acc.shares) || 0,
      cost_price: costPrice > 0 ? costPrice : Number(acc.cost_price) || 0,
      symbol: symbol || String(acc.symbol || ''),
      prev_shares: Number(acc.shares) || 0,
      prev_cost_price: Number(acc.cost_price) || 0,
      bill_day: String(acc.bill_day ?? 1),
      repay_day: String(acc.repay_day ?? 1)
    }
  }

  return {
    ...base,
    mode: 'create',
    account_id: null,
    account_name: shortAccountName(name) || '投资账户',
    account_resolved: false,
    name: shortAccountName(name) || '投资账户',
    icon: '📈',
    shares,
    cost_price: costPrice,
    bill_day: '1',
    repay_day: '1'
  }
}

export function accountValidate(draft) {
  if (!draft || !ACCOUNT_MODES.includes(draft.mode)) return '无法识别的账户操作'
  if (draft.mode === 'create') {
    if (!String(draft.name || '').trim()) return '账户名称不能为空'
    if (draft.name.length > 12) return '账户名称别超过 12 个字'
  } else if (!draft.account_id && !LOAN_OP_KEYS.includes(draft.mode)) {
    return '请选择要操作的账户'
  }

  if (draft.mode === 'delete' || draft.mode === 'move' || draft.mode === 'settle') return ''

  if (LOAN_OP_KEYS.includes(draft.mode)) {
    if (!draft.account_id) return `请选择${draft.account_label || '账户'}`
    if (!draft.counter_account_id) return `请选择${draft.counter_label || '对方账户'}`
    if (Number(draft.account_id) === Number(draft.counter_account_id)) return '两个账户不能相同'
    if (!(Number(draft.amount) > 0)) return '请填写金额'
    if (draft.split_enabled && Number(draft.interest_amount) > 0) {
      if (round2(Number(draft.interest_amount) || 0) >= Number(draft.amount)) {
        return '利息必须小于总额，本金要大于 0'
      }
    }
    return ''
  }

  if (draft.mode === 'redeem') {
    if (!draft.to_account_id) return '请选择这笔钱转入哪个账户'
    if (Number(draft.account_id) === Number(draft.to_account_id)) return '转出和转入不能是同一个账户'
    if (!(Number(draft.held_shares) > 0)) return '这个账户已经没有持仓可赎回'
    if (!(Number(draft.price) > 0)) return '拿不到单价，先在卡片上填当前净值/金价'
    if (!(Number(draft.fee_rate) >= 0)) return '赎回费率不能是负数'
    const plan = planRedeem({
      amount: draft.amount,
      price: draft.price,
      held: draft.held_shares,
      all: Number(draft.redeem_all) > 0,
      digits: draft.unit === '克' ? 4 : 2
    })
    if (!(plan.shares > 0)) return '填一下赎回金额，或打开「全部赎回」'
    return ''
  }

  if (draft.mode === 'buy') {
    if (!draft.is_investment) return '只有投资账户可以加仓'
    if (!draft.from_account_id) return '请选择从哪个账户扣钱'
    if (Number(draft.from_account_id) === Number(draft.account_id)) return '扣款账户不能是投资账户本身'
    if (!(Number(draft.amount) > 0)) return '请填写买入金额'
    if (!(Number(draft.price) > 0)) return '请填写确认净值（或等行情报价）'
    const plan = planBuy({
      amount: draft.amount,
      price: draft.price,
      feeRate: draft.fee_rate,
      held: draft.held_shares,
      cost: draft.cost_price,
      digits: draft.unit === '克' ? 4 : 2
    })
    if (!(plan.shares > 0)) return '金额太小，折算不出份额'
    return ''
  }

  if (draft.mode === 'balance') {
    if (draft.target_balance === null || draft.target_balance === undefined) return '请填写调整后的余额'
    if (draft.balance_mode !== 'bill' && draft.balance_mode !== 'offset') {
      return '请先选择这笔差额怎么处理'
    }
    return ''
  }

  // update 只要求选到账户；create 还要看类型相关的必填项
  if (draft.type === 'investment') {
    if (!(Number(draft.shares) > 0)) return '投资账户要填持有份额'
    if (draft.symbol && !/^\d{6}$/.test(draft.symbol)) return '基金代码要填 6 位数字'
  }
  if (draft.type === 'credit' && !(Number(draft.credit_limit) > 0)) return '信用账户要填信用额度'
  return ''
}

export function accountFields(draft = {}, ctx = {}) {
  if (draft.mode === 'delete' || draft.mode === 'settle') return []
  if (LOAN_OP_KEYS.includes(draft.mode)) {
    const counterPool = (ctx.accounts || [])
      .filter(a => a && (a.type === 'cash' || a.type === 'credit') && Number(a.id) !== Number(draft.account_id))
      .map(a => ({ value: Number(a.id), label: a.name }))
    const fields = [
      { key: 'amount', label: draft.amount_label || '金额', type: 'number', unit: '元' }
    ]
    if (draft.split_enabled) {
      fields.push({ key: 'interest_amount', label: '其中利息', type: 'number', unit: '元', optional: true })
    }
    fields.push(
      { key: 'counter_account_id', label: draft.counter_label || '对方账户', type: 'select', options: counterPool },
      { key: 'date', label: '日期', type: 'date', optional: true },
      { key: 'note', label: '备注', type: 'text', optional: true }
    )
    return fields
  }
  if (draft.mode === 'move') {
    return [{
      key: 'position',
      label: '位置（同类型分区内）',
      type: 'select',
      options: [
        { value: 'top', label: '置顶' },
        { value: 'bottom', label: '置底' }
      ]
    }]
  }

  // 赎回：可改的只有金额、单价、费率和转入账户，份额由它们算出来，不单独给输入框
  if (draft.mode === 'redeem') {
    const others = (ctx.accounts || [])
      .filter(a => a && a.type !== 'investment' && Number(a.id) !== Number(draft.account_id))
      .map(a => ({ value: Number(a.id), label: a.name }))
    return [
      {
        key: 'amount',
        label: '赎回金额',
        type: 'number',
        unit: '元',
        // 清仓时金额就是全部市值，再让用户改反而会自相矛盾
        showWhen: { key: 'redeem_all', value: 0 }
      },
      { key: 'price', label: `单价（元/${draft.unit || '份'}）`, type: 'number' },
      { key: 'fee_rate', label: '赎回费率', type: 'number', unit: '%', optional: true },
      { key: 'to_account_id', label: '转入账户', type: 'select', options: others },
      { key: 'redeem_all', label: '全部赎回', type: 'switch', desc: '把持仓一次性卖完' }
    ]
  }

  // 加仓：金额、确认净值、费率、扣款账户，份额由它们算出来
  if (draft.mode === 'buy') {
    const sources = (ctx.accounts || [])
      .filter(a => a && a.type !== 'investment' && Number(a.id) !== Number(draft.account_id))
      .map(a => ({ value: Number(a.id), label: a.name }))
    return [
      { key: 'amount', label: '买入金额', type: 'number', unit: '元' },
      { key: 'price', label: `确认净值（元/${draft.unit || '份'}）`, type: 'number' },
      { key: 'fee_rate', label: '申购费率', type: 'number', unit: '%', optional: true },
      { key: 'from_account_id', label: '扣款账户', type: 'select', options: sources },
      { key: 'date', label: '成交日期', type: 'date', optional: true }
    ]
  }

  if (draft.mode === 'balance') {
    return [
      { key: 'target_balance', label: '改成', type: 'number', unit: '元' },
      {
        key: 'balance_mode',
        label: '这笔差额怎么处理',
        type: 'select',
        options: [
          { value: '', label: '请选择' },
          { value: 'bill', label: '记一笔调整，进流水（计入收支统计）' },
          { value: 'offset', label: '只校准余额，不进流水（收支不变）' }
        ]
      }
    ]
  }

  const fields = [
    { key: 'name', label: '账户名称', type: 'text' }
  ]
  // 类型只在新建时可选：账户类型创建后不可修改
  if (draft.mode === 'create') {
    fields.push({
      key: 'type',
      label: '账户类型',
      type: 'select',
      options: ACCOUNT_TYPES.map(t => ({ value: t, label: ACCOUNT_TYPE_LABEL[t] }))
    })
  }
  fields.push({ key: 'icon', label: '图标', type: 'text', desc: '填一个 emoji', optional: true })
  if (draft.mode === 'create') {
    fields.push({
      key: 'initial_balance',
      label: isLiabilityType(draft.type) ? '当前欠款' : draft.type === 'lend' ? '当前借出' : '期初余额',
      type: 'number',
      unit: '元',
      optional: true
    })
  }
  // 品种在新建或修改时都可选：切到投资口径后需要选黄金/基金
  fields.push({
    key: 'market',
    label: '投资品种',
    type: 'select',
    options: [
      { value: 'fund', label: '基金（按代码取净值）' },
      { value: 'gold', label: '黄金（按克取金价）' }
    ],
    showWhen: { key: 'type', value: 'investment' }
  })
  fields.push(
    {
      key: 'credit_limit',
      label: '信用额度',
      type: 'number',
      unit: '元',
      showWhen: { key: 'type', value: 'credit' }
    },
    {
      key: 'bill_day',
      label: '账单日',
      type: 'text',
      desc: '1-31',
      optional: true,
      showWhen: { key: 'type', value: 'credit' }
    },
    {
      key: 'repay_day',
      label: '还款日',
      type: 'text',
      desc: '1-31',
      optional: true,
      showWhen: { key: 'type', value: 'credit' }
    },
    ...(draft.market === 'gold'
      // 黄金按克计价，没有基金代码，给它一个代码输入框只会让用户乱填
      ? []
      : [{
          key: 'symbol',
          label: '基金代码',
          type: 'text',
          optional: true,
          showWhen: { key: 'type', value: 'investment' }
        }]),
    {
      key: 'shares',
      label: draft.market === 'gold' ? '持有克数' : '持有份额',
      type: 'number',
      showWhen: { key: 'type', value: 'investment' }
    },
    {
      key: 'cost_price',
      label: '成本单价',
      type: 'number',
      unit: draft.market === 'gold' ? '元/克' : '元',
      optional: true,
      showWhen: { key: 'type', value: 'investment' }
    }
  )
  return fields
}

// ================= 交易流水修改 / 删除 / 报销 / 分期删除 =================

const TX_TYPES = ['expense', 'income', 'transfer']
const REIMBURSE_STATUS = ['none', 'pending', 'done']
export const REIMBURSE_LABEL = { none: '不报销', pending: '待报销', done: '已报销' }

function txTypeLabel(type) {
  if (type === 'income') return '收入'
  if (type === 'transfer') return '转账'
  return '支出'
}

function txDate(t) {
  return String(t?.date || '').slice(0, 10)
}

function describeTxForCard(t) {
  if (!t) return ''
  const who = t.type === 'transfer'
    ? `${t.account_name || '账户'} → ${t.to_account_name || '账户'}`
    : `${t.category_name || '未分类'} · ${t.account_name || '未知账户'}`
  return `${txDate(t)} ${txTypeLabel(t.type)} ¥${(Number(t.amount) || 0).toFixed(2)} ${who}`
}

function findTxTarget(transactions, target) {
  if (!target || typeof target !== 'object') return null
  const id = Number(target.id ?? target.transactionId ?? target.transaction_id) || 0
  if (id) {
    const byId = transactions.find(t => Number(t.id) === id)
    if (byId) return byId
  }
  const hasCond = ['date', 'amount', 'type', 'category', 'account', 'toAccount', 'keyword']
    .some(k => target[k] !== undefined && target[k] !== null && String(target[k]).trim() !== '')
  if (!hasCond) return null
  return transactions.find(t => {
    if (target.date && txDate(t) !== dateStr(target.date)) return false
    if (target.amount !== undefined && target.amount !== null && String(target.amount).trim() !== '') {
      if (Math.abs(Number(t.amount) - Math.abs(Number(target.amount))) > 0.005) return false
    }
    if (target.type && TX_TYPES.includes(target.type) && t.type !== target.type) return false
    if (target.category && String(t.category_name || '').trim() !== String(target.category).trim()) return false
    if (target.account) {
      const needle = String(target.account).trim()
      if (!String(t.account_name || '').includes(needle) && !String(t.to_account_name || '').includes(needle)) return false
    }
    if (target.toAccount) {
      const needle = String(target.toAccount).trim()
      if (!String(t.to_account_name || '').includes(needle)) return false
    }
    if (target.keyword) {
      const kw = String(target.keyword).toLowerCase()
      const hay = `${t.note || ''} ${t.merchant || ''} ${t.category_name || ''} ${t.account_name || ''}`.toLowerCase()
      if (!hay.includes(kw)) return false
    }
    return true
  }) || null
}

function txRangeDates(range, today) {
  const r = String(range || '').trim()
  if (r === 'thisMonth') return periodRange(today, 'monthly')
  if (r === 'lastMonth') return shiftPeriod(periodRange(today, 'monthly'), 'monthly', -1)
  if (r === 'thisYear') return periodRange(today, 'yearly')
  if (r === 'last30') {
    const d = parseDate(today)
    return { start: toDateStr(new Date(d.getFullYear(), d.getMonth(), d.getDate() - 29)), end: today }
  }
  return { start: '', end: '' }
}

export function transactionDraft(parsed = {}, ctx = {}) {
  const today = ctx.today || todayStr()
  const transactions = ctx.transactions || []
  const categories = ctx.categories || []
  const accounts = ctx.accounts || []
  const tags = ctx.tags || []
  const modeRaw = String(parsed.mode || '').trim()
  const reply = String(parsed.reply || '').trim()

  // 删除分期整组
  if (['installment_delete', 'delete_installment', 'installmentDelete'].includes(modeRaw)) {
    const installments = ctx.installments || []
    const id = Number(parsed.installmentId ?? parsed.installment_id ?? parsed.target?.id ?? parsed.id) || 0
    const hint = String(parsed.installment || parsed.name || parsed.target?.name || '').trim()
    let inst = id ? installments.find(i => Number(i.id) === id) : null
    if (!inst && hint) inst = matchByName(installments, hint)
    return {
      kind: 'transaction',
      mode: 'installment_delete',
      installment_id: inst ? Number(inst.id) : null,
      installment_resolved: !!inst,
      installment_label: inst ? `${inst.name}（${inst.generated || 0} 笔已生成 / 共 ${inst.periods || 1} 期）` : hint,
      target_ids: [],
      target_label: '',
      reply
    }
  }

  // 批量或单笔修改报销状态
  if (['reimburse', 'mark_reimbursed', 'reimburse_status'].includes(modeRaw)) {
    const statusRaw = String(parsed.status || parsed.reimburse_status || parsed.reimburse || '').trim()
    const status = REIMBURSE_STATUS.includes(statusRaw) ? statusRaw : (parsed.done === false ? 'pending' : 'done')
    let ids = []
    if (Array.isArray(parsed.ids)) ids = parsed.ids.map(Number).filter(Boolean)
    else {
      const tid = Number(parsed.transactionId ?? parsed.transaction_id ?? parsed.id) || 0
      if (tid) ids = [tid]
    }
    const targetObj = parsed.target && typeof parsed.target === 'object'
      ? parsed.target
      : (parsed.date || parsed.amount || parsed.keyword ? parsed : null)
    const hadExplicitTarget = ids.length > 0 || !!targetObj
    if (targetObj) {
      const hit = findTxTarget(transactions, targetObj)
      if (hit) ids = [Number(hit.id)]
    }
    if (!ids.length && !hadExplicitTarget) {
      const f = parsed.filter && typeof parsed.filter === 'object' ? parsed.filter : parsed
      const range = txRangeDates(f.range, today)
      const fromStatus = f.status !== undefined && f.status !== null && String(f.status) !== ''
        ? String(f.status)
        : (status === 'done' ? 'pending' : '')
      const fCat = f.category ? matchByName(categories, f.category) : null
      const fAccHint = String(f.account || '').trim()
      const kw = String(f.keyword || '').trim().toLowerCase()
      const matched = transactions.filter(t => {
        if (t.type !== 'expense') return false
        if (fromStatus && t.reimburse_status !== fromStatus) return false
        const d = txDate(t)
        if (range.start && d < range.start) return false
        if (range.end && d > range.end) return false
        if (f.category) {
          if (!fCat || Number(t.category_id) !== Number(fCat.id)) return false
        }
        if (fAccHint && !String(t.account_name || '').includes(fAccHint)) return false
        if (kw) {
          const hay = `${t.note || ''} ${t.merchant || ''}`.toLowerCase()
          if (!hay.includes(kw)) return false
        }
        return true
      })
      ids = matched.map(t => Number(t.id))
    }
    const picked = transactions.filter(t => ids.includes(Number(t.id)) && t.type === 'expense')
    const total = picked.reduce((s, t) => s + (Number(t.amount) || 0), 0)
    const label = picked.length === 1
      ? describeTxForCard(picked[0])
      : (picked.length ? `${picked.length} 笔账单共 ¥${total.toFixed(2)}` : '')
    return {
      kind: 'transaction',
      mode: 'reimburse',
      reimburse_status: status,
      target_ids: picked.length ? picked.map(t => Number(t.id)) : [],
      target_label: label,
      target_count: picked.length,
      target_total: round2(total),
      reply
    }
  }

  // 删除单笔账单
  if (['delete', 'remove', 'remove_tx'].includes(modeRaw)) {
    const hit = findTxTarget(transactions, parsed.target || parsed)
    return {
      kind: 'transaction',
      mode: 'delete',
      transaction_id: hit ? Number(hit.id) : null,
      target_resolved: !!hit,
      target_label: hit ? describeTxForCard(hit) : '',
      target_ids: hit ? [Number(hit.id)] : [],
      reply
    }
  }

  // 修改单笔账单
  const targetHit = findTxTarget(transactions, parsed.target || parsed)
  const changes = parsed.changes && typeof parsed.changes === 'object' ? parsed.changes : parsed
  const baseType = targetHit?.type || 'expense'
  const nextType = TX_TYPES.includes(changes.type) ? changes.type : baseType
  const catPool = categories.filter(c => c.type === nextType)
  let categoryId = null
  let categoryName = ''
  if (nextType !== 'transfer') {
    if (changes.category !== undefined && changes.category !== '') {
      const c = matchByName(catPool, changes.category)
      categoryId = c ? Number(c.id) : null
      categoryName = c ? c.name : String(changes.category || '').trim()
    } else if (targetHit?.category_id) {
      const existingCat = categories.find(c => Number(c.id) === Number(targetHit.category_id))
      categoryId = Number(targetHit.category_id)
      categoryName = existingCat?.name || targetHit.category_name || ''
    }
  }
  const resolveAcc = (val, fallbackId, fallbackName) => {
    if (val !== undefined && val !== '') {
      const a = matchByName(accounts, val)
      return { id: a ? Number(a.id) : null, name: a ? a.name : String(val).trim() }
    }
    if (fallbackId) {
      return {
        id: Number(fallbackId),
        name: fallbackName || accounts.find(a => Number(a.id) === Number(fallbackId))?.name || ''
      }
    }
    return { id: null, name: '' }
  }
  const acc = resolveAcc(changes.account, targetHit?.account_id, targetHit?.account_name)
  const toAcc = nextType === 'transfer'
    ? resolveAcc(changes.toAccount, targetHit?.to_account_id, targetHit?.to_account_name)
    : { id: null, name: '' }
  let tagIds = []
  let tagNames = []
  let unresolvedTags = []
  if (changes.tags !== undefined) {
    for (const n of nameList(changes.tags)) {
      const g = matchByName(tags, n)
      if (!g) { unresolvedTags.push(n); continue }
      if (!tagIds.includes(Number(g.id))) {
        tagIds.push(Number(g.id))
        tagNames.push(g.name)
      }
    }
  } else if (Array.isArray(targetHit?.tags)) {
    tagIds = targetHit.tags.map(g => Number(g.id))
    tagNames = targetHit.tags.map(g => g.name)
  }
  const reimburseRaw = String(changes.reimburse ?? changes.reimburse_status ?? '').trim()
  const reimburseStatus = nextType === 'expense'
    ? (REIMBURSE_STATUS.includes(reimburseRaw) ? reimburseRaw : (targetHit?.reimburse_status || 'none'))
    : 'none'
  const amount = changes.amount !== undefined && changes.amount !== null && String(changes.amount).trim() !== '' && Number(changes.amount) > 0
    ? num(changes.amount)
    : (targetHit ? Number(targetHit.amount) || 0 : 0)
  const date = dateStr(changes.date) || (targetHit ? txDate(targetHit) : today)
  return {
    kind: 'transaction',
    mode: 'update',
    transaction_id: targetHit ? Number(targetHit.id) : null,
    target_resolved: !!targetHit,
    target_label: targetHit ? describeTxForCard(targetHit) : '',
    target_ids: targetHit ? [Number(targetHit.id)] : [],
    type: nextType,
    amount,
    date,
    category_id: categoryId,
    category_name: categoryName,
    account_id: acc.id,
    account_name: acc.name,
    to_account_id: toAcc.id,
    to_account_name: toAcc.name,
    note: changes.note !== undefined ? String(changes.note || '').trim() : (targetHit?.note || ''),
    merchant: changes.merchant !== undefined ? String(changes.merchant || '').trim() : (targetHit?.merchant || ''),
    reimburse_status: reimburseStatus,
    tag_ids: tagIds,
    tag_names: tagNames,
    unresolved_tags: unresolvedTags,
    reply
  }
}

export function transactionValidate(draft) {
  if (!draft) return '无法识别的账单操作'
  if (draft.mode === 'installment_delete') {
    return draft.installment_resolved && draft.installment_id ? '' : '没找到要删除的分期记录，请说清楚分期名称'
  }
  if (draft.mode === 'delete') {
    return draft.target_resolved && draft.transaction_id ? '' : '没找到要删除的账单，请说清日期、金额或备注'
  }
  if (draft.mode === 'reimburse') {
    if (!REIMBURSE_STATUS.includes(draft.reimburse_status)) return '请选择报销状态'
    return (draft.target_ids || []).length ? '' : '没找到要标记的账单，请说清范围、日期或金额'
  }
  if (draft.mode === 'update') {
    if (!draft.target_resolved || !draft.transaction_id) return '没找到要修改的账单，请说清日期、金额或备注'
    if (!(Number(draft.amount) > 0)) return '金额要大于 0'
    if (!draft.date) return '请选择日期'
    if (!draft.account_id) return '请选择账户'
    if (draft.type === 'transfer') {
      if (!draft.to_account_id) return '请选择转入账户'
      if (Number(draft.account_id) === Number(draft.to_account_id)) return '转出和转入不能是同一个账户'
    } else {
      if (!draft.category_id) return draft.category_name ? `分类「${draft.category_name}」不在分类列表里，请重新选择` : '请选择分类'
    }
    return ''
  }
  return '无法识别的账单操作'
}

export function transactionFields(draft = {}, ctx = {}) {
  if (draft.mode === 'delete' || draft.mode === 'installment_delete') return []
  if (draft.mode === 'reimburse') {
    return [{
      key: 'reimburse_status',
      label: '报销状态',
      type: 'select',
      options: REIMBURSE_STATUS.map(v => ({ value: v, label: REIMBURSE_LABEL[v] }))
    }]
  }
  const categories = (ctx.categories || []).filter(c => c.type === (draft.type === 'income' ? 'income' : 'expense'))
  const accounts = (ctx.accounts || []).map(a => ({ value: Number(a.id), label: a.name }))
  const tags = (ctx.tags || []).map(t => ({ value: Number(t.id), label: t.name }))
  return [
    {
      key: 'type',
      label: '类型',
      type: 'select',
      options: TX_TYPES.map(t => ({ value: t, label: txTypeLabel(t) }))
    },
    { key: 'amount', label: '金额', type: 'number', unit: '元' },
    { key: 'date', label: '日期', type: 'date' },
    {
      key: 'category_id',
      label: '分类',
      type: 'select',
      options: categories.map(c => ({ value: Number(c.id), label: `${c.icon || ''} ${c.name}` }))
    },
    { key: 'account_id', label: '账户', type: 'select', options: accounts },
    { key: 'to_account_id', label: '转入账户（转账用）', type: 'select', options: accounts },
    {
      key: 'reimburse_status',
      label: '报销状态',
      type: 'select',
      options: REIMBURSE_STATUS.map(v => ({ value: v, label: REIMBURSE_LABEL[v] }))
    },
    { key: 'tag_ids', label: '标签', type: 'multi', options: tags },
    { key: 'note', label: '备注', type: 'text', optional: true },
    { key: 'merchant', label: '商家', type: 'text', optional: true }
  ]
}

// ================= 自定义账户类型 =================

export function accountTypeDraft(parsed = {}, ctx = {}) {
  const accountTypes = ctx.accountTypes || []
  const parsedMode = String(parsed.mode || '').trim()
  const isDelete = parsedMode === 'delete' || parsedMode === 'remove'
  const isUpdate = parsedMode === 'update' || parsedMode === 'edit'
  const id = Number(parsed.typeId ?? parsed.type_id ?? parsed.id) || 0
  const targetHint = String(parsed.accountType || parsed.typeName || parsed.target || parsed.name || '').trim()
  let target = id ? accountTypes.find(t => Number(t.id) === id) : null
  if (!target && targetHint) target = matchByName(accountTypes, targetHint)

  const mode = isDelete ? 'delete' : (isUpdate ? 'update' : 'create')
  const rawName = String(parsed.name || '').trim()
  const name = mode === 'update' ? (rawName || target?.name || '') : (rawName || targetHint)
  const rawKind = String(parsed.kind || '').trim()
  const kind = ACCOUNT_KINDS.includes(rawKind)
    ? rawKind
    : (mode === 'update' && target ? target.kind : 'cash')
  const icon = String(parsed.icon || '').trim() || target?.icon || '🏷️'
  const duplicate = mode !== 'delete'
    ? accountTypes.some(t => t.name === name && Number(t.id) !== Number(target?.id || 0))
    : false

  return {
    kind: 'accountType',
    mode,
    type_id: target ? Number(target.id) : null,
    type_resolved: !!target || mode === 'create',
    type_label: target ? target.name : '',
    name,
    icon,
    type_kind: kind,
    duplicate,
    existingId: target ? Number(target.id) : null,
    reply: String(parsed.reply || '').trim()
  }
}

export function accountTypeValidate(draft) {
  if (draft.mode === 'delete') return draft.type_resolved && draft.type_id ? '' : '没找到要删除的账户类型，请说清楚类型名称'
  if (draft.mode === 'update' && (!draft.type_resolved || !draft.type_id)) {
    return '没找到要修改的账户类型，请说清楚原类型名称'
  }
  if (!draft.name) return '类型名称不能为空'
  if (draft.name.length > 8) return '类型名称别超过 8 个字'
  if (!ACCOUNT_KINDS.includes(draft.type_kind)) return '请选择挂靠口径'
  if (draft.duplicate) return '这个类型名称已经有了'
  return ''
}

export function accountTypeFields(draft = {}) {
  if (draft.mode === 'delete') return []
  return [
    { key: 'name', label: draft.mode === 'update' ? '新名称' : '名称', type: 'text' },
    { key: 'icon', label: '图标', type: 'text', optional: true },
    {
      key: 'type_kind',
      label: '挂靠口径',
      type: 'select',
      options: ACCOUNT_KINDS.map(k => ({ value: k, label: ACCOUNT_KIND_LABEL[k] }))
    }
  ]
}

// ================= 行情基金自选 =================

export function marketDraft(parsed = {}, ctx = {}) {
  const watchlist = ctx.watchlist || []
  const mode = parsed.mode === 'remove' ? 'remove' : 'add'
  let code = String(parsed.code || '').replace(/\D/g, '').slice(0, 6)
  if (!code && parsed.name) {
    const hit = matchByName(watchlist, parsed.name)
    if (hit) code = String(hit.code || '')
  }
  const existing = watchlist.find(w => String(w.code) === code) || null
  return {
    kind: 'market',
    mode,
    code,
    name: existing?.name || String(parsed.name || '').trim(),
    existing: !!existing,
    existing_name: existing?.name || '',
    reply: String(parsed.reply || '').trim()
  }
}

export function marketValidate(draft) {
  if (!/^\d{6}$/.test(String(draft.code || ''))) return '请提供 6 位基金代码'
  if (draft.mode === 'add' && draft.existing) return '该基金已在自选中'
  if (draft.mode === 'remove' && !draft.existing) return '该基金不在自选里'
  return ''
}

export function marketFields() {
  return [{ key: 'code', label: '基金代码', type: 'text' }]
}

// 各 skill 的校验分派
export function validateDraft(draft) {
  switch (draft?.kind) {
    case 'budget': return budgetValidate(draft)
    case 'recurring': return recurringValidate(draft)
    case 'category': return categoryValidate(draft)
    case 'tag': return tagValidate(draft)
    case 'account': return accountValidate(draft)
    case 'transaction': return transactionValidate(draft)
    case 'accountType': return accountTypeValidate(draft)
    case 'market': return marketValidate(draft)
    default: return '无法识别的操作'
  }
}

/**
 * 解析第一阶段的 intent，只认 "skill:xxx" 形式且 xxx 在已注册列表里
 * 抽成纯函数是为了脱离数据库/网络单测
 */
export function parseSkillId(intent, validIds = []) {
  const match = /^skill:([a-z]+)$/i.exec(String(intent || '').trim())
  if (!match) return null
  const id = match[1].toLowerCase()
  return validIds.includes(id) ? id : null
}

/**
 * intent 可能是单个字符串，也可能是数组
 * 用户一句话里同时要「建周期」和「建预算」时必须两个都认，否则只会执行一半
 */
export function parseSkillIds(intent, validIds = []) {
  const list = Array.isArray(intent) ? intent : [intent]
  const out = []
  for (const item of list) {
    const id = parseSkillId(item, validIds)
    if (id && !out.includes(id)) out.push(id)
  }
  return out
}

// 补录起点推导用：把某个日期按周期往前推
export function previousDate(dateStrValue, frequency) {
  if (frequency === 'monthly') return addMonths(dateStrValue, -1)
  if (frequency === 'yearly') return addMonths(dateStrValue, -12)
  const d = parseDate(dateStrValue)
  const days = frequency === 'weekly' ? 7 : 1
  return toDateStr(new Date(d.getFullYear(), d.getMonth(), d.getDate() - days))
}

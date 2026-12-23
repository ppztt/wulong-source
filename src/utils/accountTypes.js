// 账户类型：内置五种「计量口径」+ 用户自定义类型
//
// 关键约束：自定义类型只决定「叫什么、用什么图标、归在哪个区块」，
// 余额 / 欠款 / 市值怎么算一律由它挂靠的 kind 决定。
// 否则用户起个「公积金」类型，净资产、账单日、份额这些计算全找不到北。
//
// 数据层 storage：账户上仍存 type（kind）保兼容，自定义类型额外记 type_id。
//
// 借入 / 借出口径：
// - borrow（借入）是负债，余额为负，计入总负债；原「欠款 / debt」口径已整合到这里，
//   存量数据在读取与初始化时会把 debt 迁成 borrow；
// - lend（借出）是应收资产，余额为正表示尚未收回，计入总资产。

export const ACCOUNT_KINDS = ['cash', 'credit', 'borrow', 'lend', 'investment']

export const ACCOUNT_KIND_LABEL = {
  cash: '普通',
  credit: '信用',
  borrow: '借入',
  lend: '借出',
  investment: '投资'
}

// 内置类型：key 就是账户上的 type 值，存量数据不需要迁移
export const BUILTIN_ACCOUNT_TYPES = [
  { key: 'cash', name: '普通账户', icon: '💵', kind: 'cash', builtin: true },
  { key: 'credit', name: '信用账户', icon: '💳', kind: 'credit', builtin: true },
  { key: 'borrow', name: '借入账户', icon: '📥', kind: 'borrow', builtin: true },
  { key: 'lend', name: '借出账户', icon: '📤', kind: 'lend', builtin: true },
  { key: 'investment', name: '投资账户', icon: '📈', kind: 'investment', builtin: true }
]

// 旧口径别名：老数据 / 老备份里的 debt 统一落到 borrow
export const LEGACY_KIND_ALIAS = { debt: 'borrow' }

export function normalizeKind(kind) {
  const hit = LEGACY_KIND_ALIAS[kind] || kind
  return ACCOUNT_KINDS.includes(hit) ? hit : 'cash'
}

// 负债口径：信用账户与借入账户
export function isLiabilityKind(kind) {
  return kind === 'credit' || kind === 'borrow'
}

// 应收口径：借出账户（别人欠你的钱）
export function isReceivableKind(kind) {
  return kind === 'lend'
}

// 账户的计量口径：永远只认 type，与自定义类型无关
export function accountKind(acc) {
  return normalizeKind(acc?.type)
}

// 账户的类型定义：命中自定义类型就用它，否则回落内置
export function typeOfAccount(acc, customTypes = []) {
  const id = Number(acc?.type_id) || 0
  if (id) {
    const hit = (customTypes || []).find(t => Number(t.id) === id)
    if (hit) return { ...hit, kind: normalizeKind(hit.kind), builtin: false }
  }
  const kind = accountKind(acc)
  return BUILTIN_ACCOUNT_TYPES.find(t => t.key === kind) || BUILTIN_ACCOUNT_TYPES[0]
}

// 分组标识：自定义类型各自成组，未指定类型的按 kind 成组
// validIds 可选：传了就把「类型已被删掉」的账户当成未指定，否则它们会从列表里消失
export function typeGroupKey(acc, validIds = null) {
  const id = Number(acc?.type_id) || 0
  if (id && (!validIds || validIds.has(id))) return `ct-${id}`
  return `kind-${accountKind(acc)}`
}

// 类型显示名（带图标）：账户页副标题、记账页账户分组都用它
export function typeLabelOf(acc, customTypes = []) {
  const t = typeOfAccount(acc, customTypes)
  return t.builtin ? (ACCOUNT_KIND_LABEL[t.kind] || t.name) : t.name
}

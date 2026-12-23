// 流水逐笔余额：从账户期初余额出发，按日期 + 录入顺序重放全部流水，
// 算出每笔流水发生后相关账户的余额。
// 口径与 db/index.js 的 computeBalances 保持一致：已报销支出不扣余额、转账双边都算。

const TX_INCOME = 'income'
const TX_EXPENSE = 'expense'
const TX_TRANSFER = 'transfer'

export function buildBalanceAfterMap(accounts, transactions) {
  const balances = new Map()
  for (const a of accounts || []) {
    balances.set(Number(a.id), Number(a.initial_balance) || 0)
  }

  // 同一天多笔按 id 升序，和列表倒序展示互为镜像
  const ordered = [...(transactions || [])].sort((a, b) => {
    const da = String(a.date || '').split(' ')[0]
    const db = String(b.date || '').split(' ')[0]
    return da.localeCompare(db) || Number(a.id) - Number(b.id)
  })

  // txId -> { [accountId]: 该笔流水变化后的余额 }
  const result = new Map()
  for (const t of ordered) {
    const amount = Number(t.amount) || 0
    const fromId = t.account_id != null ? Number(t.account_id) : null
    const toId = t.to_account_id != null ? Number(t.to_account_id) : null
    const after = {}
    if (t.type === TX_INCOME) {
      if (fromId !== null && balances.has(fromId)) {
        balances.set(fromId, balances.get(fromId) + amount)
        after[fromId] = balances.get(fromId)
      }
    } else if (t.type === TX_EXPENSE) {
      if (fromId !== null && balances.has(fromId)) {
        // 已报销的支出钱已回补原账户，与当前余额口径一致，不再扣减
        if (t.reimburse_status !== 'done') balances.set(fromId, balances.get(fromId) - amount)
        after[fromId] = balances.get(fromId)
      }
    } else if (t.type === TX_TRANSFER) {
      if (fromId !== null && balances.has(fromId)) {
        balances.set(fromId, balances.get(fromId) - amount)
        after[fromId] = balances.get(fromId)
      }
      if (toId !== null && balances.has(toId)) {
        balances.set(toId, balances.get(toId) + amount)
        after[toId] = balances.get(toId)
      }
    }
    result.set(Number(t.id), after)
  }
  return result
}

// 取某笔流水变化后的余额；不传 accountId 时按主账户（转账为转出方）
// 投资账户的流水余额只是账面值、不是市值，卖出时改看转入方，其余情况不显示
export function balanceAfterOf(map, tx, accountId) {
  const entry = map?.get(Number(tx?.id))
  if (!entry) return null
  let id
  if (accountId != null) {
    id = Number(accountId)
  } else if (tx?.account_type === 'investment') {
    if (tx?.type !== 'transfer' || tx?.to_account_id == null || tx?.to_account_type === 'investment') return null
    id = Number(tx.to_account_id)
  } else {
    id = Number(tx.account_id)
  }
  const value = entry[id]
  return value === undefined ? null : value
}

export function formatBalanceAfter(value) {
  const v = Number(value) || 0
  return `余额 ${v < 0 ? '-¥' : '¥'}${Math.abs(v).toFixed(2)}`
}

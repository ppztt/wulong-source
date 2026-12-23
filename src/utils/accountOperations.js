// 借出 / 借入 / 投资账户的业务操作
//
// 这些操作在数据层都落成一笔普通转账（type='transfer'），只是方向与文案按账户口径固定下来：
//   借出：资金账户 → 借出账户；收回：借出账户 → 资金账户
//   借入：借入账户 → 资金账户；还款：资金账户 → 借入账户
//   买入：扣款账户 → 投资账户；卖出：投资账户 → 到账账户
// direction 表示「特殊账户」位于转出方还是转入方，记账页据此摆放账户选择。

export const ACCOUNT_OPS = [
  {
    key: 'lend_out',
    type: 'lend',
    direction: 'to',
    label: '借出',
    accountLabel: '借出账户',
    counterLabel: '资金来自',
    hint: '资金从对方账户转到借出账户，借出未收回增加'
  },
  {
    key: 'lend_repay',
    type: 'lend',
    direction: 'from',
    label: '收回还款',
    accountLabel: '借出账户',
    counterLabel: '收款到',
    hint: '对方还款：资金从借出账户回到对方账户，借出未收回减少'
  },
  {
    key: 'borrow_in',
    type: 'borrow',
    direction: 'from',
    label: '借入',
    accountLabel: '借入账户',
    counterLabel: '资金到账',
    hint: '资金从借入账户转到对方账户，欠款增加'
  },
  {
    key: 'borrow_repay',
    type: 'borrow',
    direction: 'to',
    label: '还款',
    accountLabel: '借入账户',
    counterLabel: '还款来自',
    hint: '资金从对方账户还入借入账户，欠款减少'
  },
  {
    key: 'invest_buy',
    type: 'investment',
    direction: 'to',
    label: '买入',
    accountLabel: '投资账户',
    counterLabel: '扣款账户',
    hint: '从对方账户扣款，按成交价折算份额并更新成本价'
  },
  {
    key: 'invest_sell',
    type: 'investment',
    direction: 'from',
    label: '卖出',
    accountLabel: '投资账户',
    counterLabel: '到账账户',
    hint: '按成交价减少持仓份额，成交金额转入对方账户'
  }
]

const OP_BY_KEY = new Map(ACCOUNT_OPS.map(op => [op.key, op]))

export function getAccountOp(key) {
  return OP_BY_KEY.get(String(key || '')) || null
}

// 按已选账户推断操作：编辑、复制老流水时回显操作模式
export function inferOpKeyByAccounts(fromAcc, toAcc) {
  if (fromAcc?.type === 'lend') return 'lend_repay'
  if (fromAcc?.type === 'borrow') return 'borrow_in'
  if (fromAcc?.type === 'investment') return 'invest_sell'
  if (toAcc?.type === 'lend') return 'lend_out'
  if (toAcc?.type === 'borrow') return 'borrow_repay'
  if (toAcc?.type === 'investment') return 'invest_buy'
  return ''
}

// 流水列表的操作名：有借出 / 借入 / 投资账户参与时显示具体操作，其余仍叫「转账」
export function transferOpTitle(tx) {
  if (!tx || tx.type !== 'transfer') return ''
  const fromType = tx.account_type || ''
  const toType = tx.to_account_type || ''
  if (fromType === 'lend') return '收回还款'
  if (fromType === 'borrow') return '借入'
  if (fromType === 'investment') return '卖出'
  if (toType === 'lend') return '借出'
  if (toType === 'borrow') return '还款'
  if (toType === 'investment') return '买入'
  return ''
}

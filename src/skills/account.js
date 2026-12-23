// 账户 skill：新建账户、改资料、调余额、删除账户
//
// 账户和分类/标签不同：它一旦写错会直接改净资产和报表口径，
// 所以这里所有金额都在 apply 里重新按库里的真实余额算一次差额，
// 不信任确认卡上的 delta —— 卡片可能是几分钟前生成、中间用户又记了几笔账。

import {
  getAccounts, getAccountTypes, getCategories, createCategory, createAccount, patchAccount,
  deleteAccount, createTransaction, createTransferWithShares, deleteTransaction, getTransactions, saveAccountOrder
} from '../db'
import { todayStr, periodRange, nextDayStr, accrueInterest } from '../utils/finance'
import { valueAccounts } from '../utils/accountValuation'
import { accountDraft, accountValidate, accountFields, isLiabilityType } from './drafts'
import { planRedeem, planBuy } from '../utils/investmentMath'
import { buildAccountPrompt } from './prompts'
import { fetchMoneyFundQuote, fetchMoneyFundHistory } from '../api/market'
import { typeGroupKey } from '../utils/accountTypes'
import { getAccountOp } from '../utils/accountOperations'

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100
}

function round6(n) {
  return Math.round((Number(n) || 0) * 1000000) / 1000000
}

// 「账目调整」分类与账户页的一致，避免同一个概念出现两个分类
async function ensureAdjustCategory(type) {
  const categories = await getCategories(type)
  const found = categories.find(c => c.name === '账目调整')
  if (found) return found.id
  await createCategory({ name: '账目调整', icon: '⚖️', type })
  const refreshed = await getCategories(type)
  return refreshed.find(c => c.name === '账目调整')?.id || null
}

const LOAN_OP_MODES = ['lend_out', 'lend_repay', 'borrow_in', 'borrow_repay']

// 还款利息单独成分类：借入利息记支出、借出利息记收入
async function ensureRepayInterestCategory(type) {
  const name = type === 'expense' ? '利息' : '利息收入'
  const list = await getCategories(type)
  const found = list.find(c => c.name === name)
  if (found) return found.id
  await createCategory({ name, icon: type === 'expense' ? '💸' : '📈', type })
  const refreshed = await getCategories(type)
  return refreshed.find(c => c.name === name)?.id || null
}

// 与收益页手动入账同口径：优先用已有「投资收益」，没有就建一个
async function ensureInterestCategory() {
  const categories = await getCategories('income')
  const found = categories.find(c => c.name === '投资收益') ||
    categories.find(c => c.name === '理财收益')
  if (found) return found.id
  await createCategory({ name: '投资收益', icon: '📈', type: 'income' })
  const refreshed = await getCategories('income')
  return refreshed.find(c => c.name === '投资收益')?.id || null
}

function createPayload(draft) {
  const type = draft.type || 'cash'
  const rawBalance = Math.abs(Number(draft.initial_balance) || 0)
  return {
    name: draft.name,
    icon: draft.icon || '💰',
    type,
    // 品种必须跟着 AI 的判断走：黄金账户被当成基金会去查不存在的净值，
    // 市值就只能按成本价算，用户看到的数字和实际持仓对不上
    market: type === 'investment' ? (draft.market === 'gold' ? 'gold' : 'fund') : '',
    symbol: type === 'investment' ? draft.symbol : '',
    shares: type === 'investment' ? Number(draft.shares) || 0 : 0,
    cost_price: type === 'investment' ? Number(draft.cost_price) || 0 : 0,
    // 信用 / 借入账户界面填欠款正数，存储层统一用负数（总额计算时直接就是减项）；借出填正数
    initial_balance: isLiabilityType(type) ? -rawBalance : rawBalance,
    credit_limit: type === 'credit' ? Number(draft.credit_limit) || 0 : 0,
    bill_day: Number(draft.bill_day) || 1,
    repay_day: Number(draft.repay_day) || 1
  }
}

export const accountSkill = {
  id: 'account',
  label: '账户',
  routerHint: '新建账户、改账户名称/图标/额度、调账户余额、置顶/置底、删除账户、给投资账户加仓（从银行卡买入）、把投资账户的持仓赎回到其他账户、结算余额宝收益、记借出/收回还款/借入/还款（可拆分本金与利息），例如「建个招行卡，余额 3000」「把余额宝余额改成 8000」「把招行卡置顶」「从招行卡买 5000 块白酒基金」「把白酒基金赎回 2000 到银行卡」「把余额宝收益记入账本」「借给朋友 5000 元」「向小王借了 2000」「小张还了 500 其中利息 50」「还了小王 1000」',

  async loadContext() {
    // 投资账户要带上市值：它在提示词里给模型的「账户有多少钱」就是份额 × 行情价，
    // 只给流水余额会让模型拿 0 或某笔转入去向用户解释账户余额
    return { accounts: await valueAccounts(await getAccounts()), today: todayStr() }
  },

  buildPrompt: buildAccountPrompt,
  toDraft: accountDraft,
  validate: accountValidate,
  fields: accountFields,

  async apply(draft) {
    if (draft.mode === 'create') {
      await createAccount(createPayload(draft))
      return
    }

    // 卡片可能已经放了很久，实际余额以库里当前值为准
    const accounts = await getAccounts()
    const acc = accounts.find(a => Number(a.id) === Number(draft.account_id))
    if (!acc) throw new Error('这个账户已经不存在了，刷新后重试')

    if (draft.mode === 'delete') {
      await deleteAccount(acc.id)
      return
    }

    if (LOAN_OP_MODES.includes(draft.mode)) {
      const op = getAccountOp(draft.mode)
      if (!op) throw new Error('无法识别的借贷操作')
      if (acc.type !== op.type) throw new Error(`${op.accountLabel}已经不存在或类型不对，刷新后重试`)
      const counter = accounts.find(a => Number(a.id) === Number(draft.counter_account_id))
      if (!counter) throw new Error('对方账户已经不存在了，刷新后重试')
      if (counter.type !== 'cash' && counter.type !== 'credit') {
        throw new Error('借出/还款的资金只能从普通或信用账户进出')
      }
      if (Number(counter.id) === Number(acc.id)) throw new Error('两个账户不能相同')

      const total = round2(draft.amount)
      const split = op.key === 'lend_repay' || op.key === 'borrow_repay'
      const interest = split ? round2(Math.max(0, Number(draft.interest_amount) || 0)) : 0
      const principal = round2(total - interest)
      if (!(total > 0)) throw new Error('金额要大于 0')
      if (interest > 0 && interest >= total) throw new Error('利息必须小于总额，本金要大于 0')
      if (!(principal > 0)) throw new Error('本金要大于 0')

      const specialIsFrom = op.direction === 'from'
      const fromId = specialIsFrom ? acc.id : counter.id
      const toId = specialIsFrom ? counter.id : acc.id
      const date = draft.date || todayStr()
      const note = String(draft.note || '').trim()
      const payload = {
        type: 'transfer',
        amount: principal,
        account_id: fromId,
        to_account_id: toId,
        note: note || (interest > 0 ? `${op.label}本金` : op.label),
        date
      }
      if (!(interest > 0)) {
        await createTransaction(payload)
        return
      }

      const isBorrow = acc.type === 'borrow'
      const interestType = isBorrow ? 'expense' : 'income'
      const categoryId = await ensureRepayInterestCategory(interestType)
      const principalId = await createTransaction(payload)
      try {
        await createTransaction({
          type: interestType,
          amount: interest,
          category_id: categoryId,
          account_id: counter.id,
          note: `${note ? `${note} · ` : ''}${isBorrow ? '借入利息' : '借出利息'}`,
          date
        })
      } catch (e) {
        await deleteTransaction(principalId)
        throw e
      }
      return
    }

    // 置顶 / 置底：只在同类型分区内调整顺序，与账户页拖拽排序共用 saveAccountOrder
    if (draft.mode === 'move') {
      const accountsNow = await getAccounts()
      const fresh = accountsNow.find(a => Number(a.id) === Number(acc.id))
      if (!fresh) throw new Error('这个账户已经不存在了，刷新后重试')
      const types = await getAccountTypes()
      const validIds = new Set(types.map(t => Number(t.id)))
      const key = typeGroupKey(fresh, validIds)
      const members = accountsNow.filter(a => typeGroupKey(a, validIds) === key)
      const from = members.findIndex(a => Number(a.id) === Number(fresh.id))
      const target = draft.position === 'bottom' ? members.length - 1 : 0
      if (from >= 0 && from !== target) {
        const rest = members.filter((_, i) => i !== from)
        const nextGroup = [...rest.slice(0, target), members[from], ...rest.slice(target)]
        const positions = []
        accountsNow.forEach((a, i) => {
          if (typeGroupKey(a, validIds) === key) positions.push(i)
        })
        const next = [...accountsNow]
        positions.forEach((pos, i) => { next[pos] = nextGroup[i] })
        await saveAccountOrder(next.map(a => Number(a.id)))
      }
      return
    }

    // 余额宝 / 零钱通收益手动入账：与收益页「记入账本」同口径
    if (draft.mode === 'settle') {
      if (acc.type !== 'cash' || !acc.interest_code) {
        throw new Error('只有开启了货币基金计息的普通账户才能结算收益')
      }
      if (Number(acc.auto_earn)) throw new Error('这个账户已开启自动入账，不需要手动结算')
      const today = todayStr()
      const monthStart = periodRange(today, 'monthly').start
      const settled = acc.interest_settled_date || ''
      const pendingStart = settled ? nextDayStr(settled) : monthStart
      if (pendingStart > today) throw new Error('今天已经入过账了，没有待入账收益')
      const [transactions, quote, history] = await Promise.all([
        getTransactions(),
        fetchMoneyFundQuote(acc.interest_code),
        fetchMoneyFundHistory(acc.interest_code, { days: 40 })
      ])
      const pending = accrueInterest({ account: acc, transactions, history, startDate: pendingStart, endDate: today })
      const amount = round2(pending.total)
      if (amount < 0.01) throw new Error('暂无可入账收益')
      const lastRow = pending.rows[pending.rows.length - 1]
      const lastDate = lastRow ? lastRow.date : today
      const categoryId = await ensureInterestCategory()
      await createTransaction({
        type: 'income',
        amount,
        category_id: categoryId,
        account_id: acc.id,
        note: `${quote?.name || '货币基金'}收益 ${pendingStart.slice(5)} ~ ${lastDate.slice(5)}`,
        date: today
      })
      await patchAccount(acc.id, { interest_settled_date: lastDate })
      return
    }

    if (draft.mode === 'redeem') {
      // 赎回是两个账户之间的事：转出必须是投资账户，转入还得存在且不是它自己
      if (acc.type !== 'investment') throw new Error('只有投资账户可以赎回')
      const to = accounts.find(a => Number(a.id) === Number(draft.to_account_id))
      if (!to) throw new Error('转入账户已经不存在了，刷新后重试')
      if (Number(to.id) === Number(acc.id)) throw new Error('转出和转入不能是同一个账户')
      if (to.type === 'investment') throw new Error('赎回只能转到普通、信用、借入或借出账户')

      const held = Math.max(Number(acc.shares) || 0, 0)
      if (!(held > 0)) throw new Error('这个账户已经没有持仓可赎回')
      // 单价优先用用户确认过的，其次才退到成本价：确认卡可能放了几分钟，但净值不会天天变
      const price = Number(draft.price) > 0 ? Number(draft.price) : Number(acc.cost_price) || 0
      if (!(price > 0)) throw new Error('没有单价算不出赎回金额，请先在卡片上填单价')

      // 卡片上的金额可能被改过，份额一律按库里当前持仓重算，避免卖出超过持仓
      const plan = planRedeem({
        amount: draft.amount,
        price,
        held,
        all: Number(draft.redeem_all) > 0,
        digits: acc.market === 'gold' ? 4 : 2
      })
      if (!(plan.shares > 0)) throw new Error('赎回份额要大于 0')

      const unit = acc.market === 'gold' ? '克' : '份'
      // 赎回费直接从到账里扣：转账金额是到手金额，费用不单独进流水
      const feeRate = Number(draft.fee_rate) >= 0 ? Number(draft.fee_rate) : 0
      const net = round2(plan.amount * (1 - feeRate / 100))
      const beforeShares = held
      const beforeCost = Number(acc.cost_price) || 0
      const beforeInitial = Number(acc.initial_balance) || 0
      // 清仓后份额为 0，账户金额的显示口径会退回「账面余额」：
      // 不把这次转出的钱抵掉，用户会看到一个负数余额，以为赎回记错了
      let nextInitial = beforeInitial
      if (plan.remaining <= 0) {
        const after = round2((Number(acc.balance) || 0) - net)
        if (Math.abs(after) > 0.005) nextInitial = round2(beforeInitial - after)
      }
      const redeemFee = round2(plan.amount - net)
      const realized = beforeCost > 0 ? round2((price - beforeCost) * plan.shares - redeemFee) : 0
      const realizedNote = Math.abs(realized) >= 0.005
        ? `，已实现${realized > 0 ? '盈利' : '亏损'} ¥${Math.abs(realized).toFixed(2)}`
        : ''
      // 份额与流水一起落库并记录 share_effect，删除流水时可以冲正持仓
      await createTransferWithShares({
        type: 'transfer',
        amount: net,
        account_id: acc.id,
        to_account_id: to.id,
        note: `赎回 ${plan.shares}${unit} @ ${price}${feeRate > 0 ? `，赎回费 ${feeRate}%` : ''}${realizedNote}`,
        date: draft.date || todayStr(),
        realized_pnl: realized
      }, [{
        id: Number(acc.id),
        shares: plan.remaining,
        cost_price: beforeCost,
        initial_balance: nextInitial,
        share_delta: round6(plan.remaining - beforeShares),
        cost_basis_delta: round6((plan.remaining - beforeShares) * beforeCost),
        initial_delta: round2(nextInitial - beforeInitial)
      }])
      return
    }

    if (draft.mode === 'buy') {
      // 加仓也是两个账户的事：扣款账户出钱，投资账户按确认净值变成份额
      if (acc.type !== 'investment') throw new Error('只有投资账户可以加仓')
      const from = accounts.find(a => Number(a.id) === Number(draft.from_account_id))
      if (!from) throw new Error('扣款账户已经不存在了，刷新后重试')
      if (Number(from.id) === Number(acc.id)) throw new Error('扣款账户不能是投资账户本身')
      if (from.type === 'investment') throw new Error('加仓只能从普通、信用、借入或借出账户扣款')

      const price = Number(draft.price) > 0 ? Number(draft.price) : 0
      if (!(price > 0)) throw new Error('没有确认净值算不出份额，请先在卡片上填净值')

      // 持仓与成本一律以库里当前值为准：卡片可能放了很久，中间又加过仓
      const plan = planBuy({
        amount: draft.amount,
        price,
        feeRate: draft.fee_rate,
        held: Math.max(Number(acc.shares) || 0, 0),
        cost: Number(acc.cost_price) || 0,
        digits: acc.market === 'gold' ? 4 : 2
      })
      if (!(plan.shares > 0)) throw new Error('金额太小，折算不出份额')

      const unit = acc.market === 'gold' ? '克' : '份'
      const beforeShares = Math.max(Number(acc.shares) || 0, 0)
      const beforeCost = Number(acc.cost_price) || 0
      // 钱从扣款账户转入基金账户，金额是实际支付的全额（含申购费）
      await createTransferWithShares({
        type: 'transfer',
        amount: plan.amount,
        account_id: from.id,
        to_account_id: acc.id,
        note: `买入 ${plan.shares}${unit} @ ${price}${plan.fee > 0 ? `，申购费 ${plan.fee}` : ''}`,
        date: draft.date || todayStr()
      }, [{
        id: Number(acc.id),
        shares: plan.newShares,
        cost_price: plan.newCost,
        initial_balance: Number(acc.initial_balance) || 0,
        share_delta: round6(plan.newShares - beforeShares),
        cost_basis_delta: round6(plan.newShares * plan.newCost - beforeShares * beforeCost),
        initial_delta: 0
      }])
      return
    }

    if (draft.mode === 'balance') {
      const target = Math.abs(Number(draft.target_balance) || 0)
      // 信用 / 借入账户填的是欠款正数，换成 balance 口径要取负
      const targetBalance = isLiabilityType(acc.type) ? -target : target
      const diff = round2(targetBalance - (Number(acc.balance) || 0))
      if (Math.abs(diff) < 0.005) return

      if (draft.balance_mode === 'bill' || draft.balance_mode === 'offset') {
        if (draft.balance_mode === 'bill') {
          const type = diff > 0 ? 'income' : 'expense'
          const categoryId = await ensureAdjustCategory(type)
          await createTransaction({
            type,
            amount: Math.abs(diff),
            category_id: categoryId,
            account_id: acc.id,
            note: '余额校准',
            date: todayStr()
          })
        } else {
          // 只校准余额：差额并进期初，历史流水、收支统计与预算都不动
          await patchAccount(acc.id, {
            initial_balance: (Number(acc.initial_balance) || 0) + diff
          })
        }
        return
      }
      // 没选处理方式就别落库：进不进流水是用户必须自己决定的事
      throw new Error('请先选择这笔差额怎么处理')
    }

    // update：只覆盖用户明确改的字段，其余列不碰（整行写回会把并发改过的开关等字段滚回旧值）
    // 账户类型创建后不可修改：口径一换，历史流水、负债方向和持仓都会错位
    const type = acc.type
    const patch = {
      name: String(draft.name || acc.name).trim(),
      icon: draft.icon || acc.icon,
      credit_limit: type === 'credit' ? Number(draft.credit_limit) || 0 : 0,
      bill_day: Number(draft.bill_day) || Number(acc.bill_day) || 1,
      repay_day: Number(draft.repay_day) || Number(acc.repay_day) || 1
    }
    if (type === 'investment') {
      patch.symbol = draft.symbol
      patch.shares = Number(draft.shares) || 0
      patch.cost_price = Number(draft.cost_price) || 0
      patch.market = draft.market === 'gold' ? 'gold' : 'fund'
    }
    await patchAccount(acc.id, patch)
  }
}

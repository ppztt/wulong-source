// 转账遇到投资账户时的份额联动
//
// 投资账户的钱是「份额 × 行情价」，流水的账面余额只是「期初 + 收支」，
// 所以记一笔转账时如果只写流水，市值一分都不会动：
// 基金卖掉了，账户里还显示着原来的市值；买入时份额不涨，转进去的钱也变不成持仓。
// 这里集中算好「这笔转账应该把份额改成多少」，由调用方和流水一起落库，
// 记账页、小乌的记账确认卡都走同一套口径。

import { clampRate, planBuy, planRedeem } from './investmentMath'

function num(v) {
  return Number(v) || 0
}

function round2(n) {
  return Math.round(num(n) * 100) / 100
}

function round4(n) {
  return Math.round(num(n) * 10000) / 10000
}

function round6(n) {
  return Math.round(num(n) * 1000000) / 1000000
}

export function isInvestmentAccount(acc) {
  return !!acc && acc.type === 'investment'
}

// 份额精度跟着品种走：基金 0.01 份，黄金 0.0001 克
export function shareDigits(acc) {
  return acc?.market === 'gold' ? 4 : 2
}

export function shareUnit(acc) {
  return acc?.market === 'gold' ? '克' : '份'
}

// 份额 / 单价去掉无意义的尾零：5.2000 → 5.2
export function trimShare(n) {
  const v = num(n)
  return Number.isInteger(v) ? String(v) : String(parseFloat(v.toFixed(4)))
}

/**
 * 转账用的成交单价
 *
 * 优先级：用户填的 > 当前行情 > 成本价。
 * 行情取不到时退到成本价，至少能按「当初多少钱买的」把份额算出来，
 * 比直接不动份额好；界面上会标出这是估算价。
 */
export function resolveTransferPrice(acc, input) {
  const typed = Number(input)
  if (typed > 0) return round4(typed)
  const quoted = Number(acc?.price) > 0 ? Number(acc?.price) : 0
  if (quoted > 0) return round4(quoted)
  return round4(acc?.cost_price)
}

/**
 * 算出这笔转账对两边投资账户持仓的影响（纯函数，不改数据）
 *
 * 返回 { requested, amount, out, in }：
 *   requested —— 用户输入的金额
 *   amount    —— 实际落库的成交金额：卖出时按「成交份额 × 单价」取整，
 *                超过持仓时自动夹到全部持仓市值，避免凭空多出钱
 *   out       —— 转出方是投资账户：「卖出」多少份、剩多少、实际成交金额
 *   in        —— 转入方是投资账户：「买入」多少份、新持仓与新成本价
 * 算不出份额时（没填持仓、也没有任何单价）对应的一侧为 null，前端提示用户补。
 */
export function planTransferShares({
  fromAcc, toAcc, amount, fromPrice, toPrice, fromFeeRate = 0, toFeeRate = 0
} = {}) {
  const total = Math.abs(num(amount))
  const plan = { requested: round2(total), amount: round2(total), out: null, in: null }
  if (!(total > 0)) return plan

  let effective = total
  if (isInvestmentAccount(fromAcc)) {
    const price = resolveTransferPrice(fromAcc, fromPrice)
    const held = Math.max(num(fromAcc.shares), 0)
    if (price > 0 && held > 0) {
      const digits = shareDigits(fromAcc)
      const r = planRedeem({ amount: total, price, held, digits })
      // 成交金额按份额 × 单价算，赎回费从到账金额里扣，转账流水只能按实际到手记账
      const gross = round2(r.shares * price)
      const feeRate = clampRate(fromFeeRate)
      const fee = round2(gross * feeRate / 100)
      const proceeds = round2(gross - fee)
      const cost = num(fromAcc.cost_price)
      plan.out = {
        acc: fromAcc,
        price,
        held,
        digits,
        unit: shareUnit(fromAcc),
        shares: r.shares,
        remaining: r.remaining,
        // 持仓市值：转账金额超过它时要提示用户「最多只能卖这么多」
        value: round2(held * price),
        gross,
        feeRate,
        fee,
        proceeds,
        // 平均成本法下的已实现盈亏（已扣除赎回费），没填成本价时不估算
        cost,
        realized: cost > 0 && r.shares > 0
          ? round2((price - cost) * r.shares - fee)
          : null,
        clearOut: r.shares > 0 && r.remaining <= 0
      }
      // 金额小到一份都卖不出时，不把金额改成 0，交由页面校验拦截
      if (r.shares > 0) effective = proceeds
    }
  }
  plan.amount = round2(effective)

  if (isInvestmentAccount(toAcc)) {
    const price = resolveTransferPrice(toAcc, toPrice)
    const held = Math.max(num(toAcc.shares), 0)
    if (price > 0) {
      const digits = shareDigits(toAcc)
      const feeRate = clampRate(toFeeRate)
      const r = planBuy({ amount: effective, price, feeRate, held, cost: num(toAcc.cost_price), digits })
      plan.in = {
        acc: toAcc,
        price,
        held,
        cost: num(toAcc.cost_price),
        digits,
        unit: shareUnit(toAcc),
        shares: r.shares,
        newShares: r.newShares,
        newCost: r.newCost,
        feeRate,
        fee: r.fee,
        netAmount: r.netAmount
      }
    }
  }

  return plan
}

/**
 * 把份额计划翻成账户补丁，交给 createTransferWithShares 一起落库
 *
 * 补丁必须带上 cost_price / initial_balance：SQLite 那边是一条整行更新，
 * 少写一个字段就等于把用户的成本价或期初余额抹成 0。
 */
export function transferSharePatches(plan, amount) {
  const patches = []
  // 卖出时以实际成交金额为准，不能用用户输入的原始金额，否则清仓时余额对不平
  const total = round2(Math.abs(num(plan?.out ? plan.out.proceeds : (plan?.amount ?? amount))))

  if (plan?.out && plan.out.shares > 0) {
    const { acc, remaining, clearOut } = plan.out
    const beforeShares = Math.max(num(acc.shares), 0)
    const beforeCost = num(acc.cost_price)
    const beforeInitial = num(acc.initial_balance)
    // 清仓后份额为 0，账户金额的显示口径会退回「账面余额」：
    // 不把这次转出的钱抵进期初，用户会看到一个负数余额，以为记错了
    const nextInitial = clearOut
      ? round2(beforeInitial + total - num(acc.balance))
      : beforeInitial
    patches.push({
      id: Number(acc.id),
      shares: remaining,
      cost_price: beforeCost,
      initial_balance: nextInitial,
      // 记录变化量而不是快照：删除流水时按当前值反推，不会覆盖之后发生的持仓变动
      share_delta: round6(remaining - beforeShares),
      cost_basis_delta: round6((remaining - beforeShares) * beforeCost),
      initial_delta: round2(nextInitial - beforeInitial)
    })
  }

  if (plan?.in && plan.in.shares > 0) {
    const { acc, newShares, newCost } = plan.in
    const beforeShares = Math.max(num(acc.shares), 0)
    const beforeCost = num(acc.cost_price)
    patches.push({
      id: Number(acc.id),
      shares: newShares,
      cost_price: newCost,
      initial_balance: num(acc.initial_balance),
      share_delta: round6(newShares - beforeShares),
      cost_basis_delta: round6(newShares * newCost - beforeShares * beforeCost),
      initial_delta: 0
    })
  }

  return patches
}

// 确认卡 / 记账页上的换算说明：一句说清卖了多少、还剩多少
export function describeTransferShare(side) {
  if (!side) return ''
  if (side.clearOut) {
    return `卖出 ${trimShare(side.shares)}${side.unit}，清仓后账户金额归零`
  }
  return `卖出 ${trimShare(side.shares)}${side.unit}，剩余 ${trimShare(side.remaining)}${side.unit}`
}

export function describeTransferBuy(side) {
  if (!side) return ''
  return `买入 ${trimShare(side.shares)}${side.unit}，持仓变为 ${trimShare(side.newShares)}${side.unit}`
}

// 写进备注的一句话：之后回头能对得上平台的成交记录
export function describeTransferNote(plan) {
  const parts = []
  if (plan?.out) {
    parts.push(`卖出 ${trimShare(plan.out.shares)}${plan.out.unit} @ ${trimShare(plan.out.price)}`)
    if (Number(plan.out.fee) > 0) parts.push(`赎回费 ¥${Number(plan.out.fee).toFixed(2)}`)
    const realized = plan.out.realized
    if (realized !== null && realized !== undefined && Math.abs(realized) >= 0.005) {
      parts.push(`已实现${realized >= 0 ? '盈利' : '亏损'} ¥${Math.abs(realized).toFixed(2)}`)
    }
  }
  if (plan?.in) {
    parts.push(`买入 ${trimShare(plan.in.shares)}${plan.in.unit} @ ${trimShare(plan.in.price)}`)
    if (Number(plan.in.fee) > 0) parts.push(`申购费 ¥${Number(plan.in.fee).toFixed(2)}`)
  }
  return parts.join('，')
}

// 投资账户的份额换算：买入（申购）与卖出（赎回）
//
// 基金按 0.01 份、黄金按 0.0001 克成交，份额精度必须跟着品种走，
// 否则按净值折算出来的份额会带着 6 位小数，跟平台对不上。
// 抽成纯函数是为了让确认卡、记账页上改金额 / 单价时都能实时重算，不必等保存；
// 记账页的转账联动与 AI 的 redeem / buy 模式都走这里，保证两边口径一致。

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100
}

// 场外基金申赎费极少超过 1.5%，给 5% 上限只是防手滑；负数当 0
export function clampRate(v) {
  const n = Number(v)
  if (!Number.isFinite(n) || n < 0) return 0
  return n > 5 ? 5 : n
}

/**
 * 申购换算（按支付宝/场外基金的外扣法）
 *
 * 净申购金额 = 申购金额 ÷ (1 + 申购费率)，申购费 = 申购金额 − 净申购金额
 * 份额 = 净申购金额 ÷ 确认净值
 * 成本价按加权平均重算，且把申购费算进成本——
 * 否则 App 里的「持仓成本价」会比支付宝显示的偏低，盈亏也算不准
 */
export function planBuy({ amount, price, feeRate = 0, held = 0, cost = 0, digits = 2 } = {}) {
  const a = Math.abs(Number(amount) || 0)
  const p = Number(price) > 0 ? Number(price) : 0
  const rate = clampRate(feeRate) / 100
  const step = 10 ** Math.max(Number(digits) || 0, 0)

  const net = rate > 0 ? a / (1 + rate) : a
  const shares = p > 0 ? Math.round((net / p) * step) / step : 0
  const h = Math.max(Number(held) || 0, 0)
  const c = Math.max(Number(cost) || 0, 0)
  const newShares = Math.round((h + shares) * step) / step
  // 金额小到凑不出一份时份额不变，成本价也不能被这笔钱抬上去
  const newCost = shares > 0 && newShares > 0
    ? Math.round(((h * c + a) / newShares) * 10000) / 10000
    : (h > 0 ? c : 0)

  return {
    amount: round2(a),
    netAmount: round2(net),
    fee: round2(a - net),
    shares,
    newShares,
    newCost
  }
}

/**
 * 赎回换算：金额 ↔ 份额
 *
 * 卖超持仓一律夹到全部持仓，绝不出现负份额；
 * 剩余份额为 0 时调用方要把账面余额一起归零，否则会看到一个负数余额。
 */
export function planRedeem({ amount, price, held, all = false, digits = 2 } = {}) {
  const p = Number(price) > 0 ? Number(price) : 0
  const h = Math.max(Number(held) || 0, 0)
  const a = Math.abs(Number(amount) || 0)
  const step = 10 ** Math.max(Number(digits) || 0, 0)

  let shares = all ? h : (p > 0 ? a / p : 0)
  if (shares > h) shares = h
  shares = Math.round(shares * step) / step

  return {
    shares,
    remaining: Math.round(Math.max(h - shares, 0) * step) / step,
    amount: round2(shares * p)
  }
}

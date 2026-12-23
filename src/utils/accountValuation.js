// 账户估值：把「账面余额」换算成用户实际看到的金额口径
//
// getAccounts() 给的 balance 是「期初余额 + 已发生流水」，只适合普通账户和信用账户。
// 投资账户（基金 / 黄金）的钱是「份额 × 行情价」，一分钱都不走流水：
// 直接拿 balance 去回答「我黄金账户现在有多少钱」，得到的是 0 或者当初转入的那一笔，
// 用户就会看到小乌报了一个莫名其妙的数字。
//
// 所以凡是需要把账户金额写进提示词的地方（问答、分析、账户确认卡），
// 都先过一遍 valueAccounts()，再统一用 describeAccountValue() 拼文本。

import {
  fetchGoldQuote, fetchFundQuote, fetchMoneyFundQuote, isValidFundCode,
  peekGoldCache, peekFundCache
} from '../api/market'
import { todayStr } from './finance'

// 行情是网络请求，AI 对话不能为了一个报价卡住十几秒：
// 超时就退回本地上一次的缓存，再没有就按成本价估，绝不让整段回答失败
const QUOTE_TIMEOUT = 5000

function num(v) {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

function round2(n) {
  return Math.round(num(n) * 100) / 100
}

function money(n) {
  return num(n).toFixed(2)
}

function isLiabilityType(type) {
  return type === 'credit' || type === 'borrow' || type === 'debt'
}

// 份额、单价去掉无意义的尾零：5.2000 → 5.2
function trimNum(n) {
  const v = num(n)
  return Number.isInteger(v) ? String(v) : String(parseFloat(v.toFixed(4)))
}

function withTimeout(promise, ms) {
  return new Promise(resolve => {
    let settled = false
    let timer = null
    const done = value => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      resolve(value)
    }
    timer = setTimeout(() => done(null), ms)
    promise.then(done).catch(() => done(null))
  })
}

async function loadGoldQuote() {
  const fresh = await withTimeout(fetchGoldQuote(), QUOTE_TIMEOUT)
  if (fresh) return fresh
  // 拿不到新报价时沿用上一次的金价，市值才不会突然变成成本价
  return peekGoldCache()
}

async function loadFundQuote(code) {
  const fresh = await withTimeout(fetchFundQuote(code), QUOTE_TIMEOUT)
  if (fresh) return fresh
  return peekFundCache(code)
}

// 货币基金（余额宝 / 零钱通）的七日年化：用于回答「利息多少」，
// 接口自己有 30 分钟缓存与 stale 兜底，失败时返回 null 不影响其余账户
async function loadMoneyQuote(code) {
  const quote = await withTimeout(fetchMoneyFundQuote(code), QUOTE_TIMEOUT)
  return quote || null
}

// 普通 / 信用 / 借入 / 借出账户：balance 就是用户看到的数
function annotatePlain(acc) {
  const value = round2(acc.balance)
  const label = acc.type === 'lend' ? '借出未收回' : isLiabilityType(acc.type) ? '欠款' : '余额'
  const annotated = { ...acc, display_value: value, display_label: label }
  // 信用卡的「还剩多少能刷」= 额度 - 欠款 + 溢缴，模型自己减容易算反
  if (acc.type === 'credit') {
    const limit = num(acc.credit_limit)
    annotated.available_credit = limit > 0 ? round2(limit + num(acc.balance)) : null
  }
  return annotated
}

// 计息账户：余额宝 / 零钱通，把七日年化和今日预估收益挂上去
function annotateInterest(acc, quote) {
  if (!quote) return acc
  const millionIncome = num(quote.millionIncome)
  return {
    ...acc,
    interest: {
      name: String(quote.name || ''),
      sevenDayYield: Number.isFinite(Number(quote.sevenDayYield)) && quote.sevenDayYield !== null
        ? Number(quote.sevenDayYield)
        : null,
      millionIncome,
      // 今日预估收益 = 余额 / 10000 × 每万份收益
      todayGain: millionIncome > 0 ? round2((num(acc.display_value) / 10000) * millionIncome) : 0,
      stale: !!quote.stale
    }
  }
}

/**
 * 投资账户：市值 = 份额 × 单价（金价按克、基金按净值或盘中估值）
 * 没填份额时算不出市值，退回账面余额并标记出来，避免凭空报 0
 */
function annotateInvestment(acc, goldQuote, fundMap) {
  const shares = num(acc.shares)
  const cost = num(acc.cost_price)
  const quote = acc.market === 'gold' ? goldQuote : (fundMap[String(acc.symbol || '')] || null)
  const quoted = num(quote?.price)
  const unitPrice = quoted || cost
  const hasPosition = shares > 0 && unitPrice > 0

  if (!hasPosition) {
    return {
      ...acc,
      display_value: round2(acc.balance),
      display_label: '账面余额',
      has_position: false,
      price: 0,
      price_label: '',
      price_is_fallback: false,
      profit: 0,
      profit_rate: null,
      cost_value: 0
    }
  }

  const value = shares * unitPrice
  // 用成本价估算时盈亏恒为 0，没有参考意义
  const profit = quoted && cost > 0 ? round2((quoted - cost) * shares) : 0
  const costValue = cost > 0 ? round2(cost * shares) : 0
  return {
    ...acc,
    display_value: round2(value),
    display_label: '市值',
    has_position: true,
    price: unitPrice,
    price_label: acc.market === 'gold' ? '现价' : (quote?.isEstimate ? '估值' : '净值'),
    // 行情没取到、退到成本价：提示词里要说清楚，别把成本当现价
    price_is_fallback: !quoted,
    quote_stale: !!quote?.stale,
    profit,
    // 收益率按成本金额算，问「赚了百分之几」时不用模型自己除
    profit_rate: costValue > 0 ? round2((profit / costValue) * 100) : null,
    cost_value: costValue
  }
}

/**
 * 给账户列表补上「当前金额」口径
 * 只对投资账户和计息账户发网络请求，其余账户直接返回；
 * 一个需要行情的账户都没有时不会产生任何请求
 */
export async function valueAccounts(accounts = []) {
  const list = Array.isArray(accounts) ? accounts : []
  const invest = list.filter(a => a && a.type === 'investment')
  const moneyCodes = [...new Set(
    list
      .filter(a => a && a.type === 'cash' && isValidFundCode(a.interest_code))
      .map(a => String(a.interest_code))
  )]
  if (!invest.length && !moneyCodes.length) return list.map(a => (a ? annotatePlain(a) : a))

  const fundCodes = [...new Set(
    invest
      .filter(a => a.market !== 'gold' && isValidFundCode(a.symbol))
      .map(a => String(a.symbol))
  )]
  const needsGold = invest.some(a => a.market === 'gold')

  const [gold, fundList, moneyList] = await Promise.all([
    needsGold ? loadGoldQuote() : Promise.resolve(null),
    Promise.all(fundCodes.map(code => loadFundQuote(code))),
    Promise.all(moneyCodes.map(code => loadMoneyQuote(code)))
  ])
  const fundMap = {}
  fundCodes.forEach((code, i) => {
    if (fundList[i]) fundMap[code] = fundList[i]
  })
  const moneyMap = {}
  moneyCodes.forEach((code, i) => {
    if (moneyList[i]) moneyMap[code] = moneyList[i]
  })

  return list.map(a => {
    if (!a) return a
    const base = a.type === 'investment' ? annotateInvestment(a, gold, fundMap) : annotatePlain(a)
    const moneyQuote = a.interest_code ? moneyMap[String(a.interest_code)] : null
    return moneyQuote ? annotateInterest(base, moneyQuote) : base
  })
}

/**
 * 把账户金额写成一句提示词
 * 投资账户一律报市值，并且把份额、单价、盈亏一起给出来，
 * 否则模型只拿到一个数，解释「为什么是这个数」时又回去用流水余额瞎推
 */
export function describeAccountValue(acc = {}) {
  if (isLiabilityType(acc.type)) {
    const value = num(acc.balance)
    const limit = num(acc.credit_limit)
    const avail = acc.available_credit
    const availText = limit > 0 && avail !== null && avail !== undefined ? `，可用额度 ${money(avail)}` : ''
    // 借入账户没有溢缴的概念，多还了就是多还，别说成信用卡那种「溢缴」
    const overLabel = acc.type === 'credit' ? '溢缴' : '多还'
    if (value < 0) return `欠款 ${money(-value)}${availText}`
    if (value > 0) return `${overLabel} ${money(value)}${availText}`
    return `无欠款${availText}`
  }
  if (acc.type === 'lend') {
    const value = num(acc.balance)
    if (value > 0) return `借出未收回 ${money(value)}`
    if (value < 0) return `多收回 ${money(-value)}`
    return '暂未借出'
  }
  if (acc.type !== 'investment') {
    const base = `余额 ${money(acc.display_value ?? acc.balance)}`
    const it = acc.interest
    if (!it) return base
    const parts = [base]
    if (it.name) parts.push(it.name)
    if (it.sevenDayYield !== null && it.sevenDayYield !== undefined) parts.push(`七日年化 ${num(it.sevenDayYield).toFixed(3)}%`)
    if (num(it.todayGain) > 0) parts.push(`今日约 +${money(it.todayGain)}`)
    if (it.stale) parts.push('收益率未更新，沿用上次数据')
    return parts.join('，')
  }
  if (!acc.has_position) {
    return `账面余额 ${money(acc.display_value ?? acc.balance)}（没填持有份额，算不出市值）`
  }

  const parts = [`市值 ${money(acc.display_value)}`]
  parts.push(`份额 ${trimNum(acc.shares)}`)
  if (acc.price_label && num(acc.price) > 0) {
    parts.push(`${acc.price_label} ${trimNum(acc.price)}${acc.market === 'gold' ? ' 元/克' : ''}`)
  }
  if (num(acc.cost_value) > 0) parts.push(`成本 ${money(acc.cost_value)}`)
  if (Math.abs(num(acc.profit)) >= 0.005) {
    const rate = acc.profit_rate === null || acc.profit_rate === undefined
      ? ''
      : `（${acc.profit_rate > 0 ? '+' : ''}${num(acc.profit_rate).toFixed(2)}%）`
    parts.push(`浮${acc.profit > 0 ? '盈' : '亏'} ${money(Math.abs(acc.profit))}${rate}`)
  }
  if (acc.price_is_fallback) parts.push('行情没取到，暂时按成本价估算')
  else if (acc.quote_stale) parts.push('行情未更新，沿用上次价格')
  return parts.join('，')
}

/**
 * 资产汇总：总资产 = 现金类 + 投资市值 + 信用溢缴 + 借出未收回，
 * 总负债 = 信用欠款 + 借入欠款，净资产 = 两者之差
 *
 * 用户问「我有多少钱」时模型自己按账户列表加总很容易把投资市值或借出款漏掉，
 * 或者把欠款加反，这里直接算好给它一个权威数字
 */
export function summarizeAccounts(accounts = []) {
  let cash = 0
  let invest = 0
  let investCost = 0
  let lendOut = 0
  let creditDebt = 0
  let creditOverpay = 0

  for (const a of accounts) {
    if (!a) continue
    if (a.type === 'investment') {
      invest += num(a.display_value)
      investCost += num(a.cost_value)
    } else if (isLiabilityType(a.type)) {
      // 信用账户和借入账户都是负债：负数进负债，正数（多还的钱）算资产
      const v = num(a.balance)
      if (v < 0) creditDebt += -v
      else creditOverpay += v
    } else if (a.type === 'lend') {
      // 借出账户余额为正表示尚未收回的借出款，算应收资产
      lendOut += num(a.balance)
    } else {
      cash += num(a.display_value ?? a.balance)
    }
  }

  const assets = cash + invest + creditOverpay + lendOut
  const liabilities = creditDebt
  return {
    cash: round2(cash),
    investValue: round2(invest),
    investCost: round2(investCost),
    investProfit: round2(invest - investCost),
    lend: round2(lendOut),
    creditDebt: round2(creditDebt),
    creditOverpay: round2(creditOverpay),
    assets: round2(assets),
    liabilities: round2(liabilities),
    net: round2(assets - liabilities)
  }
}

/**
 * 把资产汇总写成一行提示词
 * 只列存在的部分：没有投资账户就不提投资，没有欠款就不提负债，避免模型以为「有 0 元的东西」
 */
export function describePortfolio(accounts = []) {
  const list = Array.isArray(accounts) ? accounts : []
  if (!list.length) return ''

  const s = summarizeAccounts(list)
  const hasInvest = list.some(a => a && a.type === 'investment' && a.has_position)
  const hasLend = Math.abs(s.lend) >= 0.005
  const hasCreditDebt = s.creditDebt > 0
  const debtLabel = '（信用卡/借入账户）'

  if (hasInvest) {
    const profitText = s.investCost > 0
      ? `，其中成本 ${money(s.investCost)}，浮${s.investProfit >= 0 ? '盈' : '亏'} ${money(Math.abs(s.investProfit))}`
      : ''
    return [
      `总资产 ${money(s.assets)} 元`,
      `（现金等 ${money(s.cash + s.creditOverpay)} + 投资市值 ${money(s.investValue)}${profitText}${hasLend ? ` + 借出款 ${money(s.lend)}` : ''}）`,
      hasCreditDebt ? `，总负债 ${money(s.liabilities)} 元${debtLabel}` : '',
      `，净资产 ${money(s.net)} 元`
    ].join('')
  }

  return [
    `总资产 ${money(s.assets)} 元`,
    hasLend ? `（含借出款 ${money(s.lend)}）` : '',
    hasCreditDebt ? `，总负债 ${money(s.liabilities)} 元${debtLabel}` : '',
    `，净资产 ${money(s.net)} 元`
  ].join('')
}

const NET_WORTH_PERIODS = { day: 30, month: 12, year: 5 }

function pad2(n) {
  return String(n).padStart(2, '0')
}

function shiftDay(dateStr, delta) {
  const [y, m, d] = String(dateStr).split('-').map(Number)
  const dt = new Date(y, (m || 1) - 1, (d || 1) + delta)
  return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`
}

function lastDayOfMonth(year, month) {
  return new Date(year, month, 0).getDate()
}

// 先把流水压成净收支：只认收入 / 支出，转账不计，未来日期账单不计
function collectNetFlows(transactions, today) {
  const flows = []
  for (const t of transactions) {
    if (!t || (t.type !== 'income' && t.type !== 'expense')) continue
    const d = String(t.date || '').slice(0, 10)
    if (!d || d > today) continue
    const amount = num(t.amount)
    // 已报销的支出钱已回补原账户，对净资产净影响为 0（与 getAccounts 余额口径一致）
    if (t.type === 'expense' && t.reimburse_status === 'done') continue
    flows.push({ date: d, delta: t.type === 'income' ? amount : -amount })
  }
  return flows
}

/**
 * 指定日期的净资产（期末）：当前净资产 − 该日期之后发生的净收支。
 * 传区间开始日前一天，即得该区间的「期初净资产」。
 */
export function netWorthAtDate({ transactions = [], netNow = 0, today = todayStr(), date = today } = {}) {
  const current = round2(num(netNow))
  const target = String(date || today).slice(0, 10)
  let netAfter = 0
  for (const f of collectNetFlows(transactions, today)) {
    if (f.date > target) netAfter += f.delta
  }
  return round2(current - netAfter)
}

// 指定区间（startDate ~ endDate）内按日 / 月 / 年生成点位；超过 today 的部分截断
function buildRangeSpecs(kind, startDate, endDate, today) {
  const specs = []
  const end = endDate > today ? today : endDate
  if (startDate > end) return specs
  const [sy, sm, sd] = startDate.split('-').map(Number)
  const [ey, em, ed] = end.split('-').map(Number)
  const [ty, tm] = today.split('-').map(Number)

  if (kind === 'day') {
    let cur = new Date(sy, (sm || 1) - 1, sd || 1)
    const last = new Date(ey, (em || 1) - 1, ed || 1)
    while (cur <= last) {
      const y = cur.getFullYear()
      const m = cur.getMonth() + 1
      const d = cur.getDate()
      const date = `${y}-${pad2(m)}-${pad2(d)}`
      specs.push({ key: date, label: `${m}/${d}`, date })
      cur = new Date(y, m - 1, d + 1)
    }
    return specs
  }

  if (kind === 'month') {
    let y = sy
    let m = sm || 1
    while (y < ey || (y === ey && m <= (em || 1))) {
      const pointDate = (y === ty && m === tm)
        ? today
        : `${y}-${pad2(m)}-${pad2(lastDayOfMonth(y, m))}`
      specs.push({ key: `${y}-${pad2(m)}`, label: `${m}月`, date: pointDate })
      m += 1
      if (m > 12) {
        m = 1
        y += 1
      }
    }
    return specs
  }

  for (let y = sy; y <= ey; y++) {
    const pointDate = y === ty ? today : `${y}-12-31`
    specs.push({ key: String(y), label: `${y}年`, date: pointDate })
  }
  return specs
}

/**
 * 净资产趋势：以当前净资产为锚，按日 / 月 / 年倒推
 *
 * 净资产(期末) = 当前净资产 − 期末之后发生的净收支（收入 − 支出）
 *
 * 为什么这样算：
 * - 转账只是账户间挪钱（含投资账户份额联动），对总净资产净影响≈0，不计入；
 * - 投资市值每天在变，本地没有历史净值，只能以「今天按行情算出的市值」为锚；
 *   开了每日盈亏自动入账的账户，历史浮盈浮亏已作为收支记录在案，倒推时会自然还原；
 * - 最后一个点必然等于当前净资产（与账户页概览里的「净资产」一致），
 *   中间点反映账本里真实记下的收支变化；
 * - 未来日期的分期 / 周期账单不计入（与当前余额只算到今天一致）。
 *
 * 不传 startDate / endDate 时走原来的「最近 periods 期」：日=近30天逐日；月=近12个月逐月末；年=近5年逐年末。
 * 传了区间时按区间生成点位（明细页翻看指定月份 / 年份用），超过今天的部分自动截掉。
 *
 * @param {'day'|'month'|'year'} granularity
 * @returns {Array<{ key: string, label: string, date: string, value: number }>} 按时间从早到晚
 */
export function buildNetWorthSeries({
  accounts = [],
  transactions = [],
  netNow = null,
  today = todayStr(),
  granularity = 'month',
  periods = null,
  startDate = null,
  endDate = null
} = {}) {
  const current = netNow === null || netNow === undefined
    ? round2(accounts.reduce((sum, a) => {
      if (!a) return sum
      if (a.type === 'investment') {
        return sum + (a.display_value !== undefined ? num(a.display_value) : num(a.shares) * num(a.cost_price))
      }
      return sum + num(a.balance)
    }, 0))
    : round2(netNow)

  const flows = collectNetFlows(transactions, today)
  const kind = ['day', 'month', 'year'].includes(granularity) ? granularity : 'month'

  let specs = []
  if (startDate && endDate) {
    specs = buildRangeSpecs(kind, String(startDate).slice(0, 10), String(endDate).slice(0, 10), today)
  } else {
    const count = Math.max(1, Number(periods) || NET_WORTH_PERIODS[kind])
    const [ty, tm] = String(today).split('-').map(Number)
    for (let i = count - 1; i >= 0; i--) {
      let key
      let label
      let pointDate
      if (kind === 'day') {
        pointDate = shiftDay(today, -i)
        const [, m, d] = pointDate.split('-').map(Number)
        key = pointDate
        label = `${m}/${d}`
      } else if (kind === 'year') {
        const y = (ty || 0) - i
        pointDate = i === 0 ? today : `${y}-12-31`
        key = String(y)
        label = `${y}年`
      } else {
        const base = new Date(ty, (tm || 1) - 1 - i, 1)
        const y = base.getFullYear()
        const m = base.getMonth() + 1
        if (i === 0) {
          // 当月取到今天：和当前净资产的口径一致
          pointDate = today
        } else {
          const lastDay = lastDayOfMonth(y, m)
          pointDate = `${y}-${pad2(m)}-${pad2(lastDay)}`
        }
        key = `${y}-${pad2(m)}`
        label = `${m}月`
      }
      specs.push({ key, label, date: pointDate })
    }
  }

  return specs.map(spec => {
    let netAfter = 0
    for (const f of flows) {
      if (f.date > spec.date) netAfter += f.delta
    }
    return { ...spec, value: round2(current - netAfter) }
  })
}


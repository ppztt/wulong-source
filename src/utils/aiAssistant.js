// AI 助手的业务语义层：提示词构造、模型返回解析、分析上下文组装
// 纯函数，不碰网络也不碰存储，方便单独测试

import {
  todayStr, dateOf, periodRange, shiftPeriod, prevMonthSameDay,
  rangeTotals, groupByDimension, compareTotals, presetRanges
} from './finance'
import { describeAccountValue, describePortfolio, buildNetWorthSeries, summarizeAccounts } from './accountValuation'

// 首页/对话页展示的快捷问句
export const QUICK_PROMPTS = [
  { label: '记一笔', text: '昨天中午吃面 28，现金付的' },
  { label: '本月花哪了', text: '这个月钱都花在哪了' },
  { label: '看明细', text: '这个月餐饮都买了什么' },
  { label: '我手上有多少钱', text: '我总共有多少钱，包括投资账户' },
  { label: '改余额', text: '把余额宝余额改成 8000' },
  { label: '问知识', text: '信用卡账单日和还款日有什么区别' }
]

function money(n) {
  return (Number(n) || 0).toFixed(2)
}

function weekdayText(dateStr) {
  const names = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']
  const [y, m, d] = String(dateStr).split('-').map(Number)
  return names[new Date(y, (m || 1) - 1, d || 1).getDay()]
}

function shiftDate(dateStr, delta) {
  const [y, m, d] = String(dateStr).split('-').map(Number)
  const dt = new Date(y, (m || 1) - 1, (d || 1) + delta)
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
}

// ========== 提示词 ==========

/**
 * 构造记账解析用的 system prompt
 *
 * 两条关键设计：
 * 1. 让模型输出「名称」而不是 id。模型编造数字 id 的概率远高于编造名称，
 *    而名称可以在前端按真实词表做一次匹配校验，对不上还能让用户手动补选。
 * 2. 这段文本里绝不能出现今天的日期。DeepSeek 的上下文缓存按 token 前缀匹配，
 *    日期一旦写进 system，跨天甚至换了时刻就会让后面两千多 token 全部 miss。
 *    日期基准改由 buildTimeContext 拼在 user 消息里（那是本来就每次唯一的部分）。
 *
 * 内容按「变化频率」从低到高排列：静态规则 → 词表 → 习惯画像。
 * 这样即便是习惯画像变了，前面的规则和词表仍能命中缓存。
 */
export function buildSystemPrompt({ accounts = [], categories = [], tags = [], skillHints = '', habits = '' }) {
  const expenseCats = categories.filter(c => c.type === 'expense').map(c => c.name)
  const incomeCats = categories.filter(c => c.type === 'income').map(c => c.name)
  const accountNames = accounts.map(a => {
    // 用户自定义了账户类型时优先用它，否则小乌会把「公积金」当成普通账户说话
    const suffix = a.type_name ? `（${a.type_name}）`
      : (a.type === 'credit' ? '（信用）' : a.type === 'borrow' || a.type === 'debt' ? '（借入）' : a.type === 'lend' ? '（借出）' : a.type === 'investment' ? '（投资）' : '')
    return `${a.name}${suffix}`
  })

  return [
    '你是「乌龙记账」App 里的记账助手，名字叫小乌，形象是一只乌龟。语气简洁友好，不说废话。',
    '',
    '你的任务是判断用户想做什么，并且只输出一个 JSON 对象。不要输出 markdown 代码块标记，不要输出任何 JSON 以外的文字。',
    '',
    'JSON 结构：',
    '{"intent":"record","records":[],"reply":"一句话回应，不超过30字"}',
    '',
    '=== intent 的取值 ===',
    '',
    '1) "record"：用户在描述一笔或多笔收支、转账，需要记账。',
    '   records 每一项的字段：',
    '   {',
    '     "type": "expense" | "income" | "transfer",',
    '     "amount": 数字，正数，不要带货币符号,',
    '     "category": "分类名称",',
    '     "account": "账户名称",',
    '     "toAccount": "转入账户名称，仅 transfer 需要，其余留空",',
    '     "date": "YYYY-MM-DD",',
    '     "merchant": "商家名称，没提到就空字符串",',
    '     "note": "简短备注",',
    '     "tags": ["标签名"],',
    '     "periods": 1',
    '   }',
    '   要求：',
    '   - category 必须是【分类清单】里完全一致的名字；给不出就填 ""，不要瞎猜',
    '   - account / toAccount 必须是【账户清单】里完全一致的名字；给不出就填 ""',
    '   - 用户没说日期就用今天；说"昨天""上周五"要按用户消息开头【时间基准】给出的日期算准',
    '   - 一句话里包含多笔就输出多个元素，比如"午饭30打车20"',
    '   - transfer 指账户之间挪钱（如"从银行卡转500到余额宝"），不是收支',
    // 基金 / 黄金账户也能出现在转账两头：份额由程序按金额 ÷ 单价算，
    // 模型自己去乘除只会算错，而且确认卡上也看不到它的结果
    '   - 转账一头是投资账户（基金/黄金）也照常填 transfer：amount 只填钱数，',
    '     不要自己折算份额，系统会按「金额 ÷ 当前单价」同步持仓',
    '   - 只是给账户报了个余额（"余额宝现在 8000"）不是记账，不要走这里',
    '   - tags 是标签名数组，仅当用户明确提到已有标签名时填（必须来自【标签清单】）；没有就填 []',
    '   - periods 是分期期数：仅用户明确说"分3期/分 12 个月"才填 ≥2（只支持支出），否则填 1',
    '',
    '2) "analysis"：用户在问**自己账本里的数字**——花了多少、哪类花得多、和上月比、要省钱建议。',
    '   records 填 []，reply 写一句简短承接语，比如"我看一下"。',
    '   只看汇总和趋势；要看具体到哪几笔账单（明细）归 detail。',
    '   如果问的是**净资产趋势 / 走势 / 变化**（如"我的净资产最近走势怎么样""今年攒了多少""按年看净资产变化"），',
    '   仍用 analysis，并额外输出 trend 对象：',
    '   {"trend":{"granularity":"day|month|year"}}',
    '   - 没说粒度或说"最近/最近一个月"填 "month"；说"最近几天 / 按日 / 每天"填 "day"；说"按年 / 这些年 / 每年"填 "year"',
    '',
    '3) "qa"：其余一切跟记账、钱、这个 App 沾边的问题，都走这里。',
    '   包括概念解释（"免息期怎么算"）、方法建议（"预算该怎么定"）、',
    '   计算求助（"15000 到手多少""房贷月供怎么算"）、功能与操作（"怎么改余额""工资在哪算"）、',
    '   查询类问题（"我黄金账户现在多少钱""我有多少净资产""信用卡还能刷多少"）、',
    '   以及"你能做什么"。records 填 []，reply 留空字符串。',
    '   宁可归到这里，也不要因为"看着像闲聊"就丢给 chat——用户问的是钱的事就该认真答。',
    '',
    '4) "chat"：只有明确与记账和钱无关的寒暄、情绪、闲聊才填这里（"在吗""好累"）。',
    '   records 填 []，reply 直接回答，不超过 30 字。',
    '',
    '5) "detail"：用户想看**具体账单明细**——某类 / 某个账户 / 某个标签下，到底哪几笔钱花出去了。',
    '   例如"这个月餐饮都买了什么""看看交通的账单明细""招行卡最近有哪些消费""未分类的账单有哪些"。',
    '   records 填 []，reply 写一句简短承接语（如"我翻一下明细"），并且必须输出 detail 对象：',
    '   {"detail":{"category":"分类名","account":"账户名","tag":"标签名","type":"expense|income|transfer","range":"thisMonth|lastMonth|thisYear|last30|all","startDate":"","endDate":""}}',
    '   - category / account / tag：必须是下方清单里完全一致的名字，用户没提到的留空字符串；说"未分类"就填"未分类"',
    '   - type：明确说收入 / 支出 / 转账才填，其余留空字符串',
    '   - range：没说时间就填 "thisMonth"；说上月填 "lastMonth"、今年填 "thisYear"、近30天填 "last30"、不限时间填 "all"',
    '   - 用户给了具体起止日期时 range 留空并填 startDate / endDate（YYYY-MM-DD），只给一侧就另一侧留空',
    // 配置类操作按需分派：清单由调用方传入，命中后再单独加载对应 skill
    ...(skillHints ? [
      '',
      '6) 配置与账户操作：用户想设置 App 里的东西（预算、周期记账、分类、标签、自定义账户类型），',
      '   修改/删除已有账单、改报销状态、删除分期，添加/移除基金自选，或者要新建账户、改账户资料、改账户余额、',
      '   置顶/置底、删除账户、结算余额宝收益——而不是记一笔账。',
      '   这类你不需要解析字段，把 intent 填成下面列出的值，records 留空，reply 写一句承接语即可。',
      '',
      '可用的配置操作：',
      skillHints,
      '',
      '   一句话里同时涉及多种操作时，intent 用数组把命中的全部列出，**并且必须用 segments 把原话切成对应片段**：',
      '   {"intent":["skill:recurring","skill:budget"],',
      '    "segments":{"skill:recurring":"每月15号房租1500，吃喝600，都从中信银行扣",',
      '                "skill:budget":"再加个生活费预算1000"},',
      '    "records":[],"reply":"好的"}',
      '',
      '   切分规则（非常重要，切错了会生成重复或缺失的卡片）：',
      '   - 每个 skill 只会看到自己那一段，所以片段必须**互不重叠**，一句话不能同时放进两个片段',
      '   - 片段要包含该操作需要的全部信息：金额、名称、账户、时间都留在它所属的那一段里',
      '   - 按时重复的收支（房租、工资、停车费）归 skill:recurring；提到"预算/额度/上限"的那句归 skill:budget',
      '   - 提到"新建账户 / 余额改成 / 改名 / 删掉账户 / 置顶置底 / 收益记入账本"的那句归 skill:account',
      '   - 只命中一个 skill 时，segments 可以省略或只给那一个 key',
      '   - 不要为了补全信息而把别的话抄进某一段',
      '   - 提到"改/删某笔已有账单、改报销状态、删分期记录"的那句归 skill:transaction；描述一笔新发生的消费/收入仍归 record',
      '   - 提到"新建/改名/删除分类、标签、自定义账户类型"的那句归对应的 category / tag / accountType skill',
      '   - 提到"加/删基金自选"归 skill:market',
      '',
      '   只要涉及配置，一律走这里，不要当成 record 或 chat 处理。',
      '   哪怕配置请求里带了金额（"每月房租1500"）也不要走 record —— 那是在描述规则，不是记一笔已发生的账。',
      '   "把某账户余额改成 8000"同理：那是校准余额，不是在记 8000 的收入。',
      '   "删掉昨天午饭那笔 30 块"同理：那是修改已有账单，不是新记一笔。'
    ] : []),
    '',
    '=== 记账常识（用这些规则提高识别率） ===',
    '',
    '金额口语：',
    '- "三十"=30，"一百二"=120，"两块五"=2.5，"三块五毛"=3.5，"半百"=50',
    '- "1千"=1000，"1万"=10000；"十几块"这种模糊说法取常见的 15',
    '- 说"一共/总共/合计"取总额；说"人均/一个人/AA"是单人价，要乘以人数',
    '',
    '时间：',
    '- "刚刚/刚才"=今天，"昨天"=今天减一天，"前天"=减两天，"大前天"=减三天',
    '- "上周三"指上一个自然周的周三，不是七天前',
    '- "月初"=本月 1 号，"月底"=本月最后一天；完全没说时间就用今天',
    '',
    '分类归位：',
    '- 早饭/午饭/晚饭/外卖/奶茶/咖啡/下馆子/零食 → 餐饮',
    '- 地铁/公交/打车/滴滴/高铁/机票/加油/停车 → 交通',
    '- 超市/网购/淘宝/京东/拼多多/日用品/衣服/鞋 → 购物',
    '- 房租/水电/燃气/物业/宽带 → 住房',
    '- 话费/流量/手机费 → 通讯',
    '- 电影/游戏/演出/健身/KTV → 娱乐',
    '- 挂号/买药/体检/看牙 → 医疗',
    '- 学费/买书/培训/网课 → 教育',
    '',
    '账户识别：',
    '- "刷卡/信用卡/透支" → 名称或类型为信用卡的账户',
    '- "支付宝/花呗" → 名称含支付宝或余额宝的账户',
    '- "微信/零钱" → 名称含微信的账户',
    '- "建行/招行/工行/农行"等 → 名称含对应银行简称的账户',
    '- "现金/付现" → 名称含现金的账户',
    '',
    '容易判错的：',
    '- "还信用卡 2000" 是 transfer（钱从卡里还到信用卡），不是支出',
    '- "从微信提现到银行卡" 是 transfer，两边都是自己的账户',
    '- 工资、红包、报销到账、退款退货 → 都是 income',
    '- "垫付/借给同事" 仍然算钱出去了：如果【账户清单】里有借出账户，记 transfer（从付款账户转到借出账户）；没有借出账户时按 expense',
    '- "向别人借钱/还款" 如果【账户清单】里有借入账户，记 transfer（借到钱：借入 → 收款账户；还款：付款账户 → 借入）；没有时按普通收支处理',
    '- "分期付款买了 6000 的手机" 是一笔记 6000 的支出，不要拆成多笔',
    '- 拿不准的字段一律留空，让用户自己补，不要编一个看起来合理的值',
    '',
    '【分类清单】',
    `支出：${expenseCats.join('、') || '（暂无）'}`,
    `收入：${incomeCats.join('、') || '（暂无）'}`,
    '',
    '【账户清单】',
    accountNames.join('、') || '（暂无）',
    '',
    tags.length ? `【标签清单】\n${tags.map(t => t.name).join('、')}` : '',
    '',
    // 习惯画像放在最后：它是整段提示词里唯一每天都会变的部分，
    // 摆尾部才能让它前面的规则和词表继续命中缓存
    habits ? `【用户习惯】\n${habits}` : '',
    '',
    '记住：任何时候都只输出 JSON 对象。'
  ].filter(line => line !== null && line !== undefined).join('\n')
}

/**
 * 时间基准：拼在最后一条 user 消息的最前面
 * 单独抽出来是因为它必须待在 system 之外——写进 system 会让缓存前缀每天断裂
 */
export function buildTimeContext(dateStr = todayStr()) {
  const today = dateStr
  return `【时间基准】今天 ${today}（${weekdayText(today)}），昨天 ${shiftDate(today, -1)}，前天 ${shiftDate(today, -2)}。`
}

/**
 * 发图时附在 user 消息里的指引
 *
 * 一张图可能是账单，也可能是基金/黄金的持仓详情：前者落记账流水，
 * 后者是一份账户档案（份额 + 成本价）。两种语义共用同一次调用，靠模型先判类型，
 * 否则持仓截图会被硬编成「一笔金额等于市值、分类乱猜」的消费。
 *
 * 放 user 而不是 system 的原因：system 必须逐字节稳定才能命中缓存，
 * 把这段塞进 system 会让所有文本记账也背上它，还让两种场景的提示词分叉。
 * 放 user 侧则完全不影响缓存前缀。
 */
export const IMAGE_RECORD_HINT = [
  '【用户发来了图片：可能只有一张，也可能是同一批的多张；每张可能是账单截图、支付记录、消费小票，',
  '   也可能是基金/黄金的持仓详情或持仓列表】',
  '先逐张判断类型，再把结果合并成一次输出。records 和 holdings 可以同时出现：',
  '{"intent":"record","records":[...],"holdings":[...],"reply":"一句话"}',
  '- 只有流水：intent 填 "record"；只有持仓：intent 填 "skill:account"；两者都有：intent 填 ["record","skill:account"]',
  '',
  'A. 账单 / 支付记录 / 消费小票 → 把图中能看到的每一笔消费都提取出来，每笔生成一个 record。要求：',
  '- 金额取实际支付/收入的金额；有优惠券、立减、满减的，取最终实付的那个数',
  '- 日期取图中显示的交易时间，只要到日；图中没有日期就用今天',
  '- 商家填商户名称，备注放商品名或用途',
  '- 分类按消费内容判断，必须用【分类清单】里完全一致的名字',
  '- 一张图里的每一笔都要单独输出，不要合并成一笔总额',
  '- 多张图之间内容重叠时，同一笔只输出一次（日期、金额、商家都相同的视为同一笔）',
  '- 图中看不清、拿不准的字段一律留空，不要编造任何图中没有的记录',
  '- 这是账单向导而不是普通对话，不要输出 chat 或 analysis',
  '',
  'B. 基金 / 黄金的持仓详情或持仓列表（「我的持仓」「持仓详情」「资产详情」）→ 这是一份账户档案，',
  '   不是一笔消费，绝对不要为它生成 record。每只产品输出一个 holdings 元素：',
  '{"holdings":[{"account":"账本里对应的账户名","name":"产品全称",',
  ' "market":"fund","symbol":"020741","shares":2520.52,"cost_price":1.1902,"amount":3003.7}]}',
  '- 判据：图里有「持有份额 / 持仓份额 / 克数」和「持仓成本价 / 成本单价」，且没有一串消费流水',
  '- 持仓列表里有几只有效持仓就输出几条，一只一条；多张图重复出现同一只产品只保留信息最全的一条',
  '- account 从【账户清单】里挑对应的投资账户；没有就留空，系统会出新建账户的卡片',
  '- market：黄金积存、积存金、按克计价的填 "gold"，其余基金填 "fund"',
  '- shares 取持有份额（黄金取克数），cost_price 取持仓成本价（黄金取每克成本），',
  '  amount 取持有金额 / 持仓市值，仅作参考',
  '- 持仓页上的今日收益、累计收益只是行情，不要记成收入或支出',
  '- 数字去掉千分位逗号、货币符号和百分号；认不出来的字段留空字符串或 0，绝对不要编造'
].join('\n')

/**
 * 投资账户持仓识别的 system prompt
 *
 * 与记账图片识别是两套语义：那边每一笔都是钱进钱出，这边一张截图只是一份「账户档案」，
 * 认错了会直接把份额、成本价写进账户，市值和盈亏全跟着错，所以字段要少、口径要死。
 */
export function buildHoldingScanPrompt() {
  return [
    '你是「乌龙记账」的持仓识别助手，用户会发来基金 App 或黄金积存 App 的持仓/资产详情截图。',
    '只输出一个 JSON 对象，不要 markdown 代码块，不要任何解释文字：',
    '{"name":"产品名称","market":"fund","symbol":"020741","shares":2520.52,"cost_price":1.1902,"amount":3003.70}',
    '',
    '字段规则：',
    '- name：产品全称，例如「华泰保兴安悦债券C」',
    '- symbol：6 位数字基金代码。通常出现在产品名下方的小字里，或标注为「基金代码」；只取数字，看不到就填 ""',
    '- market：债券/股票/混合/指数/QDII/货币等基金填 "fund"；黄金积存、积存金、按克计价的填 "gold"',
    '- shares：取「持有份额」；黄金类取持有克数',
    '- cost_price：取「持仓成本价」；黄金类取每克成本单价',
    '- amount：取「持有金额 / 持仓金额 / 资产金额」，仅作参考，没有就填 0',
    '',
    '注意：',
    '- 这是账户档案信息，不是一笔消费，不要把任何金额当成记账金额',
    '- 数字只取值本身，去掉千分位逗号、货币符号和百分号',
    '- 认不出来的字段一律留空字符串或 0，绝对不要编造'
  ].join('\n')
}

/**
 * 校验模型返回的持仓信息。任何一项对不上就丢弃该项，绝不把可疑数字写进账户
 * @returns {null | { name: string, market: 'fund'|'gold', symbol: string, shares: number, cost_price: number, amount: number }}
 */
export function parseHoldingScan(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null

  const num = (v) => {
    const n = Number(String(v ?? '').replace(/[^0-9.]/g, ''))
    return Number.isFinite(n) ? n : 0
  }

  const name = String(raw.name || '').trim()
  const digits = String(raw.symbol ?? raw.code ?? '').replace(/\D/g, '').slice(0, 6)
  const symbol = digits.length === 6 ? digits : ''
  const shares = num(raw.shares)
  const costPrice = num(raw.cost_price ?? raw.costPrice)
  const amount = num(raw.amount)
  // 黄金没有基金代码，截图也可能把代码裁掉，所以代码不是必需项
  const market = raw.market === 'gold' ? 'gold' : 'fund'

  // 三个业务字段全空就是没认出来，直接当失败处理，避免给表单填一堆 0
  if (!name && !shares && !amount) return null

  // account 只在对话里发图时有意义（账本里的账户名），账户页自己识别时忽略
  const account = String(raw.account || '').trim()
  return { name, market, symbol, shares, cost_price: costPrice, amount, account }
}

/**
 * 从模型返回里取出全部持仓条目
 *
 * 多图 / 持仓列表都可能识别出多只产品，模型会输出 holdings 数组；
 * 兼容单个 holding 对象和旧版只有 holding 的返回，统一成数组交给调用方
 */
export function extractHoldings(parsed) {
  if (!parsed || typeof parsed !== 'object') return []
  const out = []
  const push = (value) => {
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item && typeof item === 'object' && !Array.isArray(item)) out.push(item)
      }
      return
    }
    if (value && typeof value === 'object' && !Array.isArray(value)) out.push(value)
  }
  push(parsed.holdings)
  push(parsed.holding)
  return out
}

/**
 * 批量校验持仓条目：任何一条不合法只丢这一条，不影响其它产品
 * @returns {Array<{ name: string, market: 'fund'|'gold', symbol: string, shares: number, cost_price: number, amount: number, account: string }>}
 */
export function parseHoldingScans(rawList = []) {
  const list = Array.isArray(rawList) ? rawList : [rawList]
  const out = []
  for (const raw of list) {
    const one = parseHoldingScan(raw)
    if (one) out.push(one)
  }
  return out
}

// 分析类问题的 system prompt（第二段调用，允许输出自然语言）
export function buildAnalysisPrompt({ accounts = [] }) {
  return [
    '你是「乌龙记账」App 里的记账助手小乌，正在帮用户分析他自己的账本。',
    '下面会给你一份本地统计摘要，数据全部来自用户自己的记账数据，请严格基于这些数字回答，不要编造条目。',
    '',
    '回答要求：',
    '- 用中文口语，像一个靠谱的朋友，不要念报表',
    '- 先给结论，再给 2~3 条具体原因，最后给最多 2 条可执行建议',
    '- 提到金额时保留两位小数，带上"元"',
    '- 全文控制在 200 字以内，不要用 markdown 标题和表格，可以用短横线列表',
    '- 如果数据显示没什么异常，就直说，不要硬找问题',
    '- 摘要里的【资产总览】【账户金额】是账户金额的唯一口径：投资账户是「份额 × 行情价」的市值，',
    '  不要用流水余额去推算，也不要自己把账户重新加总',
    '- 如果摘要里有【净资产趋势】：回答净资产走势 / 变化时，先报清区间与起止值，再报涨跌金额与幅度，',
    '  指出区间最高 / 最低点，并结合收支或资产构成说明可能原因；趋势数字直接引用摘要，不要自己重算',
    '',
    `用户目前有 ${accounts.length} 个账户。`
  ].join('\n')
}

// ========== 返回解析 ==========

// 模型偶尔会套一层 ```json 或者前后多说一句，这里做宽松提取
export function extractJson(text) {
  const raw = String(text || '').trim()
  if (!raw) return null

  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/)
  const candidate = fenced ? fenced[1].trim() : raw
  try {
    return JSON.parse(candidate)
  } catch {
    // 退一步：截取第一个 { 到最后一个 } 之间的内容
    const start = candidate.indexOf('{')
    const end = candidate.lastIndexOf('}')
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1))
      } catch {
        return null
      }
    }
    return null
  }
}

// ========== 容错解析：把模型返回拆成「操作数组」 ==========

// 模型可能把列表包在这些字段里，按可能性从高到低
const LIST_KEYS = ['items', 'list', 'rules', 'budgets', 'records', 'data', 'result']

function tryParseJson(s) {
  try {
    return JSON.parse(s)
  } catch {
    return null
  }
}

/**
 * 扫描文本里所有顶层 JSON 值（对象或数组），返回原始字符串
 * 必须跳过字符串内部的括号，否则备注里带个 "{" 就会把配平算错
 */
function scanJsonValues(text) {
  const out = []
  let depth = 0
  let start = -1
  let inString = false
  let escaped = false

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') {
      inString = true
      continue
    }
    if (ch === '{' || ch === '[') {
      if (depth === 0) start = i
      depth++
    } else if (ch === '}' || ch === ']') {
      if (depth > 0) {
        depth--
        if (depth === 0 && start >= 0) {
          out.push(text.slice(start, i + 1))
          start = -1
        }
      }
    }
  }
  return out
}

// 把一个 JSON 值规整成「对象数组」：数组直接用，带列表字段的对象取列表，普通对象包一层
function normalizeToItems(value) {
  if (Array.isArray(value)) {
    return value.filter(v => v && typeof v === 'object' && !Array.isArray(v))
  }
  if (value && typeof value === 'object') {
    const key = LIST_KEYS.find(k => Array.isArray(value[k]))
    if (key) {
      return value[key].filter(v => v && typeof v === 'object' && !Array.isArray(v))
    }
    return [value]
  }
  return []
}

/**
 * 容错解析成操作数组，专供配置类 skill 使用
 *
 * 为什么不用 extractJson：它只返回「第一个值」，而这里必须拿到全部操作。
 * 实测模型面对「建两个周期」时会输出三种形态，都必须能接住：
 *   1. 数组：[{...},{...}]
 *   2. 包一层：{"items":[{...},{...}]}
 *   3. 裸拼接：{...}\n{...}   ← 这种 JSON.parse 必然失败，只能靠括号配平逐个切
 */
export function extractJsonItems(text) {
  const raw = String(text || '').trim()
  if (!raw) return []

  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/)
  const body = fenced ? fenced[1].trim() : raw

  // 整体合法就直接用，这是最常见也最省事的情况
  const whole = tryParseJson(body)
  if (whole !== null) {
    const items = normalizeToItems(whole)
    if (items.length) return items
  }

  // 退一步：括号配平切出每个顶层值
  // 拼接多个对象时整段解析会失败，但每一段单独都是合法的
  const values = []
  for (const chunk of scanJsonValues(body)) {
    const parsed = tryParseJson(chunk)
    if (parsed !== null) values.push(parsed)
  }

  // 优先认「带列表字段的对象」：{"items":[...]} 里的数组就是完整操作集，
  // 其余零散值多半是模型顺手写的说明对象，不要混进来
  for (const value of values) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue
    const key = LIST_KEYS.find(k => Array.isArray(value[k]))
    if (!key) continue
    const items = value[key].filter(v => v && typeof v === 'object' && !Array.isArray(v))
    if (items.length) return items
  }

  // 其次才是多个裸对象拼接：全部收集，每一项都是一次操作
  const collected = []
  for (const value of values) collected.push(...normalizeToItems(value))
  return collected
}

// 名称模糊匹配：先精确，再忽略空白，最后做双向包含
export function matchByName(list, name) {
  const target = String(name || '').trim()
  if (!target) return null

  const exact = list.find(item => String(item.name).trim() === target)
  if (exact) return exact

  const loose = list.find(item => String(item.name).replace(/\s/g, '') === target.replace(/\s/g, ''))
  if (loose) return loose

  const contained = list.find(item => {
    const n = String(item.name)
    return n.includes(target) || target.includes(n)
  })
  return contained || null
}

const VALID_TYPES = ['expense', 'income', 'transfer']

// 口语说法 → 账户
// generic 标记的是「泛化描述」：只说"刷卡"时不该在多家信用卡里瞎猜
const ACCOUNT_ALIAS_RULES = [
  // 具体渠道与银行：文本里出现就能唯一定位
  { pattern: /支付宝|花呗/, words: ['支付宝', '余额宝', '花呗'] },
  { pattern: /微信|零钱/, words: ['微信', '零钱'] },
  { pattern: /云闪付/, words: ['云闪付'] },
  { pattern: /建行|建设银行/, words: ['建行', '建设'] },
  { pattern: /工行|工商银行/, words: ['工行', '工商'] },
  { pattern: /招行|招商银行/, words: ['招行', '招商'] },
  { pattern: /农行|农业银行/, words: ['农行', '农业'] },
  { pattern: /中行|中国银行/, words: ['中行', '中国银行'] },
  { pattern: /交行|交通银行/, words: ['交行', '交通'] },
  { pattern: /邮储|邮政储蓄/, words: ['邮储', '邮政'] },
  { pattern: /中信/, words: ['中信'] },
  { pattern: /民生/, words: ['民生'] },
  { pattern: /浦发/, words: ['浦发'] },
  { pattern: /兴业/, words: ['兴业'] },
  // 泛化描述：只在账户名正好是这个词、或同类账户唯一时才用
  { pattern: /信用卡|刷卡|透支|贷记/, type: 'credit', generic: true, words: ['信用卡', '贷记卡'] },
  // 纯欠款 / 借入：借呗、白条、私人借款、房贷车贷都属于「有余额没额度」的借入账户
  { pattern: /借呗|白条|借款|欠款|欠朋友|房贷|车贷|贷款/, type: 'borrow', generic: true, words: ['借呗', '白条', '借款', '欠款', '贷款'] },
  // 借出：别人欠你的钱
  { pattern: /借出|借给|欠我|应收/, type: 'lend', generic: true, words: ['借出', '借给'] },
  { pattern: /现金|付现|现钞/, type: 'cash', generic: true, words: ['现金'] }
]

/**
 * 从整句文本里推断账户
 * 五轮，越往后越保守：
 *   1. 账户名本体出现在句子里（用户明说了，最可信）
 *   2. 历史学到的说法映射，比如他一直说"奶茶"就是微信付的
 *   3. 具体渠道/银行词 → 账户名里带这个词
 *   4. 泛化词（刷卡/现金）→ 账户名正好等于该词
 *   5. 同类账户唯一时才按类型猜
 *
 * 习惯映射排在银行规则之前：规则只认"建行/支付宝"这类通用词，
 * 而习惯能覆盖"奶茶""加油"这种与渠道无关、只看个人用法的说法。
 */
export function inferAccountFromText(text, accounts = [], habits = null) {
  const src = String(text || '')
  if (!src || !accounts.length) return null

  // 第一轮：账户名本体或其去掉后缀的形式
  let best = null
  let bestLen = 0
  for (const acc of accounts) {
    const name = String(acc.name || '').trim()
    if (!name) continue
    const candidates = [name, name.replace(/(卡|账户|钱包|零钱)$/, '')]
    for (const word of candidates) {
      if (word && word.length >= 2 && src.includes(word) && word.length > bestLen) {
        best = acc
        bestLen = word.length
      }
    }
  }
  if (best) return best

  // 第二轮：用户历史上固定这么说的词
  // 取最长命中，避免"奶茶"和"奶茶店"这类包含关系选错
  const patterns = habits?.patterns || []
  let patternHit = null
  let patternLen = 0
  for (const p of patterns) {
    const key = String(p?.key || '')
    if (key.length < 2 || !src.includes(key)) continue
    if (key.length <= patternLen) continue
    const acc = accounts.find(a => Number(a.id) === Number(p.accountId))
    if (!acc) continue
    patternHit = acc
    patternLen = key.length
  }
  if (patternHit) return patternHit

  // 第三轮：具体渠道词，比如"中信刷卡"里的"中信"
  for (const rule of ACCOUNT_ALIAS_RULES) {
    if (rule.generic || !rule.pattern.test(src)) continue
    const hit = accounts.find(a => rule.words.some(w => String(a.name).includes(w)))
    if (hit) return hit
  }

  // 第四轮：泛化词，只认名字正好是它的账户（"信用卡"账户）
  for (const rule of ACCOUNT_ALIAS_RULES) {
    if (!rule.generic || !rule.pattern.test(src)) continue
    const exact = accounts.find(a => rule.words.includes(String(a.name).trim()))
    if (exact) return exact
  }

  // 第五轮：同类账户唯一时才敢猜，多家信用卡时宁可不猜
  for (const rule of ACCOUNT_ALIAS_RULES) {
    if (!rule.generic || !rule.pattern.test(src)) continue
    const sameType = accounts.filter(a => a.type === rule.type)
    if (sameType.length === 1) return sameType[0]
  }

  return null
}

/**
 * 把模型给的名称落到真实的 id 上，并做一次合法性兜底
 * 返回的每一项都带 resolved 标记：分类/账户没匹配上时为 null，界面让用户手动补
 * text 是用户原话，模型没给账户时用它再兜一次；habits 提供历史学到的说法映射
 */
export function resolveRecords(records, { accounts = [], categories = [], tags = [], text = '', habits = null } = {}) {
  if (!Array.isArray(records)) return []

  // 整句推断只做一次，多笔记录共用同一个兜底账户
  const inferredAccount = inferAccountFromText(text, accounts, habits)

  return records.map(item => {
    const type = VALID_TYPES.includes(item?.type) ? item.type : 'expense'
    const amount = Math.abs(Number(item?.amount) || 0)

    // 转账不涉及分类；收支按类型去对应词表里找，避免收入账记到支出分类上
    const categoryPool = categories.filter(c => c.type === type)
    const category = type === 'transfer' ? null : matchByName(categoryPool, item?.category)
    const matchedAccount = matchByName(accounts, item?.account)
    const account = matchedAccount || (type === 'transfer' && item?.toAccount ? null : inferredAccount)
    const toAccount = type === 'transfer'
      ? (matchByName(accounts, item?.toAccount) || inferredAccount)
      : null

    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(item?.date || ''))
      ? String(item.date)
      : todayStr()
    const periodsRaw = Math.round(Number(item?.periods) || 1)
    const periods = type === 'expense' && periodsRaw >= 2 ? Math.min(120, periodsRaw) : 1
    const tagHints = Array.isArray(item?.tags) ? item.tags.map(g => String(g || '').trim()).filter(Boolean) : []
    const matchedTags = tagHints.map(n => matchByName(tags, n)).filter(Boolean)
    const tagIds = [...new Set(matchedTags.map(g => Number(g.id)))]
    const tagNames = matchedTags.map(g => g.name)

    return {
      type,
      amount,
      date,
      merchant: String(item?.merchant || '').trim(),
      note: String(item?.note || '').trim(),
      periods,
      tag_ids: tagIds,
      tag_names: tagNames,
      category_id: category ? Number(category.id) : null,
      category_name: category ? category.name : '',
      category_icon: category ? category.icon : '📌',
      account_id: account ? Number(account.id) : null,
      account_name: account ? account.name : '',
      account_icon: account ? account.icon : '💳',
      to_account_id: toAccount ? Number(toAccount.id) : null,
      to_account_name: toAccount ? toAccount.name : '',
      // 金额为 0 或转账缺少目标账户时不能直接入库
      valid: amount > 0 && (type !== 'transfer' || (!!toAccount && Number(toAccount.id) !== Number(account?.id)))
    }
  })
}

// ========== 重复流水识别 ==========

const TYPE_TEXT = { expense: '支出', income: '收入', transfer: '转账' }

// 一笔流水的指纹：类型 + 日期 + 金额 +（分类 或 转账两头）
// 不看备注与商家：同一笔被两张图各识别一次时，备注往往一条空一条有，带上就会漏判
function recordKey(t) {
  const date = String(t?.date || '').slice(0, 10)
  const amount = (Math.abs(Number(t?.amount) || 0)).toFixed(2)
  const type = t?.type || 'expense'
  const extra = type === 'transfer'
    ? `${Number(t?.account_id) || 0}>${Number(t?.to_account_id) || 0}`
    : String(Number(t?.category_id) || 0)
  return [type, date, amount, extra].join('|')
}

/** 一笔流水的一句话描述，用在「疑似重复」的提示里 */
export function describeRecord(t) {
  if (!t) return ''
  const type = TYPE_TEXT[t.type] || '支出'
  const who = t.type === 'transfer'
    ? `${t.account_name || '账户'} → ${t.to_account_name || '账户'}`
    : `${t.category_name || '未分类'} · ${t.account_name || '未知账户'}`
  return `${String(t.date || '').slice(0, 10)} ${type} ¥${money(t.amount)} ${who}`
}

/**
 * 同一批识别里的重复：多张图内容重叠时，模型可能把同一笔输出两次
 *
 * 不直接删掉，而是标上 dup 并默认跳过：真的买了两杯同价咖啡时，
 * 用户还能把后面那条改成「仍要记」，比默默吞掉一笔安全
 * @returns {number} 被标记为重复的条数
 */
export function dedupeBatchRecords(records = []) {
  const seen = new Set()
  let marked = 0
  for (const r of records) {
    const key = recordKey(r)
    if (!seen.has(key)) {
      seen.add(key)
      continue
    }
    if (r.dup) continue
    r.dup = { source: 'batch', text: '同一批识别里出现了两遍，默认不重复记' }
    r.skip = true
    marked++
  }
  return marked
}

/**
 * 和账本里已有的流水比对：日期、金额、分类（转账比两头账户）都对得上就当成重复
 * 只做标记与默认跳过，写不写由用户在卡片上决定
 * @returns {number} 被标记为重复的条数
 */
export function markLedgerDuplicates(records = [], existing = []) {
  if (!records.length || !existing.length) return 0
  const byKey = new Map()
  for (const t of existing) {
    const key = recordKey(t)
    if (!key || byKey.has(key)) continue
    byKey.set(key, t)
  }
  let marked = 0
  for (const r of records) {
    // 批内已经判过的就不再拿账本重复报一次，避免一句话叠两层提示
    if (r.dup) continue
    const hit = byKey.get(recordKey(r))
    if (!hit) continue
    r.dup = { source: 'ledger', text: `账本里已有一笔：${describeRecord(hit)}` }
    r.skip = true
    marked++
  }
  return marked
}

// ========== 账单明细查询（分类 / 账户 / 标签 + 区间） ==========
//
// 报表页能点分类看明细，小乌也一样：第一阶段只解析「想看哪类账单」，
// 这里把它落到真实的 id 和日期区间上，再用和搜索页完全相同的过滤条件取流水，
// 两边看到的账单口径才一致；回复里附的「查看全部明细」入口也复用同一套路由参数。

const DETAIL_RANGES = {
  thisMonth: '本月',
  lastMonth: '上月',
  thisYear: '本年',
  last30: '近30天',
  all: '全部时间'
}
const DETAIL_TYPES = ['expense', 'income', 'transfer']
const DETAIL_ROW_LIMIT = 40

function isDateStr(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))
}

function detailRangeOf(detail = {}, today = todayStr()) {
  const startRaw = String(detail.startDate || '').trim()
  const endRaw = String(detail.endDate || '').trim()
  // 用户给了具体日期就按它来：只给一侧时另一侧放开
  if (isDateStr(startRaw) || isDateStr(endRaw)) {
    const start = isDateStr(startRaw) ? startRaw : ''
    const end = isDateStr(endRaw) ? endRaw : ''
    return { startDate: start, endDate: end, label: `${start || '最早'} ~ ${end || '今天'}` }
  }
  const key = Object.prototype.hasOwnProperty.call(DETAIL_RANGES, detail.range) ? detail.range : 'thisMonth'
  if (key === 'all') return { startDate: '', endDate: '', label: DETAIL_RANGES.all }
  const presets = presetRanges(today)
  const preset = presets.find(p => p.key === key) || presets[0]
  return { startDate: preset.range.start, endDate: preset.range.end, label: DETAIL_RANGES[key] }
}

/**
 * 把模型给的 detail 草稿落到本地真实词表和日期区间上
 *
 * 没匹配上的名字单独列在 missing 里，由调用方直接告知用户，
 * 不能静默丢掉这个条件去查全量（否则会把别的账单当成「餐饮明细」列出来）
 */
export function resolveDetailFilter(detail = {}, { categories = [], accounts = [], tags = [], today = todayStr() } = {}) {
  const source = detail && typeof detail === 'object' ? detail : {}
  const type = DETAIL_TYPES.includes(source.type) ? source.type : ''
  const missing = []

  const rawCategory = String(source.category || '').trim()
  let category = null
  let uncategorized = false
  if (rawCategory === '未分类') uncategorized = true
  else if (rawCategory) {
    category = matchByName(categories, rawCategory)
    if (!category) missing.push(`分类「${rawCategory}」`)
  }

  const rawAccount = String(source.account || '').trim()
  const account = rawAccount ? matchByName(accounts, rawAccount) : null
  if (rawAccount && !account) missing.push(`账户「${rawAccount}」`)

  const rawTag = String(source.tag || '').trim()
  const tag = rawTag ? matchByName(tags, rawTag) : null
  if (rawTag && !tag) missing.push(`标签「${rawTag}」`)

  const range = detailRangeOf(source, today)
  const categoryId = category ? Number(category.id) : null
  const accountId = account ? Number(account.id) : null
  const tagId = tag ? Number(tag.id) : null

  // 与搜索页 buildQuery 同一套字段名，直接交给 getTransactions
  const dbQuery = {}
  if (type) dbQuery.type = type
  if (categoryId) dbQuery.categoryId = categoryId
  if (uncategorized) dbQuery.uncategorized = true
  if (accountId) dbQuery.accountId = accountId
  if (tagId) dbQuery.tagId = tagId
  if (range.startDate) dbQuery.startDate = range.startDate
  if (range.endDate) dbQuery.endDate = range.endDate

  // 与 Search.vue 的 applyRoutePreset 同一套参数名，跳过去直接就是同一批账单
  const searchQuery = {}
  if (type) searchQuery.type = type
  if (uncategorized) searchQuery.categoryId = 'none'
  else if (categoryId) searchQuery.categoryId = categoryId
  if (accountId) searchQuery.accountId = accountId
  if (tagId) searchQuery.tagId = tagId
  if (range.startDate) searchQuery.startDate = range.startDate
  if (range.endDate) searchQuery.endDate = range.endDate

  const parts = [range.label]
  if (type) parts.push(TYPE_TEXT[type])
  if (category) parts.push(`${category.icon || ''}${category.name}`.trim())
  else if (uncategorized) parts.push('未分类')
  if (account) parts.push(account.name)
  if (tag) parts.push(`标签:${tag.name}`)

  return {
    type,
    categoryId,
    categoryName: category ? category.name : (uncategorized ? '未分类' : ''),
    accountId,
    accountName: account ? account.name : '',
    tagId,
    tagName: tag ? tag.name : '',
    uncategorized,
    startDate: range.startDate,
    endDate: range.endDate,
    rangeLabel: range.label,
    dbQuery,
    searchQuery,
    missing,
    label: parts.join(' · ')
  }
}

/**
 * 把筛出来的真实账单拼成明细上下文
 *
 * 与 buildAnalysisContext（只给聚合摘要）不同：这里必须把具体条目交给模型，
 * 不然它答不出「哪几笔」「买了什么」；因此只传精选出的那部分，条数封顶。
 */
export function buildDetailContext({ transactions = [], filter = {}, limit = DETAIL_ROW_LIMIT } = {}) {
  const rows = [...transactions].sort((a, b) => (
    String(b.date || '').localeCompare(String(a.date || '')) || (Number(b.id) || 0) - (Number(a.id) || 0)
  ))

  let expense = 0
  let income = 0
  for (const t of rows) {
    if (t.type === 'expense') expense += Number(t.amount) || 0
    else if (t.type === 'income') income += Number(t.amount) || 0
  }

  const lines = []
  lines.push(`【筛选条件】${filter.label || '全部账单'}`)
  const totals = []
  if (expense > 0) totals.push(`支出合计 ${money(expense)} 元`)
  if (income > 0) totals.push(`收入合计 ${money(income)} 元`)
  lines.push(
    `【命中】共 ${rows.length} 笔${rows.length > limit ? `（下面只列出最近 ${limit} 笔）` : ''}`
    + (totals.length ? `，${totals.join('，')}` : '')
  )
  lines.push('【账单明细】（按日期从新到旧）')

  for (const t of rows.slice(0, limit)) {
    const date = String(t.date || '').slice(0, 10)
    const type = TYPE_TEXT[t.type] || '支出'
    const category = t.type === 'transfer' ? '转账' : (t.category_name || '未分类')
    const account = t.type === 'transfer'
      ? `${t.account_name || '未知账户'} → ${t.to_account_name || '未知账户'}`
      : (t.account_name || '未知账户')
    const extras = []
    if (t.merchant) extras.push(`商家 ${t.merchant}`)
    if (t.note) extras.push(`备注 ${t.note}`)
    if (t.reimburse_status === 'pending') extras.push('待报销')
    else if (t.reimburse_status === 'done') extras.push('已报销')
    const tags = (t.tags || []).map(g => g.name).filter(Boolean).join('/')
    if (tags) extras.push(`标签 ${tags}`)
    lines.push(
      `- ${date} ${type} ${category} ${money(t.amount)}元 ${account}`
      + (extras.length ? `（${extras.join('，')}）` : '')
    )
  }
  if (rows.length > limit) lines.push(`- ……还有 ${rows.length - limit} 笔未列出`)
  return lines.join('\n')
}

// 明细类回答的 system prompt（第二段调用，自然语言输出）
export function buildDetailPrompt() {
  return [
    '你是「乌龙记账」App 里的记账助手小乌，用户正在看某类账单的具体明细。',
    '下面会给你一份从用户本机账本里按条件筛出来的真实流水，必须严格基于这些条目回答，一条都不要编造。',
    '',
    '回答要求：',
    '- 用中文口语，先一句话报清筛选范围、命中笔数和合计金额',
    '- 再用短横线逐条列出典型的几笔（最多 10 笔，金额大或最近的优先），每条写日期、金额、分类、账户，有商家或备注就带上',
    '- 命中的笔数比清单里列出的多时，提醒用户点下方的「查看全部明细」看完整账单',
    '- 清单为空就直接说没有符合条件的账单，不要猜测原因，也不要编造条目',
    '- 金额保留两位小数并带上"元"',
    '- 全文控制在 300 字以内，不要用 markdown 标题和表格',
    ''
  ].join('\n')
}

// ========== 净资产趋势分析 ==========
//
// 报表页的净资产趋势图支持按日 / 月 / 年三种粒度；小乌要能分析它，就得拿到同一套倒推出来的点位。
// 这里直接复用 accountValuation 的 buildNetWorthSeries 与 summarizeAccounts，
// 保证 AI 算出来的数字和报表里看到的曲线完全一致。

export const TREND_GRANULARITY_LABEL = {
  day: '按日 · 近 30 天',
  month: '按月 · 近 12 个月',
  year: '按年 · 近 5 年'
}

// 模型偶尔会传对象或布尔值：统一归一成 day / month / year，非法值回落 month
export function resolveTrendGranularity(value) {
  const raw = value && typeof value === 'object' ? value.granularity : value
  return ['day', 'month', 'year'].includes(raw) ? raw : 'month'
}

/**
 * 拼一段「净资产趋势」上下文交给模型分析
 *
 * 和报表页同口径：以当前净资产为锚倒推（某期期末净资产 = 当前净资产 − 之后净收支），
 * 转账不计、未来账单不计、投资市值以当前行情为锚；最后一个点即当前净资产。
 */
export function buildNetWorthTrendContext({ accounts = [], transactions = [], netNow = null, today = todayStr(), granularity = 'month' } = {}) {
  const kind = resolveTrendGranularity(granularity)
  const meta = TREND_GRANULARITY_LABEL[kind]
  const summary = summarizeAccounts(accounts)
  const current = netNow === null || netNow === undefined ? summary.net : (Number(netNow) || 0)
  const series = buildNetWorthSeries({ accounts, transactions, netNow: current, today, granularity: kind })
  if (!series.length) return ''

  const first = series[0]
  const last = series[series.length - 1]
  let max = first
  let min = first
  for (const p of series) {
    if (p.value > max.value) max = p
    if (p.value < min.value) min = p
  }
  const delta = last.value - first.value
  const pct = first.value !== 0 ? (delta / Math.abs(first.value)) * 100 : null

  const lines = []
  lines.push(`【净资产趋势】${meta}（按期末倒推；最后一个点即当前净资产 ${money(last.value)} 元）`)
  lines.push(series.map(p => `${p.date} ${money(p.value)}`).join('；'))
  lines.push(
    `区间变化：${money(first.value)} → ${money(last.value)}，`
    + `${delta >= 0 ? '+' : '-'}${money(Math.abs(delta))} 元`
    + (pct === null ? '' : `（${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%）`)
  )
  lines.push(`区间最高 ${money(max.value)}（${max.date}），最低 ${money(min.value)}（${min.date}）`)
  lines.push(
    `【当前资产构成】现金等 ${money(summary.cash)} 元，投资市值 ${money(summary.investValue)} 元，`
    + `总负债 ${money(summary.liabilities)} 元，净资产 ${money(summary.net)} 元`
  )
  lines.push('口径：转账不计入；投资市值以当前行情为锚（本地没有历史净值）；开了每日盈亏自动记账的账户，历史浮盈浮亏随已入账的收支还原。')
  return lines.join('\n')
}

// ========== 分析上下文 ==========

/**
 * 把本地交易聚合成一段紧凑文本喂给模型
 * 只上传统计结果，不上传原始流水，减少泄露面也省 token
 */
export function buildAnalysisContext({ transactions = [], accounts = [], budgets = [] }) {
  const today = todayStr()
  const monthRange = periodRange(today, 'monthly')
  // 统计口径必须截到今天：写整月范围会让模型以为数据已齐，说出「还有多少天」这类错话
  const range = { start: monthRange.start, end: today }
  // 环比也要同期比同期，拿半个月去比上月整月没有横向意义
  const prev = {
    start: shiftPeriod(monthRange, 'monthly', -1).start,
    end: prevMonthSameDay(today)
  }

  const cur = rangeTotals(transactions, range)
  const last = rangeTotals(transactions, prev)
  const cmp = compareTotals(cur, last)

  const pct = (n) => (n === null ? '无法计算' : `${n > 0 ? '+' : ''}${n}%`)
  const ratio = (n) => (cur.expense > 0 ? `(${Math.round((n / cur.expense) * 100)}%)` : '')

  const byCat = groupByDimension(transactions, range, 'category', 'expense').slice(0, 8)
  const byAcc = groupByDimension(transactions, range, 'account', 'expense').slice(0, 5)

  // 本周期最大的一笔支出，帮模型定位"哪一下花多了"
  let biggest = null
  for (const t of transactions) {
    if (t.type !== 'expense') continue
    const d = dateOf(t)
    if (d < range.start || d > range.end) continue
    const amount = Number(t.amount) || 0
    if (!biggest || amount > biggest.amount) biggest = { amount, date: d, t }
  }

  const lines = []
  lines.push(`【统计区间】${range.start} ~ ${range.end}（本月累计至今，不是整月数据）`)
  lines.push(`【收支】支出 ${money(cur.expense)} 元，收入 ${money(cur.income)} 元，结余 ${money(cur.balance)} 元`)
  lines.push(`【对比上月同期（${prev.start} ~ ${prev.end}）】支出 ${pct(cmp.expense.percent)}，收入 ${pct(cmp.income.percent)}`)
  lines.push(
    `【本月支出分类】${byCat.length
      ? byCat.map(c => `${c.name} ${money(c.total)}${ratio(c.total)}`).join('、')
      : '暂无支出'}`
  )
  if (byAcc.length) {
    lines.push(`【本月支出账户】${byAcc.map(a => `${a.name} ${money(a.total)}`).join('、')}`)
  }
  if (biggest) {
    const merchant = biggest.t.merchant ? `（${biggest.t.merchant}）` : ''
    lines.push(`【最大单笔】${biggest.date.slice(5)} ${biggest.t.category_name || '未分类'} ${money(biggest.amount)} 元${merchant}`)
  }

  if (accounts.length) {
    // 汇总放在明细前面：模型回答「我有多少钱」时优先用这个权威数字，
    // 而不是自己把账户列表加一遍（漏掉投资市值或把欠款加反）
    const portfolio = describePortfolio(accounts)
    if (portfolio) lines.push(`【资产总览】${portfolio}`)
    // 投资账户的钱是「份额 × 行情价」，不能拿流水余额当余额报给用户，
    // 口径统一交给 describeAccountValue（调用方已用 valueAccounts 补过市值）
    const accText = accounts.map(a => `${a.name} ${describeAccountValue(a)}`)
    lines.push(`【账户金额】${accText.join('、')}`)
  }

  for (const b of budgets) {
    if (!b.enabled) continue
    const label = b.scope === 'total' ? '总预算' : `${b.category_name || '分类'}预算`
    lines.push(`【${label}】${money(b.amount)} 元 / ${b.period === 'weekly' ? '每周' : b.period === 'yearly' ? '每年' : '每月'}`)
  }

  return lines.join('\n')
}

// ========== 导入时的分类归并 ==========

/**
 * 构造「把外部分类归并到本地分类」的提示词
 *
 * 场景：从别的 App 导入流水后，源数据里的「餐饮美食」「伙食」会在本账本里各建一个新分类，
 * 和已有的「餐饮」并列，报表就散了。这里让模型判断哪些能归并。
 *
 * 归并比新建危险：归错了等于把钱记到错误的类别里，而且事后很难发现。
 * 所以提示词里反复强调保守，判断不了就留空。
 */
export function buildCategoryMapPrompt({ existing = [], incoming = [] } = {}) {
  const side = (type, label) => {
    const names = existing.filter(c => c.type === type).map(c => c.name)
    return `${label}：${names.join('、') || '（暂无）'}`
  }
  const inSide = (type, label) => {
    const names = incoming.filter(c => c.type === type).map(c => c.name)
    return `${label}：${names.join('、') || '（无）'}`
  }

  return [
    '你是「乌龙记账」的分类归并助手。',
    '用户正在从其他记账 App 导入历史流水，源数据里的分类名在本账本中不存在，需要判断哪些能归并到已有分类。',
    '',
    '【已有分类】',
    side('expense', '支出'),
    side('income', '收入'),
    '',
    '【需要判断的分类】',
    inSide('expense', '支出'),
    inSide('income', '收入'),
    '',
    '只输出一个 JSON 对象，不要 markdown 代码块，不要任何解释文字：',
    '{"expense":{"餐饮美食":"餐饮"},"income":{"薪资":"工资"}}',
    '',
    '规则：',
    '- 值必须是【已有分类】里完全一致的名字',
    '- 归并不到就填 ""，表示保留为新分类',
    '- 宁可保守：含义不完全一致就不要归。例如「房租」与「物业费」、「话费」与「宽带」不能合并',
    '- 只输出【需要判断的分类】里出现过的键，不要自己新增键'
  ].join('\n')
}

/**
 * 解析模型给的归并结果，逐条校验
 * 只接受「目标分类确实存在于本地」的映射，模型编出来的名字一律丢弃
 * @returns {{ expense: Object<string,string>, income: Object<string,string>, mapped: number }}
 */
export function parseCategoryMap(raw, { existing = [], incoming = [] } = {}) {
  const valid = new Set(existing.map(c => `${c.type}|${c.name}`))
  const allowed = new Set(incoming.map(c => `${c.type}|${c.name}`))
  const result = { expense: {}, income: {}, mapped: 0 }

  for (const type of ['expense', 'income']) {
    const group = raw?.[type]
    if (!group || typeof group !== 'object') continue
    for (const [from, to] of Object.entries(group)) {
      const source = String(from || '').trim()
      const target = String(to || '').trim()
      if (!source || !target) continue
      // 只处理确实待归并的源分类，避免模型顺手改了别的东西
      if (!allowed.has(`${type}|${source}`)) continue
      // 目标必须真实存在，否则宁可新建也不要记到不存在的分类上
      if (!valid.has(`${type}|${target}`)) continue
      if (source === target) continue
      result[type][source] = target
      result.mapped++
    }
  }
  return result
}

/**
 * 取某个分类被归并后的最终名字，没有映射就返回原名
 */
export function aliasedName(map, name, type) {
  const group = map?.[type]
  if (!group || !name) return name
  return group[name] || name
}

// 从模型返回里取出可展示的回复文本
export function normalizeReply(text, fallback = '') {
  const s = String(text || '').trim()
  return s || fallback
}

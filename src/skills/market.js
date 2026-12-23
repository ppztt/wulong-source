// 行情基金自选 skill：按 6 位基金代码添加 / 移除自选
//
// 自选列表存在 localStorage（bk_fund_watchlist），与行情页共用 getWatchlist / saveWatchlist。
// 添加时先查一次净值接口确认代码有效，查不到就报错，不把无效代码塞进自选。

import { getWatchlist, saveWatchlist, fetchFundQuote } from '../api/market'
import { marketDraft, marketValidate, marketFields } from './drafts'
import { buildMarketPrompt } from './prompts'

export const marketSkill = {
  id: 'market',
  label: '行情自选',
  routerHint: '添加或移除基金自选，例如「把 161725 加到基金自选」「把 161725 从自选里删掉」',

  async loadContext() {
    return { watchlist: getWatchlist() }
  },

  buildPrompt: buildMarketPrompt,
  toDraft: marketDraft,
  validate: marketValidate,
  fields: marketFields,

  async apply(draft) {
    const list = getWatchlist()
    if (draft.mode === 'remove') {
      saveWatchlist(list.filter(item => String(item.code) !== String(draft.code)))
      return
    }
    const quote = await fetchFundQuote(draft.code)
    if (!quote || !quote.name) throw new Error('没查到这只基金，确认一下 6 位基金代码')
    if (list.some(item => String(item.code) === String(draft.code))) return
    saveWatchlist([{ code: draft.code, name: quote.name }, ...list])
  }
}

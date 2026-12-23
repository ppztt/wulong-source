// 账单管理 skill：修改 / 删除已有流水、改报销状态、删除分期整组
//
// 新建流水仍然走第一阶段的 record 记账链路；这里只处理「已经记下的账」。
// 卡片上只改草稿，真正落库时重新按 id 读库里的当前值再写，避免卡片放久了数据过期。

import {
  getTransactions, getCategories, getAccounts, getTags, getInstallments,
  getTransactionById, updateTransaction, deleteTransaction, deleteInstallment
} from '../db'
import { todayStr } from '../utils/finance'
import { transactionDraft, transactionValidate, transactionFields } from './drafts'
import { buildTransactionPrompt } from './prompts'

export const transactionSkill = {
  id: 'transaction',
  label: '账单',
  routerHint: '修改或删除已有账单、改报销状态、删除分期记录，例如「把昨天午饭那笔改成 35」「删掉 11 月 12 日那笔 30 块」「把上个月待报销的都标记已报销」「删掉手机分期」「把那笔的备注改成聚餐」',

  async loadContext() {
    const [recent, pending, categories, accounts, tags, installments] = await Promise.all([
      getTransactions({ limit: 80 }),
      getTransactions({ reimburseStatus: 'pending', limit: 200 }),
      getCategories(),
      getAccounts(),
      getTags(),
      getInstallments()
    ])
    // 待报销的一批可能早于最近 80 笔，合并后按日期倒序，模型才选得准
    const map = new Map()
    for (const t of [...recent, ...pending]) map.set(Number(t.id), t)
    const transactions = [...map.values()]
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || Number(b.id) - Number(a.id))
    return { transactions, categories, accounts, tags, installments, today: todayStr() }
  },

  buildPrompt: buildTransactionPrompt,
  toDraft: transactionDraft,
  validate: transactionValidate,
  fields: transactionFields,

  async apply(draft) {
    if (draft.mode === 'installment_delete') {
      await deleteInstallment(draft.installment_id)
      return
    }

    if (draft.mode === 'delete') {
      const tx = await getTransactionById(draft.transaction_id)
      if (!tx) throw new Error('这笔账单已经不存在了，刷新后重试')
      await deleteTransaction(tx.id)
      return
    }

    if (draft.mode === 'reimburse') {
      let changed = 0
      for (const id of (draft.target_ids || [])) {
        const tx = await getTransactionById(id)
        if (!tx || tx.type !== 'expense') continue
        await updateTransaction({
          id: tx.id,
          type: tx.type,
          amount: tx.amount,
          category_id: tx.category_id,
          account_id: tx.account_id,
          to_account_id: tx.to_account_id,
          merchant: tx.merchant || '',
          note: tx.note || '',
          reimburse_status: draft.reimburse_status,
          installment_id: tx.installment_id || null,
          date: tx.date,
          tag_ids: (tx.tags || []).map(g => Number(g.id))
        })
        changed++
      }
      if (!changed) throw new Error('这些账单已经不存在或不是支出，没有可修改的')
      return
    }

    // update：以库里当前记录为基准，只覆盖草稿里允许改的字段
    const tx = await getTransactionById(draft.transaction_id)
    if (!tx) throw new Error('这笔账单已经不存在了，刷新后重试')
    const type = draft.type
    await updateTransaction({
      id: tx.id,
      type,
      amount: Number(draft.amount) || 0,
      category_id: type === 'transfer' ? null : draft.category_id,
      account_id: draft.account_id,
      to_account_id: type === 'transfer' ? draft.to_account_id : null,
      merchant: draft.merchant || '',
      note: draft.note || '',
      reimburse_status: type === 'expense' ? draft.reimburse_status : 'none',
      installment_id: tx.installment_id || null,
      date: draft.date,
      tag_ids: Array.isArray(draft.tag_ids) ? draft.tag_ids : (tx.tags || []).map(g => Number(g.id))
    })
  }
}

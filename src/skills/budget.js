// 预算 skill：只在用户说的事情跟预算有关时才被加载

import { getBudgets, getCategories, saveBudget, deleteBudget } from '../db'
import { todayStr } from '../utils/finance'
import { budgetDraft, budgetValidate, budgetFields } from './drafts'
import { buildBudgetPrompt } from './prompts'

export const budgetSkill = {
  id: 'budget',
  label: '预算',
  // 给基础提示词的分派清单用，一句话说清什么时候该走这里
  routerHint: '设置、修改或删除预算额度（分类预算可同时覆盖多个分类），例如「这个月总预算3000」「餐饮预算800」「餐饮和交通预算1800」「删掉餐饮预算」「取消总预算」',

  async loadContext() {
    const [budgets, categories] = await Promise.all([getBudgets(), getCategories()])
    return { budgets, categories, today: todayStr() }
  },

  buildPrompt: buildBudgetPrompt,
  toDraft: budgetDraft,
  validate: budgetValidate,
  fields: budgetFields,

  async apply(draft) {
    if (draft.mode === 'delete') return deleteBudget(draft.existingId)
    let names = Array.isArray(draft.category_names) ? draft.category_names : []
    if (!draft.name && draft.scope === 'category') {
      const cats = await getCategories('expense')
      names = (draft.category_ids || [])
        .map(id => cats.find(c => Number(c.id) === Number(id))?.name)
        .filter(Boolean)
    }
    return saveBudget({
      id: draft.existingId || undefined,
      name: draft.name || (draft.scope === 'category'
        ? `${names.join('、') || '分类'}预算`
        : '总预算'),
      scope: draft.scope,
      category_ids: draft.category_ids || [],
      category_id: (draft.category_ids || [])[0] ?? null,
      amount: draft.amount,
      period: draft.period,
      carry_over: draft.carry_over,
      start_date: draft.start_date,
      enabled: draft.enabled ?? 1
    })
  }
}

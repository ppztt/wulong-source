// 分类 skill：只在用户要新建记账分类时才加载

import { getCategories, createCategory, updateCategory, deleteCategory } from '../db'
import { categoryDraft, categoryValidate, categoryFields } from './drafts'
import { buildCategoryPrompt } from './prompts'

export const categorySkill = {
  id: 'category',
  label: '分类',
  routerHint: '新建、改名、删除记账分类，例如「加个分类叫宠物」「把餐饮改名叫吃饭」「删掉交通分类」',

  async loadContext() {
    return { categories: await getCategories() }
  },

  buildPrompt: buildCategoryPrompt,
  toDraft: categoryDraft,
  validate: categoryValidate,
  fields: categoryFields,

  async apply(draft) {
    if (draft.mode === 'delete') return deleteCategory(draft.category_id)
    if (draft.mode === 'update') {
      return updateCategory({
        id: draft.category_id,
        name: draft.name,
        icon: draft.icon,
        type: draft.type,
        sort_order: draft.sort_order || 0
      })
    }
    return createCategory({
      name: draft.name,
      type: draft.type,
      icon: draft.icon
    })
  }
}

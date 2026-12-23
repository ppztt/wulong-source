// 标签 skill：只在用户要新建标签时才加载

import { getTags, createTag, updateTag, deleteTag } from '../db'
import { tagDraft, tagValidate, tagFields } from './drafts'
import { buildTagPrompt } from './prompts'

export const tagSkill = {
  id: 'tag',
  label: '标签',
  routerHint: '新建、改名、删除记账标签，例如「加个标签叫可报销」「把可报销改名叫报销中」「删掉旅行标签」',

  async loadContext() {
    return { tags: await getTags() }
  },

  buildPrompt: buildTagPrompt,
  toDraft: tagDraft,
  validate: tagValidate,
  fields: tagFields,

  async apply(draft) {
    if (draft.mode === 'delete') return deleteTag(draft.tag_id)
    if (draft.mode === 'update') {
      return updateTag({ id: draft.tag_id, name: draft.name, sort_order: draft.sort_order || 0 })
    }
    return createTag({ name: draft.name })
  }
}

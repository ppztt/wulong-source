// 自定义账户类型 skill：新建 / 修改 / 删除自定义类型
//
// 口径仍然只能是内置五种之一，这里只决定名称、图标与口径映射；
// 删除类型时账户回到内置分组，不删账户本身。

import { getAccountTypes, getAccounts, saveAccountType, deleteAccountType } from '../db'
import { accountTypeDraft, accountTypeValidate, accountTypeFields } from './drafts'
import { buildAccountTypePrompt } from './prompts'

export const accountTypeSkill = {
  id: 'accountType',
  label: '账户类型',
  routerHint: '新建、修改、删除自定义账户类型，例如「加个账户类型叫公积金」「把房贷类型改名叫车贷」「把公积金类型换成普通口径」「删掉公司报销这个类型」',

  async loadContext() {
    const [accountTypes, accounts] = await Promise.all([getAccountTypes(), getAccounts()])
    return { accountTypes, accounts }
  },

  buildPrompt: buildAccountTypePrompt,
  toDraft: accountTypeDraft,
  validate: accountTypeValidate,
  fields: accountTypeFields,

  async apply(draft) {
    if (draft.mode === 'delete') return deleteAccountType(draft.type_id)
    return saveAccountType({
      id: draft.mode === 'update' ? draft.type_id : undefined,
      name: draft.name,
      icon: draft.icon,
      kind: draft.type_kind
    })
  }
}

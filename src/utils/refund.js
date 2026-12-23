// 退款记录的展示口径：
// 退款在数据库里存成 type='expense' + 负数金额 + refund_of 指向原支出，
// 这样余额、报表、预算的加法聚合都会自动冲减；展示层统一用这里的判断，
// 避免把退款渲染成「-¥-100」或被当成普通支出染成红色。
export function isRefundTransaction(t) {
  if (!t || t.type !== 'expense') return false
  return Number(t.refund_of) > 0 || Number(t.amount) < 0
}

export function refundAmount(t) {
  if (!isRefundTransaction(t)) return 0
  return Math.abs(Number(t.amount) || 0)
}

export function transactionTitle(t, fallback = '退款') {
  if (isRefundTransaction(t)) {
    const name = t.category_name || fallback
    return name && name !== fallback ? `退款 · ${name}` : fallback
  }
  return t?.category_name || '未分类'
}

<template>
  <div class="categories-page">
    <div class="page-header">
      <span class="back-btn" @click="$router.back()">← 返回</span>
      <span>分类管理</span>
    </div>

    <!-- 类型切换 -->
    <div class="type-toggle">
      <div class="item" :class="{ 'active-expense': activeType === 'expense' }" @click="activeType = 'expense'">支出分类</div>
      <div class="item" :class="{ 'active-income': activeType === 'income' }" @click="activeType = 'income'">收入分类</div>
    </div>

    <!-- 分类列表 -->
    <div v-if="filteredCategories.length === 0" class="empty-state">
      <div class="emoji">📂</div>
      <div class="text">暂无分类，点击右下角添加</div>
    </div>

    <div v-if="filteredCategories.length" class="cat-card">
      <div v-for="cat in filteredCategories" :key="cat.id" class="list-item" @click="openEdit(cat)">
        <div class="icon" style="background: var(--primary-light);">{{ cat.icon }}</div>
        <div class="info">
          <div class="title">{{ cat.name }}</div>
        </div>
      </div>
    </div>

    <button class="fab" @click="openAdd">+</button>

    <!-- 添加/编辑弹窗 -->
    <div v-if="showModal" class="modal-overlay" @click.self="closeModal">
      <div class="modal-content">
        <div class="modal-title">{{ editingId ? '编辑分类' : '新建分类' }}</div>

        <div class="form-group">
          <label class="form-label">名称</label>
          <input class="form-input" v-model="form.name" placeholder="如：餐饮、交通" />
        </div>

        <div class="form-group">
          <label class="form-label">图标</label>
          <IconPicker v-model="form.icon" :groups="iconGroups" raw />
        </div>

        <div style="display: flex; gap: 12px; padding: 0 16px; margin-top: 16px;">
          <button v-if="editingId" class="btn btn-danger" style="flex:1;" @click="confirmDel = true">删除</button>
          <button class="btn btn-primary" style="flex:2;" @click="save">{{ editingId ? '保存' : '添加' }}</button>
        </div>
      </div>
    </div>

    <!-- 删除确认 -->
    <div v-if="confirmDel" class="confirm-dialog" @click.self="confirmDel = false">
      <div class="confirm-box">
        <div class="msg">删除分类后，相关交易记录将显示为"未分类"，挂在这个分类上的预算也会一并删除。确定继续吗？</div>
        <div class="actions">
          <button class="btn btn-outline" @click="confirmDel = false">取消</button>
          <button class="btn btn-danger" @click="doDelete">删除</button>
        </div>
      </div>
    </div>

    <div v-if="toastMsg" class="toast">{{ toastMsg }}</div>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted } from 'vue'
import { getCategories, createCategory, updateCategory, deleteCategory } from '../db'
import IconPicker from '../components/IconPicker.vue'

const categories = ref([])
const activeType = ref('expense')
const showModal = ref(false)
const editingId = ref(null)
const confirmDel = ref(false)
const toastMsg = ref('')

// 分类图标按场景分组，选的时候先想「这笔算什么」而不是在 30 个 emoji 里翻
const iconGroups = [
  {
    key: 'food',
    label: '餐饮',
    items: [
      { value: '🍜', label: '餐饮' },
      { value: '🍎', label: '水果' },
      { value: '☕', label: '咖啡' }
    ]
  },
  {
    key: 'daily',
    label: '出行购物',
    items: [
      { value: '🚗', label: '交通' },
      { value: '🛒', label: '购物' },
      { value: '👔', label: '服饰' },
      { value: '✈️', label: '旅行' },
      { value: '📦', label: '包裹' }
    ]
  },
  {
    key: 'home',
    label: '居家健康',
    items: [
      { value: '🏠', label: '住房' },
      { value: '📱', label: '通讯' },
      { value: '💡', label: '水电' },
      { value: '🐱', label: '宠物' },
      { value: '💊', label: '药品' },
      { value: '🏥', label: '医疗' }
    ]
  },
  {
    key: 'fun',
    label: '学习娱乐',
    items: [
      { value: '📚', label: '学习' },
      { value: '🎓', label: '教育' },
      { value: '🎮', label: '娱乐' },
      { value: '🎵', label: '音乐' },
      { value: '🎬', label: '电影' },
      { value: '🎉', label: '聚会' },
      { value: '🎁', label: '礼物' }
    ]
  },
  {
    key: 'money',
    label: '工作金融',
    items: [
      { value: '💼', label: '工作' },
      { value: '💰', label: '工资' },
      { value: '📈', label: '投资' },
      { value: '💎', label: '理财' },
      { value: '🏦', label: '银行' },
      { value: '🎯', label: '奖励' },
      { value: '💵', label: '现金' },
      { value: '🪙', label: '零钱' },
      { value: '🤝', label: '人情' },
      { value: '📌', label: '其他' }
    ]
  }
]

const form = reactive({ name: '', icon: '📌', type: 'expense' })

const filteredCategories = computed(() =>
  categories.value.filter(c => c.type === activeType.value)
)

function resetForm() {
  form.name = ''
  form.icon = '📌'
  form.type = activeType.value
  editingId.value = null
}

function openAdd() {
  resetForm()
  form.type = activeType.value
  showModal.value = true
}

function openEdit(cat) {
  editingId.value = cat.id
  form.name = cat.name
  form.icon = cat.icon
  form.type = cat.type
  showModal.value = true
}

function closeModal() {
  showModal.value = false
  resetForm()
}

function showToast(msg) {
  toastMsg.value = msg
  setTimeout(() => { toastMsg.value = '' }, 2000)
}

async function loadData() {
  categories.value = await getCategories()
}

async function save() {
  if (!form.name.trim()) {
    showToast('请输入分类名称')
    return
  }
  const wasEditing = !!editingId.value
  try {
    if (wasEditing) {
      await updateCategory({ ...form, id: editingId.value })
    } else {
      await createCategory(form)
    }
    closeModal()
    await loadData()
    showToast(wasEditing ? '修改成功' : '添加成功')
  } catch (e) {
    showToast('操作失败: ' + e.message)
  }
}

async function doDelete() {
  try {
    await deleteCategory(editingId.value)
    confirmDel.value = false
    closeModal()
    await loadData()
    showToast('已删除')
  } catch (e) {
    showToast('删除失败: ' + e.message)
  }
}

onMounted(async () => {
  await loadData()
  // 如果没有分类，预置一些默认分类
  if (categories.value.length === 0) {
    const defaults = [
      { name: '餐饮', icon: '🍜', type: 'expense' },
      { name: '交通', icon: '🚗', type: 'expense' },
      { name: '购物', icon: '🛒', type: 'expense' },
      { name: '住房', icon: '🏠', type: 'expense' },
      { name: '通讯', icon: '📱', type: 'expense' },
      { name: '娱乐', icon: '🎮', type: 'expense' },
      { name: '医疗', icon: '💊', type: 'expense' },
      { name: '教育', icon: '📚', type: 'expense' },
      { name: '工资', icon: '💰', type: 'income' },
      { name: '奖金', icon: '🎯', type: 'income' },
      { name: '理财', icon: '📈', type: 'income' },
      { name: '其他', icon: '💵', type: 'income' }
    ]
    for (const d of defaults) {
      await createCategory(d)
    }
    await loadData()
  }
})
</script>

<style scoped>
.categories-page {
  min-height: 100%;
  position: relative;
  padding-bottom: 96px;
}
.cat-card {
  margin: 4px 16px 16px;
  border-radius: var(--radius-lg);
  overflow: hidden;
  background: var(--card);
  border: 1px solid var(--border);
  box-shadow: 0 1px 2px rgba(16, 24, 40, 0.03);
}
/* 二级页统一模式：标题居中、返回固定在左侧 */
.page-header {
  display: flex;
  align-items: center;
  justify-content: center;
  position: relative;
}
.back-btn {
  position: absolute;
  left: 12px;
  top: 50%;
  transform: translateY(-50%);
  font-size: 14px;
  font-weight: 400;
  cursor: pointer;
  padding: 4px 8px;
}
</style>

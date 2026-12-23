<template>
  <div class="settings-page">
    <div class="page-header tab-header">设置</div>

    <!-- 外观 -->
    <div class="section">
      <div class="section-header">外观</div>
      <div class="theme-row">
        <div class="segmented">
          <div class="seg" :class="{ active: themeMode === 'system' }" @click="setTheme('system')">跟随系统</div>
          <div class="seg" :class="{ active: themeMode === 'light' }" @click="setTheme('light')">浅色</div>
          <div class="seg" :class="{ active: themeMode === 'dark' }" @click="setTheme('dark')">深色</div>
        </div>
      </div>
    </div>

    <!-- 帮助 -->
    <div class="section">
      <div class="section-header">帮助</div>

      <div class="setting-item" @click="$router.push('/guide')">
        <span class="setting-icon" v-html="icons.guide"></span>
        <div class="setting-info">
          <div class="setting-title">操作指南</div>
          <div class="setting-desc">账户余额怎么算、转账怎么记、收益怎么入账等说明</div>
        </div>
        <span class="arrow-icon">›</span>
      </div>
    </div>

    <!-- 数据管理 -->
    <div class="section">
      <div class="section-header">数据管理</div>

      <div class="setting-item" @click="doExport">
        <span class="setting-icon" v-html="icons.export"></span>
        <div class="setting-info">
          <div class="setting-title">导出账单</div>
          <div class="setting-desc">账户、流水、预算、周期、分期、标签、自选行情与工资配置一键导出，可用于备份或迁移到新手机</div>
        </div>
        <span class="arrow-icon">›</span>
      </div>

      <div class="setting-item" @click="$router.push('/import')">
        <span class="setting-icon" v-html="icons.import"></span>
        <div class="setting-info">
          <div class="setting-title">导入 / 恢复备份</div>
          <div class="setting-desc">CSV 从其他 App 导入流水（追加）；选乌龙记账自己的 JSON 备份则整体恢复（覆盖）</div>
        </div>
        <span class="arrow-icon">›</span>
      </div>
    </div>

    <!-- 扩展功能：小乌与搜索的入口在首页顶部，这里不再重复放 -->
    <div class="section">
      <div class="section-header">扩展功能</div>

      <div class="setting-item" @click="$router.push('/categories')">
        <span class="setting-icon" v-html="icons.categories"></span>
        <div class="setting-info">
          <div class="setting-title">分类管理</div>
          <div class="setting-desc">维护支出与收入分类及图标</div>
        </div>
        <span class="arrow-icon">›</span>
      </div>

      <div class="setting-item" @click="$router.push('/markets')">
        <span class="setting-icon" v-html="icons.markets"></span>
        <div class="setting-info">
          <div class="setting-title">行情</div>
          <div class="setting-desc">查看金价与基金净值、涨跌幅</div>
        </div>
        <span class="arrow-icon">›</span>
      </div>

      <div class="setting-item" @click="$router.push('/tags')">
        <span class="setting-icon" v-html="icons.tags"></span>
        <div class="setting-info">
          <div class="setting-title">标签管理</div>
          <div class="setting-desc">给账单打多个标签，与分类互相独立</div>
        </div>
        <span class="arrow-icon">›</span>
      </div>

      <div class="setting-item" @click="$router.push('/installments')">
        <span class="setting-icon" v-html="icons.installments"></span>
        <div class="setting-info">
          <div class="setting-title">分期记录</div>
          <div class="setting-desc">查看分期进度与已生成期数</div>
        </div>
        <span class="arrow-icon">›</span>
      </div>

      <div class="setting-item" @click="$router.push('/recurring')">
        <span class="setting-icon" v-html="icons.recurring"></span>
        <div class="setting-info">
          <div class="setting-title">周期记账</div>
          <div class="setting-desc">房租、工资、还款等固定账单自动生成</div>
        </div>
        <span class="arrow-icon">›</span>
      </div>

      <div class="setting-item" @click="$router.push('/salary')">
        <span class="setting-icon" v-html="icons.salary"></span>
        <div class="setting-info">
          <div class="setting-title">工资计算器</div>
          <div class="setting-desc">税前算到手（扣五险一金与个税），算完直接记一笔收入</div>
        </div>
        <span class="arrow-icon">›</span>
      </div>
    </div>

    <!-- 屏幕快捷记账（仅 Android 原生） -->
    <div v-if="isNative" class="section">
      <div class="section-header">屏幕快捷记账</div>

      <div class="setting-item" @click="enableCapture">
        <span class="setting-icon" v-html="icons.capture"></span>
        <div class="setting-info">
          <div class="setting-title">无障碍截屏服务</div>
          <div class="setting-desc">
            {{ capture.enabled
              ? '已开启。下拉通知栏点「屏幕记账」，当前页面会截图交给小乌识别成账单'
              : '未开启。点这里去系统设置里打开「乌龙记账」的无障碍服务' }}
          </div>
        </div>
        <span class="capture-state" :class="{ on: capture.enabled }">
          {{ capture.enabled ? '已开启' : '去开启' }}
        </span>
      </div>

      <div class="setting-item" @click="toggleAutoCapture">
        <span class="setting-icon" v-html="icons.autoCapture"></span>
        <div class="setting-info">
          <div class="setting-title">系统截屏自动识别</div>
          <div class="setting-desc">
            {{ auto.enabled
              ? '已开启。任意页面按系统截屏键（电源键 + 音量减）后自动弹出并识别当前页'
              : (auto.permission === 'denied'
                ? '相册权限被拒，去系统设置里允许后重试；开启后系统截屏会自动拉起识别'
                : '未开启。开启后系统截屏会自动拉起乌龙记账识别；需要相册读取权限') }}
          </div>
        </div>
        <span class="switch" :class="{ on: auto.enabled }"><span></span></span>
      </div>

      <div class="setting-item" :class="{ disabled: !auto.enabled }" @click="toggleDeleteAfterSave">
        <span class="setting-icon" v-html="icons.cleanCapture"></span>
        <div class="setting-info">
          <div class="setting-title">保存后删除原截图</div>
          <div class="setting-desc">
            自动识别的截图在成功记账后删除；Android 11 及以上会弹一次系统确认
          </div>
        </div>
        <span class="switch" :class="{ on: auto.deleteAfterSave }"><span></span></span>
      </div>

      <div class="setting-item" @click="goAppSettings">
        <span class="setting-icon" v-html="icons.appSettings"></span>
        <div class="setting-info">
          <div class="setting-title">系统后台与自启动设置</div>
          <div class="setting-desc">自动识别需要允许自启动、后台弹出界面并忽略电池优化，点这里去应用设置</div>
        </div>
        <span class="arrow-icon">›</span>
      </div>

      <!-- 长说明默认收起：设置页以开关为主，排障细节想看再展开 -->
      <div class="capture-help-toggle" @click="showCaptureHelp = !showCaptureHelp">
        <span>使用说明 · 三种触发方式</span>
        <span class="arrow-icon" :class="{ open: showCaptureHelp }">›</span>
      </div>
      <div v-if="showCaptureHelp" class="capture-help">
        <div class="capture-help-line">1. 下拉通知栏点「屏幕记账」磁贴（下拉两次 → 编辑 → 把「屏幕记账」拖进常用区）</div>
        <div class="capture-help-line">2. 开启「系统截屏自动识别」，按系统截屏键后自动识别当前页</div>
        <div class="capture-help-line">3. 系统截屏后点「分享」→ 选「乌龙记账」，直接进小乌识别</div>
        <div class="capture-help-note">
          需要 Android 11 及以上。自动识别要相册读取权限，小米、华为等系统还需允许自启动与后台弹出界面，否则可能被系统拦下。
          识别会消耗你自己配置的 AI 额度，没配 Key 时图片会留在输入区等点发送。
          部分银行页面禁止截屏，遇到时会提示「没截到图」。
        </div>
      </div>
    </div>

    <!-- 关于：数据规模并入这里一行小字，不再单独占一个区块 -->
    <div class="section">
      <div class="section-header">关于</div>
      <div class="about-info">
        <div class="app-name">🍵 乌龙记账</div>
        <div class="app-version">版本 {{ appVersion }}</div>
        <div class="app-desc">
          一款简洁的本地记账应用<br/>
          支持转账、信用卡、标签、报销、分期、周期记账、预算、报表、余额宝收益与 AI 助手<br/>
          数据完全存储在您的手机本地<br/>
          通过导出/导入功能实现数据迁移
        </div>
        <div class="about-stats">
          账户 {{ stats.accounts }} · 分类 {{ stats.categories }} · 记录 {{ stats.transactions }} ·
          标签 {{ stats.tags }} · 分期 {{ stats.installments }} · 周期 {{ stats.recurring }}
        </div>
      </div>
    </div>

    <!-- 导入 / 恢复统一在导入页处理，这里不再单独放覆盖式恢复入口 -->

    <div v-if="toastMsg" class="toast">{{ toastMsg }}</div>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted, onUnmounted } from 'vue'
import { Capacitor } from '@capacitor/core'
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'
import { getAccounts, getCategories, getTransactions, exportAllData, getTags, getInstallments, getRecurringRules } from '../db'
import {
  captureStatus, refreshCaptureStatus, openAccessibilitySettings,
  autoCaptureStatus, refreshAutoCaptureStatus, requestAutoCapturePermission,
  setAutoCaptureEnabled, setAutoDeleteAfterSave, openAppSettings
} from '../utils/screenCapture'
import { getThemeMode, setThemeMode } from '../utils/theme'

// 设置项图标：与底栏同风格的线性 SVG，stroke 跟随 currentColor
const svg = (paths) => `<svg viewBox="0 0 24 24" aria-hidden="true">${paths}</svg>`
const icons = {
  guide: svg('<path d="M12 6c-1.5-1.3-3.5-2-6-2v14c2.5 0 4.5.7 6 2 1.5-1.3 3.5-2 6-2V4c-2.5 0-4.5.7-6 2z"/><path d="M12 6v14"/>'),
  export: svg('<path d="M12 15V4"/><path d="m7.5 8.5 4.5-4.5 4.5 4.5"/><path d="M5 13v6h14v-6"/>'),
  import: svg('<path d="M12 4v11"/><path d="m7.5 10.5 4.5 4.5 4.5-4.5"/><path d="M5 19h14"/>'),
  categories: svg('<rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><rect x="13" y="13" width="7" height="7" rx="2"/>'),
  markets: svg('<path d="M4 17 10 11l4 4 6-7"/><path d="M15 8h5v5"/>'),
  tags: svg('<path d="M4 4h7l9 9-7 7-9-9z"/><circle cx="8.5" cy="8.5" r="1.4"/>'),
  installments: svg('<rect x="4" y="5" width="16" height="16" rx="3"/><path d="M4 10h16"/><path d="M8 3v4M16 3v4"/>'),
  recurring: svg('<path d="m17 2 4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>'),
  salary: svg('<rect x="5" y="3" width="14" height="18" rx="3"/><path d="M8.5 7h7"/><path d="M8.5 12h.01M12 12h.01M15.5 12h.01M8.5 16h.01M12 16h.01M15.5 16h.01"/>'),
  capture: svg('<path d="M4 8a1 1 0 0 1 1-1h2.5l1.8-2.5h5.4L16.5 7H19a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z"/><circle cx="12" cy="13" r="3.4"/>'),
  autoCapture: svg('<rect x="3.5" y="4.5" width="17" height="13" rx="2.5"/><path d="m7 13 2.6-3 2.2 2.4 2.4-3.2 2.8 3.8"/><path d="M9 20.5h6"/>'),
  cleanCapture: svg('<path d="M4.5 6.5h15"/><path d="M9 6.5V4.8a1.3 1.3 0 0 1 1.3-1.3h3.4A1.3 1.3 0 0 1 15 4.8v1.7"/><path d="M6.5 6.5 7.4 19a1.6 1.6 0 0 0 1.6 1.5h6a1.6 1.6 0 0 0 1.6-1.5l.9-12.5"/><path d="M10 10.5v6M14 10.5v6"/>'),
  appSettings: svg('<circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v2.4M12 18.8v2.4M4.5 7.5l2 1.2M17.5 15.3l2 1.2M4.5 16.5l2-1.2M17.5 8.7l2-1.2"/>')
}

// 外观：跟随系统 / 浅色 / 深色
const themeMode = ref(getThemeMode())
function setTheme(mode) {
  themeMode.value = mode
  setThemeMode(mode)
}

// 版本号由 vite 从 package.json 注入，和 Android 的 versionName 同源
const appVersion = __APP_VERSION__

const toastMsg = ref('')

const stats = reactive({ accounts: 0, categories: 0, transactions: 0, tags: 0, installments: 0, recurring: 0 })

function showToast(msg) {
  toastMsg.value = msg
  setTimeout(() => { toastMsg.value = '' }, 2000)
}

async function loadStats() {
  const [a, c, t, g, i, r] = await Promise.all([
    getAccounts(), getCategories(), getTransactions(),
    getTags(), getInstallments(), getRecurringRules()
  ])
  stats.accounts = a.length
  stats.categories = c.length
  stats.transactions = t.length
  stats.tags = g.length
  stats.installments = i.length
  stats.recurring = r.length
}

// ========== 导出 ==========
async function doExport() {
  try {
    const data = await exportAllData()
    const json = JSON.stringify(data, null, 2)
    const date = new Date().toISOString().split('T')[0]
    const filename = `乌龙记账备份_${date}.json`

    if (Capacitor.isNativePlatform()) {
      // writeFile 的 data 默认按 base64 解码，必须显式声明 UTF-8，
      // 否则直接传 JSON 字符串会报 "supplied data is not valid base64 content"
      // 写缓存目录而不是公共 Documents：Android 10+ 写公共目录需要额外权限
      const uri = await Filesystem.writeFile({
        path: filename,
        data: json,
        directory: Directory.Cache,
        encoding: Encoding.UTF8
      })
      await Share.share({
        title: '导出乌龙记账数据',
        text: '乌龙记账备份文件',
        url: uri.uri,
        dialogTitle: '分享备份文件'
      })
      showToast('导出成功')
    } else {
      // 浏览器：下载文件
      const blob = new Blob([json], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      a.click()
      URL.revokeObjectURL(url)
      showToast('导出成功')
    }
  } catch (e) {
    const message = e?.message || String(e)
    // 用户在分享面板点了取消，不算失败
    if (/cancel/i.test(message)) {
      showToast('已取消分享')
      return
    }
    showToast('导出失败: ' + message)
  }
}

// ========== 导入 / 恢复 ==========
// 覆盖式恢复和 CSV 追加都收在「导入」页里做：两道入口容易让人走错
// （旧入口用的是不告而别的整体替换，和「从其他 App 导入」很容易混）

// ========== 屏幕快捷记账 ==========
// 无障碍服务开关不在 App 自己手里：系统设置里开完才生效，所以从设置返回时必须重查一次状态
const isNative = Capacitor.isNativePlatform()
const capture = captureStatus
const auto = autoCaptureStatus
// 截屏使用说明默认收起，点「使用说明」行展开
const showCaptureHelp = ref(false)

async function enableCapture() {
  if (!isNative) return
  if (!capture.value.supported) {
    showToast('需要 Android 11 及以上才能截屏')
    return
  }
  try {
    await openAccessibilitySettings()
  } catch (e) {
    showToast(e?.message || '打不开系统设置')
  }
}

async function toggleAutoCapture() {
  if (!isNative) return
  if (!capture.value.supported) {
    showToast('需要 Android 11 及以上才能自动识别截屏')
    return
  }
  if (auto.value.enabled) {
    await setAutoCaptureEnabled(false)
    showToast('已关闭系统截屏自动识别')
    return
  }
  if (!capture.value.enabled) {
    showToast('请先开启上面的无障碍截屏服务')
    return
  }
  try {
    let permission = auto.value.permission
    if (permission !== 'granted') {
      permission = await requestAutoCapturePermission()
    }
    if (permission !== 'granted') {
      showToast('需要相册读取权限才能监听系统截屏，请到系统设置里允许')
      return
    }
    await setAutoCaptureEnabled(true)
    showToast('已开启，系统截屏后会自动识别')
  } catch (e) {
    showToast(e?.message || '开启失败')
  }
}

async function toggleDeleteAfterSave() {
  if (!isNative) return
  if (!auto.value.enabled) {
    showToast('先开启系统截屏自动识别')
    return
  }
  await setAutoDeleteAfterSave(!auto.value.deleteAfterSave)
}

async function goAppSettings() {
  if (!isNative) return
  try {
    await openAppSettings()
  } catch (e) {
    showToast(e?.message || '打不开应用设置')
  }
}

function onPageVisible() {
  if (document.visibilityState === 'visible') {
    refreshCaptureStatus()
    refreshAutoCaptureStatus()
  }
}

onMounted(() => {
  loadStats()
  refreshCaptureStatus()
  refreshAutoCaptureStatus()
  document.addEventListener('visibilitychange', onPageVisible)
})

onUnmounted(() => {
  document.removeEventListener('visibilitychange', onPageVisible)
})
</script>

<style scoped>
.settings-page {
  min-height: 100%;
}
.section {
  margin: 12px 16px;
  background: var(--card);
  border-radius: var(--radius-lg);
  border: 1px solid var(--border);
  box-shadow: 0 1px 2px rgba(16, 24, 40, 0.03);
  overflow: hidden;
}
.section-header {
  font-size: 12px;
  color: var(--text-tertiary);
  padding: 14px 16px 6px;
  font-weight: 600;
  letter-spacing: 0.5px;
}
.setting-item {
  display: flex;
  align-items: center;
  padding: 13px 16px;
  cursor: pointer;
  position: relative;
  transition: background 0.15s;
}
.setting-item + .setting-item::before {
  content: '';
  position: absolute;
  top: 0;
  left: 66px;
  right: 16px;
  height: 1px;
  background: var(--divider);
}
.setting-item:active { background: var(--active); }
/* 依赖项未开启时置灰：仍可点，点了给 toast 指路，比直接隐藏更好发现 */
.setting-item.disabled {
  opacity: 0.5;
}
.setting-icon {
  width: 38px;
  height: 38px;
  border-radius: 12px;
  background: var(--fill);
  color: var(--text-secondary);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 18px;
  margin-right: 12px;
  flex-shrink: 0;
}
.setting-icon :deep(svg) {
  width: 19px;
  height: 19px;
  display: block;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.theme-row {
  padding: 4px 16px 16px;
}
.setting-info {
  flex: 1;
}
.setting-title {
  font-size: 15px;
  font-weight: 500;
}
.setting-desc {
  font-size: 12px;
  color: var(--text-secondary);
  margin-top: 2px;
}
.arrow-icon {
  font-size: 20px;
  color: var(--text-tertiary);
  margin-left: 8px;
}

.about-stats {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--divider);
  font-size: 12px;
  color: var(--text-tertiary);
}

.about-info {
  padding: 12px 16px 20px;
  text-align: center;
}
.app-name {
  font-size: 20px;
  font-weight: 600;
  margin-bottom: 4px;
}
.app-version {
  font-size: 13px;
  color: var(--text-secondary);
  margin-bottom: 12px;
}
.app-desc {
  font-size: 13px;
  color: var(--text-secondary);
  line-height: 1.8;
}

/* 屏幕快捷记账 */
.capture-state {
  flex-shrink: 0;
  padding: 3px 8px;
  border-radius: 10px;
  background: var(--bg);
  color: var(--text-secondary);
  font-size: 12px;
}
.capture-state.on {
  background: var(--primary-light);
  color: var(--primary);
}
.capture-help-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  font-size: 13px;
  color: var(--text-secondary);
  cursor: pointer;
  position: relative;
}
.capture-help-toggle::before {
  content: '';
  position: absolute;
  top: 0;
  left: 66px;
  right: 16px;
  height: 1px;
  background: var(--divider);
}
.capture-help-toggle .arrow-icon {
  transition: transform 0.2s;
}
.capture-help-toggle .arrow-icon.open {
  transform: rotate(90deg);
}
.capture-help {
  margin: 0 16px 12px;
  padding: 12px;
  border-radius: 10px;
  background: var(--fill);
  font-size: 12px;
  line-height: 1.9;
  color: var(--text-secondary);
}
.capture-help-line {
  color: var(--text-secondary);
}
.capture-help-note {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--divider);
  font-size: 11px;
}
</style>

// 屏幕快捷记账：通知栏「屏幕记账」磁贴 → 后台截屏 → 小乌识别成账单
//
// 原生侧分工：
//   ScreenTileService          磁贴入口，先让无障碍服务在后台截图，再拉起 App
//   CaptureAccessibilityService 真正截屏、压缩、落盘到 cache
//   ScreenCapturePlugin         本文件的三个能力：查状态、跳设置、取走截图
//
// 截图不能存 localStorage：一张 1600 长边的 JPEG 有几百 KB，塞进去会把配额撑爆，
// 所以原图留在 cache，前端取走即删，内存里只活一个 data URL。
import { ref } from 'vue'
import { Capacitor, registerPlugin } from '@capacitor/core'

const ScreenCapture = registerPlugin('ScreenCapture')

const isNative = Capacitor.isNativePlatform()

// 待识别的截图，由 App.vue 写入、Assistant.vue 消费（与 pendingImportText 同一套路）
export const pendingCaptureImage = ref('')
// 系统截屏自动识别时这张截图在相册里的地址，保存账单后按开关删除原截图
export const pendingCaptureSource = ref('')
// 系统截屏预览点「分享」选乌龙记账送进来的图片
export const pendingSharedImage = ref('')
// 磁贴触发了但没拿到图：多半是对方页面禁用了截屏（银行、部分支付页）
export const captureFailed = ref(false)
// 最近一次成功取走截图的时刻：回到前台时 visibilitychange 与原生事件会各查一次，
// 后到的那次必然取不到图（取完即删），不能把这种「已被另一条路取走」误报成截屏失败
export let lastCaptureConsumedAt = 0

// supported = 系统版本够（Android 11+），enabled = 无障碍服务已开启
export const captureStatus = ref({ supported: false, enabled: false, checked: false })
// 系统截屏自动识别：enabled = 开关已开，permission = 相册读取权限状态
export const autoCaptureStatus = ref({ enabled: false, permission: 'prompt', deleteAfterSave: false })

export async function refreshCaptureStatus() {
  if (!isNative) {
    captureStatus.value = { supported: false, enabled: false, checked: true }
    return captureStatus.value
  }

  try {
    const res = await ScreenCapture.status()
    captureStatus.value = {
      supported: !!res?.supported,
      enabled: !!res?.enabled,
      checked: true
    }
  } catch {
    // 旧版本 APK 里没有这个插件，按不支持处理，不要抛出打断设置页
    captureStatus.value = { supported: false, enabled: false, checked: true }
  }
  return captureStatus.value
}

export async function openAccessibilitySettings() {
  if (!isNative) throw new Error('只有安装到手机上才能开启')
  await ScreenCapture.openAccessibilitySettings()
}

/**
 * 取走磁贴截下的那张图（原生侧读完即删，同一张图不会识别两次）。
 * 并发调用共享同一次查询：否则两条路各查一次，后到的拿到空结果会误判截屏失败
 * @returns {Promise<string>} data URL，没有则为空串
 */
let consuming = null
export function consumePendingCapture() {
  if (!isNative) return Promise.resolve('')
  if (consuming) return consuming

  consuming = (async () => {
    try {
      const res = await ScreenCapture.takePending()
      const image = typeof res?.image === 'string' ? res.image : ''
      if (image) {
        pendingCaptureImage.value = image
        pendingCaptureSource.value = typeof res?.sourceUri === 'string' ? res.sourceUri : ''
        lastCaptureConsumedAt = Date.now()
      }
      return image
    } catch {
      return ''
    } finally {
      consuming = null
    }
  })()
  return consuming
}

/**
 * 取走系统截屏后从分享面板送进来的图片（原生侧读完即删）
 * @returns {Promise<string>} data URL，没有则为空串
 */
export async function consumePendingSharedImage() {
  if (!isNative) return ''
  try {
    const res = await ScreenCapture.takeSharedImage()
    const image = typeof res?.image === 'string' ? res.image : ''
    if (image) pendingSharedImage.value = image
    return image
  } catch {
    return ''
  }
}

// ========== 系统截屏自动识别 ==========

export async function refreshAutoCaptureStatus() {
  if (!isNative) {
    autoCaptureStatus.value = { enabled: false, permission: 'denied', deleteAfterSave: false }
    return autoCaptureStatus.value
  }
  try {
    const res = await ScreenCapture.autoStatus()
    autoCaptureStatus.value = {
      enabled: !!res?.enabled,
      permission: res?.permission || 'prompt',
      deleteAfterSave: !!res?.deleteAfterSave
    }
  } catch {
    // 旧 APK 没有这些方法时按未开启处理
    autoCaptureStatus.value = { enabled: false, permission: 'denied', deleteAfterSave: false }
  }
  return autoCaptureStatus.value
}

export async function requestAutoCapturePermission() {
  if (!isNative) return 'denied'
  try {
    const res = await ScreenCapture.requestAutoPermission()
    await refreshAutoCaptureStatus()
    return res?.permission || autoCaptureStatus.value.permission
  } catch {
    return 'denied'
  }
}

export async function setAutoCaptureEnabled(enabled) {
  if (!isNative) return false
  const res = await ScreenCapture.setAutoEnabled({ enabled: !!enabled })
  await refreshAutoCaptureStatus()
  return !!res?.enabled
}

export async function setAutoDeleteAfterSave(enabled) {
  if (!isNative) return false
  const res = await ScreenCapture.setDeleteAfterSave({ enabled: !!enabled })
  await refreshAutoCaptureStatus()
  return !!res?.deleteAfterSave
}

/** 保存账单后请求删除自动识别到的系统截屏；Android 11+ 会由系统弹一次确认框 */
export async function deleteCapturedSource(uri) {
  if (!isNative || !uri) return false
  try {
    const res = await ScreenCapture.deleteCapturedSource({ uri })
    return !!res?.requested
  } catch {
    return false
  }
}

export async function openAppSettings() {
  if (!isNative) throw new Error('只有安装到手机上才能打开')
  await ScreenCapture.openAppSettings()
}

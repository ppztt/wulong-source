<template>
  <span
    v-if="brand"
    class="biz-icon"
    :class="{ 'has-logo': !!brand.logo }"
    :style="brandStyle"
  >
    <!-- 银行行标自带颜色：白底放真实 logo 图；其余有官方图形的渲染单色 logo，都没有的用简称字标 -->
    <img v-if="brand.logo" class="biz-logo" :src="logoSrc" alt="" aria-hidden="true" />
    <svg v-else-if="brand.path" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path :d="brand.path" />
    </svg>
    <span v-else class="biz-text">{{ brand.text }}</span>
  </span>
  <span
    v-else-if="glyph"
    class="glyph-icon"
    :style="{ background: glyph.bg, color: glyph.color }"
  >
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      v-html="glyph.paths"
    ></svg>
  </span>
  <template v-else>{{ fallbackText }}</template>
</template>

<script setup>
import { computed } from 'vue'
import { getBrandIcon, getGlyphIcon, brandLogoUrl } from '../utils/icons'

const props = defineProps({
  icon: { type: String, default: '' }
})

const brand = computed(() => getBrandIcon(props.icon))
const glyph = computed(() => (brand.value ? null : getGlyphIcon(props.icon)))
const logoSrc = computed(() => brandLogoUrl(brand.value))
const brandStyle = computed(() => (
  brand.value?.logo
    ? { background: '#fff' }
    : { background: brand.value?.color, color: brand.value?.fg || '#fff' }
))

// 未知的 biz: / ic: 前缀不要原样显示，退化成默认钱包图标
const fallbackText = computed(() => {
  const icon = props.icon || ''
  if (icon.startsWith('biz:') || icon.startsWith('ic:')) return '💰'
  return icon
})
</script>

<style scoped>
.biz-icon,
.glyph-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 1.5em;
  height: 1.5em;
  border-radius: 0.4em;
  vertical-align: -0.34em;
  flex-shrink: 0;
  box-shadow: 0 1px 3px rgba(16, 24, 40, 0.16);
}
.biz-icon svg {
  width: 62%;
  height: 62%;
  display: block;
}
.biz-icon.has-logo {
  box-shadow: inset 0 0 0 1px rgba(16, 24, 40, 0.08), 0 1px 3px rgba(16, 24, 40, 0.14);
}
.biz-logo {
  width: 86%;
  height: 86%;
  object-fit: contain;
  display: block;
}
.glyph-icon svg {
  width: 68%;
  height: 68%;
  display: block;
}
/* 银行等无官方图形的品牌，用单字标代替 */
.biz-text {
  font-size: 0.74em;
  font-weight: 700;
  line-height: 1;
}
</style>

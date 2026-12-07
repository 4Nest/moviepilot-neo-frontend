<script lang="ts" setup>
import type { PropType } from 'vue'
import type { Context } from '@/api/types'
import { isNullOrEmptyObject } from '@/@core/utils'
import { useI18n } from '@/composables/useChineseText'

// 国际化
const { t } = useI18n()

// 输入参数
const props = defineProps({
  context: Object as PropType<Context>,
})

// 媒体类型主标签
const mediaTypeLabel = computed(() => props.context?.media_info?.type || props.context?.meta_info?.type || '')
const contentVariant = computed(() => props.context?.meta_info?.content_variant?.trim() || '')

// 技术规格与分类等次要元信息（以中点纯文本呈现，避免芯片堆砌）
const metaDetails = computed(() => {
  const meta = props.context?.meta_info
  const media = props.context?.media_info
  return [
    media?.category,
    meta?.web_source,
    meta?.edition,
    meta?.resource_pix,
    meta?.video_encode,
    meta?.audio_encode,
    meta?.resource_team,
  ].filter((item): item is string => Boolean(item && String(item).trim()))
})

// TMDB图片转换为w500大小
function getW500Image(url = '') {
  if (!url) return ''
  return url.replace('original', 'w500')
}

// 打开TMDB详情页面
function openTmdbPage(type: string, tmdbId: number) {
  if (!type || !tmdbId) return

  const url = `https://www.themoviedb.org/${type === '电影' ? 'movie' : 'tv'}/${tmdbId}`
  window.open(url, '_blank')
}
</script>

<template>
  <div v-show="context">
    <VCol>
      <div
        v-if="context?.meta_info?.name"
        class="d-flex justify-space-between flex-wrap flex-md-nowrap flex-column flex-md-row"
      >
        <div v-if="context?.media_info?.poster_path" class="ma-auto flex-shrink-0">
          <VImg
            width="10rem"
            max-width="10rem"
            aspect-ratio="2/3"
            class="media-info-poster object-cover aspect-w-2 aspect-h-3 rounded-lg"
            :src="getW500Image(context?.media_info?.poster_path)"
            cover
          >
            <template #placeholder>
              <div class="w-full h-full">
                <VSkeletonLoader class="object-cover aspect-w-2 aspect-h-3" />
              </div>
            </template>
          </VImg>
        </div>
        <div class="flex-grow min-w-0">
          <VCardItem class="pb-1">
            <div class="media-info-title text-center text-md-left line-clamp-2 overflow-hidden text-ellipsis">
              {{ context?.media_info?.title || context?.meta_info?.name }}
              <span v-if="context?.meta_info?.season_episode" class="text-sm text-medium-emphasis align-top">
                {{ context?.meta_info?.season_episode }}
              </span>
            </div>
            <VCardSubtitle class="text-center text-md-left">
              {{ context?.media_info?.year || context?.meta_info?.year }}
            </VCardSubtitle>
          </VCardItem>

          <VCardText
            v-if="context?.media_info?.overview"
            class="line-clamp-4 overflow-hidden text-ellipsis text-center text-md-left"
          >
            {{ context?.media_info?.overview }}
          </VCardText>

          <VCardItem
            v-if="mediaTypeLabel || contentVariant || context?.media_info?.tmdb_id || metaDetails.length"
            class="pt-1"
          >
            <div class="media-info-meta justify-center justify-md-start">
              <!-- 关键状态柔和标签：仅保留类型、内容变体（衍生内容非空时）与可跳转 TMDB ID -->
              <VChip v-if="mediaTypeLabel" size="small" variant="tonal" color="primary" class="media-info-chip">
                {{ mediaTypeLabel }}
              </VChip>
              <VChip
                v-if="contentVariant"
                size="small"
                variant="tonal"
                color="secondary"
                class="media-info-chip"
                data-testid="media-info-content-variant"
              >
                {{ t('nameTest.contentVariantLabel', { variant: contentVariant }) }}
              </VChip>
              <VChip
                v-if="context?.media_info?.tmdb_id"
                size="small"
                variant="tonal"
                color="success"
                class="media-info-chip media-info-chip--clickable"
                @click="openTmdbPage(context?.media_info?.type || '', context?.media_info?.tmdb_id)"
              >
                {{ context?.media_info?.tmdb_id }}
              </VChip>

              <!-- 其余规格与来源收口为中点纯文本元信息 -->
              <div v-if="metaDetails.length" class="media-info-specs">
                <template v-for="(item, index) in metaDetails" :key="`${item}-${index}`">
                  <span v-if="index > 0" class="media-info-specs__dot" aria-hidden="true">·</span>
                  <span class="media-info-specs__item">{{ item }}</span>
                </template>
              </div>
            </div>
          </VCardItem>
        </div>
      </div>
      <div v-if="!context?.meta_info?.name" class="mp-inline-note mp-inline-note--warning" role="alert">
        <VIcon icon="mdi-alert-circle-outline" size="18" />
        <span>{{ t('nameTest.recognizeFailedDetail') }}</span>
      </div>
    </VCol>
    <VExpansionPanels v-show="!isNullOrEmptyObject(context?.meta_info?.apply_words)" variant="accordion" flat>
      <VExpansionPanel class="media-info-words-panel mp-well">
        <VExpansionPanelTitle>{{ t('nameTest.appliedWordsDetail') }}</VExpansionPanelTitle>
        <VExpansionPanelText>
          <VChip size="small" variant="tonal" class="me-1 mb-1 break-all media-info-chip" color="primary">
            {{ context?.meta_info?.org_string }}
          </VChip>
          <VChip
            v-for="(val, key) in context?.meta_info?.apply_words"
            :key="key"
            :val="val"
            size="small"
            variant="tonal"
            class="me-1 mb-1 break-all media-info-chip media-info-chip--neutral"
          >
            {{ val }}
          </VChip>
        </VExpansionPanelText>
      </VExpansionPanel>
    </VExpansionPanels>
  </div>
</template>

<style scoped>
.media-info-poster {
  border: 1px solid var(--mp-hairline);
}

.media-info-title {
  color: rgb(var(--v-theme-on-surface));
  font-size: 1rem;
  font-weight: 600;
  line-height: 1.4;
}

.media-info-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
}

.media-info-chip {
  border-radius: 6px !important;
  font-variant-numeric: tabular-nums;
}

.media-info-chip--clickable {
  cursor: pointer;
}

.media-info-chip--neutral {
  background-color: var(--mp-tile-bg) !important;
  color: rgba(var(--v-theme-on-surface), 0.78) !important;
}

.media-info-specs {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  color: rgba(var(--v-theme-on-surface), 0.68);
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
  gap: 4px 6px;
  line-height: 1.5;
}

.media-info-specs__dot {
  color: rgba(var(--v-theme-on-surface), 0.36);
  user-select: none;
}

.media-info-specs__item {
  white-space: nowrap;
}

.media-info-words-panel {
  border: 0 !important;
  background-color: var(--mp-surface-recessed) !important;
}
</style>

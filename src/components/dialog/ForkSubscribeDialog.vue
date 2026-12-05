<script setup lang="ts">
import { formatDateDifference } from '@/@core/utils/formatters'
import { formatSeasonLabel } from '@/@core/utils/season'
import api, { getApiErrorMessage } from '@/api'
import { doneNProgress, startNProgress } from '@/api/nprogress'
import type { SubscribeShare } from '@/api/types'
import { useI18n } from '@/composables/useChineseText'
import { useConfirm } from '@/composables/useConfirm'
import { notifySubscribeChanged } from '@/composables/useSubscribeRefresh'
import router from '@/router'
import { useGlobalSettingsStore, useUserStore } from '@/stores'
import { getDisplayImageUrl } from '@/utils/imageUtils'
import { canDeleteSubscribeShare, resolveShareMediaId } from '@/utils/sharePermissions'
import { useToast } from 'vue-toastification'

// 国际化
const { t } = useI18n()

// 输入参数
const props = defineProps({
  media: Object as PropType<SubscribeShare>,
})

// 定义事件
const emit = defineEmits(['fork', 'delete', 'close'])

// 全局设置与用户权限
const globalSettingsStore = useGlobalSettingsStore()
const userStore = useUserStore()
const createConfirm = useConfirm()

// 提示框
const $toast = useToast()

// 处理中
const processing = ref(false)

// 删除中
const deleting = ref(false)

// 是否展开识别词
const isExpanded = ref(false)

// 海报加载失败回退态
const posterLoadFailed = ref(false)

// 最近一次复制的参数 key，用于 1.5s 内显示勾选反馈
const copiedKey = ref<string | null>(null)
let copiedTimer: ReturnType<typeof setTimeout> | null = null

// 统一可删权限判断：仅超级管理员且为本人分享或中心端分享管理员时允许取消分享
const canDeleteShare = computed(() =>
  canDeleteSubscribeShare(props.media, {
    superUser: userStore.superUser,
    userUniqueId: globalSettingsStore.globalSettings.USER_UNIQUE_ID,
    canManageAll: Boolean(globalSettingsStore.globalSettings.SUBSCRIBE_SHARE_MANAGE),
  }),
)

// 关联媒体详情路由 ID
const mediaDetailId = computed(() => resolveShareMediaId(props.media))

// 分享标题安全回退（避免 share_title 为空时在提示或标题中展示 undefined）
const displayShareTitle = computed(
  () => props.media?.share_title?.trim() || props.media?.name?.trim() || t('common.unknown'),
)

// 媒体类型标识（电视剧 / 电影）
const mediaTypeBadge = computed(() => {
  const rawType = props.media?.type?.trim()
  const lowerType = rawType?.toLowerCase()
  if (rawType === '电视剧' || lowerType === 'tv') {
    return t('mediaType.tv')
  }
  if (rawType === '电影' || lowerType === 'movie') {
    return t('mediaType.movie')
  }
  if (props.media?.season !== undefined && props.media?.season !== null) {
    return t('mediaType.tv')
  }
  return ''
})

// TMDB 评分展示
const ratingText = computed(() => {
  const vote = Number(props.media?.vote ?? 0)
  if (!Number.isFinite(vote) || vote <= 0) return ''
  return vote.toFixed(1)
})

// 季号标签（若标题中已包含相同季号则避免重复显示）
const seasonBadgeText = computed(() => {
  const label = formatSeasonLabel(props.media?.season, t('media.specials'))
  if (!label) return ''
  if (displayShareTitle.value.toUpperCase().includes(label.toUpperCase())) return ''
  return label
})

// 相对分享时间
const dateText = computed(() => (props.media?.date ? formatDateDifference(props.media.date) : ''))

// Hero 标题下方的精简媒体事实项（年份 · 季号 · 总集数 · 分享时间）
const heroFactItems = computed(() => {
  const items: Array<{ key: string; text: string; title?: string }> = []
  const year = props.media?.year?.trim()
  if (year) items.push({ key: 'year', text: year })
  if (seasonBadgeText.value) items.push({ key: 'season', text: seasonBadgeText.value })
  if ((props.media?.total_episode ?? 0) > 0) {
    items.push({ key: 'episodes', text: t('subscribe.ruleEpisodes', { count: props.media?.total_episode }) })
  }
  if (dateText.value) {
    items.push({ key: 'date', text: dateText.value, title: props.media?.date })
  }
  return items
})

// 有效识别词行数（忽略首尾及纯空白行）
const customWordsLineCount = computed(() => {
  const raw = props.media?.custom_words
  if (!raw) return 0
  return raw.split('\n').filter(line => line.trim()).length
})

function resolveRequestError(error: unknown): string {
  const message = getApiErrorMessage(error)
  if (!message || /^Request failed with status code \d+$/i.test(message)) {
    return t('subscribe.requestFailed')
  }
  return message
}

function viewMediaDetail() {
  if (!mediaDetailId.value) return
  emit('close')
  router.push({
    path: '/media',
    query: {
      mediaid: mediaDetailId.value,
      title: props.media?.name || props.media?.share_title,
      year: props.media?.year,
      type: props.media?.type,
    },
  })
}

function handleAuthorToggle() {
  if (!props.media?.share_uid || followLoading.value) return
  if (isFollowed.value) {
    void unfollowUser()
  } else {
    void followUser()
  }
}

// 只展示分享记录实际设置的参数，正则表达式保留原文便于核对。
const sharedParameters = computed(() =>
  [
    { key: 'keyword', label: t('subscribe.keyword'), value: props.media?.keyword },
    { key: 'include', label: t('subscribe.include'), value: props.media?.include },
    { key: 'exclude', label: t('subscribe.exclude'), value: props.media?.exclude },
    { key: 'quality', label: t('dialog.subscribeEdit.quality'), value: props.media?.quality },
    { key: 'resolution', label: t('dialog.subscribeEdit.resolution'), value: props.media?.resolution },
    { key: 'effect', label: t('dialog.subscribeEdit.effect'), value: props.media?.effect },
  ].filter(parameter => parameter.value?.trim()),
)

// 复制单条参数或识别词到剪贴板
async function copyText(key: string, text?: string) {
  if (!text) return
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
    } else {
      return
    }
    copiedKey.value = key
    if (copiedTimer) clearTimeout(copiedTimer)
    copiedTimer = setTimeout(() => {
      copiedKey.value = null
    }, 1500)
  } catch (error) {
    console.error(error)
  }
}

// follow用户列表与防连点锁
const followUsers = ref<string[]>([])
const followLoading = ref(false)

// 当前用户是否已follow
const isFollowed = computed(() => followUsers.value.includes(props.media?.share_uid || ''))

// 折叠展开
function toggleExpand() {
  isExpanded.value = !isExpanded.value
}

// 加载follow用户列表
async function queryFollowUsers() {
  try {
    const result: { [key: string]: any } = await api.get('system/setting/public/FollowSubscribers')
    followUsers.value = result.data?.value ?? []
  } catch (error) {
    console.error(error)
    $toast.error(t('subscribe.requestFailed'))
  }
}

// follow用户
async function followUser() {
  if (followLoading.value || !props.media?.share_uid) return
  followLoading.value = true
  try {
    const result: { [key: string]: any } = await api.post(
      `subscribe/follow?share_uid=${encodeURIComponent(props.media.share_uid)}`,
    )
    if (result.success) {
      await queryFollowUsers()
    } else if (result?.message) {
      $toast.error(result.message)
    }
  } catch (error) {
    console.error(error)
    $toast.error(resolveRequestError(error))
  } finally {
    followLoading.value = false
  }
}

// unfollow用户
async function unfollowUser() {
  if (followLoading.value || !props.media?.share_uid) return
  followLoading.value = true
  try {
    const result: { [key: string]: any } = await api.delete('subscribe/follow', {
      params: {
        share_uid: props.media?.share_uid,
      },
    })
    if (result.success) {
      await queryFollowUsers()
    } else if (result?.message) {
      $toast.error(result.message)
    }
  } catch (error) {
    console.error(error)
    $toast.error(resolveRequestError(error))
  } finally {
    followLoading.value = false
  }
}

// 计算海报与顶部氛围图地址
const rawPosterUrl = computed(() => props.media?.poster || props.media?.backdrop || '')
const posterUrl = computed(() =>
  getDisplayImageUrl(rawPosterUrl.value, globalSettingsStore.globalSettings.GLOBAL_IMAGE_CACHE),
)
const backdropUrl = computed(() => {
  const raw = props.media?.backdrop || props.media?.poster || ''
  return getDisplayImageUrl(raw, globalSettingsStore.globalSettings.GLOBAL_IMAGE_CACHE)
})

watch(rawPosterUrl, () => {
  posterLoadFailed.value = false
})

const hasPoster = computed(() => Boolean(posterUrl.value && !posterLoadFailed.value))

// 复用订阅
async function doFork() {
  if (processing.value) return
  // 开始处理
  startNProgress()
  try {
    processing.value = true
    // 请求API
    const result: { [key: string]: any } = await api.post('subscribe/fork', props.media)
    // 订阅状态
    if (result.success) {
      if (result.data?.pending_approval) {
        $toast.info(result.message || `${displayShareTitle.value} 已提交订阅审批，等待管理员审核`)
        emit('close')
        return
      }
      notifySubscribeChanged()
      $toast.success(t('subscribe.addSuccess', { name: displayShareTitle.value }))
      // 仅当后端返回有效订阅 ID 时衔接打开编辑弹窗；否则关闭当前弹窗避免打开空编辑器
      if (result.data?.id) {
        emit('fork', result.data.id)
      } else {
        emit('close')
      }
    } else {
      $toast.error(
        t('subscribe.addFailed', {
          name: displayShareTitle.value,
          message: result.message || t('subscribe.requestFailed'),
        }),
      )
    }
  } catch (error) {
    console.error(error)
    $toast.error(
      t('subscribe.addFailed', {
        name: displayShareTitle.value,
        message: resolveRequestError(error),
      }),
    )
  } finally {
    processing.value = false
    doneNProgress()
  }
}

// 删除订阅分享
async function doDelete() {
  if (deleting.value || !props.media?.id || !canDeleteShare.value) return

  const isConfirmed = await createConfirm({
    title: t('common.confirm'),
    content: t('subscribe.confirmCancelShare', { name: displayShareTitle.value }),
  })
  if (!isConfirmed) return

  // 开始处理
  startNProgress()
  try {
    deleting.value = true
    // 携带被删记录自身的 share_uid 配合中心端管理员权限校验
    const result: { [key: string]: any } = await api.delete(`subscribe/share/${props.media.id}`, {
      params: {
        share_uid: props.media.share_uid || globalSettingsStore.globalSettings.USER_UNIQUE_ID,
      },
    })
    // 订阅状态
    if (result.success) {
      $toast.success(t('subscribe.cancelShareSuccess'))
      // 完成
      emit('delete')
    } else {
      $toast.error(t('subscribe.cancelShareFailed', { message: result.message || t('subscribe.requestFailed') }))
    }
  } catch (error) {
    console.error(error)
    $toast.error(t('subscribe.cancelShareFailed', { message: resolveRequestError(error) }))
  } finally {
    deleting.value = false
    doneNProgress()
  }
}

onMounted(() => {
  queryFollowUsers()
})

onUnmounted(() => {
  if (copiedTimer) {
    clearTimeout(copiedTimer)
    copiedTimer = null
  }
})
</script>
<template>
  <VDialog max-width="36rem" scrollable>
    <VCard class="share-detail-card">
      <!-- 顶部极克制剧照氛围光晕：取自海报/剧照原色，向下平滑消融至卡片底色 -->
      <div v-if="backdropUrl" class="share-backdrop" aria-hidden="true">
        <div class="share-backdrop__image" :style="{ backgroundImage: `url(${backdropUrl})` }" />
        <div class="share-backdrop__scrim" />
      </div>

      <!-- 顶部：海报 + 媒体事实 + 分享者与操作区 -->
      <div class="share-hero">
        <div
          class="share-hero__poster"
          :class="{ 'share-hero__poster--clickable': Boolean(mediaDetailId) }"
          :role="mediaDetailId ? 'button' : undefined"
          :tabindex="mediaDetailId ? 0 : undefined"
          :aria-label="mediaDetailId ? t('subscribe.mediaDetail') : undefined"
          :title="mediaDetailId ? t('subscribe.mediaDetail') : undefined"
          @click="viewMediaDetail"
          @keydown.enter.prevent="viewMediaDetail"
          @keydown.space.prevent="viewMediaDetail"
        >
          <VImg
            v-if="hasPoster"
            :src="posterUrl"
            width="100%"
            height="100%"
            class="h-100 w-100"
            cover
            @error="posterLoadFailed = true"
          >
            <template #placeholder>
              <VSkeletonLoader class="h-100 w-100" />
            </template>
          </VImg>
          <div v-else class="share-hero__poster-fallback">
            <VIcon icon="mdi-movie-open-outline" size="30" />
          </div>

          <span v-if="mediaTypeBadge" class="share-hero__type-badge">
            {{ mediaTypeBadge }}
          </span>
          <span v-if="mediaDetailId" class="share-hero__poster-hint" aria-hidden="true">
            <VIcon icon="mdi-arrow-top-right" size="12" />
            <span>{{ t('subscribe.mediaDetail') }}</span>
          </span>
        </div>

        <div class="share-hero__info">
          <div class="share-hero__heading">
            <h2 class="share-hero__title">{{ displayShareTitle }}</h2>

            <!-- 评分 + 年份 / 季号 / 集数 / 发布时间 -->
            <div v-if="ratingText || heroFactItems.length" class="share-hero__facts">
              <span v-if="ratingText" class="share-hero__rating">
                <VIcon icon="mdi-star" size="12" aria-hidden="true" />
                <span>{{ ratingText }}</span>
              </span>
              <template v-for="(fact, index) in heroFactItems" :key="fact.key">
                <span v-if="index > 0 || ratingText" class="share-hero__fact-sep" aria-hidden="true">·</span>
                <span class="share-hero__fact" :title="fact.title">{{ fact.text }}</span>
              </template>
            </div>
          </div>

          <p v-if="props.media?.share_comment" class="share-hero__comment">
            {{ props.media?.share_comment }}
          </p>

          <!-- 分享者关注交互 + 复用热度 -->
          <div class="share-hero__meta">
            <span
              class="share-author-pill"
              :class="{
                'share-author-pill--clickable': props.media?.share_uid && !followLoading,
                'share-author-pill--followed': Boolean(props.media?.share_uid && isFollowed),
                'opacity-60 pointer-events-none': followLoading,
              }"
              :role="props.media?.share_uid ? 'button' : undefined"
              :aria-busy="followLoading || undefined"
              :aria-disabled="followLoading || undefined"
              :aria-label="
                props.media?.share_uid ? (isFollowed ? t('subscribe.unfollow') : t('subscribe.follow')) : undefined
              "
              :tabindex="props.media?.share_uid && !followLoading ? 0 : undefined"
              @click.stop="handleAuthorToggle"
              @keydown.enter.stop.prevent="handleAuthorToggle"
              @keydown.space.stop.prevent="handleAuthorToggle"
            >
              <VProgressCircular v-if="followLoading" indeterminate size="13" width="2" color="primary" />
              <VIcon
                v-else-if="props.media?.share_uid"
                :icon="isFollowed ? 'mdi-account-check' : 'mdi-account-plus-outline'"
                size="15"
              />
              <VIcon v-else icon="mdi-account-circle-outline" size="15" />
              <span class="share-author-pill__name">{{ media?.share_user || t('common.unknown') }}</span>
              <span v-if="props.media?.share_uid" class="share-author-pill__state" aria-hidden="true">
                {{ isFollowed ? '已关注' : '关注' }}
              </span>
            </span>

            <span v-if="props.media?.count" class="share-heat-stat">
              <VIcon icon="mdi-fire" size="15" class="share-heat-stat__icon" aria-hidden="true" />
              <span>{{ t('subscribe.usageCount', { count: props.media?.count?.toLocaleString() }) }}</span>
            </span>
          </div>

          <!-- 主次分明的操作区：订阅主按钮占主宽，取消分享紧凑退居右侧 -->
          <div class="share-hero__actions">
            <VBtn
              color="primary"
              variant="flat"
              class="share-hero__primary-btn"
              :disabled="processing"
              :loading="processing"
              @click="doFork"
            >
              <template #prepend>
                <VIcon icon="mdi-heart" size="16" />
              </template>
              {{ t('subscribe.normalSub') }}
            </VBtn>
            <VBtn
              v-if="canDeleteShare"
              color="error"
              variant="tonal"
              class="share-hero__delete-btn"
              :disabled="deleting"
              :loading="deleting"
              @click="doDelete"
            >
              <template #prepend>
                <VIcon icon="mdi-delete-outline" size="16" />
              </template>
              {{ t('subscribe.cancelShare') }}
            </VBtn>
          </div>
        </div>
      </div>

      <!-- 下方无框凹槽分区：订阅参数 + 折叠识别词 -->
      <VCardText v-if="sharedParameters.length || media?.custom_words" class="share-detail-content">
        <section v-if="sharedParameters.length" class="share-panel mp-well">
          <div class="share-panel__header">
            <span class="share-panel__title">
              <VIcon icon="mdi-tune-variant" size="14" aria-hidden="true" />
              <span>{{ t('subscribe.parameters') }}</span>
            </span>
            <span class="share-panel__count">{{ sharedParameters.length }} 项</span>
          </div>

          <dl class="share-meta" :aria-label="t('subscribe.parameters')">
            <div v-for="parameter in sharedParameters" :key="parameter.key" class="share-meta__row">
              <dt class="share-meta__label">{{ parameter.label }}</dt>
              <dd class="share-meta__value">{{ parameter.value }}</dd>
              <button
                type="button"
                class="share-copy-btn"
                :class="{ 'is-copied': copiedKey === parameter.key }"
                :title="copiedKey === parameter.key ? '已复制' : `复制${parameter.label}`"
                :aria-label="`复制${parameter.label}`"
                @click="copyText(parameter.key, parameter.value)"
              >
                <VIcon :icon="copiedKey === parameter.key ? 'mdi-check' : 'mdi-content-copy'" size="13" />
              </button>
            </div>
          </dl>
        </section>

        <!-- 识别词（无框凹槽可折叠） -->
        <section v-if="media?.custom_words" class="share-words mp-well">
          <div class="share-words__header">
            <button type="button" class="share-words__toggle" :aria-expanded="isExpanded" @click="toggleExpand">
              <VIcon
                :icon="isExpanded ? 'mdi-chevron-up' : 'mdi-chevron-down'"
                size="16"
                class="share-words__chevron"
              />
              <span>{{ t('subscribe.recognitionWords') }}</span>
              <span class="share-words__count">{{ customWordsLineCount }} 条</span>
            </button>
            <button
              type="button"
              class="share-copy-btn share-words__copy"
              :class="{ 'is-copied': copiedKey === 'custom_words' }"
              :title="copiedKey === 'custom_words' ? '已复制' : '复制词表'"
              aria-label="复制词表"
              @click.stop="copyText('custom_words', media?.custom_words)"
            >
              <VIcon :icon="copiedKey === 'custom_words' ? 'mdi-check' : 'mdi-content-copy'" size="13" />
            </button>
          </div>
          <div v-show="isExpanded" class="share-words__content">
            <pre>{{ media?.custom_words }}</pre>
          </div>
        </section>
      </VCardText>

      <VDialogCloseBtn @click="emit('close')" />
    </VCard>
  </VDialog>
</template>

<style scoped>
.share-detail-card {
  position: relative;
  overflow: hidden;
  border-radius: 14px !important;
}

/* ===== 顶部克制氛围底图（通过透明遮罩平滑消融进任意表面底色，无色差断层） ===== */
.share-backdrop {
  position: absolute;
  z-index: 0;
  overflow: hidden;
  block-size: 13.5rem;
  inset-block-start: 0;
  inset-inline: 0;
  mask-image: linear-gradient(180deg, rgba(0, 0, 0, 0.9) 0%, rgba(0, 0, 0, 0.42) 56%, transparent 100%);
  -webkit-mask-image: linear-gradient(180deg, rgba(0, 0, 0, 0.9) 0%, rgba(0, 0, 0, 0.42) 56%, transparent 100%);
  pointer-events: none;
}

.share-backdrop__image {
  position: absolute;
  background-position: center 25%;
  background-size: cover;
  filter: blur(28px) saturate(1.15);
  inset: -16px;
  opacity: 0.16;
  transform: scale(1.12);
}

.share-backdrop__scrim {
  position: absolute;
  background: transparent;
  inset: 0;
}

/* ===== 顶部 Hero 区 ===== */
.share-hero {
  position: relative;
  z-index: 1;
  display: flex;
  flex-shrink: 0;
  align-items: flex-start;
  gap: 1.25rem;
  padding-block: 1.375rem 1.125rem;
  padding-inline: 1.375rem;
}

.share-hero__poster {
  position: relative;
  overflow: hidden;
  flex-shrink: 0;
  border-radius: 11px;
  background: rgba(var(--v-theme-on-surface), 0.06);
  block-size: 12.375rem;
  box-shadow:
    0 12px 26px -6px rgba(0, 0, 0, 0.34),
    inset 0 0 0 1px rgba(255, 255, 255, 0.08);
  inline-size: 8.25rem;
}

.share-hero__poster-fallback {
  display: flex;
  align-items: center;
  justify-content: center;
  block-size: 100%;
  color: rgba(var(--v-theme-on-surface), 0.36);
  inline-size: 100%;
}

.share-hero__type-badge {
  position: absolute;
  z-index: 1;
  border-radius: 5px;
  background: rgba(15, 23, 42, 0.78);
  color: #fff;
  font-size: 10.5px;
  font-weight: 600;
  inset-block-start: 6px;
  inset-inline-start: 6px;
  line-height: 1.25;
  padding-block: 2px;
  padding-inline: 6px;
}

.share-hero__poster-hint {
  position: absolute;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(180deg, rgba(15, 23, 42, 0) 0%, rgba(15, 23, 42, 0.84) 100%);
  color: #fff;
  font-size: 11px;
  font-weight: 500;
  gap: 3px;
  inset-block-end: 0;
  inset-inline: 0;
  opacity: 0;
  padding-block: 14px 6px;
  padding-inline: 6px;
  transition: opacity 0.16s var(--mp-motion-ease-standard);
}

.share-hero__poster--clickable {
  cursor: pointer;
  transition:
    transform 0.18s var(--mp-motion-ease-standard),
    box-shadow 0.18s var(--mp-motion-ease-standard);
}

.share-hero__poster--clickable:hover {
  box-shadow:
    0 16px 32px -6px rgba(0, 0, 0, 0.44),
    inset 0 0 0 1px rgba(255, 255, 255, 0.14);
  transform: translateY(-2px);
}

.share-hero__poster--clickable:hover .share-hero__poster-hint,
.share-hero__poster--clickable:focus-visible .share-hero__poster-hint {
  opacity: 1;
}

.share-hero__poster--clickable:focus-visible {
  outline: 2px solid rgba(var(--v-theme-primary), 0.75);
  outline-offset: 2px;
}

.share-hero__info {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 0.625rem;
  min-block-size: 12.375rem;
  min-inline-size: 0;
}

.share-hero__heading {
  display: flex;
  flex-direction: column;
  gap: 0.375rem;
  padding-inline-end: 2.25rem;
}

.share-hero__title {
  margin: 0;
  color: rgb(var(--v-theme-on-surface));
  font-size: 1.25rem;
  font-weight: 700;
  letter-spacing: -0.015em;
  line-height: 1.3;
  overflow-wrap: anywhere;
  text-wrap: balance;
}

.share-hero__facts {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  color: rgba(var(--v-theme-on-surface), 0.6);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  gap: 6px;
  line-height: 1.3;
}

.share-hero__rating {
  display: inline-flex;
  align-items: center;
  border-radius: 5px;
  background: rgba(var(--v-theme-warning), 0.14);
  color: rgb(var(--v-theme-warning));
  font-size: 11.5px;
  font-weight: 600;
  gap: 3px;
  line-height: 1;
  padding-block: 3px;
  padding-inline: 6px;
}

.share-hero__fact-sep {
  opacity: 0.45;
}

.share-hero__comment {
  display: -webkit-box;
  overflow: hidden;
  margin: 0;
  color: rgba(var(--v-theme-on-surface), 0.76);
  font-size: 0.84375rem;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  line-height: 1.52;
  overflow-wrap: anywhere;
}

/* ===== 分享者关注交互 + 复用热度 ===== */
.share-hero__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.625rem 0.75rem;
  margin-block-start: auto;
  padding-block-start: 0.25rem;
}

.share-author-pill {
  display: inline-flex;
  align-items: center;
  border-radius: 999px;
  background: var(--mp-tile-bg);
  color: rgba(var(--v-theme-on-surface), 0.86);
  font-size: 0.8125rem;
  font-weight: 500;
  gap: 0.375rem;
  line-height: 1.2;
  max-inline-size: 100%;
  padding-block: 0.3125rem;
  padding-inline: 0.625rem;
}

.share-author-pill__name {
  overflow: hidden;
  max-inline-size: 9rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.share-author-pill__state {
  border-inline-start: 1px solid var(--mp-hairline);
  color: rgb(var(--v-theme-primary));
  font-size: 11px;
  font-weight: 600;
  padding-inline-start: 0.4rem;
}

.share-author-pill--clickable {
  cursor: pointer;
  transition:
    background-color 0.15s var(--mp-motion-ease-standard),
    color 0.15s var(--mp-motion-ease-standard);
}

.share-author-pill--clickable:hover {
  background: var(--mp-tile-hover-bg);
}

.share-author-pill--clickable:focus-visible {
  outline: 2px solid rgba(var(--v-theme-primary), 0.7);
  outline-offset: 2px;
}

.share-author-pill--followed {
  background: rgba(var(--v-theme-primary), 0.12);
  color: rgb(var(--v-theme-primary));
}

.share-author-pill--followed .share-author-pill__state {
  border-inline-start-color: rgba(var(--v-theme-primary), 0.26);
  color: rgb(var(--v-theme-primary));
}

.share-heat-stat {
  display: inline-flex;
  align-items: center;
  color: rgba(var(--v-theme-on-surface), 0.66);
  font-size: 0.8125rem;
  font-variant-numeric: tabular-nums;
  font-weight: 500;
  gap: 0.25rem;
}

.share-heat-stat__icon {
  color: rgb(var(--v-theme-warning));
}

/* ===== 操作区：主按钮占主宽，破坏性管理按钮退居紧凑次位 ===== */
.share-hero__actions {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding-block-start: 0.125rem;
}

.share-hero__primary-btn {
  flex: 1 1 auto;
  border-radius: 9px !important;
  block-size: 36px !important;
  font-weight: 600;
  letter-spacing: 0.01em;
}

.share-hero__delete-btn {
  flex: 0 0 auto;
  border-radius: 9px !important;
  block-size: 36px !important;
  font-weight: 500;
}

/* ===== 下方无框凹槽详情内容区（与 Hero 严格左齐平） ===== */
.share-detail-content {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  min-block-size: 0;
  overflow-y: auto;
  padding-block: 0 1.375rem !important;
  padding-inline: 1.375rem !important;
}

.share-panel {
  border-radius: 12px;
  padding-block: 0.625rem 0.25rem;
  padding-inline: 0.875rem;
}

.share-panel__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-block-end: 0.5rem;
}

.share-panel__title {
  display: inline-flex;
  align-items: center;
  color: rgba(var(--v-theme-on-surface), 0.58);
  font-size: 12px;
  font-weight: 600;
  gap: 5px;
}

.share-panel__count {
  color: rgba(var(--v-theme-on-surface), 0.44);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.share-meta {
  margin: 0;
}

.share-meta__row {
  display: grid;
  align-items: baseline;
  border-block-start: 1px solid var(--mp-hairline);
  gap: 0.625rem;
  grid-template-columns: 4.25rem minmax(0, 1fr) auto;
  padding-block: 0.5rem;
}

.share-meta__label {
  flex-shrink: 0;
  color: rgba(var(--v-theme-on-surface), 0.56);
  font-size: 12.5px;
  font-weight: 500;
}

.share-meta__value {
  margin: 0;
  color: rgba(var(--v-theme-on-surface), 0.9);
  font-family: 'JetBrains Mono', 'SFMono-Regular', Consolas, 'Liberation Mono', monospace;
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-all;
}

.share-copy-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 6px;
  background: transparent;
  block-size: 24px;
  color: rgba(var(--v-theme-on-surface), 0.54);
  cursor: pointer;
  inline-size: 24px;
  opacity: 0.35;
  transition:
    opacity 0.14s ease,
    background-color 0.14s ease,
    color 0.14s ease;
}

.share-meta__row:hover .share-copy-btn,
.share-words__header:hover .share-copy-btn,
.share-copy-btn:focus-visible,
.share-copy-btn.is-copied {
  opacity: 1;
}

.share-copy-btn:hover {
  background: var(--mp-tile-hover-bg);
  color: rgb(var(--v-theme-on-surface));
}

.share-copy-btn:focus-visible {
  outline: 2px solid rgba(var(--v-theme-primary), 0.7);
  outline-offset: 1px;
}

.share-copy-btn.is-copied {
  color: rgb(var(--v-theme-success));
}

/* ===== 识别词无框凹槽折叠区 ===== */
.share-words {
  overflow: hidden;
  border-radius: 12px;
}

.share-words__header {
  display: flex;
  align-items: center;
  padding-inline-end: 0.5rem;
}

.share-words__toggle {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  border: none;
  background: transparent;
  color: rgba(var(--v-theme-on-surface), 0.86);
  cursor: pointer;
  font-size: 12.5px;
  font-weight: 600;
  gap: 0.45rem;
  min-inline-size: 0;
  padding-block: 0.65rem;
  padding-inline: 0.875rem 0.5rem;
  text-align: start;
  transition: background-color 0.14s ease;
}

.share-words__toggle:hover {
  background: rgba(var(--v-theme-on-surface), 0.03);
}

.share-words__toggle:focus-visible {
  outline: 2px solid rgba(var(--v-theme-primary), 0.7);
  outline-offset: -2px;
}

.share-words__chevron {
  color: rgba(var(--v-theme-on-surface), 0.56);
}

.share-words__count {
  margin-inline-start: auto;
  border-radius: 999px;
  background: rgba(var(--v-theme-on-surface), 0.07);
  color: rgba(var(--v-theme-on-surface), 0.64);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  font-weight: 500;
  padding-block: 2px;
  padding-inline: 7px;
}

.share-words__copy {
  flex-shrink: 0;
}

.share-words__content {
  border-block-start: 1px solid var(--mp-hairline);
  max-block-size: 12.5rem;
  overflow-y: auto;
}

.share-words__content pre {
  margin: 0;
  color: rgba(var(--v-theme-on-surface), 0.86);
  font-family: 'JetBrains Mono', 'SFMono-Regular', Consolas, 'Liberation Mono', monospace;
  font-size: 12px;
  line-height: 1.65;
  padding-block: 0.75rem;
  padding-inline: 0.875rem;
  white-space: pre-wrap;
  word-break: break-all;
}

.share-words__content::-webkit-scrollbar {
  inline-size: 4px;
}

.share-words__content::-webkit-scrollbar-thumb {
  border-radius: 2px;
  background: rgba(var(--v-theme-on-surface), 0.22);
}

/* ===== 移动端响应式 ===== */
@media (width <= 640px) {
  .share-hero {
    flex-direction: column;
    align-items: center;
    gap: 1rem;
    padding-block: 2rem 1rem;
    padding-inline: 1rem;
    text-align: center;
  }

  .share-hero__poster {
    block-size: 10.875rem;
    inline-size: 7.25rem;
  }

  .share-hero__info {
    align-items: center;
    inline-size: 100%;
    min-block-size: 0;
  }

  .share-hero__heading {
    align-items: center;
    padding-inline-end: 0;
  }

  .share-hero__facts,
  .share-hero__meta {
    justify-content: center;
  }

  .share-hero__actions {
    inline-size: 100%;
  }

  .share-detail-content {
    padding-block: 0 1rem !important;
    padding-inline: 1rem !important;
  }

  .share-meta__row {
    gap: 0.5rem;
    grid-template-columns: 3.75rem minmax(0, 1fr) auto;
  }

  .share-copy-btn {
    opacity: 0.72;
  }
}
</style>

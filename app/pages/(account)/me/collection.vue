<script setup lang="ts">
import type { FeedbackItem } from '#shared/schemas/feedback'
import { feedbackListResultSchema } from '#shared/schemas/feedback'

// 「我的菜」（PREF-11）：把「喜欢」与「不感兴趣」两份口味清单放进同一个页面用 tab 切换。
// 之前只有「不感兴趣的菜」页，想收藏的菜只能从底部「收藏」tab 进，
// 「我的」页里没有对应入口，管理口味要跑两个地方；合并后一处就能看全。
// KeepAlive 缓存列表；从详情页收藏或首页标记后切回来会强制刷新，避免看到旧数据。

definePageMeta({ keepalive: true })

usePageSeo({
  title: '我的菜',
  description: '查看收藏过的菜和标记为不感兴趣的菜，可随时撤销。',
})

const route = useRoute()
const router = useRouter()
const { session, requireLogin } = useAuth()
// 喜欢清单直接复用收藏的共享状态：详情页/卡片刚收藏的菜，这里天然同步
const { dishes, loaded: favoritesLoaded, loadFavorites } = useFavorites()
const { undoDislike } = useFeedback()

type TabKey = 'like' | 'dislike'

/**
 * 当前页签。初始值读地址栏的 ?tab=：
 * 「我的」页的两个入口（喜欢的菜 / 不感兴趣的菜）都指向本页，靠这个参数落到对应清单。
 * 非法值一律回落到「喜欢」，避免手改地址后出现空白页签。
 */
const activeTab = ref<TabKey>(route.query.tab === 'dislike' ? 'dislike' : 'like')

// 页签与地址栏双向同步：手动切换后把 ?tab= 写回地址，
// 下次从同一个入口进来仍停在上次看的那一份；用 replace 不额外产生历史记录。
watch(activeTab, (tab) => {
  if (route.query.tab !== tab) router.replace({ query: { ...route.query, tab } })
})
watch(
  () => route.query.tab,
  (tab) => {
    const next: TabKey = tab === 'dislike' ? 'dislike' : 'like'
    if (next !== activeTab.value) activeTab.value = next
  },
)

/** 收藏请求进行中：用于首次进入时的整块 loading。 */
const favoriteLoading = ref(false)
const items = ref<FeedbackItem[]>([])
const dislikeLoading = ref(false)
/** 反馈列表是否成功加载过：区分「还没回来」和「确实为空」，避免首屏闪一下空态。 */
const dislikeLoaded = ref(false)
/** 正在撤销的菜品 id：只让被点的那一行转圈，避免整页 loading。 */
const revokingId = ref<string | null>(null)

/**
 * 拉收藏清单。force=true 由 onActivated 传入，保证在详情页刚收藏完切回来能看到最新列表。
 * 失败静默：星标和清单退化成「未收藏」，不该为辅助信息弹错误打断用户。
 */
async function loadFavoritesList(force = false) {
  favoriteLoading.value = true
  try {
    await loadFavorites(force)
  } catch {
    // 忽略：空态文案仍然可用，用户可以下拉/切页签后再试
  } finally {
    favoriteLoading.value = false
  }
}

/** 拉「不感兴趣」清单。服务端只返回 DISLIKE 且一次给全，所以不分页。 */
async function loadDislikes() {
  if (!session.loggedIn.value) {
    items.value = []
    dislikeLoaded.value = false
    return
  }
  dislikeLoading.value = true
  try {
    const data = await apiFetch('/api/feedback', feedbackListResultSchema)
    items.value = data.items
    dislikeLoaded.value = true
  } catch (err: unknown) {
    showToast((err as Error).message || '加载失败，请稍后再试')
  } finally {
    dislikeLoading.value = false
  }
}

/**
 * 两份清单一起拉。两个页签的数据量都很小，一次并行取回比「切到页签才加载」简单，
 * 切换时也不会再闪一次 loading。
 */
function loadAll(force = false) {
  if (!session.loggedIn.value) {
    items.value = []
    dislikeLoaded.value = false
    return Promise.resolve()
  }
  return Promise.all([loadFavoritesList(force), loadDislikes()])
}

onMounted(() => loadAll())

// KeepAlive 下从别的页面切回本页时强制刷新；首次激活时 onMounted 已经请求过，跳过避免重复
let firstActivation = true
onActivated(() => {
  if (firstActivation) {
    firstActivation = false
    return
  }
  loadAll(true)
})

/**
 * 撤销一条「不感兴趣」：接口幂等，成功后直接从列表移除，不整页重拉。
 * 撤销后这道菜会立即回到推荐池，不需要额外操作。
 */
async function revoke(dishId: string) {
  if (revokingId.value) return
  revokingId.value = dishId
  try {
    await undoDislike(dishId)
    items.value = items.value.filter((item) => item.dish.id !== dishId)
    showToast('已撤销，这道菜会重新出现在推荐里')
  } catch (err: unknown) {
    showToast((err as Error).message || '撤销失败，请稍后再试')
  } finally {
    revokingId.value = null
  }
}
</script>

<template>
  <div class="collection">
    <!-- 这个页面不在四个主 tab 白名单里，tabbar 是隐藏的，必须自己提供返回入口 -->
    <van-nav-bar title="我的菜" left-text="返回" left-arrow @click-left="router.back()" />

    <div class="collection__body">
      <!-- 游客：两份清单都要登录才有数据，直接给登录入口，不渲染两个空页签 -->
      <div v-if="!session.loggedIn.value" class="collection__empty">
        <p class="collection__empty-text">登录后查看收藏的菜和不感兴趣的菜</p>
        <van-button block class="app-btn app-btn--solid collection__action" @click="requireLogin">
          去登录
        </van-button>
      </div>

      <van-tabs
        v-else
        v-model:active="activeTab"
        color="#e4681f"
        title-active-color="#c4500d"
        title-inactive-color="#8b6a47"
        background="transparent"
      >
        <van-tab name="like" :title="dishes.length ? `喜欢的菜 ${dishes.length}` : '喜欢的菜'">
          <van-loading
            v-if="favoriteLoading && !favoritesLoaded"
            class="collection__loading"
            type="spinner"
            color="var(--app-color-primary)"
          />

          <!-- 复用全局 DishCard：和收藏页、菜品库是同一张卡片，星标点一下就能取消收藏 -->
          <div v-else-if="dishes.length" class="collection__list">
            <DishCard v-for="dish in dishes" :key="dish.id" :dish="dish" />
          </div>

          <!-- 空态不用 van-empty 的灰色插画，改成一句说明 + 一个行动入口，和整页纸张语言一致 -->
          <div v-else class="collection__empty">
            <p class="collection__empty-text">还没有收藏，去菜品库发现喜欢的菜吧</p>
            <NuxtLink to="/dishes" class="app-btn app-btn--outline-primary collection__action">
              去逛逛菜品库
            </NuxtLink>
          </div>
        </van-tab>

        <van-tab
          name="dislike"
          :title="items.length ? `不感兴趣 ${items.length}` : '不感兴趣'"
        >
          <p class="collection__tip">标记后 7 天内不再推荐这道菜，随时可以在这里撤销。</p>

          <van-loading
            v-if="dislikeLoading && !dislikeLoaded"
            class="collection__loading"
            type="spinner"
            color="var(--app-color-primary)"
          />

          <template v-else>
            <!-- 一行一条记录，整组共用一张奶油卡片，靠 1px 分割线分界 -->
            <div v-if="items.length" class="app-card collection__card">
              <div v-for="item in items" :key="item.dish.id" class="collection__row">
                <div class="collection__info">
                  <p class="collection__name">{{ item.dish.name }}</p>
                  <p class="collection__meta">
                    反馈于 {{ item.createdAt.slice(0, 10) }}，7 天内不再出现在推荐里
                  </p>
                </div>
                <van-button
                  class="app-btn app-btn--outline-primary collection__revoke"
                  :loading="revokingId === item.dish.id"
                  :disabled="revokingId !== null"
                  @click.stop="revoke(item.dish.id)"
                >
                  撤销
                </van-button>
              </div>
            </div>

            <div v-else class="collection__empty">
              <p class="collection__empty-text">还没有标记过不感兴趣的菜</p>
              <NuxtLink to="/dishes" class="app-btn app-btn--outline-primary collection__action">
                去逛逛菜品库
              </NuxtLink>
            </div>
          </template>
        </van-tab>
      </van-tabs>
    </div>
  </div>
</template>

<style lang="scss" scoped>
.collection {
  // 整页底色由 .app-shell 提供纸纹，这里只控制内容区留白
  &__body {
    padding: 4px 16px 24px;
  }

  // 页签背景由 van-tabs 的 background="transparent" 处理，
  // 这里不再覆盖，避免和 Vant 内联计算的指示条位置打架
  &__loading {
    display: flex;
    justify-content: center;
    margin: 48px 0;
  }

  &__list {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding-top: 12px;
  }

  &__tip {
    margin: 12px 2px 16px;
    font-size: 12px;
    line-height: 1.6;
    color: var(--app-color-text-secondary);
  }

  &__card {
    overflow: hidden;
  }

  &__row {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px 14px;

    // 用相邻兄弟画分割线，最后一行不会多出一条悬空的线
    & + & {
      border-top: 1px solid var(--app-color-line);
    }
  }

  &__info {
    flex: 1;
    min-width: 0;
  }

  &__name {
    margin: 0;
    overflow: hidden;
    font-size: 15px;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--app-color-text);
  }

  &__meta {
    margin: 4px 0 0;
    font-size: 11px;
    line-height: 1.5;
    color: var(--app-color-text-secondary);
  }

  // 行内按钮必须比通用 .app-btn 矮：46px 的行内按钮会把每一行撑成一大块
  &__revoke {
    flex: none;
    height: 32px;
    padding: 0 14px;
    font-size: 13px;
  }

  &__empty {
    padding: 48px 16px 12px;
    text-align: center;
  }

  &__empty-text {
    margin: 0 0 16px;
    font-size: 14px;
    line-height: 1.6;
    color: var(--app-color-text-secondary);
  }

  // 空态/游客态的行动入口：比常规按钮矮一档，避免抢夺页面主内容
  &__action {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 38px;
    padding: 0 24px;
    font-size: 14px;
    text-decoration: none;
  }
}
</style>

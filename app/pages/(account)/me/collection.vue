<script setup lang="ts">
import type { DishDetail } from '#shared/schemas/dish'
import { MEAL_LABELS } from '#shared/utils/dish'

// 「我的菜」：把「喜欢」与「不感兴趣」两份清单收进同一个页面的两个页签，每行都能直接切换状态。
// 之前只有「不感兴趣的菜」页，想看的收藏菜只能从底部「收藏」tab 进，「我的」页里没有入口，
// 管理口味要跑两个地方；合并后一处就能看全，也能就地互相切换（喜欢 ⇄ 不喜欢 ⇄ 普通）。
// 状态定义与互斥规则见 useDishState，列表数据来自 useFavorites / useFeedback 的共享状态。
// KeepAlive 缓存列表；从详情页、首页、AI 聊天切回来会强制刷新，避免看到旧数据。

definePageMeta({ keepalive: true })

usePageSeo({
  title: '我的菜',
  description: '查看收藏（喜欢）的菜和标记为不感兴趣的菜，可在两种状态之间切换或恢复为普通。',
})

const route = useRoute()
const router = useRouter()
const { session, requireLogin } = useAuth()
const { dishes, loaded: likesLoaded, loadFavorites } = useFavorites()
const { items, loaded: dislikesLoaded, loadFeedback } = useFeedback()
const { setState } = useDishState()
const { categoryName, loadCategories } = useCategories()

type TabKey = 'like' | 'dislike'

/**
 * 当前页签。初始值读地址栏的 ?tab=：
 * 「我的」页入口指向本页时用这个参数落到对应清单。非法值一律回落到「喜欢」，
 * 避免手改地址后出现空白页签。
 */
const activeTab = ref<TabKey>(route.query.tab === 'dislike' ? 'dislike' : 'like')

// 页签与地址栏双向同步：手动切换后把 ?tab= 写回地址，下次从同一入口进来仍停在上次看的那一份；
// 用 replace 不额外产生历史记录。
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

/** 两份清单各自的加载态：页签切换时另一份不该跟着转圈。 */
const likesLoading = ref(false)
const dislikesLoading = ref(false)
/** 正在切换状态的行（菜品 id）：锁住整行按钮，避免连点发出两次相反的请求。 */
const busyId = ref<string | null>(null)

/** 拉喜欢清单。失败静默：列表退化成空态即可，辅助信息不该弹错打断用户。 */
async function loadLikes(force = false) {
  likesLoading.value = true
  try {
    await loadFavorites(force)
  } catch {
    // 忽略：下面的空态文案仍然可用
  } finally {
    likesLoading.value = false
  }
}

/** 拉不感兴趣清单。这是本页的主内容之一，失败要给用户明确提示。 */
async function loadDislikes(force = false) {
  dislikesLoading.value = true
  try {
    await loadFeedback(force)
  } catch (err: unknown) {
    showToast((err as Error).message || '加载失败，请稍后再试')
  } finally {
    dislikesLoading.value = false
  }
}

/**
 * 两份清单一起拉。数据量都很小，并行取回比「切到页签才加载」简单，
 * 切换时的按钮选中态也不会出现延迟。
 */
function loadAll(force = false) {
  if (!session.loggedIn.value) return Promise.resolve()
  return Promise.all([loadLikes(force), loadDislikes(force)])
}

onMounted(() => {
  loadCategories().catch(() => {})
  loadAll()
})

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
 * 切换某道菜的状态（喜欢 / 不喜欢 / 普通）。
 * 三态互斥由服务端保证（收藏会清掉 DISLIKE，DISLIKE 会清掉收藏），这里只管调用与提示。
 * 切换成功后这一行会自己从当前页签消失、出现在另一个页签里——列表由共享状态驱动。
 */
async function switchState(dish: DishDetail, next: 'like' | 'dislike' | 'none') {
  if (busyId.value) return
  busyId.value = dish.id
  try {
    const result = await setState(dish, next)
    // 未登录时状态不会变（composable 内部已跳登录页），不要提示成功
    if (result !== next) return
    showToast(
      next === 'like'
        ? '已喜欢，可在「喜欢」页签查看'
        : next === 'dislike'
          ? '已标记不感兴趣，7 天内不再推荐'
          : '已恢复为普通菜品',
    )
  } catch (err: unknown) {
    showToast((err as Error).message || '操作失败，请稍后再试')
  } finally {
    busyId.value = null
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
        <p class="collection__empty-text">登录后查看喜欢的菜和不感兴趣的菜</p>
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
            v-if="likesLoading && !likesLoaded"
            class="collection__loading"
            type="spinner"
            color="var(--app-color-primary)"
          />

          <div v-else-if="dishes.length" class="app-card collection__card">
            <div v-for="dish in dishes" :key="dish.id" class="collection__row">
              <!-- 点菜名进详情页看做法；状态操作走右侧按钮，@click.stop 避免误跳 -->
              <div class="collection__info" @click="router.push(`/dishes/${dish.id}`)">
                <p class="collection__name">{{ dish.name }}</p>
                <p class="collection__meta">
                  {{ categoryName(dish.categoryId) }} · {{ MEAL_LABELS[dish.mealType] }}
                </p>
              </div>
              <div class="collection__ops">
                <van-button
                  class="app-btn app-btn--outline-neutral collection__op"
                  :disabled="busyId !== null"
                  @click.stop="switchState(dish, 'none')"
                >
                  取消
                </van-button>
                <van-button
                  class="app-btn app-btn--outline-danger collection__op"
                  :disabled="busyId !== null"
                  @click.stop="switchState(dish, 'dislike')"
                >
                  不喜欢
                </van-button>
              </div>
            </div>
          </div>

          <!-- 空态不用 van-empty 的灰色插画，改成一句说明 + 一个行动入口，和整页纸张语言一致 -->
          <div v-else class="collection__empty">
            <p class="collection__empty-text">还没有喜欢的菜，去菜品库发现喜欢的菜吧</p>
            <NuxtLink to="/dishes" class="app-btn app-btn--outline-primary collection__action">
              去逛逛菜品库
            </NuxtLink>
          </div>
        </van-tab>

        <van-tab
          name="dislike"
          :title="items.length ? `不感兴趣 ${items.length}` : '不感兴趣'"
        >
          <p class="collection__tip">标记后 7 天内不再推荐这道菜，随时可以在这里撤销或改成喜欢。</p>

          <van-loading
            v-if="dislikesLoading && !dislikesLoaded"
            class="collection__loading"
            type="spinner"
            color="var(--app-color-primary)"
          />

          <template v-else>
            <!-- 一行一条记录，整组共用一张奶油卡片，靠 1px 分割线分界 -->
            <div v-if="items.length" class="app-card collection__card">
              <div v-for="item in items" :key="item.dish.id" class="collection__row">
                <div class="collection__info" @click="router.push(`/dishes/${item.dish.id}`)">
                  <p class="collection__name">{{ item.dish.name }}</p>
                  <p class="collection__meta">
                    反馈于 {{ item.createdAt.slice(0, 10) }}，7 天内不再出现在推荐里
                  </p>
                </div>
                <div class="collection__ops">
                  <van-button
                    class="app-btn app-btn--outline-neutral collection__op"
                    :disabled="busyId !== null"
                    @click.stop="switchState(item.dish, 'none')"
                  >
                    撤销
                  </van-button>
                  <van-button
                    class="app-btn app-btn--outline-primary collection__op"
                    :disabled="busyId !== null"
                    @click.stop="switchState(item.dish, 'like')"
                  >
                    喜欢
                  </van-button>
                </div>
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

  &__tip {
    margin: 12px 2px 12px;
    font-size: 12px;
    line-height: 1.6;
    color: var(--app-color-text-secondary);
  }

  &__card {
    margin-top: 12px;
    overflow: hidden;
  }

  &__row {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 12px;

    // 用相邻兄弟画分割线，最后一行不会多出一条悬空的线
    & + & {
      border-top: 1px solid var(--app-color-line);
    }
  }

  &__info {
    flex: 1;
    min-width: 0;
    cursor: pointer;

    &:active {
      opacity: 0.6;
    }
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
    margin: 3px 0 0;
    overflow: hidden;
    font-size: 11px;
    line-height: 1.5;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--app-color-text-secondary);
  }

  // 两个状态操作并排。按钮要比通用 .app-btn 矮一档，
  // 否则 46px 的行内按钮会把每一行撑成一大块，一屏只看得到三四条
  &__ops {
    display: flex;
    flex: none;
    gap: 6px;
  }

  &__op {
    height: 30px;
    padding: 0 10px;
    font-size: 12px;
    letter-spacing: 0;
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

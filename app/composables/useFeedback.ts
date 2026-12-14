// app/composables/useFeedback.ts
// 「不感兴趣」的标记、撤销与列表（PREF-11）。首页 / 详情页 / AI 聊天 / 「我的菜」共用同一份
// useState 列表：任何一处标记或撤销，其它页面的按钮选中态与列表都能立刻跟上，
// 不需要各页面各写一套请求和状态。

import type { DishDetail } from '#shared/schemas/dish'
import type { FeedbackItem } from '#shared/schemas/feedback'
import { feedbackListResultSchema, feedbackOkSchema } from '#shared/schemas/feedback'

export function useFeedback() {
  const { session, requireLogin } = useAuth()
  const items = useState<FeedbackItem[]>('app-feedback-items', () => [])
  const loaded = useState<boolean>('app-feedback-loaded', () => false)

  /**
   * 拉取「不感兴趣」列表（只含 DISLIKE，7 天窗口由服务端判定）。
   * 未登录直接清空；force=true 用于重新进入页面时刷新。
   * 401 时 apiFetch 已把前端登录态刷成游客，这里静默清空而不是抛错。
   */
  async function loadFeedback(force = false) {
    if (!session.loggedIn.value) {
      items.value = []
      loaded.value = false
      return
    }
    if (loaded.value && !force) return
    try {
      const data = await apiFetch('/api/feedback', feedbackListResultSchema)
      items.value = data.items
      loaded.value = true
    } catch (err: unknown) {
      if ((err as { statusCode?: number })?.statusCode !== 401) throw err
      items.value = []
      loaded.value = false
    }
  }

  /** 当前这道菜是否被标记为「不感兴趣」。 */
  function isDisliked(dishId: string): boolean {
    return items.value.some((item) => item.dish.id === dishId)
  }

  /**
   * 标记不感兴趣。需要登录：游客没有账号承载长期偏好，未登录时 requireLogin
   * 会跳登录页并带上 redirect，返回 false 让调用方停止后续 UI 更新。
   * 服务端会同时删掉这道菜的收藏（喜欢与不喜欢互斥），所以本地也要把它从反馈列表补上，
   * 否则页面上的按钮要等下一次请求才会变成选中态。
   */
  async function dislikeDish(dish: DishDetail): Promise<boolean> {
    if (!requireLogin()) return false
    await apiFetch('/api/feedback', feedbackOkSchema, {
      method: 'POST',
      body: { dishId: dish.id },
    })
    if (!isDisliked(dish.id)) {
      items.value = [{ dish, createdAt: new Date().toISOString() }, ...items.value]
    }
    return true
  }

  /** 撤销不感兴趣（幂等）：记录不存在也返回成功，页面可以直接从列表移除。 */
  async function undoDislike(dishId: string): Promise<void> {
    await apiFetch(`/api/feedback/${dishId}`, feedbackOkSchema, { method: 'DELETE' })
    dropLocal(dishId)
  }

  /**
   * 只做本地移除，不发请求。
   * 用在「改为喜欢」之后：收藏接口已经在服务端删掉了 DISLIKE 记录，
   * 再发一次 DELETE 只是多一个网络往返。
   */
  function dropLocal(dishId: string) {
    items.value = items.value.filter((item) => item.dish.id !== dishId)
  }

  /** 退出登录或切换账号时清空，防止上一个账号的数据残留。 */
  function clearFeedback() {
    items.value = []
    loaded.value = false
  }

  return {
    items,
    loaded,
    loadFeedback,
    isDisliked,
    dislikeDish,
    undoDislike,
    dropLocal,
    clearFeedback,
  }
}

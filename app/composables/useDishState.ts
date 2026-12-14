// app/composables/useDishState.ts
// 「喜欢 / 不喜欢 / 普通」三态的统一切换入口。
//
// 为什么需要它：喜欢存在 Favorite 表、不喜欢存在 DishFeedback 表，但用户心智里它们是
// 同一道菜的三种互斥状态。如果每个页面各写一遍「先取消收藏再标不喜欢」，
// 迟早会漏掉一步，出现「喜欢列表和不感兴趣列表同时有这道菜」的矛盾展示。
// 服务端已经保证了互斥（PUT 收藏会清掉 DISLIKE，POST DISLIKE 会清掉收藏），
// 这里只负责把前端两份缓存一起改掉，让按钮和列表立刻反映新状态。
//
// 三个状态的定义：
// - like    有收藏（收藏即喜欢，会参与推荐软加权）
// - dislike 标记了「不感兴趣」（7 天内被推荐硬排除）
// - none    两者都没有，就是普通菜品

import type { DishDetail } from '#shared/schemas/dish'

export type DishState = 'like' | 'dislike' | 'none'

export function useDishState() {
  const { isFavorite, favorite, unfavorite } = useFavorites()
  const { isDisliked, dislikeDish, undoDislike, dropLocal } = useFeedback()

  /**
   * 当前状态。喜欢优先：服务端保证两者不会并存，
   * 但前端缓存可能有一瞬间不同步，先判喜欢能避免把刚收藏的菜显示成「不喜欢」。
   */
  function stateOf(dishId: string): DishState {
    if (isFavorite(dishId)) return 'like'
    if (isDisliked(dishId)) return 'dislike'
    return 'none'
  }

  /**
   * 切到目标状态，返回切换后的真实状态。
   * 返回状态而不是 void：未登录时内部会跳登录页并放弃写入，
   * 调用方拿真实状态和期望值比较，就不会弹出「已喜欢」的假提示。
   */
  async function setState(dish: DishDetail, next: DishState): Promise<DishState> {
    if (stateOf(dish.id) === next) return next

    if (next === 'like') {
      // 服务端会把 DISLIKE 一起删掉，本地只需把它从反馈列表摘掉
      await favorite(dish)
      dropLocal(dish.id)
    } else if (next === 'dislike') {
      // 服务端会把收藏一起删掉，本地同步移除，两个列表都不会同时留着它
      const ok = await dislikeDish(dish)
      if (!ok) return stateOf(dish.id)
      if (isFavorite(dish.id)) await unfavorite(dish.id)
    } else {
      // 回到普通：两个接口都幂等，谁存在就删谁
      if (isFavorite(dish.id)) await unfavorite(dish.id)
      if (isDisliked(dish.id)) await undoDislike(dish.id)
    }

    return stateOf(dish.id)
  }

  return { stateOf, setState }
}

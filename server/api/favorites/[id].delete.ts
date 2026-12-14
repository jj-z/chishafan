// 取消收藏接口：DELETE /api/favorites/:id。
// 幂等（FAV-02）：记录不存在时也返回成功，不报错。
//
// 收藏与「喜欢」（DishFeedback.LIKE）同源，所以取消收藏时要一起删掉 LIKE 反馈：
// 否则这道菜已经不在「喜欢」列表里，推荐却还在按「喜欢」给它加权，状态对不上。
// 只删 LIKE，不碰 DISLIKE——用户可能刚把它标记为「不感兴趣」，那是另一份独立状态。

import { favoriteOkSchema } from '../../../shared/schemas/favorite'
import { dishParamsSchema } from '../../../shared/schemas/dish'

export default defineEventHandler(async (event) => {
  const user = await requireActiveUser(event)
  const params = validateParams(event, dishParamsSchema)

  await prisma.$transaction([
    // deleteMany 在记录不存在时返回 count=0，不会抛错，正好满足幂等要求。
    prisma.favorite.deleteMany({
      where: { userId: user.id, dishId: params.id },
    }),
    prisma.dishFeedback.deleteMany({
      where: { userId: user.id, dishId: params.id, action: 'LIKE' },
    }),
  ])

  return assertResponse(favoriteOkSchema, { favorite: false }, '取消收藏')
})

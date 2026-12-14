// 收藏接口：PUT /api/favorites/:id（收藏）。
// 幂等：同一用户对同一菜品收藏多次不会重复记录（FAV-01/03 由 @@unique 兜底）。
//
// 「收藏」就是用户心智里的「喜欢」，所以这里同时维护 DishFeedback：
// - 写一条 LIKE 反馈，让推荐对这道菜软加权（PREF-12）；
// - 删掉同一道菜的 DISLIKE，否则会出现「既喜欢又不喜欢」的矛盾状态
//   （一端在推荐里被硬排除，另一端又出现在「喜欢」列表里）。
// 这三步放在同一个事务里，避免收藏成功但状态互斥没生效的中间态。

import { favoriteOkSchema } from '../../../shared/schemas/favorite'
import { dishParamsSchema } from '../../../shared/schemas/dish'

export default defineEventHandler(async (event) => {
  const user = await requireActiveUser(event)
  const params = validateParams(event, dishParamsSchema)

  // 菜品必须存在且可见，避免给下架菜建收藏脏数据。
  const dish = await prisma.dish.findFirst({
    where: { id: params.id, deletedAt: null, isPublished: true },
    select: { id: true },
  })
  if (!dish) throw createError({ statusCode: 404, statusMessage: '菜品不存在或已下架' })

  await prisma.$transaction([
    // upsert 同时覆盖「已存在」和「新建」两种情况，配合唯一索引天然幂等。
    prisma.favorite.upsert({
      where: { userId_dishId: { userId: user.id, dishId: dish.id } },
      update: {},
      create: { userId: user.id, dishId: dish.id },
    }),
    // 收藏即喜欢：LIKE 反馈只服务推荐加权，重复收藏视为重新表达偏好（刷新 7 天窗口）。
    prisma.dishFeedback.upsert({
      where: { userId_dishId_action: { userId: user.id, dishId: dish.id, action: 'LIKE' } },
      update: { createdAt: new Date() },
      create: { userId: user.id, dishId: dish.id, action: 'LIKE' },
    }),
    prisma.dishFeedback.deleteMany({
      where: { userId: user.id, dishId: dish.id, action: 'DISLIKE' },
    }),
  ])

  return assertResponse(favoriteOkSchema, { favorite: true }, '收藏')
})

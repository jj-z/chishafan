// 配额计算的纯函数（D6）。
// 额度默认值与自然日 key 直接决定「用户什么时候被限制」，必须可预期。

import { afterEach, describe, expect, it } from 'vitest'
import { quotaDay, toQuotaSnapshot, tokenLimitFor } from '../../server/utils/quotaMath'

describe('tokenLimitFor', () => {
  const original = { ...process.env }

  afterEach(() => {
    process.env = { ...original }
  })

  it('默认用户 5 万、游客 2 万（单轮约 5k token，游客至少能聊 4 轮）', () => {
    delete process.env.NUXT_AI_DAILY_TOKEN_USER
    delete process.env.NUXT_AI_DAILY_TOKEN_GUEST
    expect(tokenLimitFor('u1')).toBe(50_000)
    expect(tokenLimitFor(null)).toBe(20_000)
  })

  it('环境变量可覆盖，非法值回退默认', () => {
    process.env.NUXT_AI_DAILY_TOKEN_USER = '80000'
    expect(tokenLimitFor('u1')).toBe(80_000)

    process.env.NUXT_AI_DAILY_TOKEN_GUEST = 'abc'
    expect(tokenLimitFor(null)).toBe(20_000)
  })
})

describe('quotaDay', () => {
  // 用 UTC 时刻表达「北京时间几点」，这样断言与跑测试机器的时区无关。
  it('按东八区日历日算：北京 23:59 仍属于当天', () => {
    // 2026-11-19T15:59:00Z = 北京时间 23:59
    expect(quotaDay(new Date('2026-11-19T15:59:00Z'))).toBe('2026-11-19')
  })

  it('北京时间零点整立即换日（额度 0 点解绑，而不是早上 8 点）', () => {
    // 2026-11-19T15:59:59Z = 北京 23:59:59 → 当天
    expect(quotaDay(new Date('2026-11-19T15:59:59Z'))).toBe('2026-11-19')
    // 2026-11-19T16:00:00Z = 北京 20 日 00:00 → 立刻换日，额度自动清零
    expect(quotaDay(new Date('2026-11-19T16:00:00Z'))).toBe('2026-11-20')
  })

  it('结果与服务器时区无关：UTC 机器上也按北京日期算', () => {
    // 2026-11-19T17:00Z 在 UTC 机器上本地日期是 19 日，北京已是 20 日 01:00。
    // 如果实现改回「服务器本地时区」，这条会失败——正是容器 TZ=UTC 时的坑。
    expect(quotaDay(new Date('2026-11-19T17:00:00Z'))).toBe('2026-11-20')
  })
})

describe('toQuotaSnapshot', () => {
  it('剩余额度不允许为负', () => {
    expect(toQuotaSnapshot(120, 100)).toEqual({ used: 120, limit: 100, remaining: 0 })
  })

  it('非法已用量按 0 处理', () => {
    expect(toQuotaSnapshot(Number.NaN, 100)).toEqual({ used: 0, limit: 100, remaining: 100 })
  })
})

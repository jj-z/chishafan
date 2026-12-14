// 配额计算中的纯函数（D6）。
// 单独成模块是为了能在不连数据库的前提下单测（pitfalls #12）。

// 额度按「一次完整问答」估算：Agent 决策一次约 2k prompt token，加上流式作答，
// 单轮实测约 5k。游客 5k 只够问一次，明显不可用，因此游客额度按 4 轮左右给。
const DEFAULT_USER_TOKENS = 50_000
const DEFAULT_GUEST_TOKENS = 20_000

function limitFromEnv(key: string, fallback: number): number {
  const raw = process.env[key]
  const value = raw ? Number.parseInt(raw, 10) : Number.NaN
  return Number.isFinite(value) && value > 0 ? value : fallback
}

/** 按登录态取每日 token 上限。登录用户按账号，游客按 IP。 */
export function tokenLimitFor(userId: string | null): number {
  return userId
    ? limitFromEnv('NUXT_AI_DAILY_TOKEN_USER', DEFAULT_USER_TOKENS)
    : limitFromEnv('NUXT_AI_DAILY_TOKEN_GUEST', DEFAULT_GUEST_TOKENS)
}

/**
 * 每日额度重置所用的时区：固定东八区。
 *
 * 为什么不用服务器本地时区：容器默认是 UTC，按本地日期算会变成「北京时间 08:00 才重置」，
 * 用户熬夜到 0 点发现额度没恢复。固定时区后，无论部署在什么时区的机器上，
 * 额度都在北京时间 00:00（零点）自动清零，与「每日额度」的产品口径一致。
 * 中国不使用夏令时，固定 UTC+8 不会出现偏移问题。
 */
const QUOTA_TIME_ZONE = 'Asia/Shanghai'

/**
 * 东八区日历日（YYYY-MM-DD），作为每日 token 额度与请求次数的 key。
 * 跨天时 key 变化即自动从 0 计数，因此不需要定时任务去「解绑」额度。
 * en-CA 的短日期格式恰好是 YYYY-MM-DD，配合 timeZone 直接得到目标日历日。
 */
export function quotaDay(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: QUOTA_TIME_ZONE }).format(now)
}

export interface TokenQuotaSnapshot {
  used: number
  limit: number
  remaining: number
}

/** 把已用量归一成对外快照；非法值按 0 处理，剩余不允许为负。 */
export function toQuotaSnapshot(used: number, limit: number): TokenQuotaSnapshot {
  const safeUsed = Number.isFinite(used) ? used : 0
  return { used: safeUsed, limit, remaining: Math.max(0, limit - safeUsed) }
}

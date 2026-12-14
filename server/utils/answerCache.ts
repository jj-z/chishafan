// 同日同问题的答案缓存 key 与「刷新意图」判断（纯函数，便于单测）。
//
// 为什么需要缓存：同一天里用户常常重复问同一句（清空对话后再点同一条引导语、
// 或者换个设备用同一个账号再问一遍），每次都完整跑一遍 Agent 至少花 2k token。
// 命中缓存直接复用结论，成本降到一次数据库查询。
//
// 为什么 key 要带历史摘要：同一句话在不同上下文里答案本就不同
// （上一轮已经推荐过 A，这一轮再说「来点清淡的」不应重复 A）。
// 只有「主体 + 问题 + 历史」三者完全一致才算同一个请求。

import { createHash } from 'node:crypto'

/** 去掉所有空白：中文提问常被输入法插入空格，「今天 吃什么」与「今天吃什么」应算同一句。 */
export function normalizeQuestion(message: string): string {
  return message.replace(/\s+/g, '')
}

/**
 * 判断用户是否要求「再换一批」。这类请求必须绕过缓存，
 * 否则用户点「换一套」永远看到同一套菜。
 */
export function isRefreshIntent(message: string): boolean {
  return /(换一|换套|换个|换些|再来|再推荐|别的|其他|另外|重新|还有)/.test(message)
}

/**
 * 生成缓存 key：主体 + 归一化问题 + 历史内容的摘要。
 * 用 sha256 而不是直接拼字符串：历史可能很长，落库的 key 需要定长。
 */
export function buildAnswerCacheKey(
  subjectKey: string,
  message: string,
  history: Array<{ role: string; content: string }>,
): string {
  const payload = JSON.stringify({
    subject: subjectKey,
    question: normalizeQuestion(message),
    history: history.map((item) => `${item.role}:${normalizeQuestion(item.content)}`),
  })
  return createHash('sha256').update(payload).digest('hex')
}

// 同日答案缓存的纯逻辑：key 生成与「换一套」刷新意图识别（REC-15）。
// 缓存命中与否完全由 key 决定，所以这里覆盖的关键点是「什么时候算同一个请求」。

import { describe, expect, it } from 'vitest'
import {
  buildAnswerCacheKey,
  isRefreshIntent,
  normalizeQuestion,
} from '../../server/utils/answerCache'

describe('normalizeQuestion', () => {
  it('去掉所有空白，避免同一句话因空格不同算两次', () => {
    expect(normalizeQuestion('  今天   吃 什么 ')).toBe('今天吃什么')
    expect(normalizeQuestion('今天吃什么')).toBe('今天吃什么')
  })
})

describe('isRefreshIntent', () => {
  it('识别「换一套」这类刷新意图', () => {
    expect(isRefreshIntent('换一套')).toBe(true)
    expect(isRefreshIntent('再来一个')).toBe(true)
    expect(isRefreshIntent('还有别的吗')).toBe(true)
    expect(isRefreshIntent('重新推荐')).toBe(true)
  })

  it('普通提问不算刷新', () => {
    expect(isRefreshIntent('今天吃什么')).toBe(false)
    expect(isRefreshIntent('不要辣，清淡点')).toBe(false)
  })
})

describe('buildAnswerCacheKey', () => {
  const history = [{ role: 'user', content: '今天吃什么' }]

  it('同一主体、同一问题、同一历史得到同一个 key', () => {
    expect(buildAnswerCacheKey('user:u1', '今天吃什么', history)).toBe(
      buildAnswerCacheKey('user:u1', '今天吃什么', history),
    )
  })

  it('空白差异不影响命中', () => {
    expect(buildAnswerCacheKey('user:u1', '今天  吃什么', history)).toBe(
      buildAnswerCacheKey('user:u1', '今天吃什么', history),
    )
  })

  it('不同主体不共用缓存', () => {
    expect(buildAnswerCacheKey('user:u1', '今天吃什么', history)).not.toBe(
      buildAnswerCacheKey('user:u2', '今天吃什么', history),
    )
  })

  it('历史不同则视为不同请求', () => {
    expect(buildAnswerCacheKey('user:u1', '来点清淡的', [])).not.toBe(
      buildAnswerCacheKey('user:u1', '来点清淡的', history),
    )
  })
})

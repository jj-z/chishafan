// app/composables/useApi.ts
// 带 Zod 校验的 $fetch 封装。项目所有自定义接口的响应都必须过一遍 schema：
// 类型直接由 schema 推导，前后端不会各写一份漂移的类型；结构不符时提前抛错，
// 避免脏数据悄悄流进页面后在渲染阶段才暴露。

import type { z } from 'zod'

/** $fetch 抛出的 FetchError 里我们关心的字段。 */
interface FetchErrorLike {
  statusCode?: number
  statusMessage?: string
  message?: string
  data?: { statusMessage?: string; message?: string }
}

/**
 * 把 FetchError 转成可直接展示的中文 Error。
 *
 * 为什么需要它：$fetch 的原始 message 是 `[GET] "/api/me/summary": 401` 这类调试信息，
 * 直接 showToast 给用户既看不懂也不礼貌；服务端写在 statusMessage 里的中文才是给用户看的。
 * 转换时把 statusCode / data 原样带到新错误上，页面里已有的 404、409 等分支判断不受影响。
 */
function toReadableError(err: unknown): Error {
  const e = err as FetchErrorLike
  const message =
    e?.data?.statusMessage || e?.data?.message || e?.statusMessage || '网络异常，请稍后再试'
  const readable = new Error(message) as Error & { statusCode?: number; data?: unknown }
  readable.statusCode = e?.statusCode
  readable.data = e?.data
  return readable
}

/**
 * 请求并校验响应。options 复用 $fetch 的参数（method / body / query 等）。
 * 校验失败抛出普通 Error，调用方用 showToast 展示即可。
 */
export async function apiFetch<T extends z.ZodTypeAny>(
  url: string,
  schema: T,
  options: Parameters<typeof $fetch>[1] = {},
): Promise<z.infer<T>> {
  // SSR 阶段必须用 useRequestFetch 转发浏览器带来的 Cookie：全局 $fetch 在服务端是
  // 一次「内部请求」，不带原始请求头，/api/admin/* 这类需登录接口会直接 401，
  // 导致后台页面在服务端渲染时整页失败。客户端仍走全局 $fetch。
  const fetcher = import.meta.server ? useRequestFetch() : $fetch
  let payload: unknown
  try {
    payload = await fetcher(url, options)
  } catch (err: unknown) {
    // 401 表示会话已被服务端判定失效（账号注销 / 改密后会话版本不一致）。
    // 此时 cookie 里的用户还在，前端仍认为「已登录」，会渲染出既没有数据也没有登录入口的
    // 空页面，并持续发 401 请求。所以在客户端主动刷新一次登录态，让页面回落到游客视图。
    if (import.meta.client && (err as FetchErrorLike)?.statusCode === 401) {
      await useUserSession().fetch()
    }
    throw toReadableError(err)
  }

  const result = schema.safeParse(payload)
  if (!result.success) {
    // 这里只描述“响应结构不符”，不伪装成服务端 5xx：它只是前端自检。
    throw new Error(`接口响应不符合约定：${result.error.issues[0]?.message ?? '未知错误'}`)
  }
  return result.data
}

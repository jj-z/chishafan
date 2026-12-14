// server/utils/recommendParse.ts
// AI 推荐回复的菜品标记解析与正文清洗（domain REC-02）。
//
// 为什么单独抽成模块：
// 这段逻辑只依赖输入字符串与候选清单，不碰数据库、不发外部请求，是典型的纯函数。
// 抽出来后可以在不启动 Nuxt / 不连数据库的情况下做单元测试，
// 覆盖「菜名匹配容错」「内部 id 兜底清洗」「标记解析失败回退纯文本」等容易回归的边界。

import type { RecommendCandidate } from './dish'

/**
 * 归一化菜名用于比对：去掉空白与常见中文标点，忽略大小写。
 * 模型常把「螺蛳粉」写成「螺 蛳 粉」或加「（招牌）」后缀，归一化后再比对容忍这类改写。
 */
export function normalizeName(name: string): string {
  return name.replace(/[\s（）()【】[\]·・,，、。!！?？:：]/g, '').toLowerCase()
}

/**
 * 把标记里的菜名映射回候选菜品（REC-02）。
 * 匹配顺序：规范化后完全相等 → 互相包含（模型常加后缀）。
 * 匹配不到直接返回 undefined，绝不让模型编造的菜名进入结果。
 */
export function matchCandidateByName(
  raw: string,
  candidates: RecommendCandidate[],
): RecommendCandidate | undefined {
  const target = normalizeName(raw)
  if (!target) return undefined
  return (
    candidates.find((c) => normalizeName(c.name) === target) ??
    candidates.find((c) => {
      const name = normalizeName(c.name)
      return name.includes(target) || target.includes(name)
    })
  )
}

/** 本轮辣度区间，取值对应 SPICY_LABELS 的 0~3 档（不辣 / 微辣 / 中辣 / 特辣）。 */
export interface SpicyRange {
  /** 至少要多少辣：用户说「要微辣」时不能给不辣的菜。 */
  min: number
  /** 最多能接受多少辣：用户说「不要辣」时不能再出现辣菜。 */
  max: number
}

/**
 * 从用户这一条消息里解析出「本轮想要的辣度区间」（PREF-03 的请求级叠加）。
 *
 * 为什么要用代码解析而不是交给模型传参：辣度是硬约束，实测模型会为了「下雨天驱寒」
 * 之类理由把用户明确说的「不要辣」放在一边，推荐出中辣菜。硬约束必须由服务端决定，
 * 不能依赖模型守规矩。
 *
 * 为什么是区间而不是单一上限：原实现只解析上限，「我要微辣的」会被理解成
 * 「不超过微辣」，而候选中辣度更低的菜全部合法，于是用户越强调要辣、拿到的越可能
 * 是一桌不辣的菜。改成 1~2 档后，既不会越过用户的忍受度，也不会掉回不辣。
 *
 * 判定顺序很关键：
 * 1. 「不要清淡」先于「清淡」：前者是想吃重口，按「想要清淡」处理会给出完全相反的推荐；
 * 2. 「不要辣」先于「太辣」：前者是 0 档硬约束，后者只是嫌辣、可接受 0~1 档；
 * 3. 「不要辣」要求否定词与「辣」相邻，所以「不要太辣」不会被误判成 0 档。
 *
 * 返回 undefined 表示用户没有表达辣度要求，由调用方沿用默认区间。
 */
export function parseSpicyRange(message: string): SpicyRange | undefined {
  const text = message.replace(/\s/g, '')
  // 明确不要清淡 = 想重口，必须排在「清淡」之前
  if (/(不要|不吃|不想吃|别|拒绝).{0,2}清淡/.test(text)) return { min: 1, max: 3 }
  // 0 档：明确不要辣（「不要太辣」不在此列：两者字面不相邻）
  if (/(不要|别|不吃|不想吃|不能吃|吃不了|受不了|怕|戒|忌|免|无)辣|不辣|零辣/.test(text)) {
    return { min: 0, max: 0 }
  }
  // 重口：从 2 档起放宽，避免「特辣」在菜品库里直接筛空
  if (/变态辣|爆辣|特辣|重辣|超辣|巨辣/.test(text)) return { min: 2, max: 3 }
  if (/中辣/.test(text)) return { min: 2, max: 2 }
  // 微辣放宽到 1~2 档：菜品库里恰好是 1 档的主菜很少，严格 1 档会把候选筛空
  if (/微辣|小辣|少辣|少放辣|辣椒少|一点点辣/.test(text)) return { min: 1, max: 2 }
  if (/太辣/.test(text)) return { min: 0, max: 1 }
  if (/清淡|温和|不油腻/.test(text)) return { min: 0, max: 1 }
  // 只说「想吃辣的」：要求有辣度，但不强求到中辣
  if (/想吃.{0,2}辣|要辣|来点辣|辣的|辣一点|辣些/.test(text)) return { min: 1, max: 3 }
  return undefined
}

/** 推荐工具接受的餐别。LATE_NIGHT 来自 get_current_time 的 mealPeriod，
 * 模型会原样传给工具；菜品本身只分早/午/晚/不限。 */
const ALLOWED_MEAL_TYPES = ['BREAKFAST', 'LUNCH', 'DINNER', 'LATE_NIGHT', 'ANY']

/**
 * 关键词里的泛词：工具是拿 keyword 去菜名/标签/食材里做子串匹配的，
 * 「推荐」「类似」「换一个」这类词 100% 命中不了，只会让每轮都显示「未完全匹配」。
 * 实测模型会把用户原话整句塞进 keyword，所以必须在服务端洗掉。
 */
const GENERIC_KEYWORD_PATTERN =
  /推荐|类似|差不多|一样|菜品|换一|换个|换套|别的|其他|随便|都行|什么|啥|来点|来一|想吃|一下|一点|一些|吃/g

/** 辣度档位词：辣度已由 parseSpicyRange 解析成区间硬过滤，不该再当关键词用。 */
const SPICY_KEYWORD_PATTERN = /(微|中|特|重|超|巨|爆|变态|一点点|小)辣|少辣|不辣|辣度|辣的/g

/**
 * 清洗模型传来的关键词：去掉泛词与辣度档位词，只保留真实的口味/食材信息。
 * 洗空说明这句话里没有可匹配的内容，调用方应丢弃 keyword 字段而不是传空串。
 *
 * 注意只删「菜」「辣」这类单独成词的情况，不能无差别删字：
 * 「白菜」「辣子鸡」里的字要保留，否则关键词会把真实菜名/食材改坏。
 */
export function cleanKeyword(raw: string): string {
  return raw
    .replace(SPICY_KEYWORD_PATTERN, '')
    .replace(GENERIC_KEYWORD_PATTERN, '')
    .replace(/[\s,，。、!！?？:：的]/g, '')
}

/**
 * 清洗模型传给 recommend_dishes 的参数，避免一次「手抖」搞挂整轮推荐。
 *
 * 实测 glm-4-flash 约 20% 的概率会传 `keyword: ""`（没有筛选意图时给了空串），
 * 也可能多塞一个 schema 里没声明的字段，甚至把用户原话整句（「类似」「微辣」）
 * 当成关键词。这些都属于「无害的多余输入」：
 * - keyword 先清洗泛词与辣度词，洗完为空就丢弃，让 zod 的 optional 兜底；
 * - limit 传成数字字符串（如 "3"）时转回 number，传成非法值时丢弃；
 * - mealType 传了枚举外的值（如 "SNACK"）时丢弃，让工具按时间自己推断餐别，
 *   而不是整轮推荐失败——餐别本来就是软筛选，猜错也不该让用户拿不到菜；
 * - 未知字段原样保留，交给 zod 默认行为（忽略）——多一个无关参数不该让用户啥也得不到。
 *
 * 返回值仍是 unknown，交给调用方用 zod 再校验一次，保证类型安全。
 */
export function normalizeRecommendArgs(raw: unknown): unknown {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return raw
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (key === 'keyword') {
      if (typeof value !== 'string') {
        out[key] = value
        continue
      }
      // 洗掉泛词与辣度档位词后为空，说明本来就没有真实的口味/食材信息，
      // 丢弃这个字段让 optional 兜底，而不是传空串触发 min(1) 校验失败。
      const cleaned = cleanKeyword(value)
      if (!cleaned || /^(辣|菜)+$/.test(cleaned)) continue
      out[key] = cleaned
      continue
    }
    if (key === 'mealType') {
      // 大小写写错（如 "dinner"）也顺手纠正，避免因为格式问题让推荐失败。
      const normalized = typeof value === 'string' ? value.trim().toUpperCase() : ''
      if (ALLOWED_MEAL_TYPES.includes(normalized)) out[key] = normalized
      continue
    }
    if (key === 'limit') {
      if (typeof value === 'number') {
        out[key] = value
        continue
      }
      // 模型偶尔把数字写成字符串，只接受纯数字串，其它情况丢弃让 optional 兜底。
      if (typeof value === 'string' && /^\d+$/.test(value)) {
        out[key] = Number(value)
        continue
      }
      continue
    }
    out[key] = value
  }
  return out
}

/**
 * 判断一条消息是否明显超出「吃啥饭」的业务边界（BOUND 规则）。
 *
 * 为什么用代码挡而不是只靠 prompt：实测模型会老老实实算 1+1、写小说，
 * 甚至因为「写 1 万字」把一次请求拖到 30s 超时。这类请求既不是产品能力，
 * 又白白烧掉 token，所以在调模型之前就用固定口径拒掉。
 *
 * 只拦「明显」的几类（数学算式、写作任务、翻译、编程、长篇字数要求），
 * 宁可漏拦也不误伤：像「想吃点酸辣粉」这种带数字/口味词的消息不能命中。
 */
const OFF_TOPIC_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  // 纯算式：1+1、3*7、1+1=几。整句必须「只有算式」，带口味描述的不算
  {
    pattern:
      /^[\s(（]*[\d.]+[\s]*[+\-*/×÷][\s]*[\d.]+[\s]*[=＝]?[\s]*(几|多少|等于几|等于多少)?[\s]*[?？]?[\s]*$/,
    label: '算术',
  },
  // 写东西：写小说/作文/论文/代码/脚本/邮件/文案/诗/故事/方案
  {
    pattern:
      /(写|生成|编).{0,12}(小说|作文|论文|代码|脚本|邮件|文案|诗歌|诗|故事|演讲稿|报告|方案)/,
    label: '写作',
  },
  // 长篇字数要求：字数不少于 1 万、至少 2000 字
  {
    pattern: /(字数|不少于|至少).{0,6}(\d+|[一二三四五六七八九十百千万]+).{0,3}字/,
    label: '长篇写作',
  },
  // 翻译/润色/改写
  { pattern: /(翻译|润色|改写|校对)(一下|成|为|这|下)/, label: '文本处理' },
  // 编程：写个函数、帮我 debug、报错怎么改
  {
    pattern: /(写|实现).{0,4}(函数|接口|组件|爬虫|正则)|debug|报错怎么|代码怎么改/i,
    label: '编程',
  },
]

/** 命中业务边界外的请求时返回类别（用于日志），否则返回 null。 */
export function detectOffTopic(message: string): string | null {
  const text = message.trim()
  if (!text) return null
  for (const { pattern, label } of OFF_TOPIC_PATTERNS) {
    if (pattern.test(text)) return label
  }
  return null
}

/** 出现在正文里的工具名：正常文案永远不该出现，出现即说明模型在复述调用过程。 */
const TOOL_NAME_PATTERN =
  /(recommend_dishes|get_current_time|get_weather|get_location|search_knowledge|record_feedback)/

/**
 * 去掉正文里「复述工具调用」的整行内容。
 *
 * 实测工具报错后模型会把调用过程写进回答，例如：
 *   已完成：2026-12-14 21:38
 *   recommend_dishes
 *   {"mealType":"LATE_NIGHT"}
 * 这些是调试信息，用户只该看到结论。只删「整行」而不是做局部替换，
 * 避免把正常句子里偶然出现的关键词也切坏。
 */
export function stripToolNarration(text: string): string {
  const kept = text.split(/\r?\n/).filter((line) => {
    const trimmed = line.trim()
    if (!trimmed) return true
    if (TOOL_NAME_PATTERN.test(trimmed)) return false
    // 整行就是一个 JSON 对象/数组（工具参数被原样贴了出来）
    if (/^[[{].*[}\]]$/.test(trimmed)) return false
    // 「已完成：<时间戳>」这类调用回执
    if (/^已完成\s*[:：]/.test(trimmed)) return false
    return true
  })
  // 删行后可能留下连续空行，压缩成一段，避免气泡里出现大块空白。
  return kept
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * 兜底清洗正文里残留的内部 id（如回复里出现「d15 螺蛳粉」）。
 * 理论上模型现在看不到 id，但历史对话内容或模型自行编造仍可能带上；
 * 长 id 优先替换，避免 d1 把 d15 拆成半截。
 */
export function stripInternalIds(text: string, candidates: RecommendCandidate[]): string {
  let out = text
  const ids = candidates.map((c) => c.id).sort((a, b) => b.length - a.length)
  for (const id of ids) {
    out = out.replace(new RegExp(`[\\[【（(]?\\b${id}\\b[\\]】）)]?\\s*`, 'gi'), '')
  }
  return out
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * 解析模型回复末尾的菜品标记，并清洗正文。
 * 返回「剥掉标记后的正文」（再做一次 id 兜底清洗）与「按菜名匹配到的候选菜品」
 * （保持模型给出的顺序、去重、最多 3 道）。
 *
 * 模型可能不守规矩（不输出标记 / 菜名写错 / JSON 不合法），这里必须容错：
 * 解析失败就当纯文本回复处理，绝不让模型编造的菜名进入结果。
 */
export function parseDishMarker(
  text: string,
  candidates: RecommendCandidate[],
): { text: string; dishes: RecommendCandidate[] } {
  const match = text.match(/<<DISHES:([\s\S]*?)>>/)
  const body = match ? text.slice(0, match.index) : text
  const picked: RecommendCandidate[] = []

  if (match) {
    // noUncheckedIndexedAccess 下 match[1] 类型是 string | undefined：
    // 该捕获组在正则里必然参与匹配，但编译器不知道，先收窄成 string 再用。
    const markerBody = match[1] ?? ''
    let names: string[] = []
    try {
      const parsed = JSON.parse(markerBody) as unknown
      if (Array.isArray(parsed)) names = parsed.filter((v): v is string => typeof v === 'string')
    } catch {
      // JSON 不合法时退一步：直接抓标记内容里的引号字符串。
      names = [...markerBody.matchAll(/"([^"]+)"/g)]
        .map((m) => m[1])
        .filter((v): v is string => typeof v === 'string')
    }
    for (const raw of names) {
      const hit = matchCandidateByName(raw, candidates)
      if (hit && !picked.some((p) => p.id === hit.id)) picked.push(hit)
      if (picked.length >= 3) break
    }
  }

  return { text: stripInternalIds(body, candidates), dishes: picked }
}

/** 菜品标记的起始串。模型约定在回答最后一行输出 <<DISHES:["菜名"]>>。 */
const MARKER_START = '<<DISHES:'

/**
 * 流式展示用：剥掉（可能还没输出完整的）菜品标记，返回可以推给用户看的前缀。
 *
 * 为什么需要流式版：parseDishMarker 只能等整段回答结束才清洗，而 delta 是边生成边推的，
 * 标记会先一步出现在气泡里；等到 result 事件再清，用户会看到标记闪一下，
 * 严重时（模型漏了标记、服务端兜底重写正文）整段已显示的话还会被覆盖。
 *
 * 结尾只是标记的前半截（"<"、"<<"、"<<DISH"）时先压住不推：
 * 下一块到达后要么继续压住，要么命中完整标记后整段丢弃。
 * 用纯函数 + 调用方记录「已推送长度」实现，避免为了流式引入可变状态。
 */
export function visibleStreamText(buffer: string): string {
  const idx = buffer.indexOf(MARKER_START)
  if (idx !== -1) return buffer.slice(0, idx)

  // 还没有完整标记：只有当末尾像标记开头时才截断，普通文本里的「<」保持原样。
  const lastLt = buffer.lastIndexOf('<')
  if (lastLt === -1) return buffer
  // 结尾可能是一串「<」（前端分块把 "<<" 拆开），要回到这串的起点整体判断，
  // 否则只截掉最后一个「<」，剩下的半截仍会漏到气泡里。
  let start = lastLt
  while (start > 0 && buffer[start - 1] === '<') start -= 1
  const tail = buffer.slice(start)
  return MARKER_START.startsWith(tail) ? buffer.slice(0, start) : buffer
}

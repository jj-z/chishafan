// AI 推荐回复解析与正文清洗（REC-02）。
// 核心目标：模型只能从候选清单里挑菜，编造的菜名必须被丢弃；
// 正文里残留的内部 id（如「d15 螺蛳粉」）必须清洗掉，不能暴露给用户。

import { describe, expect, it } from 'vitest'
import {
  detectOffTopic,
  matchCandidateByName,
  normalizeName,
  normalizeRecommendArgs,
  parseDishMarker,
  parseSpicyRange,
  stripInternalIds,
  stripToolNarration,
  visibleStreamText,
} from '../../server/utils/recommendParse'
import type { RecommendCandidate } from '../../server/utils/dish'

/** 构造一个候选菜品，只填测试需要的字段。 */
function candidate(partial: Partial<RecommendCandidate>): RecommendCandidate {
  return {
    id: 'd1',
    name: '螺蛳粉',
    categoryId: 'c-noodle',
    mealType: 'ANY',
    spicyLevel: 2,
    priceLevel: 2,
    tags: [],
    ingredients: [],
    ...partial,
  }
}

const candidates: RecommendCandidate[] = [
  candidate({ id: 'd1', name: '螺蛳粉' }),
  candidate({ id: 'd2', name: '宫保鸡丁', ingredients: ['鸡肉', '花生'] }),
  candidate({ id: 'd3', name: '麻婆豆腐', ingredients: ['豆腐', '牛肉末'] }),
]

describe('normalizeName', () => {
  it('去掉空白与中英文标点并转小写', () => {
    expect(normalizeName(' 螺 蛳 粉！')).toBe('螺蛳粉')
    expect(normalizeName('Kung Pao Chicken（招牌）')).toBe('kungpaochicken招牌')
  })
})

describe('matchCandidateByName', () => {
  it('规范化后完全相等时命中', () => {
    expect(matchCandidateByName('螺蛳粉', candidates)?.id).toBe('d1')
  })

  it('模型加后缀时用包含关系兜底', () => {
    expect(matchCandidateByName('宫保鸡丁（招牌）', candidates)?.id).toBe('d2')
  })

  it('候选清单里没有的菜返回 undefined，禁止编造', () => {
    expect(matchCandidateByName('不存在的菜', candidates)).toBeUndefined()
  })

  it('空字符串返回 undefined', () => {
    expect(matchCandidateByName('', candidates)).toBeUndefined()
  })
})

describe('stripInternalIds', () => {
  it('把正文里残留的菜品 id 清掉', () => {
    const text = '今天推荐 d1 螺蛳粉 和 d2 宫保鸡丁'
    expect(stripInternalIds(text, candidates)).toBe('今天推荐 螺蛳粉 和 宫保鸡丁')
  })

  it('长 id 优先替换，避免 d1 把 d15 拆半截', () => {
    const cs = [candidate({ id: 'd1', name: 'A' }), candidate({ id: 'd15', name: 'B' })]
    // 'd15' 里包含 'd1'，如果先替换 d1 会把 d15 变成 '5'。
    expect(stripInternalIds('试试 d15 和 d1', cs)).toBe('试试 和')
  })
})

describe('parseSpicyRange', () => {
  it('明确不要辣时区间是 0~0', () => {
    expect(parseSpicyRange('明天带孩子吃什么好？不要辣')).toEqual({ min: 0, max: 0 })
    expect(parseSpicyRange('我不吃辣')).toEqual({ min: 0, max: 0 })
    expect(parseSpicyRange('不能吃辣')).toEqual({ min: 0, max: 0 })
  })

  it('要微辣时下限是 1，不会退化成「不辣」', () => {
    expect(parseSpicyRange('微辣就行')).toEqual({ min: 1, max: 2 })
  })

  it('嫌太辣或要清淡时区间是 0~1', () => {
    expect(parseSpicyRange('别太辣，清淡点')).toEqual({ min: 0, max: 1 })
    // 「不要太辣」不能被「不要辣」误判成 0~0：两者字面不相邻，应落到「太辣」。
    expect(parseSpicyRange('不要太辣')).toEqual({ min: 0, max: 1 })
    expect(parseSpicyRange('清淡点')).toEqual({ min: 0, max: 1 })
  })

  it('「不要清淡」表达的是想吃重口，与「清淡」结果相反', () => {
    expect(parseSpicyRange('我要微辣的，不要清淡的')).toEqual({ min: 1, max: 3 })
  })

  it('提到中辣/特辣时给出对应区间', () => {
    expect(parseSpicyRange('来个中辣的吧')).toEqual({ min: 2, max: 2 })
    expect(parseSpicyRange('来点特辣')).toEqual({ min: 2, max: 3 })
  })

  it('只说想吃辣时要求有辣度，而不是回落到默认全量', () => {
    expect(parseSpicyRange('想吃点辣的')).toEqual({ min: 1, max: 3 })
  })

  it('没表达辣度要求时返回 undefined，由调用方沿用默认区间', () => {
    expect(parseSpicyRange('明天带孩子吃什么好')).toBeUndefined()
  })
})

describe('detectOffTopic', () => {
  it('拦截纯算术表达式', () => {
    expect(detectOffTopic('1+1=几')).toBe('算术')
    expect(detectOffTopic('12*4')).toBe('算术')
  })

  it('拦截写作类请求', () => {
    expect(detectOffTopic('帮我写一篇关于没事的小说')).toBe('写作')
    expect(detectOffTopic('写个作文')).toBe('写作')
  })

  it('拦截长篇字数要求', () => {
    expect(detectOffTopic('字数不少于1万字')).toBe('长篇写作')
  })

  it('拦截翻译、编程类请求', () => {
    expect(detectOffTopic('翻译一下这段英文')).toBe('文本处理')
    expect(detectOffTopic('帮我写个函数')).toBe('编程')
  })

  it('不误伤餐饮相关提问', () => {
    expect(detectOffTopic('今天想吃点辣的')).toBeNull()
    expect(detectOffTopic('预算 30 以内吃什么')).toBeNull()
    expect(detectOffTopic('现在几点，适合吃啥')).toBeNull()
    expect(detectOffTopic('不要辣，清淡点')).toBeNull()
    // 带数字的口味描述不能被当成算式
    expect(detectOffTopic('两个人吃，100 元以内')).toBeNull()
  })
})

describe('stripToolNarration', () => {
  it('剥掉工具名、参数 JSON 与调用回执整行', () => {
    const raw = [
      '已完成：2026-12-14 21:38',
      'recommend_dishes',
      '{"mealType":"LATE_NIGHT"}',
      '这个点适合来点热乎的。',
    ].join('\n')
    expect(stripToolNarration(raw)).toBe('这个点适合来点热乎的。')
  })

  it('保留正常文案，不误伤含菜品名的句子', () => {
    const text = '清蒸鲈鱼清淡不油，配蒜蓉西兰花正好。'
    expect(stripToolNarration(text)).toBe(text)
  })

  it('整段都是调用过程时返回空串，交由调用方兜底文案', () => {
    expect(stripToolNarration('get_weather\n{"city":"广州"}')).toBe('')
  })
})

describe('normalizeRecommendArgs', () => {
  it('丢弃空字符串 keyword，避免触发 min(1) 校验失败', () => {
    const out = normalizeRecommendArgs({ keyword: '', mealType: 'DINNER' }) as Record<
      string,
      unknown
    >
    expect(out).not.toHaveProperty('keyword')
    expect(out.mealType).toBe('DINNER')
  })

  it('丢弃全空白 keyword', () => {
    const out = normalizeRecommendArgs({ keyword: '   ', mealType: 'DINNER' }) as Record<
      string,
      unknown
    >
    expect(out).not.toHaveProperty('keyword')
  })

  it('保留非空 keyword', () => {
    const out = normalizeRecommendArgs({ keyword: '清淡', mealType: 'DINNER' }) as Record<
      string,
      unknown
    >
    expect(out.keyword).toBe('清淡')
  })

  it('洗掉泛词与辣度档位词，避免每轮都「未完全匹配」', () => {
    // 模型会把用户原话整句当关键词传进来，这些词在菜名/标签里必然匹配不到。
    expect(normalizeRecommendArgs({ keyword: '类似' })).not.toHaveProperty('keyword')
    expect(normalizeRecommendArgs({ keyword: '微辣' })).not.toHaveProperty('keyword')
    expect(normalizeRecommendArgs({ keyword: '辣' })).not.toHaveProperty('keyword')
    expect(normalizeRecommendArgs({ keyword: '推荐一下' })).not.toHaveProperty('keyword')

    // 真实食材/菜名不能被误伤。
    expect((normalizeRecommendArgs({ keyword: '辣子鸡' }) as Record<string, unknown>).keyword).toBe(
      '辣子鸡',
    )
    expect((normalizeRecommendArgs({ keyword: '想吃面' }) as Record<string, unknown>).keyword).toBe(
      '面',
    )
    expect((normalizeRecommendArgs({ keyword: '清淡的' }) as Record<string, unknown>).keyword).toBe(
      '清淡',
    )
  })

  it('把数字字符串 limit 转成 number', () => {
    const out = normalizeRecommendArgs({ limit: '3', mealType: 'LUNCH' }) as Record<string, unknown>
    expect(out.limit).toBe(3)
    expect(typeof out.limit).toBe('number')
  })

  it('丢弃非法 limit（让 optional 兜底，不致整体失败）', () => {
    const out = normalizeRecommendArgs({ limit: 'abc', mealType: 'LUNCH' }) as Record<
      string,
      unknown
    >
    expect(out).not.toHaveProperty('limit')
    expect(out.mealType).toBe('LUNCH')
  })

  it('未知字段原样保留，交给 zod 默认忽略，而不是让整轮推荐失败', () => {
    const out = normalizeRecommendArgs({
      keyword: '牛肉',
      mealType: 'DINNER',
      city: '广州',
    }) as Record<string, unknown>
    expect(out.city).toBe('广州')
    expect(out.keyword).toBe('牛肉')
  })

  it('未知 mealType 丢弃而不是让整轮推荐失败，大小写写错则纠正', () => {
    const unknown = normalizeRecommendArgs({ mealType: 'SNACK', keyword: '面' }) as Record<
      string,
      unknown
    >
    expect(unknown).not.toHaveProperty('mealType')
    expect(unknown.keyword).toBe('面')

    const lower = normalizeRecommendArgs({ mealType: 'dinner' }) as Record<string, unknown>
    expect(lower.mealType).toBe('DINNER')

    // 宵夜是 get_current_time 返回的合法餐段，必须保留
    const lateNight = normalizeRecommendArgs({ mealType: 'LATE_NIGHT' }) as Record<string, unknown>
    expect(lateNight.mealType).toBe('LATE_NIGHT')
  })

  it('非对象输入原样返回，不抛错', () => {
    expect(normalizeRecommendArgs(null)).toBeNull()
    expect(normalizeRecommendArgs('oops')).toBe('oops')
    expect(normalizeRecommendArgs(42)).toBe(42)
  })
})

describe('parseDishMarker', () => {
  it('从标记里解析 JSON 数组并按菜名匹配候选', () => {
    const text = '今天吃螺蛳粉和宫保鸡丁吧\n<<DISHES:["螺蛳粉","宫保鸡丁"]>>'
    const result = parseDishMarker(text, candidates)
    expect(result.dishes.map((d) => d.id)).toEqual(['d1', 'd2'])
    // 正文剥掉标记行。
    expect(result.text).toBe('今天吃螺蛳粉和宫保鸡丁吧')
  })

  it('标记里的菜名不在候选时被丢弃，不进入结果', () => {
    const text = '推荐：辣子鸡\n<<DISHES:["辣子鸡"]>>'
    const result = parseDishMarker(text, candidates)
    expect(result.dishes).toEqual([])
  })

  it('没有标记时当作纯文本回复，dishes 为空', () => {
    const text = '今天天气不错，随便吃点吧'
    const result = parseDishMarker(text, candidates)
    expect(result.dishes).toEqual([])
    expect(result.text).toBe(text)
  })

  it('标记 JSON 不合法时退化为抓引号字符串', () => {
    // 故意写一个非法 JSON（缺右括号），验证回退路径仍能解析出菜名。
    const text = '推荐\n<<DISHES:["麻婆豆腐">>'
    const result = parseDishMarker(text, candidates)
    expect(result.dishes.map((d) => d.id)).toEqual(['d3'])
  })

  it('最多返回 3 道菜，多余的被截断', () => {
    const four = [...candidates, candidate({ id: 'd4', name: '鱼香肉丝' })]
    const text = '<<DISHES:["螺蛳粉","宫保鸡丁","麻婆豆腐","鱼香肉丝"]>>'
    const result = parseDishMarker(text, four)
    expect(result.dishes).toHaveLength(3)
  })

  it('重复菜名去重，只保留第一次出现', () => {
    const text = '<<DISHES:["螺蛳粉","螺蛳粉"]>>'
    const result = parseDishMarker(text, candidates)
    expect(result.dishes).toHaveLength(1)
  })

  it('正文里的内部 id 被清洗后再返回', () => {
    const text = '试试 d1 螺蛳粉\n<<DISHES:["螺蛳粉"]>>'
    const result = parseDishMarker(text, candidates)
    expect(result.text).toBe('试试 螺蛳粉')
    expect(result.dishes.map((d) => d.id)).toEqual(['d1'])
  })
})

describe('visibleStreamText', () => {
  it('普通文本原样返回，不误伤正文里的「<」', () => {
    expect(visibleStreamText('给你配一餐')).toBe('给你配一餐')
    expect(visibleStreamText('人均<50 的那种')).toBe('人均<50 的那种')
  })

  it('完整标记出现后，只保留标记之前的正文', () => {
    expect(visibleStreamText('就吃这个\n<<DISHES:["螺蛳粉"]>>')).toBe('就吃这个\n')
  })

  it('标记被切成多块时先压住半截，不让它漏到气泡里', () => {
    // delta 分块到达：第一次只有一个「<」，此时不能推给前端
    expect(visibleStreamText('就吃这个\n<')).toBe('就吃这个\n')
    expect(visibleStreamText('就吃这个\n<<DIS')).toBe('就吃这个\n')
  })

  it('分块到达时可见长度只增不减，调用方按增量推送不会重复', () => {
    // 模拟调用方「记录已推送长度、只推新增部分」的用法：
    // 可见文本一旦给出就不能回退，否则前端会重复追加。
    const steps = ['推荐', '给你这一顿：', '\n', '<<DISH', 'ES:["螺蛳粉"]>>']
    let buffer = ''
    let sent = 0
    for (const step of steps) {
      buffer += step
      const visible = visibleStreamText(buffer)
      expect(visible.length).toBeGreaterThanOrEqual(sent)
      sent = visible.length
    }
    expect(sent).toBe('推荐给你这一顿：\n'.length)
  })
})

import { z } from 'zod'
import {
  aiExtractionResponseSchema,
  aiGlobalResponseSchema,
  aiWordRecognitionResponseSchema,
  entryDraftSchema,
  entryList,
  entryToDraft,
  normalizeEntryDraft,
  validateGlobalOperations,
  type AiGlobalOperation,
  type Entry,
  type EntryDraft,
  type WaitingItem,
} from './domain'

export const DEEPSEEK_CONFIG = {
  endpoint: 'https://api.deepseek.com/chat/completions',
  balanceEndpoint: 'https://api.deepseek.com/user/balance',
  model: 'deepseek-flash',
  modelLabel: 'DeepSeek V4.1 Flash',
  effortLabel: '中等',
  reasoningEffort: 'medium',
  thinking: { type: 'enabled' },
} as const

export const DEFAULT_ANALYSIS_PROMPT =
  '请拆解这条原始语料的句子结构，分析主要语法点，并给出自然、准确的中文翻译。'

export type DeepSeekRole = 'system' | 'user' | 'assistant'

export type DeepSeekMessage = {
  role: DeepSeekRole
  content: string
}

export type DeepSeekRequestBody = {
  model: string
  messages: DeepSeekMessage[]
  thinking: { type: 'enabled' }
  reasoning_effort: string
  response_format?: { type: 'json_object' }
}

export class AiError extends Error {
  code:
    | 'missing_key'
    | 'offline'
    | 'http'
    | 'network'
    | 'empty'
    | 'invalid_json'
    | 'invalid_shape'

  constructor(message: string, code: AiError['code']) {
    super(message)
    this.name = 'AiError'
    this.code = code
  }
}

export const deepSeekBalanceResponseSchema = z
  .object({
    is_available: z.boolean(),
    balance_infos: z.array(
      z
        .object({
          currency: z.enum(['CNY', 'USD']),
          total_balance: z.string(),
          granted_balance: z.string(),
          topped_up_balance: z.string(),
        })
        .strict(),
    ),
  })
  .strict()

export type DeepSeekBalance = {
  isAvailable: boolean
  currency: 'CNY' | 'USD'
  totalBalance: string
  grantedBalance: string
  toppedUpBalance: string
  updatedAt: string
}

const ORGANIZER_RULES = `
你负责把日语学习材料整理进一个个人词库。只输出要求的 JSON，不输出 Markdown 或额外说明。

词条只有两类：
1. kind="word"：单词，category 只能是 verb、adjective、noun、other、number。
   - verb 必须提供 verbClass（一段/五段/カ变/サ变）与 transitivity（自/他/自他）。
   - adjective 包含い形容词和形容动词，必须提供 adjectiveClass（い/な）。
   - noun、other 与 number 不得提供 verbClass、transitivity 或 adjectiveClass。
   - number 用于记录有特殊读音的数词和量词组合，例如四時(間)/よじ(かん)、一つ/ひとつ、三階/さんがい、二十歳/はたち。
   - 一个单词可有多个语法身份：category/verbClass/transitivity/adjectiveClass 表示主要身份；其他真实词性放入 additionalGrammar 数组。每个语法项可提供自己的 form 与 reading。
   - 主要词形不同于 headword 时填写 primaryForm/primaryReading，例如 headword="心配"、primaryForm="心配する"；不要为了不同词性复制整个条目。
2. kind="pattern"：文型，只包含 headword、secondaryForms、meaning，且 secondaryForms 永远返回 []。
   - 文型不按斜杠拆分。第一个空格前的全部内容原样作为 headword，包括其中的 / 与括号，不在界面上作词性或读音标注。
   - 只有一个可变成分时，必须严格写成三个连续的半角 ASCII 英文句点 ...（U+002E、U+002E、U+002E），例如 ...をお勧め/薦めします。严禁使用单字符省略号 …、中文省略号 ……、全角句点或其他符号代替。
   - 有两个及以上可变成分时依次使用 A、B、C 等，例如 AにBを聞きます、AからBに変えます。

统一格式：
- headword 是主要显示名。单词优先采用带汉字的形式；没有汉字时采用全片假名形式或最自然的主写法。
- 单词的 secondaryForms 是字符串数组，放其余汉字写法、假名读音等，例如片付ける对应 ["片づける","かたづける"]；没有返回 []。文型的 secondaryForms 永远返回 []，绝不能用它拆分斜杠。
- meaning 是简洁中文释义，多个义项以 / 分隔，必要语境放在括号内。
- number 的 headword 写主要数词或量词组合，secondaryForms 放特殊读音及可接受变体，例如八階/はっかい/はちかい、十階/じっかい/じゅっかい；meaning 以阿拉伯数字加中文量词或语境说明，例如“4点（4小时）”“1个（万能）”“8楼”“一岁”。
- 普通名词、时间词或没有特殊读音的数字组合不要强行归入 number；只有值得单独记录读音或量词搭配时才使用 number。
- サ变动词同时可作名词时，默认归入 verb，并在 meaning 标注“（作名词）……”。
- 形容动词同时可作名词时，通常默认归入 adjective；只有常作名词且很少作形容动词时才归入 noun。
- 文型中的动词默认使用ます形，除非时态或语态另有需要。
- 不要凭空添加原语料没有体现的知识；不确定时给出一份供人工修改的最合理草稿。
`.trim()

function buildRequestBody(
  messages: DeepSeekMessage[],
  jsonMode: boolean,
): DeepSeekRequestBody {
  return {
    model: DEEPSEEK_CONFIG.model,
    messages,
    thinking: DEEPSEEK_CONFIG.thinking,
    reasoning_effort: DEEPSEEK_CONFIG.reasoningEffort,
    ...(jsonMode ? { response_format: { type: 'json_object' as const } } : {}),
  }
}

export async function requestDeepSeek(
  apiKey: string,
  messages: DeepSeekMessage[],
  options: { json?: boolean; signal?: AbortSignal } = {},
) {
  if (!apiKey.trim()) {
    throw new AiError('尚未配置 DeepSeek API Key', 'missing_key')
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new AiError('当前离线，AI 功能需要联网', 'offline')
  }

  const controller = new AbortController()
  const timeout = globalThis.setTimeout(() => controller.abort('timeout'), 90_000)
  const forwardAbort = () => controller.abort(options.signal?.reason)

  if (options.signal) {
    if (options.signal.aborted) forwardAbort()
    else options.signal.addEventListener('abort', forwardAbort, { once: true })
  }

  let response: Response
  try {
    response = await fetch(DEEPSEEK_CONFIG.endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey.trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(buildRequestBody(messages, Boolean(options.json))),
      signal: controller.signal,
    })
  } catch {
    throw new AiError('无法连接 DeepSeek，请检查网络后重试', 'network')
  } finally {
    globalThis.clearTimeout(timeout)
    options.signal?.removeEventListener('abort', forwardAbort)
  }

  if (!response.ok) {
    let detail = ''
    try {
      const payload = (await response.json()) as {
        error?: { message?: string }
      }
      detail = payload.error?.message ?? ''
    } catch {
      // The HTTP status is still enough to explain the failure.
    }
    throw new AiError(
      `DeepSeek 请求失败（HTTP ${response.status}）${detail ? `：${detail}` : ''}`,
      'http',
    )
  }

  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    throw new AiError('DeepSeek 返回了无法解析的响应', 'invalid_json')
  }

  const content = (
    payload as {
      choices?: Array<{ message?: { content?: unknown } }>
    }
  )?.choices?.[0]?.message?.content

  if (typeof content !== 'string' || !content.trim()) {
    throw new AiError('DeepSeek 没有返回可用的回答', 'empty')
  }
  return content.trim()
}

export function parseJsonContent(content: string): unknown {
  const trimmed = content.trim()
  const withoutFence = trimmed
    .replace(/^```(?:json)?\s*/iu, '')
    .replace(/\s*```$/u, '')
    .trim()

  try {
    return JSON.parse(withoutFence)
  } catch {
    throw new AiError('AI 返回的 JSON 无法解析，请重试', 'invalid_json')
  }
}

export async function getDeepSeekBalance(
  apiKey: string,
  signal?: AbortSignal,
): Promise<DeepSeekBalance> {
  if (!apiKey.trim()) throw new AiError('尚未配置 DeepSeek API Key', 'missing_key')
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new AiError('当前离线，无法更新 DeepSeek 余额', 'offline')
  }

  const controller = new AbortController()
  const timeout = globalThis.setTimeout(() => controller.abort('timeout'), 30_000)
  const forwardAbort = () => controller.abort(signal?.reason)
  if (signal) {
    if (signal.aborted) forwardAbort()
    else signal.addEventListener('abort', forwardAbort, { once: true })
  }

  let response: Response
  try {
    response = await fetch(DEEPSEEK_CONFIG.balanceEndpoint, {
      method: 'GET',
      headers: { Authorization: `Bearer ${apiKey.trim()}` },
      signal: controller.signal,
    })
  } catch {
    throw new AiError('无法连接 DeepSeek 查询余额', 'network')
  } finally {
    globalThis.clearTimeout(timeout)
    signal?.removeEventListener('abort', forwardAbort)
  }

  if (!response.ok) {
    throw new AiError(`查询 DeepSeek 余额失败（HTTP ${response.status}）`, 'http')
  }
  let raw: unknown
  try {
    raw = await response.json()
  } catch {
    throw new AiError('DeepSeek 余额响应无法解析', 'invalid_json')
  }
  const parsed = deepSeekBalanceResponseSchema.safeParse(raw)
  if (!parsed.success || !parsed.data.balance_infos.length) {
    throw new AiError('DeepSeek 余额响应格式不正确', 'invalid_shape')
  }
  const info =
    parsed.data.balance_infos.find((item) => item.currency === 'CNY') ??
    parsed.data.balance_infos[0]!
  return {
    isAvailable: parsed.data.is_available,
    currency: info.currency,
    totalBalance: info.total_balance,
    grantedBalance: info.granted_balance,
    toppedUpBalance: info.topped_up_balance,
    updatedAt: new Date().toISOString(),
  }
}

async function requestJson(
  apiKey: string,
  messages: DeepSeekMessage[],
  signal?: AbortSignal,
) {
  const content = await requestDeepSeek(apiKey, messages, { json: true, signal })
  return parseJsonContent(content)
}

function conversationTranscript(messages: WaitingItem['messages']) {
  if (!messages.length) return ''
  return messages
    .map((message) => `${message.role === 'user' ? '用户' : 'AI'}：${message.content}`)
    .join('\n\n')
}

export async function askWaitingQuestion(
  apiKey: string,
  item: WaitingItem,
  question: string,
  signal?: AbortSignal,
) {
  const trimmed = question.trim()
  if (!trimmed) throw new AiError('请输入问题', 'empty')

  const system = `
你是一位严谨的日语家教，用中文解释日语。只围绕下面的原始语料及其相关语法、词汇、搭配和句型回答；不确定时直接说明，不编造规则。

原始语料：
${item.rawText}

回答要清楚、自然，可使用 Markdown 标题、粗体、列表、引用、表格和代码格式。不要展示内部推理过程，也不要用代码围栏包裹整篇回答。
`.trim()

  const history: DeepSeekMessage[] = item.messages.map((message) => ({
    role: message.role,
    content: message.content,
  }))

  return requestDeepSeek(apiKey, [
    { role: 'system', content: system },
    ...history,
    { role: 'user', content: trimmed },
  ], { signal })
}

export async function extractWaitingCandidates(
  apiKey: string,
  item: WaitingItem,
  signal?: AbortSignal,
) {
  const transcript = conversationTranscript(item.messages)
  const system = `
${ORGANIZER_RULES}

根据原始语料及已有问答，拆出最值得整理进词库的候选。默认把所有可复用表达整理为 kind="pattern"；只有原始语料明确只是一个独立单词、没有可复用的句法结构时，才整理为 kind="word"。一条语料可以产生一个或多个候选；不要为凑数重复同一知识点。没有合适内容时返回空数组。
文型必须遵循：第一个空格前的全部内容整体作为 headword，保留其中的 /；secondaryForms 固定为 []；一个可变成分必须用三个连续 ASCII 英文句点 ...（U+002E U+002E U+002E），严禁用 … 或 ……；两个及以上用 A、B、C。
返回结构必须为：
{"candidates":[词条草稿,...]}
`.trim()

  const user = `
原始语料：
${item.rawText}

${transcript ? `已有问答：\n${transcript}\n\n` : ''}请返回候选条目的 JSON。
`.trim()

  const raw = await requestJson(
    apiKey,
    [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    signal,
  )
  const parsed = aiExtractionResponseSchema.safeParse(raw)
  if (!parsed.success) {
    throw new AiError('AI 返回的候选条目格式不正确，本地数据未修改', 'invalid_shape')
  }
  return parsed.data.candidates.map(normalizeEntryDraft)
}

export async function recognizeWord(
  apiKey: string,
  headword: string,
  signal?: AbortSignal,
) {
  const trimmed = headword.trim()
  if (!trimmed) throw new AiError('请先输入条目名', 'empty')

  const system = `
${ORGANIZER_RULES}

用户输入的是一个需要归入单词库的词。请返回一个完整单词草稿，不要把普通单词改成文型。
返回结构必须为：
{"draft":{"kind":"word","category":"verb|adjective|noun|other|number","headword":"...","secondaryForms":[],"meaning":"...",...对应词性字段}}
`.trim()

  const raw = await requestJson(
    apiKey,
    [
      { role: 'system', content: system },
      { role: 'user', content: `输入：${trimmed}` },
    ],
    signal,
  )
  const parsed = aiWordRecognitionResponseSchema.safeParse(raw)
  if (!parsed.success) {
    throw new AiError('AI 返回的单词格式不正确，本地数据未修改', 'invalid_shape')
  }
  return normalizeEntryDraft(parsed.data.draft)
}

function compactEntry(entry: Entry) {
  return {
    id: entry.id,
    ...entryToDraft(entry),
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const DRAFT_KEYS = [
  'kind',
  'category',
  'headword',
  'secondaryForms',
  'meaning',
  'verbClass',
  'transitivity',
  'adjectiveClass',
  'primaryForm',
  'primaryReading',
  'additionalGrammar',
] as const

function pickDraftFields(value: unknown): Partial<EntryDraft> {
  if (!isRecord(value)) return {}
  const fields: Record<string, unknown> = {}
  for (const key of DRAFT_KEYS) {
    if (value[key] !== undefined) fields[key] = value[key]
  }
  return fields as Partial<EntryDraft>
}

function draftFromFields(
  patch: Partial<EntryDraft>,
  base?: EntryDraft,
): EntryDraft | null {
  if (!base && !Object.keys(patch).length) return null
  const merged = { ...base, ...patch } as Record<string, unknown>
  const inferredKind =
    merged.kind === 'pattern' || merged.kind === 'word'
      ? merged.kind
      : merged.category
        ? 'word'
        : merged.verbClass || merged.adjectiveClass
          ? 'word'
          : 'pattern'
  const headword = typeof merged.headword === 'string' ? merged.headword.trim() : ''
  const meaning = typeof merged.meaning === 'string' ? merged.meaning.trim() : ''
  const secondaryForms = Array.isArray(merged.secondaryForms)
    ? merged.secondaryForms.filter((item): item is string => typeof item === 'string')
    : []
  if (!headword || typeof merged.meaning !== 'string') return null

  let candidate: unknown
  if (inferredKind === 'pattern') {
    candidate = { kind: 'pattern', headword, secondaryForms, meaning }
  } else {
    const category =
      merged.category ?? (merged.verbClass ? 'verb' : merged.adjectiveClass ? 'adjective' : 'other')
    if (category === 'verb') {
      candidate = {
        kind: 'word',
        category,
        headword,
        secondaryForms,
        meaning,
        verbClass: merged.verbClass,
        transitivity: merged.transitivity,
      }
    } else if (category === 'adjective') {
      candidate = {
        kind: 'word',
        category,
        headword,
        secondaryForms,
        meaning,
        adjectiveClass: merged.adjectiveClass,
      }
    } else {
      candidate = { kind: 'word', category, headword, secondaryForms, meaning }
    }
    candidate = {
      ...(candidate as Record<string, unknown>),
      ...(typeof merged.primaryForm === 'string'
        ? { primaryForm: merged.primaryForm.trim() }
        : {}),
      ...(typeof merged.primaryReading === 'string'
        ? { primaryReading: merged.primaryReading.trim() }
        : {}),
      ...(Array.isArray(merged.additionalGrammar)
        ? { additionalGrammar: merged.additionalGrammar }
        : {}),
    }
  }

  const parsed = entryDraftSchema.safeParse(normalizeEntryDraft(candidate as EntryDraft))
  return parsed.success ? parsed.data : null
}

function collectRawOperations(raw: unknown): unknown[] | null {
  if (Array.isArray(raw)) return raw
  if (!isRecord(raw)) return null
  const grouped: unknown[] = []
  for (const [key, type] of [
    ['creates', 'create'],
    ['create', 'create'],
    ['additions', 'create'],
    ['updates', 'update'],
    ['update', 'update'],
    ['edits', 'update'],
    ['deletes', 'delete'],
    ['delete', 'delete'],
    ['removals', 'delete'],
  ] as const) {
    if (!Array.isArray(raw[key])) continue
    for (const item of raw[key] as unknown[]) {
      grouped.push(isRecord(item) ? { type, ...item } : item)
    }
  }
  if (grouped.length) return grouped
  for (const key of ['operations', 'ops', 'actions', 'proposals', 'changes', 'updates']) {
    if (Array.isArray(raw[key])) return raw[key] as unknown[]
  }
  if ('type' in raw || 'action' in raw || 'operation' in raw || 'op' in raw) return [raw]
  if (Array.isArray(raw.items)) return raw.items as unknown[]
  return null
}

function operationType(raw: Record<string, unknown>): 'create' | 'update' | 'delete' | null {
  const label = String(raw.type ?? raw.action ?? raw.operation ?? raw.op ?? '')
    .trim()
    .toLowerCase()
  if (['create', 'add', 'insert', 'new', '新增', '添加', '增加'].includes(label)) return 'create'
  if (['update', 'edit', 'modify', 'change', '更新', '修改', '编辑'].includes(label)) {
    return 'update'
  }
  if (['delete', 'remove', 'drop', '删除', '移除'].includes(label)) return 'delete'
  if (
    raw.after ||
    raw.patch ||
    raw.changes ||
    raw.fields ||
    raw.meaning !== undefined ||
    raw.headword !== undefined ||
    raw.secondaryForms !== undefined ||
    raw.category !== undefined ||
    raw.kind !== undefined
  ) {
    return 'update'
  }
  if (raw.entry && !raw.id && !raw.targetId && !raw.target) return 'create'
  if (
    raw.id ||
    raw.entryId ||
    raw.entry_id ||
    raw.targetId ||
    raw.target_id ||
    raw.target ||
    raw.reference ||
    raw.ref ||
    raw.headword ||
    raw.word
  ) {
    return 'delete'
  }
  return null
}

function resolveEntryTarget(raw: Record<string, unknown>, entries: Entry[]) {
  const references = [
    raw.id,
    raw.entryId,
    raw.entry_id,
    raw.targetId,
    raw.target_id,
    raw.target,
    raw.reference,
    raw.ref,
    raw.headword,
    raw.word,
    isRecord(raw.entry) ? raw.entry.id ?? raw.entry.headword : undefined,
    isRecord(raw.target) ? raw.target.id ?? raw.target.headword : undefined,
  ]
  for (const reference of references) {
    if (typeof reference !== 'string' || !reference.trim()) continue
    const needle = reference.trim()
    const byId = entries.find((entry) => entry.id === needle)
    if (byId) return byId
    const byHeadword = entries.find(
      (entry) =>
        entry.headword === needle ||
        [entry.headword, ...entry.secondaryForms].some((form) => form === needle),
    )
    if (byHeadword) return byHeadword
  }
  return null
}

function operationReason(raw: Record<string, unknown>) {
  const value = raw.reason ?? raw.explanation ?? raw.note ?? raw.comment
  return typeof value === 'string' ? value.trim().slice(0, 500) || undefined : undefined
}

export function normalizeGlobalResponse(
  raw: unknown,
  entries: Entry[],
  command: string,
): AiGlobalOperation[] | null {
  const rawOperations = collectRawOperations(raw)
  if (!rawOperations) return null
  const operations: AiGlobalOperation[] = []

  for (const item of rawOperations) {
    if (!isRecord(item)) return null
    const type = operationType(item)
    if (!type) return null
    const reason = operationReason(item)

    if (type === 'create') {
      const source =
        item.entry ?? item.after ?? item.draft ?? item.item ?? item.data ?? item
      const entry = draftFromFields(pickDraftFields(source))
      if (!entry) return null
      operations.push({ type: 'create', entry: normalizeEntryDraft(entry), ...(reason ? { reason } : {}) })
      continue
    }

    const target = resolveEntryTarget(item, entries)
    if (!target) return null
    if (type === 'delete') {
      operations.push({ type: 'delete', id: target.id, ...(reason ? { reason } : {}) })
      continue
    }

    const patchSource =
      item.after ??
      item.entry ??
      item.updated ??
      item.newEntry ??
      item.new_entry ??
      item.patch ??
      item.changes ??
      item.fields ??
      item.updates ??
      item.data ??
      item
    const patch = pickDraftFields(patchSource)
    if (!Object.keys(patch).length) return null
    const addIntent = /添加|增加|补充|加上|加个|加一个|加一個|加入/u.test(command)
    if (
      addIntent &&
      Object.keys(patch).length === 1 &&
      typeof patch.meaning === 'string' &&
      !patch.meaning.includes(target.meaning) &&
      !target.meaning.includes(patch.meaning)
    ) {
      patch.meaning = `${target.meaning}/${patch.meaning}`.replace(/^\/+|\/+$/gu, '')
    }
    const after = draftFromFields(patch, entryToDraft(target))
    if (!after) return null
    operations.push({
      type: 'update',
      id: target.id,
      after: normalizeEntryDraft(after),
      ...(reason ? { reason } : {}),
    })
  }

  const parsed = aiGlobalResponseSchema.safeParse({ operations })
  return parsed.success ? parsed.data.operations : null
}

export async function proposeGlobalOperations(
  apiKey: string,
  command: string,
  entries: Entry[],
  signal?: AbortSignal,
) {
  const trimmed = command.trim()
  if (!trimmed) throw new AiError('请输入要让 AI 处理的指令', 'empty')

  const system = `
${ORGANIZER_RULES}

你是词库编辑助手。你只能提出以下三种操作，不能直接修改数据库：
- {"type":"create","entry":词条草稿,"reason":"简短原因"}
- {"type":"update","id":"已有条目 ID","after":完整的新词条草稿,"reason":"简短原因"}
- {"type":"delete","id":"已有条目 ID","reason":"简短原因"}

规则：
- update 与 delete 只能使用输入数据中真实存在的 id，禁止编造 id。
- after 必须给出完整词条，而不是只写变化字段。
- 每个 id 最多出现一次。
- 只有用户明确要求删除或清理时才允许 delete。
- 指令中的条目名优先按 headword 精确匹配，其次按 secondaryForms 或释义匹配；匹配到多个符合描述的条目时可以生成多个操作。
- 只要用户要求能够从词库中定位或理解，就必须直接生成可执行方案，禁止反问、要求用户补充说明，也禁止只回复解释。
- 例如“给明るい添加‘清晰’的中文释义”应找到 headword=明るい 的条目，保留原有字段与释义，把 meaning 改为“明亮/开朗/清晰”，并输出 update；若请求的释义已经存在，则不要重复追加。
- 新增、修改、删除可以在同一条指令中出现任意多个操作；不要因为条目多而省略。
- 不要输出未改变的条目；只有整条指令完全无法对应任何词库操作时才返回空 operations。
返回结构必须为：
{"operations":[...]}
`.trim()

  const snapshot = entries.map(compactEntry)
  const referencedEntries = entries
    .filter((entry) =>
      [entry.headword, ...entry.secondaryForms].some(
        (form) => form.length >= 2 && trimmed.includes(form),
      ),
    )
    .slice(0, 80)
    .map(compactEntry)
  const matchHint = referencedEntries.length
    ? `\n指令中直接匹配到的词条（优先使用这些真实 id）：\n${JSON.stringify(referencedEntries)}\n`
    : ''
  const user = `
当前词库：
${JSON.stringify(snapshot)}
${matchHint}

用户指令：
${trimmed}

请只返回操作 JSON。
`.trim()

  const messages: DeepSeekMessage[] = [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ]
  const run = async (requestMessages: DeepSeekMessage[]) => {
    const content = await requestDeepSeek(apiKey, requestMessages, { json: true, signal })
    let normalized: AiGlobalOperation[] | null = null
    try {
      normalized = normalizeGlobalResponse(parseJsonContent(content), entries, trimmed)
    } catch {
      normalized = null
    }
    return { content, normalized }
  }

  let result = await run(messages)
  if (result.normalized === null || (result.normalized.length === 0 && referencedEntries.length)) {
    const repairPrompt = `
上一次输出无法直接解析为词库操作。请根据原词库快照和用户指令重新输出严格 JSON，不要再解释或反问。
如果指令已经明确提到条目，必须为这些条目生成操作；直接匹配条目的 id：${JSON.stringify(
      referencedEntries.map((entry) => ({ id: entry.id, headword: entry.headword })),
    )}。
格式必须是：
{"operations":[{"type":"update","id":"真实id","after":完整词条,"reason":"原因"}]}
或 create / delete 的对应结构。只输出 JSON。
`.trim()
    result = await run([
      ...messages,
      { role: 'assistant', content: result.content.slice(0, 40000) },
      { role: 'user', content: repairPrompt },
    ])
  }

  if (result.normalized === null) {
    throw new AiError('AI 返回的操作格式不正确，本地数据未修改', 'invalid_shape')
  }

  try {
    return validateGlobalOperations(result.normalized, entries)
  } catch (error) {
    throw new AiError(
      error instanceof Error ? error.message : 'AI 操作校验失败，本地数据未修改',
      'invalid_shape',
    )
  }
}

export function operationTargetLabel(operation: AiGlobalOperation, entries: Entry[]) {
  if (operation.type === 'create') {
    return `新增到 ${entryListTitle(operation.entry)}`
  }
  const target = entries.find((entry) => entry.id === operation.id)
  if (!target) return '未知条目'
  if (operation.type === 'delete') {
    return `从 ${entryListTitle(target)} 删除`
  }
  return `修改 ${entryListTitle(operation.after)} 中的条目`
}

function entryListTitle(draft: EntryDraft) {
  if (draft.kind === 'pattern') return '文型'
  const labels = {
    verb: '動詞',
    adjective: '形容詞',
    noun: '名詞',
    other: '他',
    number: '数詞',
  } as const
  return labels[draft.category]
}

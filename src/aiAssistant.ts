import { z } from 'zod'
import {
  AiError,
  normalizeGlobalResponse,
  parseJsonContent,
  requestDeepSeek,
  type DeepSeekMessage,
} from './ai'
import {
  ADJECTIVE_CLASSES,
  entryGrammars,
  entryLists,
  entryToDraft,
  LIBRARY_LISTS,
  normalizeSearchText,
  searchableText,
  TRANSITIVITIES,
  VERB_CLASSES,
  type AiConversation,
  type AiGlobalOperation,
  type Entry,
  type LibraryList,
} from './domain'

const HISTORY_CHARS = 6000
const MESSAGE_CHARS = 2000
const LIBRARY_CHARS = 24_000
const MAX_BATCHES = 8

const searchPlanSchema = z
  .object({
    mode: z.enum(['answer', 'edit', 'both']),
    lists: z.array(z.enum(LIBRARY_LISTS)).max(LIBRARY_LISTS.length),
    verbClasses: z.array(z.enum(VERB_CLASSES)).max(VERB_CLASSES.length),
    transitivity: z.array(z.enum(TRANSITIVITIES)).max(TRANSITIVITIES.length),
    adjectiveClasses: z.array(z.enum(ADJECTIVE_CLASSES)).max(ADJECTIVE_CLASSES.length),
    terms: z.array(z.string().trim().min(1).max(80)).max(12),
    match: z.enum(['any', 'all']),
    scanAll: z.boolean(),
  })
  .strict()

type SearchPlan = z.infer<typeof searchPlanSchema>

export type AiAssistantResult = {
  answer: string
  operations: AiGlobalOperation[]
  referencedEntryIds: string[]
}

type AssistantContext = {
  history: DeepSeekMessage[]
  referencedEntries: Entry[]
}

type BatchAnswer = {
  answer: string
  operations: AiGlobalOperation[]
}

const ANSWER_KEYS = [
  'answer',
  'response',
  'result',
  'text',
  'content',
  'message',
  'output',
  'reply',
  'markdown',
  'answer_markdown',
] as const

const OPERATION_LIST_KEYS = [
  'operations',
  'ops',
  'actions',
  'proposals',
  'changes',
  'updates',
  'creates',
  'create',
  'additions',
  'edits',
  'deletes',
  'delete',
  'removals',
  'items',
] as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function extractAnswer(payload: unknown, depth = 0): string | null {
  if (depth > 4) return null
  if (typeof payload === 'string') return payload.trim() || null
  if (Array.isArray(payload)) {
    const parts = payload
      .map((item) => extractAnswer(item, depth + 1))
      .filter((item): item is string => Boolean(item))
    return parts.length ? parts.join('\n\n') : null
  }
  if (!isRecord(payload)) return null
  for (const key of ANSWER_KEYS) {
    const value = extractAnswer(payload[key], depth + 1)
    if (value) return value
  }
  for (const key of ['data', 'payload', 'result', 'response']) {
    if (!(key in payload)) continue
    const value = extractAnswer(payload[key], depth + 1)
    if (value) return value
  }
  return null
}

function hasOperationPayload(payload: unknown) {
  if (Array.isArray(payload)) return true
  if (!isRecord(payload)) return false
  return (
    OPERATION_LIST_KEYS.some((key) => key in payload) ||
    ['type', 'action', 'operation', 'op'].some((key) => key in payload)
  )
}

function retryableAssistantError(error: unknown) {
  return (
    error instanceof AiError &&
    ['empty', 'invalid_json', 'invalid_shape'].includes(error.code)
  )
}

function boundedHistory(conversation: AiConversation): DeepSeekMessage[] {
  const messages = conversation.messages.slice(-8)
  let remaining = HISTORY_CHARS
  const selected: DeepSeekMessage[] = []
  for (let index = messages.length - 1; index >= 0 && remaining > 0; index -= 1) {
    const message = messages[index]!
    const content = message.content.slice(0, Math.min(MESSAGE_CHARS, remaining))
    if (!content) continue
    selected.unshift({ role: message.role, content })
    remaining -= content.length
  }
  return selected
}

function compactEntry(entry: Entry) {
  return {
    id: entry.id,
    ...entryToDraft(entry),
  }
}

function explicitMatches(command: string, entries: Entry[]) {
  const query = normalizeSearchText(command)
  return entries
    .filter((entry) =>
      [entry.headword, ...entry.secondaryForms].some((form) => {
        const needle = normalizeSearchText(form)
        return needle.length >= 2 && query.includes(needle)
      }),
    )
    .slice(0, 20)
}

function buildAssistantContext(
  command: string,
  entries: Entry[],
  conversation: AiConversation,
): AssistantContext & { directMatches: Entry[] } {
  const directMatches = explicitMatches(command, entries)
  const recentIds = new Set<string>()
  for (const message of conversation.messages.slice(-8)) {
    for (const id of message.referencedEntryIds ?? []) {
      if (recentIds.size < 20) recentIds.add(id)
    }
  }
  const referencedEntries = entries.filter(
    (entry) =>
      recentIds.has(entry.id) || directMatches.some((match) => match.id === entry.id),
  )
  return {
    history: boundedHistory(conversation),
    referencedEntries,
    directMatches,
  }
}

function planPrompt() {
  return `
你是个人日语词库的检索规划器。只根据用户当前输入和少量对话历史决定如何在本机取数，不回答问题，也不修改数据。只输出 JSON。

返回结构：
{
  "mode": "answer" | "edit" | "both",
  "lists": ["verb" | "noun" | "adjective" | "number" | "other" | "pattern"],
  "verbClasses": ["一段" | "五段" | "カ变" | "サ变"],
  "transitivity": ["自" | "他" | "自他"],
  "adjectiveClasses": ["い" | "な"],
  "terms": ["本机全文搜索词"],
  "match": "any" | "all",
  "scanAll": true | false
}

规则：
- 查询或修改涉及哪些列表就填哪些；无法缩小范围时填全部六个列表。
- 明确的结构条件放入 verbClasses、transitivity、adjectiveClasses。
- “所有、全部、哪些、总结、逐项处理”等需要看完整范围时，把相关结构条件填好后令 scanAll=true，terms 留空。
- 只问一个明确条目时不必 scanAll，terms 填条目名、读音或释义中的关键词。
- 语义范围可以给出一组同义搜索词并 scanAll=true，让本机完整读取相关分类，避免遗漏。
- scanAll=false 时由 terms 搜索且满足 match。
- 需要直接增删改词条时 mode=edit；只分析、搜索、总结时 mode=answer；两者都有时 both。
`.trim()
}

function fallbackSearchPlan(command: string, directMatches: Entry[]): SearchPlan {
  const lists = new Set<LibraryList>()
  if (/动词|動詞|自他/u.test(command)) lists.add('verb')
  if (/名词|名詞/u.test(command)) lists.add('noun')
  if (/形容词|形容詞|い形容|な形容/u.test(command)) lists.add('adjective')
  if (/数词|数詞|量词|量詞/u.test(command)) lists.add('number')
  if (/文型|句型|语法|語法|搭配/u.test(command)) lists.add('pattern')
  if (!lists.size) lists.add('other')
  if (!lists.size || command.includes('全部') || command.includes('所有')) {
    // Keep the detected category for broad category questions; otherwise search all lists.
    if (lists.size === 1 && lists.has('other') && !/其他|其他表达/u.test(command)) {
      for (const list of LIBRARY_LISTS) lists.add(list)
    }
  }

  const edit = /添加|增加|补充|修改|改成|删除|删掉|去掉|更新|加上/u.test(command)
  const answer = /什么|意思|解释|区别|区别|总结|列出|哪些|吗|？|\?/u.test(command)
  const terms = [
    ...new Set(
      directMatches.flatMap((entry) => [entry.headword, ...entry.secondaryForms]),
    ),
  ].slice(0, 5)
  return {
    mode: edit && answer ? 'both' : edit ? 'edit' : 'answer',
    lists: [...lists],
    verbClasses: [],
    transitivity: [],
    adjectiveClasses: [],
    terms,
    match: 'any',
    scanAll: directMatches.length === 0 || /所有|全部|哪些|总结/u.test(command),
  }
}

async function planSearch(
  apiKey: string,
  command: string,
  context: AssistantContext,
  directMatches: Entry[],
  signal?: AbortSignal,
) {
  const hints = directMatches.length
    ? `\n本机直接匹配到的条目：${directMatches
        .map((entry) => `${entry.headword}（${entry.id}）`)
        .join('、')}`
    : ''
  const messages: DeepSeekMessage[] = [
    { role: 'system', content: planPrompt() },
    ...context.history,
    { role: 'user', content: `${command}${hints}` },
  ]

  for (let attempt = 0; attempt < 2; attempt += 1) {
    let raw = ''
    try {
      raw = await requestDeepSeek(apiKey, messages, { json: true, signal })
      const parsed = searchPlanSchema.safeParse(parseJsonContent(raw))
      if (parsed.success) return parsed.data
      throw new AiError('AI 无法确定词库检索范围，本地数据未修改', 'invalid_shape')
    } catch (error) {
      if (!retryableAssistantError(error)) throw error
      if (attempt === 1) return fallbackSearchPlan(command, directMatches)
      if (raw) messages.push({ role: 'assistant', content: raw.slice(0, 20_000) })
      messages.push({
        role: 'user',
        content:
          '上一次结果不符合检索计划结构。请只返回包含 mode、lists、verbClasses、transitivity、adjectiveClasses、terms、match、scanAll 的严格 JSON，不要解释。',
      })
    }
  }
  return fallbackSearchPlan(command, directMatches)
}

function executeSearchPlan(
  plan: z.infer<typeof searchPlanSchema>,
  entries: Entry[],
  referencedEntries: Entry[],
) {
  const lists = new Set(plan.lists.length ? plan.lists : LIBRARY_LISTS)
  const structured = entries.filter((entry) => {
    if (!entryLists(entry).some((list) => lists.has(list))) return false
    const grammars = entryGrammars(entry)
    if (
      plan.verbClasses.length &&
      !grammars.some(
        (grammar) =>
          grammar.category === 'verb' && plan.verbClasses.includes(grammar.verbClass),
      )
    ) {
      return false
    }
    if (
      plan.transitivity.length &&
      !grammars.some(
        (grammar) =>
          grammar.category === 'verb' &&
          plan.transitivity.includes(grammar.transitivity),
      )
    ) {
      return false
    }
    if (
      plan.adjectiveClasses.length &&
      !grammars.some(
        (grammar) =>
          grammar.category === 'adjective' &&
          plan.adjectiveClasses.includes(grammar.adjectiveClass),
      )
    ) {
      return false
    }
    return true
  })

  let selected: Entry[]
  if (plan.scanAll) {
    selected = structured
  } else if (plan.terms.length) {
    const terms = plan.terms.map(normalizeSearchText)
    selected = structured.filter((entry) => {
      const text = searchableText(entry)
      return plan.match === 'all'
        ? terms.every((term) => text.includes(term))
        : terms.some((term) => text.includes(term))
    })
  } else {
    selected = []
  }

  if (
    !selected.length &&
    !referencedEntries.length &&
    structured.length &&
    batchEntries(structured).length <= MAX_BATCHES
  ) {
    selected = structured
  }

  const merged = new Map<string, Entry>()
  for (const entry of [...referencedEntries, ...selected]) merged.set(entry.id, entry)
  return [...merged.values()]
}

function batchEntries(entries: Entry[]) {
  const batches: Entry[][] = []
  let current: Entry[] = []
  let size = 2
  for (const entry of entries) {
    const entrySize = JSON.stringify(compactEntry(entry)).length + 1
    if (current.length && size + entrySize > LIBRARY_CHARS) {
      batches.push(current)
      current = []
      size = 2
    }
    current.push(entry)
    size += entrySize
  }
  if (current.length) batches.push(current)
  if (!batches.length) batches.push([])
  return batches
}

function batchPrompt(mode: z.infer<typeof searchPlanSchema>['mode'], finalAnswer: boolean) {
  return `
你是个人日语词库的 AI 辅助助手。只依据用户提供的词条回答或提出修改，不调用工具，不编造词库中不存在的事实。只输出 JSON：
{"answer":"Markdown 文本","operations":[]}

规则：
- 问答可以正常使用 Markdown 标题、列表、粗体和表格。
- ${finalAnswer ? '直接把这一批事实写进 answer。' : '只写这一批中与问题有关的事实，不要声称已经覆盖全部数据。'}
- ${mode === 'answer' ? '不要生成任何操作。' : '需要管理词库时使用 create、update、delete 操作。'}
- update 与 delete 只能引用本批给出的真实 id；update 的 after 必须是完整词条草稿。
- 只有用户明确要求新增时才 create；只有明确要求删除时才 delete。
- 一个 id 最多一个操作。没有操作时返回空数组。
- 回答或修改涉及复习状态之外的内容时，保留原词条的全部字段；review 由本机保留，不要伪造。
`.trim()
}

function validateBatchOperations(
  operations: AiGlobalOperation[],
  batch: Entry[],
  batchIndex: number,
) {
  const batchIds = new Set(batch.map((entry) => entry.id))
  for (const operation of operations) {
    if (operation.type === 'create') {
      if (batchIndex > 0) {
        throw new AiError('AI 在重复批次中生成了新增条目，本地数据未修改', 'invalid_shape')
      }
      continue
    }
    if (!batchIds.has(operation.id)) {
      throw new AiError('AI 引用了当前批次之外的条目，本地数据未修改', 'invalid_shape')
    }
  }
}

async function askBatch(
  apiKey: string,
  command: string,
  batch: Entry[],
  batchIndex: number,
  batchCount: number,
  mode: z.infer<typeof searchPlanSchema>['mode'],
  context: AssistantContext,
  signal?: AbortSignal,
) {
  const finalAnswer = batchCount === 1
  const data = JSON.stringify(batch.map(compactEntry))
  const messages: DeepSeekMessage[] = [
    { role: 'system', content: batchPrompt(mode, finalAnswer) },
    ...context.history,
    {
      role: 'user',
      content: `用户请求：${command}\n\n本批词条（${batchIndex + 1}/${batchCount}）：\n${data}`,
    },
  ]

  for (let attempt = 0; attempt < 2; attempt += 1) {
    let raw = ''
    try {
      raw = await requestDeepSeek(apiKey, messages, { json: true, signal })
      return parseBatchResponse(raw, batch, command, batchIndex, mode)
    } catch (error) {
      if (attempt > 0 || !retryableAssistantError(error)) throw error
      if (raw) {
        messages.push({ role: 'assistant', content: raw.slice(0, 30_000) })
      }
      messages.push({
        role: 'user',
        content:
          '上一次没有返回可用结果。不要解释或道歉，请直接基于本批词条作答，并只返回 JSON：{"answer":"非空 Markdown 字符串","operations":[]}。需要管理词库时才填写 operations；无需修改时必须明确返回空数组。',
      })
    }
  }
  throw new AiError('AI 返回的辅助结果格式不正确，本地数据未修改', 'invalid_shape')
}

function parseBatchResponse(
  raw: string,
  batch: Entry[],
  command: string,
  batchIndex: number,
  mode: z.infer<typeof searchPlanSchema>['mode'],
): BatchAnswer {
  let payload: unknown
  try {
    payload = parseJsonContent(raw)
  } catch {
    const plain = raw
      .trim()
      .replace(/^```(?:markdown|md)?\s*/iu, '')
      .replace(/\s*```$/u, '')
      .trim()
    if (mode === 'answer' && plain && !/^[{[]/u.test(plain)) {
      return { answer: plain.slice(0, 100_000), operations: [] }
    }
    throw new AiError('AI 返回的辅助结果格式不正确，本地数据未修改', 'invalid_shape')
  }

  const answer = extractAnswer(payload) ?? ''
  let operations: AiGlobalOperation[] = []
  const normalized = normalizeGlobalResponse(payload, batch, command)
  if (normalized !== null) {
    operations = normalized
  } else {
    const stringArray = Array.isArray(payload) && payload.every((item) => typeof item === 'string')
    if (hasOperationPayload(payload) && !stringArray) {
      throw new AiError('AI 返回的操作格式不正确，本地数据未修改', 'invalid_shape')
    }
  }
  if (!answer && !operations.length) {
    throw new AiError('AI 没有返回有效答案', 'invalid_shape')
  }
  validateBatchOperations(operations, batch, batchIndex)
  return { answer: answer.slice(0, 100_000), operations }
}

async function combineAnswers(
  apiKey: string,
  command: string,
  findings: string[],
  signal?: AbortSignal,
) {
  const messages: DeepSeekMessage[] = [
    {
      role: 'system',
      content: `
你负责合并多批词库检索结果。只根据给出的分项事实回答用户，不添加未提供的事实，不调用工具。使用自然、清楚的中文 Markdown。只输出 JSON：
{"answer":"Markdown 文本","operations":[]}
`.trim(),
    },
    {
      role: 'user',
      content: `用户请求：${command}\n\n各批事实：\n${findings
        .map((finding, index) => `## 第 ${index + 1} 批\n${finding}`)
        .join('\n\n')}`,
    },
  ]

  for (let attempt = 0; attempt < 2; attempt += 1) {
    let raw = ''
    try {
      raw = await requestDeepSeek(apiKey, messages, { json: true, signal })
      let answer = ''
      try {
        answer = extractAnswer(parseJsonContent(raw)) ?? ''
      } catch {
        const plain = raw.trim()
        if (plain && !/^[{[]/u.test(plain)) answer = plain
      }
      if (answer.trim()) return answer.trim().slice(0, 100_000)
      throw new AiError('AI 没有返回有效的汇总回答', 'invalid_shape')
    } catch (error) {
      if (attempt > 0 || !retryableAssistantError(error)) throw error
      if (raw) messages.push({ role: 'assistant', content: raw.slice(0, 30_000) })
      messages.push({
        role: 'user',
        content:
          '上一次没有给出有效答案。不要提及格式限制，直接把已有事实合并成清楚的中文 Markdown，并返回 {"answer":"非空字符串","operations":[]}。',
      })
    }
  }
  throw new AiError('AI 返回的汇总结果格式不正确，本地数据未修改', 'invalid_shape')
}

export async function runAiAssistant(
  apiKey: string,
  command: string,
  entries: Entry[],
  conversation: AiConversation,
  options: {
    signal?: AbortSignal
    onProgress?: (current: number, total: number) => void
  } = {},
): Promise<AiAssistantResult> {
  const trimmed = command.trim()
  if (!trimmed) throw new AiError('请输入内容', 'empty')
  const context = buildAssistantContext(trimmed, entries, conversation)
  const plan = await planSearch(
    apiKey,
    trimmed,
    context,
    context.directMatches,
    options.signal,
  )
  const selected = executeSearchPlan(plan, entries, context.referencedEntries)
  const batches = batchEntries(selected)
  if (batches.length > MAX_BATCHES) {
    throw new AiError('命中条目过多，请缩小列表或筛选范围', 'invalid_shape')
  }

  const responses = []
  for (let index = 0; index < batches.length; index += 1) {
    options.onProgress?.(index + 1, batches.length)
    responses.push(
      await askBatch(
        apiKey,
        trimmed,
        batches[index]!,
        index,
        batches.length,
        plan.mode,
        context,
        options.signal,
      ),
    )
  }

  const operations = responses.flatMap((response) => response.operations)
  const touched = new Set<string>()
  for (const operation of operations) {
    if (operation.type === 'create') continue
    if (touched.has(operation.id)) {
      throw new AiError('AI 对同一条目生成了冲突操作，本地数据未修改', 'invalid_shape')
    }
    touched.add(operation.id)
  }

  if (plan.mode !== 'edit' && batches.length > 1) {
    const findings = responses.map((response) => response.answer).filter(Boolean)
    const answer = findings.length
      ? await combineAnswers(apiKey, trimmed, findings, options.signal)
      : ''
    return {
      answer,
      operations,
      referencedEntryIds: [
        ...new Set([
          ...operations
            .filter((operation) => operation.type !== 'create')
            .map((operation) => operation.id),
          ...referencesFromAnswer(answer, selected),
        ]),
      ].slice(0, 20),
    }
  }

  const answer = responses
    .map((response) => response.answer.trim())
    .filter(Boolean)
    .join('\n\n')
  return {
    answer,
    operations,
    referencedEntryIds: [
      ...new Set([
        ...operations
          .filter((operation) => operation.type !== 'create')
          .map((operation) => operation.id),
        ...context.referencedEntries.map((entry) => entry.id),
        ...referencesFromAnswer(answer, selected),
      ]),
    ].slice(0, 20),
  }
}

function referencesFromAnswer(answer: string, entries: Entry[]) {
  const normalized = normalizeSearchText(answer)
  return entries
    .filter((entry) => normalized.includes(normalizeSearchText(entry.headword)))
    .map((entry) => entry.id)
    .slice(0, 20)
}

export function exportConversationMarkdown(conversation: AiConversation) {
  const header = `# 日本語ノート AI 辅助会话\n\n导出时间：${new Date().toLocaleString('zh-CN')}\n`
  const messages = conversation.messages
    .map((message) => {
      const time = new Date(message.createdAt).toLocaleString('zh-CN')
      const speaker = message.role === 'user' ? '我' : 'AI'
      return `## ${speaker} · ${time}\n\n${message.content}`
    })
    .join('\n\n')
  return `${header}\n${messages}\n`
}

export function downloadConversationMarkdown(conversation: AiConversation) {
  const blob = new Blob([exportConversationMarkdown(conversation)], {
    type: 'text/markdown;charset=utf-8',
  })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `japanese-notes-ai-${new Date().toISOString().slice(0, 10)}.md`
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

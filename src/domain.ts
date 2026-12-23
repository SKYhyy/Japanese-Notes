import { z } from 'zod'

export const WORD_CATEGORIES = ['verb', 'noun', 'adjective', 'number', 'other'] as const
export const LIBRARY_LISTS = [
  'verb',
  'noun',
  'adjective',
  'number',
  'other',
  'pattern',
] as const
export const VERB_CLASSES = ['一段', '五段', 'カ变', 'サ变'] as const
export const TRANSITIVITIES = ['自', '他', '自他'] as const
export const ADJECTIVE_CLASSES = ['い', 'な'] as const
export const REVIEW_LEVELS = [0, 1, 2] as const
export const REVIEW_BUCKETS = ['new', 'unfamiliar', 'somewhat', 'familiar'] as const
export const REVIEW_DIRECTIONS = ['zh-ja', 'ja-zh'] as const

export type WordCategory = (typeof WORD_CATEGORIES)[number]
export type LibraryList = (typeof LIBRARY_LISTS)[number]
export type VerbClass = (typeof VERB_CLASSES)[number]
export type Transitivity = (typeof TRANSITIVITIES)[number]
export type AdjectiveClass = (typeof ADJECTIVE_CLASSES)[number]
export type ReviewLevel = (typeof REVIEW_LEVELS)[number]
export type ReviewBucket = (typeof REVIEW_BUCKETS)[number]
export type ReviewDirection = (typeof REVIEW_DIRECTIONS)[number]

export const LIST_META: Record<
  LibraryList,
  { label: string; group: 'word' | 'pattern'; hint: string }
> = {
  verb: { label: '動詞', group: 'word', hint: '五段 · 一段 · カ变 · サ变' },
  adjective: { label: '形容詞', group: 'word', hint: 'い形容词 · な形容词' },
  noun: { label: '名詞', group: 'word', hint: '名词与专有表达' },
  other: { label: '他', group: 'word', hint: '副词、接续与其他表达' },
  number: { label: '数詞', group: 'word', hint: '特殊读音的数词与量词组合' },
  pattern: { label: '文型', group: 'pattern', hint: '句型、固定搭配与常用表达' },
}

const text = z.string().trim()
const headword = text.min(1, '请输入条目名').max(120, '条目名过长')
const meaning = text.max(2000, '释义过长')
const secondaryForms = z.array(text.min(1).max(120)).max(20)
const timestamp = z.string().min(1)

const draftCore = {
  headword,
  secondaryForms,
  meaning,
}

export const reviewStateSchema = z
  .object({
    level: z.union([z.literal(0), z.literal(1), z.literal(2)]),
    lastReviewedAt: timestamp.nullable(),
  })
  .strict()

export type ReviewState = z.infer<typeof reviewStateSchema>

export const DEFAULT_REVIEW_STATE: ReviewState = {
  level: 1,
  lastReviewedAt: null,
}

const reviewWeight = z.number().int().nonnegative()

export const reviewTuningSchema = z
  .object({
    weights: z.tuple([reviewWeight, reviewWeight, reviewWeight]),
    cooldown: z.number().int().min(1).max(500, '冷却张数不能超过 500'),
    earlyGaps: z.tuple([
      z.number().int().nonnegative(),
      z.number().int().nonnegative(),
    ]),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.weights.every((weight) => weight === 0)) {
      context.addIssue({
        code: 'custom',
        path: ['weights'],
        message: '比例不能全部为 0',
      })
    }
    value.earlyGaps.forEach((gap, index) => {
      if (gap >= value.cooldown) {
        context.addIssue({
          code: 'custom',
          path: ['earlyGaps', index],
          message: '提前间隔必须小于冷却张数',
        })
      }
    })
  })

export type ReviewTuning = z.infer<typeof reviewTuningSchema>

export const DEFAULT_REVIEW_TUNING: ReviewTuning = {
  weights: [50, 20, 1],
  cooldown: 200,
  earlyGaps: [10, 20],
}

const entryMeta = {
  id: z.string().min(1),
  createdAt: timestamp,
  updatedAt: timestamp,
  position: z.number().int().nonnegative().optional(),
  review: reviewStateSchema,
}

const wordDraftShape = {
  ...draftCore,
  kind: z.literal('word'),
  categories: z
    .array(z.enum(WORD_CATEGORIES))
    .min(1, '至少选择一个所属列表')
    .max(WORD_CATEGORIES.length)
    .refine((values) => new Set(values).size === values.length, '所属列表不能重复'),
  verbClass: z.enum(VERB_CLASSES).optional(),
  transitivity: z.enum(TRANSITIVITIES).optional(),
  adjectiveClass: z.enum(ADJECTIVE_CLASSES).optional(),
}

const patternDraftShape = {
  ...draftCore,
  kind: z.literal('pattern'),
}

export const wordDraftSchema = z
  .object(wordDraftShape)
  .strict()
  .superRefine((value, context) => {
    const hasVerb = value.categories.includes('verb')
    const hasAdjective = value.categories.includes('adjective')
    if (hasVerb && (!value.verbClass || !value.transitivity)) {
      context.addIssue({ code: 'custom', path: ['categories'], message: '动词需要分类与自他标签' })
    }
    if (!hasVerb && (value.verbClass || value.transitivity)) {
      context.addIssue({ code: 'custom', path: ['categories'], message: '未选择动词列表' })
    }
    if (hasAdjective && !value.adjectiveClass) {
      context.addIssue({ code: 'custom', path: ['categories'], message: '形容词需要い/な分类' })
    }
    if (!hasAdjective && value.adjectiveClass) {
      context.addIssue({ code: 'custom', path: ['categories'], message: '未选择形容词列表' })
    }
  })

export const patternDraftSchema = z.object(patternDraftShape).strict()
export const entryDraftSchema = z.union([wordDraftSchema, patternDraftSchema])

export const wordEntrySchema = z
  .object({ ...wordDraftShape, ...entryMeta })
  .strict()
  .superRefine((value, context) => {
    const hasVerb = value.categories.includes('verb')
    const hasAdjective = value.categories.includes('adjective')
    if (hasVerb && (!value.verbClass || !value.transitivity)) {
      context.addIssue({ code: 'custom', path: ['categories'], message: '动词需要分类与自他标签' })
    }
    if (!hasVerb && (value.verbClass || value.transitivity)) {
      context.addIssue({ code: 'custom', path: ['categories'], message: '未选择动词列表' })
    }
    if (hasAdjective && !value.adjectiveClass) {
      context.addIssue({ code: 'custom', path: ['categories'], message: '形容词需要い/な分类' })
    }
    if (!hasAdjective && value.adjectiveClass) {
      context.addIssue({ code: 'custom', path: ['categories'], message: '未选择形容词列表' })
    }
  })

export const patternEntrySchema = z
  .object({ ...patternDraftShape, ...entryMeta })
  .strict()
export const entrySchema = z.union([wordEntrySchema, patternEntrySchema])

export type WordDraft = z.infer<typeof wordDraftSchema>
export type PatternDraft = z.infer<typeof patternDraftSchema>
export type EntryDraft = z.infer<typeof entryDraftSchema>
export type WordEntry = z.infer<typeof wordEntrySchema>
export type PatternEntry = z.infer<typeof patternEntrySchema>
export type Entry = z.infer<typeof entrySchema>

const legacyEntryMeta = {
  id: z.string().min(1),
  createdAt: timestamp,
  updatedAt: timestamp,
  position: z.number().int().nonnegative().optional(),
  favorite: z.boolean().optional(),
  review: reviewStateSchema.optional(),
}

const legacyVerbShape = {
  ...draftCore,
  kind: z.literal('word'),
  category: z.literal('verb'),
  verbClass: z.enum(VERB_CLASSES),
  transitivity: z.enum(TRANSITIVITIES),
}
const legacyAdjectiveShape = {
  ...draftCore,
  kind: z.literal('word'),
  category: z.literal('adjective'),
  adjectiveClass: z.enum(ADJECTIVE_CLASSES),
}
const legacySimpleWordShape = (category: 'noun' | 'number' | 'other') => ({
  ...draftCore,
  kind: z.literal('word'),
  category: z.literal(category),
})

const legacyWordEntrySchema = z.discriminatedUnion('category', [
  z.object({ ...legacyVerbShape, ...legacyEntryMeta }).passthrough(),
  z.object({ ...legacyAdjectiveShape, ...legacyEntryMeta }).passthrough(),
  z.object({ ...legacySimpleWordShape('noun'), ...legacyEntryMeta }).passthrough(),
  z.object({ ...legacySimpleWordShape('other'), ...legacyEntryMeta }).passthrough(),
  z.object({ ...legacySimpleWordShape('number'), ...legacyEntryMeta }).passthrough(),
])

const legacyEntrySchema = z.union([
  legacyWordEntrySchema,
  z.object({ ...patternDraftShape, ...legacyEntryMeta }).passthrough(),
])

const legacyDraftSchema = z.union([
  z.discriminatedUnion('category', [
    z.object(legacyVerbShape).passthrough(),
    z.object(legacyAdjectiveShape).passthrough(),
    z.object(legacySimpleWordShape('noun')).passthrough(),
    z.object(legacySimpleWordShape('other')).passthrough(),
    z.object(legacySimpleWordShape('number')).passthrough(),
  ]),
  z.object(patternDraftShape).passthrough(),
])

export const chatMessageSchema = z
  .object({
    id: z.string().min(1),
    role: z.enum(['user', 'assistant']),
    content: text.min(1).max(30000),
    createdAt: timestamp,
  })
  .strict()

export const waitingItemSchema = z
  .object({
    id: z.string().min(1),
    rawText: text.min(1, '原始语料不能为空').max(4000, '原始语料过长'),
    status: z.enum(['queued', 'discarded']),
    messages: z.array(chatMessageSchema),
    createdAt: timestamp,
    updatedAt: timestamp,
    discardedAt: timestamp.nullable(),
  })
  .strict()

export type ChatMessage = z.infer<typeof chatMessageSchema>
export type WaitingItem = z.infer<typeof waitingItemSchema>

export const reviewScopeV2Schema = z
  .object({
    lists: z.array(z.enum(LIBRARY_LISTS)),
    buckets: z.array(z.enum(REVIEW_BUCKETS)),
    direction: z.enum(REVIEW_DIRECTIONS),
  })
  .strict()

export const reviewScopeSchema = reviewScopeV2Schema
  .extend({
    tuning: reviewTuningSchema,
  })
  .strict()

export type ReviewScope = z.infer<typeof reviewScopeSchema>

export const DEFAULT_REVIEW_SCOPE: ReviewScope = {
  lists: [...LIBRARY_LISTS],
  buckets: [...REVIEW_BUCKETS],
  direction: 'zh-ja',
  tuning: {
    weights: [...DEFAULT_REVIEW_TUNING.weights],
    cooldown: DEFAULT_REVIEW_TUNING.cooldown,
    earlyGaps: [...DEFAULT_REVIEW_TUNING.earlyGaps],
  },
}

export const reviewHistorySchema = z.array(z.string().min(1)).max(500)

export type ReviewHistory = z.infer<typeof reviewHistorySchema>

export const aiMessageSchema = chatMessageSchema
  .extend({
    referencedEntryIds: z.array(z.string().min(1)).max(20).optional(),
  })
  .strict()

export const aiConversationSchema = z
  .object({
    messages: z.array(aiMessageSchema).max(5000),
  })
  .strict()

export type AiMessage = z.infer<typeof aiMessageSchema>
export type AiConversation = z.infer<typeof aiConversationSchema>

export const BACKUP_FORMAT = 'japanese-notes-backup'
export const BACKUP_VERSION = 4

export const backupV4Schema = z
  .object({
    format: z.literal(BACKUP_FORMAT),
    version: z.literal(BACKUP_VERSION),
    exportedAt: timestamp,
    entries: z.array(entrySchema),
    waitingItems: z.array(waitingItemSchema),
    reviewScope: reviewScopeSchema,
    aiConversation: aiConversationSchema,
    reviewHistory: reviewHistorySchema,
  })
  .strict()

export type BackupData = z.infer<typeof backupV4Schema>

export const backupV3Schema = z
  .object({
    format: z.literal(BACKUP_FORMAT),
    version: z.literal(3),
    exportedAt: timestamp,
    entries: z.array(z.unknown()),
    waitingItems: z.array(waitingItemSchema),
    reviewScope: reviewScopeSchema,
    aiConversation: aiConversationSchema,
    reviewHistory: reviewHistorySchema,
  })
  .strict()

export const backupV2Schema = z
  .object({
    format: z.literal(BACKUP_FORMAT),
    version: z.literal(2),
    exportedAt: timestamp,
    entries: z.array(z.unknown()),
    waitingItems: z.array(waitingItemSchema),
    reviewScope: reviewScopeV2Schema,
    aiConversation: aiConversationSchema,
  })
  .strict()

export const backupV1Schema = z
  .object({
    format: z.literal(BACKUP_FORMAT),
    version: z.literal(1),
    exportedAt: timestamp,
    entries: z.array(z.unknown()),
    waitingItems: z.array(waitingItemSchema),
  })
  .passthrough()

export const aiExtractionResponseSchema = z
  .object({
    candidates: z.array(entryDraftSchema).max(20),
  })
  .strict()

export const aiWordRecognitionResponseSchema = z
  .object({
    draft: wordDraftSchema,
  })
  .strict()

const aiReason = text.max(500).optional()

export const aiGlobalOperationSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('create'),
      entry: entryDraftSchema,
      reason: aiReason,
    })
    .strict(),
  z
    .object({
      type: z.literal('update'),
      id: z.string().min(1),
      after: entryDraftSchema,
      reason: aiReason,
    })
    .strict(),
  z
    .object({
      type: z.literal('delete'),
      id: z.string().min(1),
      reason: aiReason,
    })
    .strict(),
])

export const aiGlobalResponseSchema = z
  .object({
    operations: z.array(aiGlobalOperationSchema).max(5000),
  })
  .strict()

export type AiGlobalOperation = z.infer<typeof aiGlobalOperationSchema>

export function newId() {
  return crypto.randomUUID()
}

export function nowIso() {
  return new Date().toISOString()
}

export function entryList(entry: Entry): LibraryList {
  return entryLists(entry)[0] ?? 'other'
}

export function entryLists(entry: Entry): LibraryList[] {
  if (entry.kind === 'pattern') return ['pattern']
  return [...entry.categories]
}

export function entryCategories(entry: Entry): WordCategory[] {
  return entry.kind === 'word' ? [...entry.categories] : []
}

export function entryToDraft(entry: Entry): EntryDraft {
  if (entry.kind === 'pattern') {
    const normalized = normalizePatternForms(entry.headword, entry.secondaryForms)
    return {
      kind: 'pattern',
      ...normalized,
      meaning: entry.meaning,
    }
  }

  return {
    kind: 'word',
    categories: [...entry.categories],
    headword: entry.headword,
    secondaryForms: [...entry.secondaryForms],
    meaning: entry.meaning,
    ...(entry.verbClass ? { verbClass: entry.verbClass } : {}),
    ...(entry.transitivity ? { transitivity: entry.transitivity } : {}),
    ...(entry.adjectiveClass ? { adjectiveClass: entry.adjectiveClass } : {}),
  }
}

export function draftToEntry(draft: EntryDraft, existing?: Entry): Entry {
  const parsedDraft = normalizeEntryDraft(entryDraftSchema.parse(draft))
  const stamp = nowIso()
  const existingPosition =
    existing?.position ?? (existing ? Date.parse(existing.createdAt) || 0 : 0)
  return entrySchema.parse({
    ...parsedDraft,
    id: existing?.id ?? newId(),
    createdAt: existing?.createdAt ?? stamp,
    updatedAt: stamp,
    position: existing ? existingPosition : Date.now(),
    review: existing?.review ?? { ...DEFAULT_REVIEW_STATE },
  })
}

export function normalizePatternForms(headword: string, secondaryForms: string[]) {
  const merged = [headword, ...secondaryForms].map((part) => part.trim()).filter(Boolean)
  return {
    headword: normalizePatternHeadword(merged.join('/')),
    secondaryForms: [] as string[],
  }
}

export function normalizePatternHeadword(value: string) {
  return value.replace(/…+/gu, '...').replace(/．{2,}/gu, '...')
}

export function normalizeEntryDraft(draft: EntryDraft): EntryDraft {
  if (draft.kind === 'word') return draft
  const normalized = normalizePatternForms(draft.headword, draft.secondaryForms)
  if (normalized.headword === draft.headword && draft.secondaryForms.length === 0) return draft
  return {
    ...draft,
    ...normalized,
  }
}

export function normalizeEntry(entry: Entry): Entry {
  if (entry.kind === 'word') return entry
  const normalized = normalizePatternForms(entry.headword, entry.secondaryForms)
  if (normalized.headword === entry.headword && entry.secondaryForms.length === 0) {
    return entry
  }
  return {
    ...entry,
    ...normalized,
  }
}

export function migrateStoredEntry(value: unknown): Entry {
  const current = entrySchema.safeParse(value)
  if (current.success) return normalizeEntry(current.data)
  const legacy = legacyEntrySchema.parse(value)
  const { favorite, review, category: _category, ...rest } = legacy
  const common = {
    ...rest,
    review: review ?? {
      level: favorite ? 0 : 1,
      lastReviewedAt: null,
    },
  }
  if (legacy.kind === 'pattern') return normalizeEntry(entrySchema.parse(common))
  return normalizeEntry(
    entrySchema.parse({
      kind: 'word',
      id: legacy.id,
      createdAt: legacy.createdAt,
      updatedAt: legacy.updatedAt,
      ...(legacy.position !== undefined ? { position: legacy.position } : {}),
      headword: legacy.headword,
      secondaryForms: legacy.secondaryForms,
      meaning: legacy.meaning,
      categories: [legacy.category],
      ...(legacy.category === 'verb'
        ? {
            verbClass: legacy.verbClass,
            transitivity: legacy.transitivity,
          }
        : {}),
      ...(legacy.category === 'adjective'
        ? { adjectiveClass: legacy.adjectiveClass }
        : {}),
      review: common.review,
    }),
  )
}

export function migrateStoredDraft(value: unknown): EntryDraft {
  const current = entryDraftSchema.safeParse(value)
  if (current.success) return normalizeEntryDraft(current.data)
  const legacy = legacyDraftSchema.parse(value)
  if (legacy.kind === 'pattern') {
    return normalizeEntryDraft(
      entryDraftSchema.parse({
        kind: 'pattern',
        headword: legacy.headword,
        secondaryForms: legacy.secondaryForms,
        meaning: legacy.meaning,
      }),
    )
  }
  return entryDraftSchema.parse({
    kind: 'word',
    categories: [legacy.category],
    headword: legacy.headword,
    secondaryForms: legacy.secondaryForms,
    meaning: legacy.meaning,
    ...(legacy.category === 'verb'
      ? { verbClass: legacy.verbClass, transitivity: legacy.transitivity }
      : {}),
    ...(legacy.category === 'adjective'
      ? { adjectiveClass: legacy.adjectiveClass }
      : {}),
  })
}

export function migrateReviewScope(value: unknown): ReviewScope {
  const current = reviewScopeSchema.safeParse(value)
  if (current.success) return current.data
  const legacy = reviewScopeV2Schema.safeParse(value)
  if (!legacy.success) {
    return {
      ...DEFAULT_REVIEW_SCOPE,
      lists: [...DEFAULT_REVIEW_SCOPE.lists],
      buckets: [...DEFAULT_REVIEW_SCOPE.buckets],
      tuning: {
        weights: [...DEFAULT_REVIEW_TUNING.weights],
        cooldown: DEFAULT_REVIEW_TUNING.cooldown,
        earlyGaps: [...DEFAULT_REVIEW_TUNING.earlyGaps],
      },
    }
  }
  return reviewScopeSchema.parse({
    ...legacy.data,
    tuning: DEFAULT_REVIEW_TUNING,
  })
}

export function deriveReviewHistory(entries: Entry[]): ReviewHistory {
  return entries
    .filter((entry) => entry.review.lastReviewedAt !== null)
    .sort((a, b) =>
      (b.review.lastReviewedAt ?? '').localeCompare(a.review.lastReviewedAt ?? ''),
    )
    .slice(0, 500)
    .reverse()
    .map((entry) => entry.id)
}

export function splitSecondaryForms(value: string) {
  return value
    .split(/[\/／]/u)
    .map((part) => part.trim())
    .filter(Boolean)
}

export function entryTags(
  entry: Entry,
  context: LibraryList | 'all' = 'all',
): string[] {
  if (entry.kind !== 'word') return []
  return wordTags(entry, context)
}

export function draftTags(
  draft: EntryDraft,
  context: LibraryList | 'all' = 'all',
): string[] {
  if (draft.kind !== 'word') return []
  return wordTags(draft, context)
}

function wordTags(
  word: WordEntry | WordDraft,
  context: LibraryList | 'all',
) {
  const tags: string[] = []
  const hasVerb = word.categories.includes('verb')
  const hasAdjective = word.categories.includes('adjective')
  if (hasVerb) tags.push(word.verbClass!, word.transitivity!)
  if (context !== 'all') {
    for (const category of word.categories) {
      if (
        category !== context &&
        (category === 'noun' || category === 'number' || category === 'other')
      ) {
        tags.push(LIST_META[category].label)
      }
    }
  }
  if (hasAdjective) tags.push(word.adjectiveClass!)
  return tags
}

export function listOfDraft(draft: EntryDraft): LibraryList {
  return draft.kind === 'pattern' ? 'pattern' : draft.categories[0]!
}

export function normalizeSearchText(value: string) {
  return value.normalize('NFKC').toLocaleLowerCase('ja-JP').replace(/\s+/gu, ' ').trim()
}

export function searchableText(entry: Entry) {
  const lists = entryLists(entry)
  return normalizeSearchText(
    [
      entry.headword,
      ...entry.secondaryForms,
      entry.meaning,
      ...lists.map((list) => LIST_META[list].label),
      ...entryTags(entry),
    ].join(' '),
  )
}

export function searchEntries(entries: Entry[], query: string) {
  const needle = normalizeSearchText(query)
  if (!needle) return []
  return entries.filter((entry) => searchableText(entry).includes(needle))
}

export function sortEntries(entries: Entry[]) {
  return [...entries].sort((a, b) => {
    const aPosition = a.position ?? (Date.parse(a.createdAt) || 0)
    const bPosition = b.position ?? (Date.parse(b.createdAt) || 0)
    if (aPosition !== bPosition) return aPosition - bPosition
    const byTime = a.createdAt.localeCompare(b.createdAt)
    return byTime || a.id.localeCompare(b.id)
  })
}

export function sortWaitingItems(items: WaitingItem[]) {
  return [...items].sort((a, b) => {
    const byTime = a.createdAt.localeCompare(b.createdAt)
    return byTime || a.id.localeCompare(b.id)
  })
}

export type LibraryStats = {
  counts: Record<LibraryList, number>
  wordTotal: number
  total: number
}

export function getLibraryStats(entries: Entry[]): LibraryStats {
  const counts: Record<LibraryList, number> = {
    verb: 0,
    adjective: 0,
    noun: 0,
    other: 0,
    number: 0,
    pattern: 0,
  }

  for (const entry of entries) {
    for (const list of entryLists(entry)) counts[list] += 1
  }

  const wordTotal = entries.filter((entry) => entry.kind === 'word').length
  return {
    counts,
    wordTotal,
    total: entries.length,
  }
}

export function validateGlobalOperations(
  operations: AiGlobalOperation[],
  entries: Entry[],
) {
  const ids = new Set(entries.map((entry) => entry.id))
  const touched = new Set<string>()

  for (const operation of operations) {
    if (operation.type === 'create') continue
    if (!ids.has(operation.id)) {
      throw new Error(`AI 引用了不存在的条目：${operation.id}`)
    }
    if (touched.has(operation.id)) {
      throw new Error('AI 对同一条目生成了多个互相冲突的操作')
    }
    touched.add(operation.id)
  }

  return operations
}

export function buildEntriesFromGlobalOperations(
  operations: AiGlobalOperation[],
  existingEntries: Entry[],
) {
  const byId = new Map(existingEntries.map((entry) => [entry.id, entry]))
  const toPut: Entry[] = []
  const toDelete: string[] = []

  for (const operation of validateGlobalOperations(operations, existingEntries)) {
    if (operation.type === 'create') {
      toPut.push(draftToEntry(operation.entry))
    } else if (operation.type === 'update') {
      const existing = byId.get(operation.id)
      if (!existing) throw new Error('待更新条目不存在')
      toPut.push(draftToEntry(operation.after, existing))
    } else {
      toDelete.push(operation.id)
    }
  }

  return { toPut, toDelete }
}

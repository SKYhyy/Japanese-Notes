import { deleteDB, openDB, type DBSchema, type IDBPDatabase } from 'idb'
import {
  aiConversationSchema,
  DEFAULT_REVIEW_SCOPE,
  DEFAULT_REVIEW_STATE,
  draftToEntry,
  entryLists,
  entrySchema,
  entryToDraft,
  LIBRARY_LISTS,
  migrateStoredEntry,
  migrateReviewScope,
  newId,
  normalizeEntry,
  nowIso,
  reviewHistorySchema,
  reviewScopeSchema,
  sortEntries,
  sortWaitingItems,
  waitingItemSchema,
  type AiConversation,
  type Entry,
  type EntryDraft,
  type ReviewHistory,
  type ReviewScope,
  type WaitingItem,
} from './domain'
import type { SeedList } from './seedData'

const DB_NAME = 'japanese-notes'
const DB_VERSION = 2
const REVIEW_SCOPE_META = 'review-scope'
const AI_CONVERSATION_META = 'ai-conversation'
const REVIEW_HISTORY_META = 'review-history'

type MetaEntry = {
  key: string
  value: string
}

interface JapaneseDb extends DBSchema {
  entries: {
    key: string
    value: Entry
  }
  waiting: {
    key: string
    value: WaitingItem
  }
  meta: {
    key: string
    value: MetaEntry
  }
}

let dbPromise: Promise<IDBPDatabase<JapaneseDb>> | null = null

function getDb() {
  if (!dbPromise) {
    dbPromise = openDB<JapaneseDb>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('entries')) {
          db.createObjectStore('entries', { keyPath: 'id' })
        }
        if (!db.objectStoreNames.contains('waiting')) {
          db.createObjectStore('waiting', { keyPath: 'id' })
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'key' })
        }
      },
    })
  }
  return dbPromise
}

export async function listEntries() {
  const db = await getDb()
  const entries = await db.getAll('entries')
  return sortEntries(entries.map((entry) => migrateStoredEntry(entry)))
}

export async function putEntry(entry: Entry) {
  const valid = normalizeEntry(entrySchema.parse(entry))
  const db = await getDb()
  await db.put('entries', valid)
  return valid
}

export async function normalizeStoredPatterns() {
  const db = await getDb()
  const tx = db.transaction('entries', 'readwrite')
  const store = tx.objectStore('entries')
  const entries = await store.getAll()
  let changed = 0
  for (const entry of entries) {
    const normalized = migrateStoredEntry(entry)
    if (JSON.stringify(normalized) !== JSON.stringify(entry)) {
      store.put(entrySchema.parse(normalized))
      changed += 1
    }
  }
  await tx.done
  return changed
}

export async function removeEntry(id: string) {
  const db = await getDb()
  await db.delete('entries', id)
}

function contentKey(list: string, draft: ReturnType<typeof entryToDraft>) {
  return JSON.stringify([
    list,
    draft.kind,
    draft.kind === 'word' ? draft.category : null,
    draft.headword,
    draft.secondaryForms,
    draft.meaning,
    draft.kind === 'word' && draft.category === 'verb' ? draft.verbClass : null,
    draft.kind === 'word' && draft.category === 'verb' ? draft.transitivity : null,
    draft.kind === 'word' && draft.category === 'adjective' ? draft.adjectiveClass : null,
    draft.kind === 'word' ? draft.primaryForm ?? null : null,
    draft.kind === 'word' ? draft.primaryReading ?? null : null,
    draft.kind === 'word' ? draft.additionalGrammar ?? [] : [],
  ])
}

export async function seedVocabularyIfNeeded(lists: SeedList[], marker: string) {
  const db = await getDb()
  const tx = db.transaction(['entries', 'meta'], 'readwrite')
  const entryStore = tx.objectStore('entries')
  const metaStore = tx.objectStore('meta')
  const alreadySeeded = await metaStore.get('vocabulary-seed')
  if (alreadySeeded) {
    await tx.done
    return 0
  }

  const existing = await entryStore.getAll()
  const existingIds = new Set(existing.map((entry) => entry.id))
  const existingKeys = new Set(
    existing.map((entry) => contentKey(entryLists(entry).join('+'), entryToDraft(entry))),
  )
  const nextPosition = new Map<string, number>()
  for (const list of LIBRARY_LISTS) {
    const positions = existing
      .filter((entry) => entryLists(entry).includes(list))
      .map((entry) => entry.position ?? (Date.parse(entry.createdAt) || 0))
    nextPosition.set(list, positions.length ? Math.max(...positions) + 1 : 0)
  }

  const stamp = '2026-12-19T00:00:00.000Z'
  let inserted = 0
  for (const { list, entries } of lists) {
    let position = nextPosition.get(list) ?? 0
    entries.forEach((draft, index) => {
      const key = contentKey(list, draft)
      const id = `seed-${list}-${String(index + 1).padStart(4, '0')}`
      if (existingIds.has(id) || existingKeys.has(key)) return
      const entry = normalizeEntry(
        entrySchema.parse({
          ...draft,
          id,
          createdAt: stamp,
          updatedAt: stamp,
          position: position++,
          review: { ...DEFAULT_REVIEW_STATE },
        }),
      )
      entryStore.put(entry)
      existingIds.add(id)
      existingKeys.add(key)
      inserted += 1
    })
  }

  metaStore.put({ key: 'vocabulary-seed', value: marker })
  await tx.done
  return inserted
}

export async function reorderEntries(orderedIds: string[]) {
  if (!orderedIds.length) return
  if (new Set(orderedIds).size !== orderedIds.length) {
    throw new Error('排序列表包含重复条目')
  }

  const db = await getDb()
  const tx = db.transaction('entries', 'readwrite')
  const store = tx.objectStore('entries')
  const entries: Entry[] = []

  for (const id of orderedIds) {
    const entry = await store.get(id)
    if (!entry) throw new Error('待排序条目不存在')
    entries.push(entry)
  }

  let sharedLists = new Set(entryLists(entries[0]!))
  for (const entry of entries.slice(1)) {
    const lists = new Set(entryLists(entry))
    sharedLists = new Set([...sharedLists].filter((list) => lists.has(list)))
  }
  if (!sharedLists.size) {
    throw new Error('只能在同一列表内排序')
  }

  for (let index = 0; index < entries.length; index += 1) {
    await store.put(entrySchema.parse({ ...entries[index]!, position: index }))
  }
  await tx.done
}

export async function listWaitingItems() {
  const db = await getDb()
  const items = await db.getAll('waiting')
  return sortWaitingItems(items)
}

export async function addWaitingItem(rawText: string) {
  const stamp = nowIso()
  const item = waitingItemSchema.parse({
    id: newId(),
    rawText,
    status: 'queued',
    messages: [],
    createdAt: stamp,
    updatedAt: stamp,
    discardedAt: null,
  })
  const db = await getDb()
  await db.put('waiting', item)
  return item
}

export async function putWaitingItem(item: WaitingItem) {
  const valid = waitingItemSchema.parse(item)
  const db = await getDb()
  await db.put('waiting', valid)
  return valid
}

export async function discardWaitingItem(id: string) {
  const db = await getDb()
  const item = await db.get('waiting', id)
  if (!item) throw new Error('待整理条目不存在')
  const stamp = nowIso()
  const next: WaitingItem = {
    ...item,
    status: 'discarded',
    discardedAt: stamp,
    updatedAt: stamp,
  }
  await db.put('waiting', next)
  return next
}

export async function restoreWaitingItem(id: string) {
  const db = await getDb()
  const item = await db.get('waiting', id)
  if (!item) throw new Error('历史条目不存在')
  const next: WaitingItem = {
    ...item,
    status: 'queued',
    discardedAt: null,
    updatedAt: nowIso(),
  }
  await db.put('waiting', next)
  return next
}

export async function removeWaitingItem(id: string) {
  const db = await getDb()
  await db.delete('waiting', id)
}

export async function finalizeWaitingItem(
  waitingId: string,
  drafts: EntryDraft[],
) {
  const db = await getDb()
  const tx = db.transaction(['entries', 'waiting'], 'readwrite')
  const entryStore = tx.objectStore('entries')
  const waitingStore = tx.objectStore('waiting')

  const current = await waitingStore.get(waitingId)
  if (!current) throw new Error('待整理条目不存在')

  const startPosition = Date.now()
  const entries = drafts.map((draft, index) =>
    entrySchema.parse({ ...draftToEntry(draft), position: startPosition + index }),
  )
  for (const entry of entries) {
    await entryStore.put(entry)
  }
  await waitingStore.delete(waitingId)
  await tx.done
  return entries
}

export async function applyEntryOperations(
  entriesToPut: Entry[],
  idsToDelete: string[],
) {
  const db = await getDb()
  const tx = db.transaction('entries', 'readwrite')
  const store = tx.objectStore('entries')
  for (const entry of entriesToPut) {
    await store.put(normalizeEntry(entrySchema.parse(entry)))
  }
  for (const id of idsToDelete) {
    await store.delete(id)
  }
  await tx.done
}

export async function applyEntryOperationsIfUnchanged(
  entriesToPut: Entry[],
  idsToDelete: string[],
  expectedUpdatedAt: Record<string, string>,
) {
  const db = await getDb()
  const tx = db.transaction('entries', 'readwrite')
  const store = tx.objectStore('entries')
  for (const [id, updatedAt] of Object.entries(expectedUpdatedAt)) {
    const current = await store.get(id)
    if (!current || current.updatedAt !== updatedAt) {
      await tx.done
      return false
    }
  }
  for (const entry of entriesToPut) {
    await store.put(normalizeEntry(entrySchema.parse(entry)))
  }
  for (const id of idsToDelete) {
    await store.delete(id)
  }
  await tx.done
  return true
}

async function getMetaJson<T>(
  key: string,
  schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } },
  fallback: T,
) {
  const db = await getDb()
  const record = await db.get('meta', key)
  if (!record) return fallback
  try {
    const parsed = schema.safeParse(JSON.parse(record.value))
    return parsed.success ? parsed.data : fallback
  } catch {
    return fallback
  }
}

async function putMetaJson(key: string, value: unknown) {
  const db = await getDb()
  await db.put('meta', { key, value: JSON.stringify(value) })
}

export async function getReviewScope() {
  const db = await getDb()
  const record = await db.get('meta', REVIEW_SCOPE_META)
  if (!record) return migrateReviewScope(null)
  try {
    return migrateReviewScope(JSON.parse(record.value))
  } catch {
    return migrateReviewScope(null)
  }
}

export async function putReviewScope(scope: ReviewScope) {
  const valid = reviewScopeSchema.parse(scope)
  await putMetaJson(REVIEW_SCOPE_META, valid)
  return valid
}

export function getAiConversation() {
  return getMetaJson(AI_CONVERSATION_META, aiConversationSchema, { messages: [] })
}

export async function putAiConversation(conversation: AiConversation) {
  const valid = aiConversationSchema.parse(conversation)
  await putMetaJson(AI_CONVERSATION_META, valid)
  return valid
}

export function getReviewHistory(): Promise<ReviewHistory> {
  return getMetaJson(REVIEW_HISTORY_META, reviewHistorySchema, [])
}

export async function putReviewHistory(history: ReviewHistory) {
  const valid = reviewHistorySchema.parse(history)
  await putMetaJson(REVIEW_HISTORY_META, valid)
  return valid
}

export async function saveReviewResult(entry: Entry, history: ReviewHistory) {
  const validEntry = normalizeEntry(entrySchema.parse(entry))
  const validHistory = reviewHistorySchema.parse(history)
  const db = await getDb()
  const tx = db.transaction(['entries', 'meta'], 'readwrite')
  await tx.objectStore('entries').put(validEntry)
  await tx.objectStore('meta').put({
    key: REVIEW_HISTORY_META,
    value: JSON.stringify(validHistory),
  })
  await tx.done
  return { entry: validEntry, history: validHistory }
}

export async function replaceAllData(
  entries: Entry[],
  waitingItems: WaitingItem[],
  reviewScope: ReviewScope = { ...DEFAULT_REVIEW_SCOPE },
  aiConversation: AiConversation = { messages: [] },
  reviewHistory: ReviewHistory = [],
) {
  const db = await getDb()
  const tx = db.transaction(['entries', 'waiting', 'meta'], 'readwrite')
  const entryStore = tx.objectStore('entries')
  const waitingStore = tx.objectStore('waiting')
  const metaStore = tx.objectStore('meta')

  await entryStore.clear()
  await waitingStore.clear()

  for (const entry of entries) {
    await entryStore.put(normalizeEntry(entrySchema.parse(entry)))
  }
  for (const item of waitingItems) {
    await waitingStore.put(waitingItemSchema.parse(item))
  }
  metaStore.put({
    key: REVIEW_SCOPE_META,
    value: JSON.stringify(reviewScopeSchema.parse(reviewScope)),
  })
  metaStore.put({
    key: AI_CONVERSATION_META,
    value: JSON.stringify(aiConversationSchema.parse(aiConversation)),
  })
  metaStore.put({
    key: REVIEW_HISTORY_META,
    value: JSON.stringify(reviewHistorySchema.parse(reviewHistory)),
  })
  await tx.done
}

export async function replaceEntriesFromBackup(
  entries: Entry[],
  waitingItems: WaitingItem[],
  reviewScope: ReviewScope = { ...DEFAULT_REVIEW_SCOPE },
  aiConversation: AiConversation = { messages: [] },
  reviewHistory: ReviewHistory = [],
) {
  await replaceAllData(
    entries,
    waitingItems,
    reviewScope,
    aiConversation,
    reviewHistory,
  )
}

export async function resetDatabaseForTests() {
  if (dbPromise) {
    const db = await dbPromise
    db.close()
    dbPromise = null
  }
  await deleteDB(DB_NAME)
}

export function entryAsDraft(entry: Entry) {
  return entryToDraft(entry)
}

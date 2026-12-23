import { beforeEach, describe, expect, it } from 'vitest'
import {
  addWaitingItem,
  applyEntryOperations,
  applyEntryOperationsIfUnchanged,
  discardWaitingItem,
  finalizeWaitingItem,
  getReviewHistory,
  listEntries,
  listWaitingItems,
  putEntry,
  putReviewHistory,
  removeEntry,
  removeWaitingItem,
  reorderEntries,
  replaceEntriesFromBackup,
  resetDatabaseForTests,
  restoreWaitingItem,
  saveReviewResult,
  seedVocabularyIfNeeded,
} from './db'
import { cleanupDraft, makeEntry, nounDraft, patternDraft } from './test/fixtures'

describe('IndexedDB repository', () => {
  beforeEach(async () => {
    await resetDatabaseForTests()
  })

  it('adds, edits, searches and deletes entries locally', async () => {
    const entry = makeEntry(cleanupDraft, 'verb')
    await putEntry(entry)
    await putEntry(makeEntry(nounDraft, 'noun', 1))
    expect(await listEntries()).toHaveLength(2)

    await putEntry({ ...entry, meaning: '收拾' })
    const edited = (await listEntries()).find((item) => item.id === 'verb')
    expect(edited?.meaning).toBe('收拾')

    await removeEntry('verb')
    expect((await listEntries()).map((item) => item.id)).toEqual(['noun'])
  })

  it('keeps FIFO queue, restores discarded items and permanently removes them', async () => {
    const first = await addWaitingItem('鞄に荷物を詰める')
    const second = await addWaitingItem('都合がいい')
    expect((await listWaitingItems()).map((item) => item.id)).toEqual([first.id, second.id])

    await discardWaitingItem(first.id)
    expect((await listWaitingItems()).find((item) => item.id === first.id)?.status).toBe(
      'discarded',
    )

    await restoreWaitingItem(first.id)
    expect((await listWaitingItems()).find((item) => item.id === first.id)?.status).toBe(
      'queued',
    )

    await removeWaitingItem(second.id)
    expect((await listWaitingItems()).map((item) => item.id)).toEqual([first.id])
  })

  it('writes selected drafts and removes the queue item in one transaction', async () => {
    const item = await addWaitingItem('鞄に荷物を詰める')
    await finalizeWaitingItem(item.id, [patternDraft, nounDraft])

    expect(await listWaitingItems()).toEqual([])
    expect((await listEntries()).map((entry) => entry.headword).sort()).toEqual([
      'AにBを詰めます',
      '景色',
    ])
  })

  it('applies global puts and deletes together', async () => {
    const verb = makeEntry(cleanupDraft, 'verb')
    const noun = makeEntry(nounDraft, 'noun', 1)
    await replaceEntriesFromBackup([verb, noun], [])

    await applyEntryOperations(
      [makeEntry({ ...cleanupDraft, meaning: '整理' }, 'verb'), makeEntry(patternDraft, 'pattern')],
      ['noun'],
    )
    const entries = await listEntries()
    expect(entries.map((entry) => entry.id).sort()).toEqual(['pattern', 'verb'])
    expect(entries.find((entry) => entry.id === 'verb')?.meaning).toBe('整理')
  })

  it('aborts an assistant draft transaction when a target changed', async () => {
    const verb = makeEntry(cleanupDraft, 'verb')
    await putEntry(verb)
    const applied = await applyEntryOperationsIfUnchanged(
      [{ ...verb, meaning: '新释义' }],
      [],
      { verb: 'stale-timestamp' },
    )
    expect(applied).toBe(false)
    expect((await listEntries())[0]?.meaning).toBe(verb.meaning)
  })

  it('persists duplicate review history independently from entries', async () => {
    const history = Array.from({ length: 500 }, (_, index) => `entry-${index % 9}`)
    await putReviewHistory(history)
    expect(await getReviewHistory()).toEqual(history)
    expect(await listEntries()).toEqual([])
  })

  it('saves a swipe result and its history entry together', async () => {
    const entry = {
      ...makeEntry(cleanupDraft, 'reviewed'),
      review: { level: 0 as const, lastReviewedAt: '2026-12-20T00:00:00.000Z' },
    }
    await saveReviewResult(entry, ['reviewed'])
    expect((await listEntries())[0]?.review).toEqual(entry.review)
    expect(await getReviewHistory()).toEqual(['reviewed'])
  })

  it('persists manual ordering and rejects mixing lists', async () => {
    const first = makeEntry(cleanupDraft, 'first', 0)
    const second = makeEntry(cleanupDraft, 'second', 1)
    const third = makeEntry(cleanupDraft, 'third', 2)
    const noun = makeEntry(nounDraft, 'noun', 3)
    await replaceEntriesFromBackup([first, second, third, noun], [])

    await reorderEntries(['third', 'first', 'second'])
    expect((await listEntries()).map((entry) => entry.id)).toEqual([
      'third',
      'first',
      'second',
      'noun',
    ])
    expect(
      (await listEntries())
        .filter((entry) => entry.kind === 'word' && entry.categories.includes('verb'))
        .map((entry) => entry.position),
    ).toEqual([0, 1, 2])

    await expect(reorderEntries(['first', 'noun'])).rejects.toThrow('同一列表')
  })

  it('loads the built-in vocabulary once and skips existing duplicates', async () => {
    await putEntry(makeEntry(cleanupDraft, 'existing'))
    const seed = [
      { list: 'verb' as const, entries: [cleanupDraft] },
      { list: 'pattern' as const, entries: [patternDraft] },
    ]

    expect(await seedVocabularyIfNeeded(seed, 'test-seed')).toBe(1)
    expect(
      (await listEntries()).map((entry) => entry.headword).sort((a, b) => a.localeCompare(b)),
    ).toEqual(['AにBを詰めます', '片付ける'].sort((a, b) => a.localeCompare(b)))
    expect(await seedVocabularyIfNeeded(seed, 'test-seed')).toBe(0)
    expect(await listEntries()).toHaveLength(2)
  })

  it('normalizes pattern headwords and persists three-level review state', async () => {
    const legacy = makeEntry(
      {
        kind: 'pattern',
        headword: '...をお勧め',
        secondaryForms: ['薦めします'],
        meaning: '向您推荐...',
      },
      'legacy-pattern',
    )
    await putEntry(legacy)
    const [stored] = await listEntries()
    expect(stored).toMatchObject({
      kind: 'pattern',
      headword: '...をお勧め/薦めします',
      secondaryForms: [],
    })

    await putEntry({
      ...stored!,
      review: { level: 0, lastReviewedAt: '2026-12-20T00:00:00.000Z' },
    })
    expect((await listEntries())[0]?.review).toEqual({
      level: 0,
      lastReviewedAt: '2026-12-20T00:00:00.000Z',
    })
  })
})

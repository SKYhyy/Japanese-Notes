import { describe, expect, it } from 'vitest'
import {
  buildEntriesFromGlobalOperations,
  DEFAULT_REVIEW_TUNING,
  draftTags,
  draftToEntry,
  entryGrammars,
  entryList,
  entryLists,
  getLibraryStats,
  normalizeEntry,
  normalizeEntryDraft,
  migrateReviewScope,
  migrateStoredEntry,
  reviewScopeSchema,
  searchEntries,
  sortEntries,
  splitSecondaryForms,
  validateGlobalOperations,
  type EntryDraft,
} from './domain'
import {
  cleanupDraft,
  makeEntry,
  nounDraft,
  numberDraft,
  patternDraft,
} from './test/fixtures'

describe('library domain', () => {
  it('computes six list counts and both requested totals', () => {
    const entries = [
      makeEntry(cleanupDraft, 'verb'),
      makeEntry(
        {
          kind: 'word',
          category: 'adjective',
          headword: '重い',
          secondaryForms: ['おもい'],
          meaning: '重',
          adjectiveClass: 'い',
        },
        'adjective',
        1,
      ),
      makeEntry(nounDraft, 'noun', 2),
      makeEntry(
        {
          kind: 'word',
          category: 'other',
          headword: 'まあまあ',
          secondaryForms: [],
          meaning: '还行',
        },
        'other',
        3,
      ),
      makeEntry(numberDraft, 'number', 4),
      makeEntry(patternDraft, 'pattern', 4),
    ]

    expect(getLibraryStats(entries)).toEqual({
      counts: { verb: 1, adjective: 1, noun: 1, other: 1, number: 1, pattern: 1 },
      wordTotal: 5,
      total: 6,
    })
  })

  it('maps word categories and patterns to five lists and renders tags', () => {
    const verb = draftToEntry(cleanupDraft)
    const noun = draftToEntry(nounDraft)
    const pattern = draftToEntry(patternDraft)
    const number = draftToEntry(numberDraft)

    expect(entryList(verb)).toBe('verb')
    expect(entryList(noun)).toBe('noun')
    expect(entryList(number)).toBe('number')
    expect(entryList(pattern)).toBe('pattern')
    expect(draftTags(cleanupDraft)).toEqual(['一段', '他'])
    expect(draftTags(nounDraft)).toEqual([])
    expect(draftTags(numberDraft)).toEqual([])
  })

  it('splits alternate forms and searches headword, readings and meanings', () => {
    expect(splitSecondaryForms('片づける / かたづける／')).toEqual(['片づける', 'かたづける'])
    const entries = [makeEntry(cleanupDraft, 'verb'), makeEntry(nounDraft, 'noun', 1)]

    expect(searchEntries(entries, 'かたづける').map((entry) => entry.id)).toEqual(['verb'])
    expect(searchEntries(entries, '景色').map((entry) => entry.id)).toEqual(['noun'])
    expect(searchEntries(entries, '一段')).toHaveLength(1)
    expect(searchEntries(entries, '  ')).toEqual([])
  })

  it('sorts by explicit position and falls back to creation time for old data', () => {
    const first = makeEntry(cleanupDraft, 'first', 0)
    const second = makeEntry(nounDraft, 'second', 1)
    const third = makeEntry(numberDraft, 'third', 2)
    const legacy = [
      { ...first, position: undefined },
      { ...second, position: undefined },
    ]

    expect(sortEntries(legacy).map((entry) => entry.id)).toEqual(['first', 'second'])
    expect(
      sortEntries([
        { ...first, position: 2 },
        { ...second, position: 0 },
        { ...third, position: 1 },
      ]).map((entry) => entry.id),
    ).toEqual(['second', 'third', 'first'])
  })

  it('validates global edits atomically before applying them', () => {
    const verb = makeEntry(cleanupDraft, 'verb')
    const entries = [verb]
    const operations = [
      {
        type: 'update' as const,
        id: 'verb',
        after: { ...cleanupDraft, meaning: '整理' },
      },
      { type: 'create' as const, entry: patternDraft },
    ]

    const built = buildEntriesFromGlobalOperations(operations, entries)
    expect(built.toPut).toHaveLength(2)
    expect(built.toPut[0]).toMatchObject({ id: 'verb', meaning: '整理' })
    expect(built.toPut[0]?.createdAt).toBe(verb.createdAt)
    expect(() =>
      validateGlobalOperations(
        [{ type: 'delete', id: 'missing' }],
        entries,
      ),
    ).toThrow('不存在')
    expect(() =>
      validateGlobalOperations(
        [
          { type: 'delete', id: 'verb' },
          { type: 'update', id: 'verb', after: cleanupDraft },
        ],
        entries,
      ),
    ).toThrow('冲突')
  })

  it('keeps pattern slashes whole and preserves review state on edits', () => {
    const splitPattern: EntryDraft = {
      kind: 'pattern',
      headword: '…をお勧め',
      secondaryForms: ['薦めします'],
      meaning: '向您推荐...',
    }
    expect(normalizeEntryDraft(splitPattern)).toEqual({
      kind: 'pattern',
      headword: '...をお勧め/薦めします',
      secondaryForms: [],
      meaning: '向您推荐...',
    })
    expect(
      normalizeEntryDraft({
        ...splitPattern,
        headword: '．．．をお勧め',
        secondaryForms: [],
      }).headword,
    ).toBe('...をお勧め')

    const created = draftToEntry(patternDraft)
    expect(created.review).toEqual({ level: 1, lastReviewedAt: null })
    const reviewed = {
      ...created,
      review: { level: 0 as const, lastReviewedAt: '2026-12-20T00:00:00.000Z' },
    }
    const updated = draftToEntry({ ...patternDraft, meaning: '把B塞进A（更新）' }, reviewed)
    expect(updated).toMatchObject({
      review: reviewed.review,
      meaning: '把B塞进A（更新）',
    })

    const { review: _review, ...legacyWithoutReview } = makeEntry(patternDraft, 'favorite')
    expect(migrateStoredEntry({ ...legacyWithoutReview, favorite: true }).review).toEqual({
      level: 0,
      lastReviewedAt: null,
    })
    expect(migrateStoredEntry(legacyWithoutReview).review).toEqual({
      level: 1,
      lastReviewedAt: null,
    })

    const legacy = makeEntry(splitPattern, 'legacy')
    expect(normalizeEntry(legacy)).toMatchObject({
      headword: '...をお勧め/薦めします',
      secondaryForms: [],
    })
  })

  it('defaults and validates review tuning while migrating the previous scope shape', () => {
    expect(
      migrateReviewScope({
        lists: ['pattern'],
        buckets: ['new'],
        direction: 'ja-zh',
      }),
    ).toMatchObject({
      lists: ['pattern'],
      buckets: ['new'],
      direction: 'ja-zh',
      tuning: DEFAULT_REVIEW_TUNING,
    })
    expect(
      reviewScopeSchema.safeParse({
        lists: ['pattern'],
        buckets: ['new'],
        direction: 'zh-ja',
        tuning: {
          weights: [50, 20, 1],
          cooldown: 501,
          earlyGaps: [10, 20],
        },
      }).success,
    ).toBe(false)
  })

  it('supports one word in several grammar lists without double-counting totals', () => {
    const entry = makeEntry(
      {
        kind: 'word',
        category: 'verb',
        headword: '心配',
        secondaryForms: ['しんぱい'],
        meaning: '担心',
        verbClass: 'サ变',
        transitivity: '他',
        primaryForm: '心配する',
        primaryReading: 'しんぱいする',
        additionalGrammar: [
          { category: 'noun', form: '心配', reading: 'しんぱい' },
          {
            category: 'adjective',
            form: '心配',
            reading: 'しんぱい',
            adjectiveClass: 'な',
          },
        ],
      },
      'multi',
    )
    expect(entryLists(entry)).toEqual(['verb', 'noun', 'adjective'])
    expect(entryGrammars(entry)[0]).toMatchObject({
      category: 'verb',
      form: '心配する',
      verbClass: 'サ变',
    })
    expect(getLibraryStats([entry])).toMatchObject({
      counts: { verb: 1, noun: 1, adjective: 1, number: 0, other: 0, pattern: 0 },
      wordTotal: 1,
      total: 1,
    })
    expect(searchEntries([entry], 'しんぱいする')).toEqual([entry])
  })
})

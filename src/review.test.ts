import { describe, expect, it } from 'vitest'
import { DEFAULT_REVIEW_SCOPE, type Entry } from './domain'
import {
  chooseReviewEntry,
  getReviewScopeStats,
  initialReviewSchedule,
  nextManualReviewLevel,
  recordReview,
  reviewBucket,
  reviewCandidates,
  reviewWeight,
  swipeReviewState,
} from './review'
import { cleanupDraft, makeEntry, nounDraft } from './test/fixtures'

const NOW = Date.parse('2026-12-20T00:00:00.000Z')

function withReview(
  entry: Entry,
  level: 0 | 1 | 2,
  lastReviewedAt: string | null,
): Entry {
  return { ...entry, review: { level, lastReviewedAt } }
}

describe('flashcard review scheduling', () => {
  it('keeps new entries separate from their initial level and clamps swipes', () => {
    const unseen = withReview(makeEntry(cleanupDraft, 'verb'), 0, null)
    expect(reviewBucket(unseen)).toBe('new')
    expect(swipeReviewState(unseen.review, 'left', '2026-12-20T00:00:00.000Z')).toEqual({
      level: 0,
      lastReviewedAt: '2026-12-20T00:00:00.000Z',
    })
    expect(
      swipeReviewState(
        { level: 2, lastReviewedAt: null },
        'right',
        '2026-12-20T00:00:00.000Z',
      ).level,
    ).toBe(2)
  })

  it('counts only entries inside the selected review scope', () => {
    const entries = [
      withReview(makeEntry(cleanupDraft, 'new'), 1, null),
      withReview(makeEntry(cleanupDraft, 'unfamiliar', 1), 0, '2026-12-01T00:00:00.000Z'),
      withReview(makeEntry(cleanupDraft, 'somewhat', 2), 1, '2026-12-01T00:00:00.000Z'),
      withReview(makeEntry(cleanupDraft, 'familiar', 3), 2, '2026-12-01T00:00:00.000Z'),
      makeEntry(nounDraft, 'excluded', 4),
    ]
    const scope = {
      lists: ['verb' as const],
      buckets: ['new' as const, 'unfamiliar' as const, 'somewhat' as const, 'familiar' as const],
      direction: 'zh-ja' as const,
    }
    expect(getReviewScopeStats(entries, scope)).toEqual({
      total: 4,
      new: 1,
      unfamiliar: 1,
      somewhat: 1,
    })
    expect(
      getReviewScopeStats(entries, {
        ...scope,
        buckets: ['new', 'unfamiliar', 'somewhat'],
      }),
    ).toEqual({ total: 3, new: 1, unfamiliar: 1, somewhat: 1 })
  })

  it('bounces the manual star through familiar, somewhat and unfamiliar', () => {
    let level = 2 as 0 | 1 | 2
    let direction = -1 as 1 | -1
    const sequence = [level]
    for (let index = 0; index < 4; index += 1) {
      const next = nextManualReviewLevel(level, direction)
      level = next.level
      direction = next.direction
      sequence.push(level)
    }
    expect(sequence).toEqual([2, 1, 0, 1, 2])
  })

  it('shows every unseen entry within 2X cards even when reviewed cards alternate', () => {
    const entries: Entry[] = Array.from({ length: 5 }, (_, index) => ({
      ...makeEntry(cleanupDraft, `new-${index}`, index),
      review: { level: 1, lastReviewedAt: null },
    }))
    entries.push(withReview(makeEntry(nounDraft, 'known', 10), 0, '2026-12-01T00:00:00.000Z'))
    let schedule = initialReviewSchedule()
    let position = 0
    let lastNewPosition = 0
    const current: Entry[] = [...entries]
    while (current.some((entry) => entry.review.lastReviewedAt === null)) {
      const choice = chooseReviewEntry(
        current,
        DEFAULT_REVIEW_SCOPE,
        schedule,
        NOW,
        () => 0,
      )!
      position += 1
      const index = current.findIndex((entry) => entry.id === choice.entry.id)
      const selected = current[index]!
      if (selected.review.lastReviewedAt === null) lastNewPosition = position
      current[index] = {
        ...selected,
        review: swipeReviewState(selected.review, 'right', new Date(NOW).toISOString()),
      }
      schedule = recordReview(choice.state, selected.id)
      expect(position).toBeLessThanOrEqual(20)
    }
    expect(lastNewPosition).toBeLessThanOrEqual(10)
  })

  it('honours the recent-card cooldown and falls back when the pool is exhausted', () => {
    const first = withReview(makeEntry(cleanupDraft, 'first'), 0, '2026-12-01T00:00:00.000Z')
    const second = withReview(makeEntry(nounDraft, 'second', 1), 0, '2026-12-01T00:00:00.000Z')
    const scope = { ...DEFAULT_REVIEW_SCOPE, buckets: ['unfamiliar' as const] }
    const cooled = chooseReviewEntry(
      [first, second],
      scope,
      { recentIds: ['first'], newQuotaArmed: true },
      NOW,
      () => 0,
    )
    expect(cooled?.entry.id).toBe('second')
    const fallback = chooseReviewEntry(
      [first, second],
      scope,
      { recentIds: ['first', 'second'], newQuotaArmed: true },
      NOW,
      () => 0,
    )
    expect(['first', 'second']).toContain(fallback?.entry.id)
  })

  it('boosts overdue cards by at most double and excludes disabled buckets', () => {
    const familiar = withReview(makeEntry(cleanupDraft, 'familiar'), 2, '2026-11-01T00:00:00.000Z')
    expect(reviewWeight(familiar, NOW)).toBe(2)
    const scope = { ...DEFAULT_REVIEW_SCOPE, buckets: ['unfamiliar' as const] }
    expect(reviewCandidates([familiar], scope)).toEqual([])
  })
})

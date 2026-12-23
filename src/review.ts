import {
  entryLists,
  type Entry,
  type ReviewBucket,
  type ReviewHistory,
  type ReviewLevel,
  type ReviewScope,
  type ReviewState,
} from './domain'

export type ReviewScheduleState = {
  newQuotaArmed: boolean
}

export type ReviewChoice = {
  entry: Entry
  state: ReviewScheduleState
}

export type ReviewScopeStats = {
  total: number
  new: number
  unfamiliar: number
  somewhat: number
}

export type ReviewScarcity = {
  counts: [number, number, number]
  targets: [number, number, number]
  scarce: [boolean, boolean]
}

export function initialReviewSchedule(): ReviewScheduleState {
  return { newQuotaArmed: true }
}

export function resetReviewQuota(state: ReviewScheduleState): ReviewScheduleState {
  return { ...state, newQuotaArmed: true }
}

export function isNewEntry(entry: Entry) {
  return entry.review.lastReviewedAt === null
}

export function reviewBucket(entry: Entry): ReviewBucket {
  if (isNewEntry(entry)) return 'new'
  return (['unfamiliar', 'somewhat', 'familiar'] as const)[entry.review.level]
}

export function reviewCandidates(entries: Entry[], scope: ReviewScope) {
  const lists = new Set(scope.lists)
  const buckets = new Set(scope.buckets)
  return entries.filter(
    (entry) =>
      entryLists(entry).some((list) => lists.has(list)) &&
      buckets.has(reviewBucket(entry)),
  )
}

export function getReviewScopeStats(
  entries: Entry[],
  scope: ReviewScope,
): ReviewScopeStats {
  const candidates = reviewCandidates(entries, scope)
  const stats: ReviewScopeStats = {
    total: candidates.length,
    new: 0,
    unfamiliar: 0,
    somewhat: 0,
  }
  for (const entry of candidates) {
    const bucket = reviewBucket(entry)
    if (bucket === 'new') stats.new += 1
    else if (bucket === 'unfamiliar') stats.unfamiliar += 1
    else if (bucket === 'somewhat') stats.somewhat += 1
  }
  return stats
}

export function getReviewScarcity(
  entries: Entry[],
  scope: ReviewScope,
): ReviewScarcity {
  const reviewed = reviewCandidates(entries, scope).filter((entry) => !isNewEntry(entry))
  const counts: [number, number, number] = [0, 0, 0]
  for (const entry of reviewed) counts[entry.review.level] += 1
  const weights = scope.tuning.weights
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0)
  const targets: [number, number, number] = [0, 0, 0]
  for (const level of [0, 1, 2] as const) {
    targets[level] =
      weights[level] > 0 && totalWeight > 0
        ? Math.ceil((scope.tuning.cooldown * weights[level]) / totalWeight)
        : 0
  }
  return {
    counts,
    targets,
    scarce: [
      weights[0] > 0 && counts[0] < targets[0],
      weights[1] > 0 && counts[1] < targets[1],
    ],
  }
}

function historyGap(history: string[], entryId: string) {
  const index = history.lastIndexOf(entryId)
  return index < 0 ? null : history.length - 1 - index
}

function pickOldest(entries: Entry[]) {
  return [...entries].sort((a, b) => {
    const byTime = (a.review.lastReviewedAt ?? '').localeCompare(
      b.review.lastReviewedAt ?? '',
    )
    return byTime || a.id.localeCompare(b.id)
  })[0]!
}

function pickLevel(weights: [number, number, number], random: () => number) {
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  let cursor = random() * total
  for (const level of [0, 1, 2] as const) {
    cursor -= weights[level]
    if (cursor < 0) return level
  }
  return 2 as const
}

function pickRandom(entries: Entry[], random: () => number): Entry {
  return entries[Math.min(entries.length - 1, Math.floor(random() * entries.length))]!
}

function pickReviewed(
  entries: Entry[],
  scope: ReviewScope,
  history: ReviewHistory,
  random: () => number,
  allowEarlyFallback: boolean,
) {
  const reviewed = reviewCandidates(entries, scope).filter((entry) => !isNewEntry(entry))
  if (!reviewed.length) return null
  const tuning = scope.tuning
  const recent = history.slice(-tuning.cooldown)
  const recentIds = new Set(recent)
  const scarcity = getReviewScarcity(entries, scope)
  const available: [Entry[], Entry[], Entry[]] = [[], [], []]

  for (const entry of reviewed) {
    const level = entry.review.level
    if (tuning.weights[level] === 0) continue
    if (!recentIds.has(entry.id)) {
      available[level].push(entry)
      continue
    }
    if (level === 2 || !scarcity.scarce[level]) continue
    const gap = historyGap(recent, entry.id)
    if (gap !== null && gap >= tuning.earlyGaps[level]) {
      available[level].push(entry)
    }
  }

  const availableWeights: [number, number, number] = [
    available[0].length ? tuning.weights[0] : 0,
    available[1].length ? tuning.weights[1] : 0,
    available[2].length ? tuning.weights[2] : 0,
  ]
  if (availableWeights.some((weight) => weight > 0)) {
    return pickOldest(available[pickLevel(availableWeights, random)])
  }

  if (!allowEarlyFallback) return null
  let fallback: Entry | null = null
  let fallbackGap = -1
  for (const entry of reviewed) {
    const level = entry.review.level
    if (level === 2 || tuning.weights[level] === 0 || !recentIds.has(entry.id)) continue
    const gap = historyGap(recent, entry.id) ?? -1
    if (
      gap > fallbackGap ||
      (gap === fallbackGap &&
        fallback &&
        (entry.review.lastReviewedAt ?? '').localeCompare(
          fallback.review.lastReviewedAt ?? '',
        ) < 0)
    ) {
      fallback = entry
      fallbackGap = gap
    }
  }
  return fallback
}

export function chooseReviewEntry(
  entries: Entry[],
  scope: ReviewScope,
  state: ReviewScheduleState,
  history: ReviewHistory,
  random: () => number = Math.random,
): ReviewChoice | null {
  const eligible = reviewCandidates(entries, scope)
  if (!eligible.length) return null

  const fresh = eligible.filter(isNewEntry)

  if (fresh.length && state.newQuotaArmed) {
    return {
      entry: pickRandom(fresh, random),
      state: { ...state, newQuotaArmed: false },
    }
  }

  const reviewed = pickReviewed(entries, scope, history, random, fresh.length === 0)
  if (reviewed) {
    return {
      entry: reviewed,
      state: { ...state, newQuotaArmed: fresh.length > 0 },
    }
  }

  if (!fresh.length) return null
  return {
    entry: pickRandom(fresh, random),
    state: { ...state, newQuotaArmed: false },
  }
}

export function recordReview(
  history: ReviewHistory,
  entryId: string,
): ReviewHistory {
  return [...history, entryId].slice(-500)
}

export function swipeReviewState(
  review: ReviewState,
  direction: 'left' | 'right',
  now = new Date().toISOString(),
): ReviewState {
  const delta = direction === 'right' ? 1 : -1
  return {
    level: Math.max(0, Math.min(2, review.level + delta)) as ReviewLevel,
    lastReviewedAt: now,
  }
}

export function nextManualReviewLevel(
  level: ReviewLevel,
  direction: 1 | -1,
): { level: ReviewLevel; direction: 1 | -1 } {
  if (level === 2) return { level: 1, direction: -1 }
  if (level === 0) return { level: 1, direction: 1 }
  return { level: (level + direction) as ReviewLevel, direction }
}

export const REVIEW_LEVEL_LABELS = ['不熟', '不太熟', '熟悉'] as const
export const REVIEW_BUCKET_LABELS: Record<ReviewBucket, string> = {
  new: '新词',
  unfamiliar: '不熟',
  somewhat: '不太熟',
  familiar: '熟悉',
}

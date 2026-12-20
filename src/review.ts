import {
  entryList,
  type Entry,
  type ReviewBucket,
  type ReviewLevel,
  type ReviewScope,
  type ReviewState,
} from './domain'

export type ReviewScheduleState = {
  recentIds: string[]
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

export function initialReviewSchedule(): ReviewScheduleState {
  return { recentIds: [], newQuotaArmed: true }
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
    (entry) => lists.has(entryList(entry)) && buckets.has(reviewBucket(entry)),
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

export function reviewWeight(entry: Entry, now: number) {
  const base = ([8, 4, 1] as const)[entry.review.level]
  const lastReviewed = Date.parse(entry.review.lastReviewedAt ?? '')
  const ageDays = Number.isFinite(lastReviewed)
    ? Math.max(0, (now - lastReviewed) / 86_400_000)
    : 0
  return base * (1 + Math.min(ageDays, 30) / 30)
}

function pickWeighted(
  entries: Entry[],
  now: number,
  random: () => number,
): Entry {
  const weights = entries.map((entry) => reviewWeight(entry, now))
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  let cursor = random() * total
  for (let index = 0; index < entries.length; index += 1) {
    cursor -= weights[index]!
    if (cursor < 0) return entries[index]!
  }
  return entries.at(-1)!
}

function pickRandom(entries: Entry[], random: () => number): Entry {
  return entries[Math.min(entries.length - 1, Math.floor(random() * entries.length))]!
}

export function chooseReviewEntry(
  entries: Entry[],
  scope: ReviewScope,
  state: ReviewScheduleState,
  now: number,
  random: () => number = Math.random,
): ReviewChoice | null {
  const eligible = reviewCandidates(entries, scope)
  if (!eligible.length) return null

  const recent = new Set(state.recentIds)
  const cooled = eligible.filter((entry) => !recent.has(entry.id))
  const candidates = cooled.length ? cooled : eligible
  const fresh = candidates.filter(isNewEntry)
  const reviewed = candidates.filter((entry) => !isNewEntry(entry))

  if (fresh.length && (state.newQuotaArmed || reviewed.length === 0)) {
    return {
      entry: pickRandom(fresh, random),
      state: { ...state, newQuotaArmed: false },
    }
  }

  if (reviewed.length) {
    return {
      entry: pickWeighted(reviewed, now, random),
      state: { ...state, newQuotaArmed: fresh.length > 0 },
    }
  }

  return {
    entry: pickRandom(candidates, random),
    state: { ...state, newQuotaArmed: false },
  }
}

export function recordReview(
  state: ReviewScheduleState,
  entryId: string,
): ReviewScheduleState {
  return {
    ...state,
    recentIds: [...state.recentIds, entryId].slice(-12),
  }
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

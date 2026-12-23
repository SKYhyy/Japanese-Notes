import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import {
  entryLists,
  entryTags,
  LIBRARY_LISTS,
  LIST_META,
  REVIEW_BUCKETS,
  type Entry,
  type ReviewHistory,
  type ReviewDirection,
  type ReviewScope,
} from '../domain'
import {
  chooseReviewEntry,
  getReviewScopeStats,
  initialReviewSchedule,
  recordReview,
  resetReviewQuota,
  REVIEW_BUCKET_LABELS,
  swipeReviewState,
} from '../review'
import { errorMessage } from '../errors'
import { SlidersIcon } from './Icons'
import { Modal } from './Modal'

type ReviewViewProps = {
  entries: Entry[]
  scope: ReviewScope
  history: ReviewHistory
  onScopeChange: (scope: ReviewScope) => Promise<void>
  onReview: (entry: Entry, history: ReviewHistory) => Promise<void>
}

const SWIPE_THRESHOLD = 86

type Drag = {
  pointerId: number
  startX: number
  startY: number
  x: number
  moved: boolean
}

export function ReviewView({
  entries,
  scope,
  history,
  onScopeChange,
  onReview,
}: ReviewViewProps) {
  const [card, setCard] = useState<Entry | null>(null)
  const [revealed, setRevealed] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [drag, setDrag] = useState<Drag | null>(null)
  const [exiting, setExiting] = useState<'left' | 'right' | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const scheduleRef = useRef(initialReviewSchedule())
  const dragRef = useRef<Drag | null>(null)
  const stats = useMemo(() => getReviewScopeStats(entries, scope), [entries, scope])

  const takeCard = (
    sourceEntries: Entry[],
    nextScope: ReviewScope,
    schedule = scheduleRef.current,
    nextHistory = history,
  ) => {
    const next = chooseReviewEntry(sourceEntries, nextScope, schedule, nextHistory)
    if (!next) {
      setCard(null)
      return
    }
    scheduleRef.current = next.state
    setCard(next.entry)
    setRevealed(false)
    setExiting(null)
  }

  useEffect(() => {
    setCard((current) => (current && entries.some((entry) => entry.id === current.id) ? current : null))
  }, [entries])

  useEffect(() => {
    if (card || !entries.length || exiting || busy) return
    takeCard(entries, scope)
  }, [entries, scope, card, exiting, busy])

  const changeScope = async (next: ReviewScope) => {
    await onScopeChange(next)
    scheduleRef.current = resetReviewQuota(scheduleRef.current)
  }

  const finishSwipe = async (direction: 'left' | 'right') => {
    if (!card || busy) return
    const latest = entries.find((entry) => entry.id === card.id) ?? card
    const updated: Entry = {
      ...latest,
      review: swipeReviewState(latest.review, direction),
      updatedAt: new Date().toISOString(),
    }
    const updatedEntries = entries.map((entry) => (entry.id === updated.id ? updated : entry))
    const answeredSchedule = scheduleRef.current
    const nextHistory = recordReview(history, updated.id)
    const reducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches

    setBusy(true)
    setError('')
    setDrag(null)
    dragRef.current = null
    setExiting(direction)
    try {
      await onReview(updated, nextHistory)
      if (!reducedMotion) {
        await new Promise((resolve) => window.setTimeout(resolve, 170))
      }
      takeCard(updatedEntries, scope, answeredSchedule, nextHistory)
    } catch (reviewError) {
      setExiting(null)
      setError(errorMessage(reviewError, '复习状态保存失败'))
    } finally {
      setBusy(false)
    }
  }

  const handlePointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (busy || exiting || (event.pointerType === 'mouse' && event.button !== 0)) return
    event.currentTarget.setPointerCapture(event.pointerId)
    const next = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      x: 0,
      moved: false,
    }
    dragRef.current = next
    setDrag(next)
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const current = dragRef.current
    if (!current || current.pointerId !== event.pointerId) return
    const dx = event.clientX - current.startX
    const dy = event.clientY - current.startY
    if (Math.abs(dy) > Math.abs(dx) * 1.4) return
    const next = {
      ...current,
      x: dx,
      moved: current.moved || Math.abs(dx) > 8,
    }
    dragRef.current = next
    setDrag(next)
  }

  const handlePointerEnd = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const current = dragRef.current
    if (!current || current.pointerId !== event.pointerId) return
    const dx = event.clientX - current.startX
    const dy = event.clientY - current.startY
    dragRef.current = null
    setDrag(null)
    if (
      Math.abs(dx) >= SWIPE_THRESHOLD &&
      Math.abs(dx) > Math.abs(dy) * 1.25
    ) {
      void finishSwipe(dx > 0 ? 'right' : 'left')
      return
    }
    if (!current.moved && Math.abs(dy) < 12) setRevealed((value) => !value)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      void finishSwipe('left')
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      void finishSwipe('right')
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      setRevealed((value) => !value)
    }
  }

  const visibleCard = card
    ? entries.find((entry) => entry.id === card.id) ?? card
    : null
  const dragX = drag?.x ?? 0
  const cardStyle = exiting
    ? {
        transform: `translateX(${exiting === 'right' ? 125 : -125}%) rotate(${
          exiting === 'right' ? 12 : -12
        }deg)`,
        opacity: 0,
      }
    : drag
      ? {
          transform: `translateX(${dragX}px) rotate(${dragX / 28}deg)`,
          transition: 'none',
        }
      : undefined

  return (
    <section className="view review-view" aria-labelledby="review-heading">
      <header className="view-heading review-heading">
        <h1 id="review-heading">复习</h1>
        <button
          type="button"
          className="icon-button"
          aria-label="复习范围"
          onClick={() => setSettingsOpen(true)}
        >
          <SlidersIcon />
        </button>
      </header>

      <dl className="review-stats" aria-label="当前复习范围统计">
        <div>
          <dt>全部</dt>
          <dd>{stats.total}</dd>
        </div>
        <div>
          <dt>新词</dt>
          <dd>{stats.new}</dd>
        </div>
        <div>
          <dt>不熟</dt>
          <dd>{stats.unfamiliar}</dd>
        </div>
        <div>
          <dt>不太熟</dt>
          <dd>{stats.somewhat}</dd>
        </div>
      </dl>

      {error && <p className="form-error" role="alert">{error}</p>}

      <div className="flashcard-stage">
        {visibleCard ? (
          <>
            <span className="swipe-decision is-left" aria-hidden="true">忘了</span>
            <span className="swipe-decision is-right" aria-hidden="true">记得</span>
            <button
              type="button"
              className={`flashcard ${revealed ? 'is-revealed' : ''} ${
                dragX < -25 ? 'is-left' : dragX > 25 ? 'is-right' : ''
              }`.trim()}
              style={cardStyle}
              aria-label={revealed ? '收起答案' : '显示答案'}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerEnd}
              onPointerCancel={() => {
                dragRef.current = null
                setDrag(null)
              }}
              onKeyDown={handleKeyDown}
            >
              <FlashcardContent entry={visibleCard} scope={scope} revealed={revealed} />
            </button>
          </>
        ) : (
          <div className="review-empty">无符合条件的词条</div>
        )}
      </div>

      <div className="review-actions" aria-hidden={!visibleCard}>
        <span>忘了</span>
        <span>记得</span>
      </div>

      <Modal open={settingsOpen} title="复习范围" onClose={() => setSettingsOpen(false)}>
        {settingsOpen && <ReviewScopeForm scope={scope} onChange={changeScope} />}
      </Modal>
    </section>
  )
}

function FlashcardContent({
  entry,
  scope,
  revealed,
}: {
  entry: Entry
  scope: ReviewScope
  revealed: boolean
}) {
  const japaneseFirst = scope.direction === 'ja-zh'
  const tags = entryTags(entry)
  const secondary = entry.kind === 'pattern' ? [] : entry.secondaryForms
  const japaneseDisplay =
    entry.kind === 'word' ? entry.primaryForm ?? entry.headword : entry.headword
  const listLabel = entryLists(entry)
    .map((list) => LIST_META[list].label)
    .join(' · ')

  return (
    <>
      <span className="flashcard-list-label">{listLabel}</span>
      {!revealed ? (
        <span className={`flashcard-prompt ${japaneseFirst ? 'is-japanese' : ''}`}>
          {japaneseFirst ? japaneseDisplay : entry.meaning || '—'}
        </span>
      ) : (
        <span className="flashcard-answer">
          {japaneseFirst ? (
            <>
              <strong>{japaneseDisplay}</strong>
              {secondary.length > 0 && <small>/{secondary.join('/')}</small>}
              {tags.length > 0 && (
                <span className="flashcard-tags">
                  {tags.map((tag) => <i key={tag}>[{tag}]</i>)}
                </span>
              )}
              <span className="flashcard-meaning">{entry.meaning}</span>
            </>
          ) : (
            <>
              <strong>{japaneseDisplay}</strong>
              {secondary.length > 0 && <small>/{secondary.join('/')}</small>}
              {tags.length > 0 && (
                <span className="flashcard-tags">
                  {tags.map((tag) => <i key={tag}>[{tag}]</i>)}
                </span>
              )}
            </>
          )}
        </span>
      )}
    </>
  )
}

function ReviewScopeForm({
  scope,
  onChange,
}: {
  scope: ReviewScope
  onChange: (scope: ReviewScope) => Promise<void>
}) {
  const [error, setError] = useState('')
  const [tuningError, setTuningError] = useState('')
  const [localScope, setLocalScope] = useState(scope)
  const [weightDraft, setWeightDraft] = useState(
    scope.tuning.weights.map((value) => String(value)),
  )
  const [intervalDraft, setIntervalDraft] = useState([
    String(scope.tuning.cooldown),
    String(scope.tuning.earlyGaps[0]),
    String(scope.tuning.earlyGaps[1]),
  ])
  const scopeRef = useRef(scope)
  const updateQueueRef = useRef<Promise<unknown>>(Promise.resolve())

  const update = (
    next: ReviewScope | ((current: ReviewScope) => ReviewScope),
  ) => {
    const resolved = typeof next === 'function' ? next(scopeRef.current) : next
    scopeRef.current = resolved
    setLocalScope(resolved)
    setError('')
    const operation = updateQueueRef.current.then(() => onChange(resolved))
    updateQueueRef.current = operation.catch(() => undefined)
    return operation.catch((changeError) => {
      setError(errorMessage(changeError, '复习范围保存失败'))
    })
  }

  const withDraftTuning = (current: ReviewScope): ReviewScope => {
    const weights = weightDraft.map(Number)
    const [cooldown, unfamiliarGap, somewhatGap] = intervalDraft.map(Number)
    if (
      weights.some((value) => !Number.isInteger(value) || value < 0) ||
      weights.every((value) => value === 0) ||
      !Number.isInteger(cooldown) ||
      cooldown < 1 ||
      cooldown > 500 ||
      !Number.isInteger(unfamiliarGap) ||
      !Number.isInteger(somewhatGap) ||
      unfamiliarGap < 0 ||
      somewhatGap < 0
    ) {
      return current
    }
    const maxGap = cooldown - 1
    return {
      ...current,
      tuning: {
        weights: weights as [number, number, number],
        cooldown,
        earlyGaps: [
          Math.min(unfamiliarGap, maxGap),
          Math.min(somewhatGap, maxGap),
        ],
      },
    }
  }

  const toggleList = (list: (typeof LIBRARY_LISTS)[number]) => {
    void update((current) => {
      const next = withDraftTuning(current)
      return {
        ...next,
        lists: next.lists.includes(list)
          ? next.lists.filter((item) => item !== list)
          : [...next.lists, list],
      }
    })
  }

  const toggleBucket = (bucket: (typeof REVIEW_BUCKETS)[number]) => {
    void update((current) => {
      const next = withDraftTuning(current)
      return {
        ...next,
        buckets: next.buckets.includes(bucket)
          ? next.buckets.filter((item) => item !== bucket)
          : [...next.buckets, bucket],
      }
    })
  }

  const commitWeights = () => {
    const weights = weightDraft.map(Number)
    if (weights.some((value) => !Number.isInteger(value) || value < 0)) {
      setTuningError('比例必须是非负整数')
      return
    }
    if (weights.every((value) => value === 0)) {
      setTuningError('比例不能全部为 0')
      return
    }
    setTuningError('')
    void update((current) => ({
      ...current,
      tuning: {
        ...current.tuning,
        weights: weights as [number, number, number],
      },
    }))
  }

  const commitIntervals = () => {
    const [cooldown, unfamiliarGap, somewhatGap] = intervalDraft.map(Number)
    if (!Number.isInteger(cooldown) || cooldown < 1) {
      setTuningError('冷却张数必须是正整数')
      return
    }
    if (cooldown > 500) {
      setTuningError('冷却张数不能超过 500')
      return
    }
    if (
      !Number.isInteger(unfamiliarGap) ||
      !Number.isInteger(somewhatGap) ||
      unfamiliarGap < 0 ||
      somewhatGap < 0
    ) {
      setTuningError('提前间隔必须是非负整数')
      return
    }
    if (weightDraft.map(Number).every((value) => value === 0)) {
      setTuningError('请先设置至少一个非零比例')
      return
    }
    const maxGap = cooldown - 1
    const earlyGaps = [
      Math.min(unfamiliarGap, maxGap),
      Math.min(somewhatGap, maxGap),
    ] as [number, number]
    setIntervalDraft([String(cooldown), String(earlyGaps[0]), String(earlyGaps[1])])
    setTuningError('')
    void update((current) => ({
      ...current,
      tuning: {
        ...current.tuning,
        cooldown,
        earlyGaps,
      },
    }))
  }

  return (
    <div className="review-scope-form">
      <fieldset>
        <legend>列表</legend>
        <div className="scope-grid">
          {LIBRARY_LISTS.map((list) => (
            <label key={list} className="scope-option">
              <input
                type="checkbox"
                checked={localScope.lists.includes(list)}
                onChange={() => toggleList(list)}
              />
              <span>{LIST_META[list].label}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>状态</legend>
        <div className="scope-grid is-four">
          {REVIEW_BUCKETS.map((bucket) => (
            <label key={bucket} className="scope-option">
              <input
                type="checkbox"
                checked={localScope.buckets.includes(bucket)}
                onChange={() => toggleBucket(bucket)}
              />
              <span>{REVIEW_BUCKET_LABELS[bucket]}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>方向</legend>
        <div className="direction-switch">
          {(
            [
              ['zh-ja', '中 → 日'],
              ['ja-zh', '日 → 中'],
            ] as [ReviewDirection, string][]
          ).map(([direction, label]) => (
            <label key={direction}>
              <input
                type="radio"
                name="review-direction"
                checked={localScope.direction === direction}
                onChange={() =>
                  void update((current) => ({
                    ...withDraftTuning(current),
                    direction,
                  }))
                }
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>比例</legend>
        <div className="tuning-row">
          {(['不熟', '不太熟', '熟悉'] as const).map((label, index) => (
            <label key={label} className="tuning-field">
              <span>{label}</span>
              <input
                type="number"
                inputMode="numeric"
                min="0"
                step="1"
                value={weightDraft[index] ?? ''}
                onChange={(event) =>
                  setWeightDraft((current) =>
                    current.map((value, itemIndex) =>
                      itemIndex === index ? event.target.value : value,
                    ),
                  )
                }
                onBlur={(event) => {
                  if (
                    !event.currentTarget
                      .closest('.review-scope-form')
                      ?.contains(event.relatedTarget)
                  ) {
                    window.setTimeout(commitWeights, 150)
                  }
                }}
              />
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>间隔</legend>
        <div className="tuning-row">
          {(['冷却', '不熟', '不太熟'] as const).map((label, index) => (
            <label key={label} className="tuning-field">
              <span>{label}</span>
              <input
                type="number"
                inputMode="numeric"
                min={index === 0 ? '1' : '0'}
                max={index === 0 ? '500' : undefined}
                step="1"
                value={intervalDraft[index] ?? ''}
                onChange={(event) => {
                  const value = event.target.value
                  setIntervalDraft((current) =>
                    current.map((item, itemIndex) =>
                      itemIndex === index ? value : item,
                    ),
                  )
                  if (index === 0 && Number(value) > 500) {
                    setTuningError('冷却张数不能超过 500')
                  } else if (tuningError === '冷却张数不能超过 500') {
                    setTuningError('')
                  }
                }}
                onBlur={(event) => {
                  if (
                    !event.currentTarget
                      .closest('.review-scope-form')
                      ?.contains(event.relatedTarget)
                  ) {
                    window.setTimeout(commitIntervals, 150)
                  }
                }}
              />
            </label>
          ))}
        </div>
      </fieldset>
      {tuningError && <p className="form-error" role="alert">{tuningError}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>
  )
}

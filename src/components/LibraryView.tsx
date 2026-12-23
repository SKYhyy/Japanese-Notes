import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import {
  entryLists,
  getLibraryStats,
  LIST_META,
  LIBRARY_LISTS,
  searchEntries,
  type Entry,
  type LibraryList,
  type ReviewLevel,
} from '../domain'
import { errorMessage } from '../errors'
import { nextManualReviewLevel, REVIEW_LEVEL_LABELS } from '../review'
import { EntryPreview } from './EntryPreview'
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  PlusIcon,
  SearchIcon,
  StarIcon,
} from './Icons'

type LibraryViewProps = {
  entries: Entry[]
  selectedList: LibraryList | null
  onSelectList: (list: LibraryList | null) => void
  onEdit: (entry: Entry) => void
  onAdd: (list: LibraryList) => void
  onReorder: (orderedIds: string[]) => Promise<void>
  onChangeReview: (entry: Entry, level: ReviewLevel) => Promise<void> | void
}

const LONG_PRESS_MS = 450

type PressState = {
  pointerId: number
  startY: number
  element: HTMLButtonElement
  timer: number
}

type DragState = {
  pointerId: number
  entryId: string
  startY: number
  currentY: number
  fromIndex: number
  targetIndex: number
}

export function LibraryView({
  entries,
  selectedList,
  onSelectList,
  onEdit,
  onAdd,
  onReorder,
  onChangeReview,
}: LibraryViewProps) {
  const [query, setQuery] = useState('')
  const [drag, setDrag] = useState<DragState | null>(null)
  const [reorderError, setReorderError] = useState('')
  const listRef = useRef<HTMLDivElement>(null)
  const detailRef = useRef<HTMLElement>(null)
  const pressRef = useRef<PressState | null>(null)
  const dragRef = useRef<DragState | null>(null)
  const suppressClickRef = useRef(false)
  const manualDirectionsRef = useRef<Record<string, 1 | -1>>({})
  const stats = useMemo(() => getLibraryStats(entries), [entries])
  const inList = useMemo(
    () =>
      selectedList
        ? entries.filter((entry) => entryLists(entry).includes(selectedList))
        : [],
    [entries, selectedList],
  )
  const filtered = useMemo(
    () => (query.trim() ? searchEntries(inList, query) : inList),
    [inList, query],
  )
  const canReorder = Boolean(selectedList) && !query.trim() && filtered.length > 1
  const draggingId = drag?.entryId ?? null

  const cancelPendingPress = () => {
    const press = pressRef.current
    if (!press) return
    window.clearTimeout(press.timer)
    pressRef.current = null
  }

  useEffect(() => {
    const press = pressRef.current
    if (press) window.clearTimeout(press.timer)
    pressRef.current = null
    dragRef.current = null
    setDrag(null)
    setReorderError('')
    suppressClickRef.current = false
  }, [selectedList, query])

  useEffect(() => {
    const node = listRef.current
    if (!node) return
    const preventScroll = (event: TouchEvent) => {
      if (dragRef.current) event.preventDefault()
    }
    node.addEventListener('touchmove', preventScroll, { passive: false })
    return () => node.removeEventListener('touchmove', preventScroll)
  }, [selectedList, query, filtered.length])

  useEffect(
    () => () => {
      const press = pressRef.current
      if (press) window.clearTimeout(press.timer)
      pressRef.current = null
      dragRef.current = null
    },
    [],
  )

  useEffect(() => {
    const node = detailRef.current
    if (!selectedList || !node) return
    let start: { x: number; y: number } | null = null

    const handleTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1 || dragRef.current) {
        start = null
        return
      }
      const touch = event.touches[0]!
      start = { x: touch.clientX, y: touch.clientY }
    }
    const handleTouchMove = (event: TouchEvent) => {
      if (!start || dragRef.current) return
      const touch = event.touches[0]!
      const dx = touch.clientX - start.x
      const dy = touch.clientY - start.y
      if (dx > 12 && dx > Math.abs(dy) * 1.25 && event.cancelable) {
        event.preventDefault()
      }
    }
    const handleTouchEnd = (event: TouchEvent) => {
      if (!start || dragRef.current) {
        start = null
        return
      }
      const touch = event.changedTouches[0]!
      const dx = touch.clientX - start.x
      const dy = touch.clientY - start.y
      start = null
      if (dx >= 72 && Math.abs(dy) <= dx * 0.75 && Math.abs(dy) <= 90) {
        onSelectList(null)
      }
    }
    const cancel = () => {
      start = null
    }

    node.addEventListener('touchstart', handleTouchStart, { passive: true })
    node.addEventListener('touchmove', handleTouchMove, { passive: false })
    node.addEventListener('touchend', handleTouchEnd, { passive: true })
    node.addEventListener('touchcancel', cancel)
    return () => {
      node.removeEventListener('touchstart', handleTouchStart)
      node.removeEventListener('touchmove', handleTouchMove)
      node.removeEventListener('touchend', handleTouchEnd)
      node.removeEventListener('touchcancel', cancel)
    }
  }, [selectedList, onSelectList])

  const submitOrder = async (orderedIds: string[]) => {
    setReorderError('')
    try {
      await onReorder(orderedIds)
    } catch (error) {
      setReorderError(errorMessage(error, '排序保存失败，请重试'))
    }
  }

  const reorderByOffset = (fromIndex: number, offset: number) => {
    const nextIndex = fromIndex + offset
    if (nextIndex < 0 || nextIndex >= filtered.length) return
    const orderedIds = filtered.map((entry) => entry.id)
    const [moved] = orderedIds.splice(fromIndex, 1)
    if (!moved) return
    orderedIds.splice(nextIndex, 0, moved)
    void submitOrder(orderedIds)
  }

  const findDropIndex = (clientY: number, draggedId: string) => {
    const rows = Array.from(
      listRef.current?.querySelectorAll<HTMLButtonElement>('[data-entry-id]') ?? [],
    )
    const currentDrag = dragRef.current
    let bestIndex = currentDrag?.fromIndex ?? 0
    let bestDistance = Number.POSITIVE_INFINITY

    rows.forEach((row, index) => {
      const rect = row.getBoundingClientRect()
      const dragOffset =
        row.dataset.entryId === draggedId && currentDrag
          ? currentDrag.currentY - currentDrag.startY
          : 0
      const center = rect.top + rect.height / 2 - dragOffset
      const distance = Math.abs(clientY - center)
      if (distance < bestDistance) {
        bestDistance = distance
        bestIndex = index
      }
    })
    return bestIndex
  }

  useEffect(() => {
    if (!draggingId) return
    let frame = 0
    const tick = () => {
      const current = dragRef.current
      if (!current) return
      const edge = 76
      let delta = 0
      if (current.currentY < edge) delta = -9
      else if (window.innerHeight - current.currentY < edge) delta = 9
      if (delta !== 0) {
        const previousScroll = window.scrollY
        window.scrollBy(0, delta)
        if (window.scrollY !== previousScroll) {
          const next = {
            ...current,
            targetIndex: findDropIndex(current.currentY, current.entryId),
          }
          dragRef.current = next
          setDrag(next)
        }
      }
      frame = window.requestAnimationFrame(tick)
    }
    frame = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(frame)
  }, [draggingId])

  const beginPress = (
    event: ReactPointerEvent<HTMLButtonElement>,
    entry: Entry,
    index: number,
  ) => {
    if (!canReorder) return
    if (event.pointerType === 'mouse' && event.button !== 0) return
    cancelPendingPress()
    const element = event.currentTarget
    const pointerId = event.pointerId
    const startY = event.clientY
    const timer = window.setTimeout(() => {
      const press = pressRef.current
      if (!press || press.pointerId !== pointerId) return
      pressRef.current = null
      const next: DragState = {
        pointerId,
        entryId: entry.id,
        startY,
        currentY: startY,
        fromIndex: index,
        targetIndex: index,
      }
      dragRef.current = next
      suppressClickRef.current = true
      setDrag(next)
      setReorderError('')
      try {
        element.setPointerCapture(pointerId)
      } catch {
        // Pointer capture is an enhancement; the drag still works if unavailable.
      }
      if ('vibrate' in navigator) navigator.vibrate(10)
    }, LONG_PRESS_MS)
    pressRef.current = {
      pointerId,
      startY,
      element,
      timer,
    }
  }

  const handlePointerMove = (
    event: ReactPointerEvent<HTMLButtonElement>,
    entryId: string,
  ) => {
    const press = pressRef.current
    if (press && press.pointerId === event.pointerId) {
      if (Math.abs(event.clientY - press.startY) > 8) cancelPendingPress()
      return
    }
    const current = dragRef.current
    if (!current || current.pointerId !== event.pointerId) return
    const next = {
      ...current,
      currentY: event.clientY,
      targetIndex: findDropIndex(event.clientY, entryId),
    }
    dragRef.current = next
    setDrag(next)
  }

  const endDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const press = pressRef.current
    if (press && press.pointerId === event.pointerId) {
      cancelPendingPress()
      return
    }
    const current = dragRef.current
    if (!current || current.pointerId !== event.pointerId) return
    dragRef.current = null
    setDrag(null)
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId)
      }
    } catch {
      // The pointer may already be released by the browser.
    }

    if (current.targetIndex !== current.fromIndex) {
      const orderedIds = filtered.map((entry) => entry.id)
      const [moved] = orderedIds.splice(current.fromIndex, 1)
      if (moved) {
        orderedIds.splice(current.targetIndex, 0, moved)
        void submitOrder(orderedIds)
      }
    }
    window.setTimeout(() => {
      suppressClickRef.current = false
    }, 350)
  }

  const cancelDrag = () => {
    cancelPendingPress()
    if (dragRef.current) {
      dragRef.current = null
      setDrag(null)
    }
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (!canReorder || !event.altKey) return
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      reorderByOffset(index, -1)
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      reorderByOffset(index, 1)
    }
  }

  const scrollPage = (top: number) => {
    const reducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    window.scrollTo({
      top,
      behavior: reducedMotion ? 'auto' : 'smooth',
    })
  }
  const scrollToLatest = () => scrollPage(document.documentElement.scrollHeight)
  const scrollToTop = () => scrollPage(0)
  const changeReview = (entry: Entry) => {
    const direction = manualDirectionsRef.current[entry.id] ?? -1
    const next = nextManualReviewLevel(entry.review.level, direction)
    manualDirectionsRef.current[entry.id] = next.direction
    void onChangeReview(entry, next.level)
  }

  if (selectedList) {
    const list = selectedList
    const meta = LIST_META[list]

    return (
      <section
        ref={detailRef}
        className="view library-detail"
        aria-labelledby="list-heading"
      >
        <button
          className="back-button"
          type="button"
          onClick={() => {
            setQuery('')
            onSelectList(null)
          }}
        >
          <ChevronLeftIcon />
          返回词库
        </button>

        <header className="detail-header">
          <div>
            <p className="eyebrow">{meta.hint}</p>
            <h1 id="list-heading">
              {meta.label}
              <span className="title-count">{stats.counts[list]}</span>
            </h1>
          </div>
          <button className="primary-button compact" type="button" onClick={() => onAdd(list)}>
            <PlusIcon />
            添加
          </button>
        </header>

        <label className="search-field">
          <SearchIcon />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={`在${meta.label}中搜索`}
            aria-label={`在${meta.label}中搜索`}
          />
        </label>

        {canReorder && (
          <p className="reorder-note">长按条目并上下拖动排序</p>
        )}
        {reorderError && <p className="form-error" role="alert">{reorderError}</p>}

        {filtered.length > 0 ? (
          <div className="entry-list" ref={listRef} aria-live="polite">
            {filtered.map((entry, index) => {
              const isDragging = drag?.entryId === entry.id
              const isDropTarget =
                Boolean(drag) && drag?.targetIndex === index && drag?.entryId !== entry.id
              const style =
                isDragging && drag
                  ? ({
                      '--drag-offset': `${drag.currentY - drag.startY}px`,
                    } as CSSProperties)
                  : undefined

              return (
                <EntryRow
                  key={entry.id}
                  entry={entry}
                  contextList={selectedList}
                  isDragging={isDragging}
                  isDropTarget={isDropTarget}
                  style={style}
                  onEdit={(event) => {
                    if (suppressClickRef.current || dragRef.current) {
                      event.preventDefault()
                      return
                    }
                    onEdit(entry)
                  }}
                  onChangeReview={() => changeReview(entry)}
                  onMainKeyDown={(event) => handleKeyDown(event, index)}
                  onMainPointerDown={(event) => beginPress(event, entry, index)}
                  onMainPointerMove={(event) => handlePointerMove(event, entry.id)}
                  onMainPointerUp={endDrag}
                  onMainPointerCancel={cancelDrag}
                  onMainPointerLeave={(event) => {
                    if (event.pointerType === 'mouse' && !dragRef.current) {
                      cancelPendingPress()
                    }
                  }}
                />
              )
            })}
          </div>
        ) : (
          <EmptyState
            title={query.trim() ? '没有匹配的条目' : `还没有${meta.label}条目`}
            body={
              query.trim()
                ? '换一个关键词，或清空搜索查看整个列表。'
                : '点击右上角“添加”，或在 AI 整理中把候选加入这里。'
            }
          />
        )}

        {filtered.length > 8 && (
          <div className="list-jump-controls" aria-label="列表快捷跳转">
            <button
              className="jump-list-button"
              type="button"
              onClick={scrollToTop}
              aria-label="回到列表最上方"
            >
              <ArrowUpIcon />
              <span>顶部</span>
            </button>
            <button
              className="jump-list-button"
              type="button"
              onClick={scrollToLatest}
              aria-label="跳转到列表底部最新条目"
            >
              <ArrowDownIcon />
              <span>最新</span>
            </button>
          </div>
        )}
      </section>
    )
  }

  const results = query.trim() ? searchEntries(entries, query) : []

  return (
    <section className="view library-home" aria-labelledby="library-heading">
      <header className="view-heading">
        <h1 id="library-heading">词库</h1>
      </header>

      <label className="search-field">
        <SearchIcon />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜索单词、读音或中文释义"
          aria-label="搜索全部词条"
        />
      </label>

      {query.trim() ? (
        <div className="search-results" aria-live="polite">
          <p className="result-count">
            {results.length > 0 ? `找到 ${results.length} 条` : '没有匹配的条目'}
          </p>
          {results.length > 0 && (
            <div className="entry-list">
              {results.map((entry) => (
                <EntryRow
                  key={entry.id}
                  entry={entry}
                  showList
                  onEdit={() => onEdit(entry)}
                  onChangeReview={() => changeReview(entry)}
                />
              ))}
            </div>
          )}
        </div>
      ) : (
        <>
          <section className="stats-panel" aria-label="词库统计">
            <div className="stat-total">
              <span>合計</span>
              <strong>{stats.total}</strong>
            </div>
            <div className="stat-breakdown">
              <div>
                <span>単語</span>
                <strong>{stats.wordTotal}</strong>
              </div>
              <div>
                <span>文型</span>
                <strong>{stats.counts.pattern}</strong>
              </div>
            </div>
          </section>

          <nav className="list-menu" aria-label="词库列表">
            {LIBRARY_LISTS.map((list) => (
              <button
                key={list}
                type="button"
                className="list-row"
                onClick={() => onSelectList(list)}
              >
                <span className="list-copy">
                  <strong>{LIST_META[list].label}</strong>
                  <small>{LIST_META[list].hint}</small>
                </span>
                <span className="list-count">{stats.counts[list]}</span>
                <ChevronRightIcon className="row-chevron" />
              </button>
            ))}
          </nav>
        </>
      )}
    </section>
  )
}

function EmptyState({ title, body }: { title: string; body: string }) {
  return (
    <div className="empty-state">
      <strong>{title}</strong>
      <p>{body}</p>
    </div>
  )
}

type EntryRowProps = {
  entry: Entry
  showList?: boolean
  contextList?: LibraryList
  isDragging?: boolean
  isDropTarget?: boolean
  style?: CSSProperties
  onEdit: (event: ReactMouseEvent<HTMLButtonElement>) => void
  onChangeReview: () => void
  onMainKeyDown?: (event: KeyboardEvent<HTMLButtonElement>) => void
  onMainPointerDown?: (event: ReactPointerEvent<HTMLButtonElement>) => void
  onMainPointerMove?: (event: ReactPointerEvent<HTMLButtonElement>) => void
  onMainPointerUp?: (event: ReactPointerEvent<HTMLButtonElement>) => void
  onMainPointerCancel?: () => void
  onMainPointerLeave?: (event: ReactPointerEvent<HTMLButtonElement>) => void
}

function EntryRow({
  entry,
  showList = false,
  contextList,
  isDragging = false,
  isDropTarget = false,
  style,
  onEdit,
  onChangeReview,
  onMainKeyDown,
  onMainPointerDown,
  onMainPointerMove,
  onMainPointerUp,
  onMainPointerCancel,
  onMainPointerLeave,
}: EntryRowProps) {
  const level = entry.review.level
  const label = REVIEW_LEVEL_LABELS[level]
  return (
    <div
      className={`entry-row ${isDragging ? 'is-dragging' : ''} ${
        isDropTarget ? 'is-drop-target' : ''
      }`.trim()}
      data-entry-id={entry.id}
      style={style}
    >
      <button
        className="entry-main"
        draggable={false}
        type="button"
        onClick={onEdit}
        onKeyDown={onMainKeyDown}
        onPointerDown={onMainPointerDown}
        onPointerMove={onMainPointerMove}
        onPointerUp={onMainPointerUp}
        onPointerCancel={onMainPointerCancel}
        onPointerLeave={onMainPointerLeave}
      >
        <EntryPreview value={entry} showList={showList} contextList={contextList} />
        <ChevronRightIcon className="row-chevron" />
      </button>
      <button
        className={`favorite-button is-level-${level}`}
        type="button"
        aria-label={`${label}：${entry.headword}`}
        title={label}
        onClick={onChangeReview}
      >
        <StarIcon level={level} />
      </button>
    </div>
  )
}

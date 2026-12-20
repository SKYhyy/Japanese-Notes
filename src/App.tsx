import { useCallback, useEffect, useRef, useState } from 'react'
import {
  getAiConversation,
  getReviewHistory,
  getReviewScope,
  listEntries,
  listWaitingItems,
  normalizeStoredPatterns,
  putAiConversation,
  putEntry,
  putReviewScope,
  removeEntry,
  reorderEntries,
  saveReviewResult,
  seedVocabularyIfNeeded,
} from './db'
import {
  DEFAULT_REVIEW_SCOPE,
  LIBRARY_LISTS,
  draftToEntry,
  nowIso,
  type AiConversation,
  type Entry,
  type EntryDraft,
  type LibraryList,
  type ReviewHistory,
  type ReviewLevel,
  type ReviewScope,
  type WaitingItem,
} from './domain'
import { errorMessage } from './errors'
import { getApiKey } from './settings'
import { INITIAL_VOCABULARY, INITIAL_VOCABULARY_SEED } from './seedData'
import { useDeepSeekBalance } from './useDeepSeekBalance'
import { useInstallPrompt } from './useInstallPrompt'
import { AiAssistantView } from './components/AiAssistantView'
import { EntryEditor } from './components/EntryEditor'
import {
  BookIcon,
  GearIcon,
  InstallIcon,
  ReviewIcon,
  SparkIcon,
  TrayIcon,
} from './components/Icons'
import { LibraryView } from './components/LibraryView'
import { ReviewView } from './components/ReviewView'
import { SettingsDialog } from './components/SettingsDialog'
import { WaitingView } from './components/WaitingView'

type Tab = 'library' | 'review' | 'waiting' | 'ai'

type EditorState = {
  entry?: Entry
  defaultList?: LibraryList
  allowAiRecognize?: boolean
}

function useOnlineStatus() {
  const [online, setOnline] = useState(
    typeof navigator === 'undefined' ? true : navigator.onLine,
  )
  useEffect(() => {
    const goOnline = () => setOnline(true)
    const goOffline = () => setOnline(false)
    window.addEventListener('online', goOnline)
    window.addEventListener('offline', goOffline)
    return () => {
      window.removeEventListener('online', goOnline)
      window.removeEventListener('offline', goOffline)
    }
  }, [])
  return online
}

export default function App() {
  const [entries, setEntries] = useState<Entry[]>([])
  const [waitingItems, setWaitingItems] = useState<WaitingItem[]>([])
  const [reviewScope, setReviewScope] = useState<ReviewScope>({
    ...DEFAULT_REVIEW_SCOPE,
    lists: [...DEFAULT_REVIEW_SCOPE.lists],
    buckets: [...DEFAULT_REVIEW_SCOPE.buckets],
  })
  const [aiConversation, setAiConversation] = useState<AiConversation>({ messages: [] })
  const [reviewHistory, setReviewHistory] = useState<ReviewHistory>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [tab, setTab] = useState<Tab>('library')
  const [selectedList, setSelectedList] = useState<LibraryList | null>(null)
  const [editor, setEditor] = useState<EditorState | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [restoreVersion, setRestoreVersion] = useState(0)
  const [apiKey, setApiKey] = useState(getApiKey)
  const selectedListRef = useRef<LibraryList | null>(null)
  const pendingNavigationRef = useRef<
    { type: 'home' } | { type: 'tab'; tab: Tab } | null
  >(null)
  const online = useOnlineStatus()
  const deepSeekBalance = useDeepSeekBalance(apiKey, online)
  const installPrompt = useInstallPrompt()

  const refresh = useCallback(async () => {
    try {
      const [nextEntries, nextWaiting, nextScope, nextConversation, nextHistory] =
        await Promise.all([
        listEntries(),
        listWaitingItems(),
        getReviewScope(),
        getAiConversation(),
        getReviewHistory(),
      ])
      setEntries(nextEntries)
      setWaitingItems(nextWaiting)
      setReviewScope(nextScope)
      setAiConversation(nextConversation)
      setReviewHistory(nextHistory)
      setLoadError('')
    } catch (error) {
      setLoadError(errorMessage(error, '读取本地数据失败'))
    }
  }, [])

  useEffect(() => {
    let active = true
    const load = async () => {
      await normalizeStoredPatterns()
      await seedVocabularyIfNeeded(INITIAL_VOCABULARY, INITIAL_VOCABULARY_SEED)
      return Promise.all([
        listEntries(),
        listWaitingItems(),
        getReviewScope(),
        getAiConversation(),
        getReviewHistory(),
      ])
    }
    load()
      .then(([nextEntries, nextWaiting, nextScope, nextConversation, nextHistory]) => {
        if (!active) return
        setEntries(nextEntries)
        setWaitingItems(nextWaiting)
        setReviewScope(nextScope)
        setAiConversation(nextConversation)
        setReviewHistory(nextHistory)
      })
      .catch((error) => {
        if (active) setLoadError(errorMessage(error, '读取本地数据失败'))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    setApiKey(getApiKey())
  }, [settingsOpen])

  useEffect(() => {
    selectedListRef.current = selectedList
  }, [selectedList])

  useEffect(() => {
    const handlePopState = (event: PopStateEvent) => {
      const pending = pendingNavigationRef.current
      if (pending) {
        pendingNavigationRef.current = null
        const { jpList: _historyList, ...cleanState } = window.history.state ?? {}
        window.history.replaceState(cleanState, '', window.location.href)
        setSelectedList(null)
        setTab(pending.type === 'tab' ? pending.tab : 'library')
        return
      }
      const historyList = event.state?.jpList
      if (
        typeof historyList === 'string' &&
        (LIBRARY_LISTS as readonly string[]).includes(historyList)
      ) {
        setTab('library')
        setSelectedList(historyList as LibraryList)
        return
      }
      if (selectedListRef.current) {
        setTab('library')
        setSelectedList(null)
      }
    }
    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [])

  const closeEditor = useCallback(() => setEditor(null), [])

  const handleSaveEntry = async (draft: EntryDraft) => {
    const next = draftToEntry(draft, editor?.entry)
    await putEntry(next)
    await refresh()
    setEditor(null)
  }

  const handleDeleteEntry = async () => {
    if (!editor?.entry) return
    await removeEntry(editor.entry.id)
    await refresh()
    setEditor(null)
  }

  const handleReorder = async (orderedIds: string[]) => {
    await reorderEntries(orderedIds)
    await refresh()
  }

  const handleChangeReview = async (entry: Entry, level: ReviewLevel) => {
    await putEntry({
      ...entry,
      review: { ...entry.review, level },
      updatedAt: nowIso(),
    })
    await refresh()
  }

  const handleReviewCard = async (entry: Entry, history: ReviewHistory) => {
    await saveReviewResult(entry, history)
    await refresh()
  }

  const handleReviewScopeChange = async (scope: ReviewScope) => {
    const saved = await putReviewScope(scope)
    setReviewScope(saved)
  }

  const handleConversationChange = async (conversation: AiConversation) => {
    const saved = await putAiConversation(conversation)
    setAiConversation(saved)
  }

  const handleSelectList = (list: LibraryList | null) => {
    if (list) {
      if (selectedListRef.current === list) return
      setTab('library')
      setSelectedList(list)
      window.history.pushState(
        { ...(window.history.state ?? {}), jpList: list },
        '',
        window.location.href,
      )
      return
    }
    if (!selectedListRef.current) return
    if (window.history.state?.jpList) {
      pendingNavigationRef.current = { type: 'home' }
      window.history.back()
    } else {
      setSelectedList(null)
    }
  }

  const handleTabChange = (nextTab: Tab) => {
    if (!selectedListRef.current) {
      setTab(nextTab)
      return
    }
    if (window.history.state?.jpList) {
      pendingNavigationRef.current = { type: 'tab', tab: nextTab }
      window.history.back()
    } else {
      setSelectedList(null)
      setTab(nextTab)
    }
  }

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">日</span>
          <div>
            <strong>日本語ノート</strong>
          </div>
        </div>
        <div className="header-actions">
          {installPrompt.canInstall && (
            <button
              type="button"
              className="install-app-button"
              aria-label="安装应用到设备"
              onClick={() => void installPrompt.install()}
            >
              <InstallIcon />
              <span>安装</span>
            </button>
          )}
          <button
            type="button"
            className="icon-button"
            aria-label="打开设置与备份"
            onClick={() => setSettingsOpen(true)}
          >
            <GearIcon />
          </button>
        </div>
      </header>

      <main id="main-content">
        {loading ? (
          <div className="loading-state" role="status">正在打开本地词库…</div>
        ) : loadError ? (
          <div className="empty-state" role="alert">
            <strong>无法读取本地数据</strong>
            <p>{loadError}</p>
            <button type="button" className="secondary-button compact" onClick={refresh}>
              重试
            </button>
          </div>
        ) : (
          <>
            {tab === 'library' && (
              <LibraryView
                entries={entries}
                selectedList={selectedList}
                onSelectList={handleSelectList}
                onEdit={(entry) => setEditor({ entry })}
                onReorder={handleReorder}
                onChangeReview={handleChangeReview}
                onAdd={(list) =>
                  setEditor({
                    defaultList: list,
                    allowAiRecognize: list !== 'pattern',
                  })
                }
              />
            )}
            <div hidden={tab !== 'review'}>
              <ReviewView
                entries={entries}
                scope={reviewScope}
                history={reviewHistory}
                onScopeChange={handleReviewScopeChange}
                onReview={handleReviewCard}
              />
            </div>
            {tab === 'waiting' && (
              <WaitingView
                items={waitingItems}
                apiKey={apiKey}
                online={online}
                onChanged={refresh}
                onOpenSettings={() => setSettingsOpen(true)}
              />
            )}
            <div hidden={tab !== 'ai'}>
              <AiAssistantView
                key={restoreVersion}
                entries={entries}
                conversation={aiConversation}
                apiKey={apiKey}
                online={online}
                balance={deepSeekBalance}
                onConversationChange={handleConversationChange}
                onChanged={refresh}
                onOpenSettings={() => setSettingsOpen(true)}
              />
            </div>
          </>
        )}
      </main>

      <nav className="bottom-nav" aria-label="主导航">
        <button
          type="button"
          className={tab === 'library' ? 'is-active' : ''}
          aria-current={tab === 'library' ? 'page' : undefined}
          onClick={() => handleTabChange('library')}
        >
          <BookIcon />
          <span>词库</span>
        </button>
        <button
          type="button"
          className={tab === 'review' ? 'is-active' : ''}
          aria-current={tab === 'review' ? 'page' : undefined}
          onClick={() => handleTabChange('review')}
        >
          <ReviewIcon />
          <span>复习</span>
        </button>
        <button
          type="button"
          className={tab === 'waiting' ? 'is-active' : ''}
          aria-current={tab === 'waiting' ? 'page' : undefined}
          onClick={() => handleTabChange('waiting')}
        >
          <TrayIcon />
          <span>待整理</span>
          {waitingItems.some((item) => item.status === 'queued') && (
            <i className="nav-dot" aria-hidden="true" />
          )}
        </button>
        <button
          type="button"
          className={tab === 'ai' ? 'is-active' : ''}
          aria-current={tab === 'ai' ? 'page' : undefined}
          onClick={() => handleTabChange('ai')}
        >
          <SparkIcon />
          <span>AI 辅助</span>
        </button>
      </nav>

      <EntryEditor
        open={Boolean(editor)}
        initial={editor?.entry}
        defaultList={editor?.defaultList}
        apiKey={apiKey}
        online={online}
        allowAiRecognize={editor?.allowAiRecognize}
        onClose={closeEditor}
        onSave={handleSaveEntry}
        onDelete={editor?.entry ? handleDeleteEntry : undefined}
      />

      <SettingsDialog
        open={settingsOpen}
        entries={entries}
        waitingItems={waitingItems}
        reviewScope={reviewScope}
        aiConversation={aiConversation}
        reviewHistory={reviewHistory}
        onClose={() => setSettingsOpen(false)}
        onKeyChanged={() => setApiKey(getApiKey())}
        onRestored={async () => {
          if (selectedListRef.current) handleSelectList(null)
          setRestoreVersion((value) => value + 1)
          await refresh()
        }}
      />
    </div>
  )
}

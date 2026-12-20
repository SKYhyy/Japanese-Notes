import { useEffect, useRef, useState, type FormEvent } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  DEFAULT_ANALYSIS_PROMPT,
  askWaitingQuestion,
  extractWaitingCandidates,
} from '../ai'
import {
  addWaitingItem,
  discardWaitingItem,
  finalizeWaitingItem,
  putWaitingItem,
  removeWaitingItem,
  restoreWaitingItem,
} from '../db'
import {
  newId,
  nowIso,
  type EntryDraft,
  type WaitingItem,
} from '../domain'
import { errorMessage } from '../errors'
import { EntryForm } from './EntryForm'
import { EntryPreview } from './EntryPreview'
import { PlusIcon, SendIcon } from './Icons'
import { Modal } from './Modal'

type WaitingViewProps = {
  items: WaitingItem[]
  apiKey: string
  online: boolean
  onChanged: () => Promise<void>
  onOpenSettings: () => void
}

type Candidate = {
  key: string
  selected: boolean
  draft: EntryDraft
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value))
}

export function WaitingView({
  items,
  apiKey,
  online,
  onChanged,
  onOpenSettings,
}: WaitingViewProps) {
  const [mode, setMode] = useState<'queue' | 'history'>('queue')
  const [rawText, setRawText] = useState('')
  const [adding, setAdding] = useState(false)
  const [addError, setAddError] = useState('')
  const [processingId, setProcessingId] = useState<string | null>(null)
  const [pendingDelete, setPendingDelete] = useState<string | null>(null)
  const [historyError, setHistoryError] = useState('')

  const queued = items.filter((item) => item.status === 'queued')
  const discarded = items
    .filter((item) => item.status === 'discarded')
    .sort((a, b) => (b.discardedAt ?? '').localeCompare(a.discardedAt ?? ''))
  const processingItem = items.find((item) => item.id === processingId) ?? null

  const handleAdd = async (event: FormEvent) => {
    event.preventDefault()
    setAddError('')
    const trimmed = rawText.trim()
    if (!trimmed) {
      setAddError('请输入一条原始语料')
      return
    }
    setAdding(true)
    try {
      await addWaitingItem(trimmed)
      setRawText('')
      await onChanged()
    } catch (error) {
      setAddError(errorMessage(error))
    } finally {
      setAdding(false)
    }
  }

  const handleRestore = async (id: string) => {
    setHistoryError('')
    try {
      await restoreWaitingItem(id)
      await onChanged()
    } catch (error) {
      setHistoryError(errorMessage(error))
    }
  }

  const handlePermanentDelete = async (id: string) => {
    if (pendingDelete !== id) {
      setPendingDelete(id)
      return
    }
    setHistoryError('')
    try {
      await removeWaitingItem(id)
      setPendingDelete(null)
      await onChanged()
    } catch (error) {
      setHistoryError(errorMessage(error))
    }
  }

  return (
    <section className="view waiting-view" aria-labelledby="waiting-heading">
      <header className="view-heading">
        <h1 id="waiting-heading">待整理</h1>
      </header>

      <form className="capture-box" onSubmit={handleAdd}>
        <label htmlFor="waiting-raw">添加语料</label>
        <textarea
          id="waiting-raw"
          rows={2}
          value={rawText}
          onChange={(event) => setRawText(event.target.value)}
        />
        <div className="capture-footer">
          <button className="primary-button compact" type="submit" disabled={adding}>
            <PlusIcon />
            {adding ? '添加中…' : '加入队列'}
          </button>
        </div>
        {addError && <p className="form-error" role="alert">{addError}</p>}
      </form>

      <div className="tab-strip" role="tablist" aria-label="待整理与历史">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'queue'}
          className={mode === 'queue' ? 'is-selected' : ''}
          onClick={() => setMode('queue')}
        >
          待整理 <span>{queued.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'history'}
          className={mode === 'history' ? 'is-selected' : ''}
          onClick={() => setMode('history')}
        >
          历史 <span>{discarded.length}</span>
        </button>
      </div>

      {mode === 'queue' ? (
        queued.length > 0 ? (
          <div className="queue-list">
            {queued.map((item, index) => (
              <button
                key={item.id}
                type="button"
                className="queue-row"
                onClick={() => setProcessingId(item.id)}
              >
                <span className="queue-order">{index + 1}</span>
                <span className="queue-copy">
                  <strong>{item.rawText}</strong>
                  <small>
                    {formatDate(item.createdAt)}
                    {item.messages.length > 0 ? ` · ${item.messages.length} 条问答` : ''}
                  </small>
                </span>
              </button>
            ))}
          </div>
        ) : (
          <div className="empty-state">
            <strong>队列为空</strong>
          </div>
        )
      ) : discarded.length > 0 ? (
        <div className="history-list">
          {historyError && <p className="form-error" role="alert">{historyError}</p>}
          {discarded.map((item) => (
            <article className="history-row" key={item.id}>
              <div>
                <strong>{item.rawText}</strong>
                <small>丢弃于 {formatDate(item.discardedAt ?? item.updatedAt)}</small>
              </div>
              <div className="button-row">
                <button
                  type="button"
                  className="secondary-button compact"
                  onClick={() => handleRestore(item.id)}
                >
                  恢复
                </button>
                <button
                  type="button"
                  className={pendingDelete === item.id ? 'danger-button compact' : 'text-danger-button'}
                  onClick={() => handlePermanentDelete(item.id)}
                >
                  {pendingDelete === item.id ? '再次点击彻底删除' : '彻底删除'}
                </button>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="empty-state">
          <strong>无历史记录</strong>
        </div>
      )}

      {processingItem && (
        <WaitingProcessor
          key={processingItem.id}
          item={processingItem}
          apiKey={apiKey}
          online={online}
          onChanged={onChanged}
          onOpenSettings={onOpenSettings}
          onClose={() => setProcessingId(null)}
        />
      )}
    </section>
  )
}

type WaitingProcessorProps = {
  item: WaitingItem
  apiKey: string
  online: boolean
  onChanged: () => Promise<void>
  onOpenSettings: () => void
  onClose: () => void
}

function WaitingProcessor({
  item,
  apiKey,
  online,
  onChanged,
  onOpenSettings,
  onClose,
}: WaitingProcessorProps) {
  const [question, setQuestion] = useState('')
  const [asking, setAsking] = useState(false)
  const [extracting, setExtracting] = useState(false)
  const [candidates, setCandidates] = useState<Candidate[] | null>(null)
  const [editingKey, setEditingKey] = useState<string | null>(null)
  const [applying, setApplying] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [error, setError] = useState('')
  const chatEndRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ block: 'nearest' })
  }, [item.messages.length, asking])

  const hasKey = Boolean(apiKey.trim())
  const aiDisabled = !hasKey || !online

  const ask = async (prompt: string) => {
    const trimmed = prompt.trim()
    if (!trimmed) return
    setError('')
    if (!hasKey) {
      setError('请先在设置中填写 DeepSeek API Key')
      return
    }
    if (!online) {
      setError('当前离线，AI 问答需要联网')
      return
    }
    setAsking(true)
    try {
      const answer = await askWaitingQuestion(apiKey, item, trimmed)
      const next: WaitingItem = {
        ...item,
        messages: [
          ...item.messages,
          {
            id: newId(),
            role: 'user',
            content: trimmed,
            createdAt: nowIso(),
          },
          {
            id: newId(),
            role: 'assistant',
            content: answer,
            createdAt: nowIso(),
          },
        ],
        updatedAt: nowIso(),
      }
      await putWaitingItem(next)
      setQuestion('')
      await onChanged()
    } catch (askError) {
      setError(errorMessage(askError))
    } finally {
      setAsking(false)
    }
  }

  const startExtraction = async () => {
    setError('')
    if (!hasKey) {
      setError('请先在设置中填写 DeepSeek API Key')
      return
    }
    if (!online) {
      setError('当前离线，AI 整理需要联网')
      return
    }
    setExtracting(true)
    try {
      const drafts = await extractWaitingCandidates(apiKey, item)
      setCandidates(
        drafts.map((draft) => ({
          key: newId(),
          selected: true,
          draft,
        })),
      )
      setEditingKey(null)
    } catch (extractError) {
      setError(errorMessage(extractError))
    } finally {
      setExtracting(false)
    }
  }

  const newManualCandidate = (): Candidate => {
    return {
      key: newId(),
      selected: true,
      draft: {
        kind: 'pattern',
        headword: '',
        secondaryForms: [],
        meaning: '',
      },
    }
  }

  const appendManualCandidate = () => {
    const candidate = newManualCandidate()
    setCandidates((current) => [...(current ?? []), candidate])
    setEditingKey(candidate.key)
    setError('')
    setConfirmDiscard(false)
  }

  const startManual = () => {
    const candidate = newManualCandidate()
    setCandidates([candidate])
    setEditingKey(candidate.key)
    setError('')
    setConfirmDiscard(false)
  }

  const handleDiscard = async () => {
    setError('')
    try {
      await discardWaitingItem(item.id)
      await onChanged()
      onClose()
    } catch (discardError) {
      setError(errorMessage(discardError))
    }
  }

  const applySelected = async () => {
    const selected = (candidates ?? [])
      .filter((candidate) => candidate.selected)
      .map((candidate) => candidate.draft)
    if (!selected.length) return
    setApplying(true)
    setError('')
    try {
      await finalizeWaitingItem(item.id, selected)
      await onChanged()
      onClose()
    } catch (applyError) {
      setError(errorMessage(applyError))
    } finally {
      setApplying(false)
    }
  }

  const selectedCount = (candidates ?? []).filter((candidate) => candidate.selected).length
  const busy = asking || extracting || applying

  return (
    <Modal
      open
      title={candidates ? '确认候选条目' : '处理原始语料'}
      onClose={onClose}
      className="full-modal processing-modal"
    >
      <div className="raw-source">
        <span>原始语料</span>
        <p>{item.rawText}</p>
      </div>

      {candidates ? (
        <div className="candidate-review">
          <div className="section-topline">
            <div>
              <h3>选择要入库的词条</h3>
              <p>未勾选的不会保存，所有字段都可以修改，也可以继续添加候选。</p>
            </div>
            <div className="button-row">
              <button
                type="button"
                className="secondary-button compact"
                disabled={busy}
                onClick={appendManualCandidate}
              >
                添加候选项
              </button>
              <button
                type="button"
                className="ghost-button compact"
                disabled={busy}
                onClick={() => {
                  setCandidates(null)
                  setEditingKey(null)
                  setError('')
                }}
              >
                继续提问
              </button>
            </div>
          </div>

          {candidates.length === 0 ? (
            <div className="empty-state">
              <strong>没有识别出合适的候选条目</strong>
              <p>可以继续提问，或选择“不整理”先移入历史。</p>
            </div>
          ) : (
            <div className="candidate-list">
              {candidates.map((candidate) => (
                <article
                  key={candidate.key}
                  className={`candidate-card ${candidate.selected ? '' : 'is-muted'}`.trim()}
                >
                  {editingKey === candidate.key ? (
                    <EntryForm
                      initial={candidate.draft}
                      submitLabel="完成修改"
                      onSave={(nextDraft) => {
                        setCandidates((current) =>
                          current?.map((item) =>
                            item.key === candidate.key ? { ...item, draft: nextDraft } : item,
                          ) ?? null,
                        )
                        setEditingKey(null)
                      }}
                      onCancel={() => setEditingKey(null)}
                    />
                  ) : (
                    <>
                      <label className="candidate-select">
                        <input
                          type="checkbox"
                          checked={candidate.selected}
                          onChange={(event) =>
                            setCandidates((current) =>
                              current?.map((item) =>
                                item.key === candidate.key
                                  ? { ...item, selected: event.target.checked }
                                  : item,
                              ) ?? null,
                            )
                          }
                        />
                        {candidate.draft.headword ? (
                          <EntryPreview value={candidate.draft} showList />
                        ) : (
                          <span className="field-note">尚未填写条目</span>
                        )}
                      </label>
                      <button
                        type="button"
                        className="ghost-button compact"
                        onClick={() => setEditingKey(candidate.key)}
                      >
                        {candidate.draft.headword ? '编辑' : '填写'}
                      </button>
                    </>
                  )}
                </article>
              ))}
            </div>
          )}

          {error && <p className="form-error" role="alert">{error}</p>}

          {confirmDiscard ? (
            <div className="confirm-strip">
              <span>这条原始语料会移入历史，不计入待整理数量。</span>
              <div className="button-row">
                <button
                  type="button"
                  className="ghost-button"
                  onClick={() => setConfirmDiscard(false)}
                >
                  返回
                </button>
                <button type="button" className="danger-button" onClick={handleDiscard}>
                  确认不整理
                </button>
              </div>
            </div>
          ) : (
            <div className="sticky-actions">
              <button
                type="button"
                className="text-danger-button"
                disabled={busy}
                onClick={() => setConfirmDiscard(true)}
              >
                不整理
              </button>
              <button
                type="button"
                className="primary-button"
                disabled={busy || selectedCount === 0}
                onClick={applySelected}
              >
                {applying ? '写入中…' : `加入词库（${selectedCount}）`}
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="processor-chat">
          {(item.messages.length > 0 || asking) && (
            <div className="message-list" aria-live="polite">
              {item.messages.map((message) => (
                <div key={message.id} className={`message-bubble is-${message.role}`}>
                  <span>{message.role === 'user' ? '你' : 'AI'}</span>
                  {message.role === 'assistant' ? (
                    <div className="message-markdown">
                      <ReactMarkdown
                        remarkPlugins={[remarkGfm]}
                        components={{
                          a: ({ node: _node, ...props }) => (
                            <a {...props} target="_blank" rel="noreferrer" />
                          ),
                        }}
                      >
                        {message.content}
                      </ReactMarkdown>
                    </div>
                  ) : (
                    <p>{message.content}</p>
                  )}
                </div>
              ))}
              {asking && (
                <div className="message-bubble is-assistant is-pending">
                  <span>AI</span>
                  <p>正在分析…</p>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>
          )}

          {!hasKey && (
            <div className="inline-callout">
              <span>还没有配置 API Key，仍可查看和管理词库。</span>
              <button type="button" className="ghost-button compact" onClick={onOpenSettings}>
                去设置
              </button>
            </div>
          )}
          {!online && <p className="form-error">当前离线，AI 问答与整理暂不可用。</p>}

          <div className="quick-actions">
            <button
              type="button"
              className="secondary-button compact"
              disabled={busy || aiDisabled}
              onClick={() => ask(DEFAULT_ANALYSIS_PROMPT)}
            >
              默认分析：结构 / 语法 / 翻译
            </button>
          </div>

          <form
            className="chat-composer"
            onSubmit={(event) => {
              event.preventDefault()
              ask(question)
            }}
          >
            <textarea
              rows={2}
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              aria-label="向 AI 提问"
            />
            <button
              type="submit"
              className="send-button"
              aria-label="发送问题"
              disabled={busy || aiDisabled || !question.trim()}
            >
              <SendIcon />
            </button>
          </form>

          {error && <p className="form-error" role="alert">{error}</p>}

          {confirmDiscard ? (
            <div className="confirm-strip">
              <span>这条原始语料会移入历史，不计入待整理数量。</span>
              <div className="button-row">
                <button
                  type="button"
                  className="ghost-button"
                  onClick={() => setConfirmDiscard(false)}
                >
                  返回
                </button>
                <button type="button" className="danger-button" onClick={handleDiscard}>
                  确认不整理
                </button>
              </div>
            </div>
          ) : (
            <div className="sticky-actions">
              <div className="button-row">
                <button
                  type="button"
                  className="text-danger-button"
                  disabled={busy}
                  onClick={() => setConfirmDiscard(true)}
                >
                  不整理
                </button>
                <button
                  type="button"
                  className="secondary-button compact"
                  disabled={busy}
                  onClick={startManual}
                >
                  手动整理
                </button>
              </div>
              <button
                type="button"
                className="primary-button"
                disabled={busy || aiDisabled}
                onClick={startExtraction}
              >
                {extracting ? '拆解中…' : '整理这条'}
              </button>
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}

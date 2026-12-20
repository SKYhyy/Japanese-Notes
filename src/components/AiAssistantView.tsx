import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  downloadConversationMarkdown,
  runAiAssistant,
} from '../aiAssistant'
import {
  applyEntryOperationsIfUnchanged,
  listEntries,
} from '../db'
import {
  buildEntriesFromGlobalOperations,
  newId,
  type AiConversation,
  type AiGlobalOperation,
  type AiMessage,
  type Entry,
  type EntryDraft,
} from '../domain'
import { errorMessage } from '../errors'
import type { DeepSeekBalanceState } from '../useDeepSeekBalance'
import { EntryEditor } from './EntryEditor'
import { EntryPreview } from './EntryPreview'
import { Modal } from './Modal'
import { PlusIcon, SendIcon, TrashIcon } from './Icons'

type AiAssistantViewProps = {
  entries: Entry[]
  conversation: AiConversation
  apiKey: string
  online: boolean
  balance: DeepSeekBalanceState
  onConversationChange: (conversation: AiConversation) => Promise<void>
  onChanged: () => Promise<void>
  onOpenSettings: () => void
}

type DraftItem = {
  key: string
  selected: boolean
  operation: AiGlobalOperation
  expectedUpdatedAt?: string
}

type Draft = {
  items: DraftItem[]
  status: 'proposed' | 'applied' | 'abandoned'
  confirmDeletes: boolean
  error: string
  appliedCount: number
}

export function AiAssistantView({
  entries,
  conversation,
  apiKey,
  online,
  balance,
  onConversationChange,
  onChanged,
  onOpenSettings,
}: AiAssistantViewProps) {
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const [copiedId, setCopiedId] = useState('')
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [newChatOpen, setNewChatOpen] = useState(false)
  const [editing, setEditing] = useState<{ messageId: string; key: string } | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const threadEndRef = useRef<HTMLDivElement>(null)
  const hasKey = Boolean(apiKey.trim())
  const disabled = !hasKey || !online || busy
  const draftCount = Object.keys(drafts).length

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ block: 'end' })
  }, [conversation.messages.length, busy, draftCount])

  const copyText = async (message: AiMessage) => {
    try {
      await navigator.clipboard.writeText(message.content)
    } catch {
      const textarea = document.createElement('textarea')
      textarea.value = message.content
      textarea.style.position = 'fixed'
      textarea.style.opacity = '0'
      document.body.append(textarea)
      textarea.select()
      document.execCommand('copy')
      textarea.remove()
    }
    setCopiedId(message.id)
    window.setTimeout(() => setCopiedId((current) => (current === message.id ? '' : current)), 1200)
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const command = input.trim()
    setError('')
    if (!command || disabled) {
      if (!hasKey) setError('请先在设置中填写 DeepSeek API Key')
      else if (!online) setError('当前离线，AI 辅助需要联网')
      return
    }

    const stamp = new Date().toISOString()
    const userMessage: AiMessage = {
      id: newId(),
      role: 'user',
      content: command,
      createdAt: stamp,
    }
    const withUser: AiConversation = {
      messages: [...conversation.messages, userMessage],
    }
    setInput('')
    setBusy(true)
    setProgress('')
    const controller = new AbortController()
    abortRef.current = controller
    try {
      await onConversationChange(withUser)
      const result = await runAiAssistant(apiKey, command, entries, conversation, {
        signal: controller.signal,
        onProgress: (current, total) => {
          setProgress(total > 1 ? `${current}/${total}` : '')
        },
      })
      const assistantMessage: AiMessage = {
        id: newId(),
        role: 'assistant',
        content:
          result.answer.trim() ||
          (result.operations.length ? `生成 ${result.operations.length} 项修改草案` : '没有找到相关条目'),
        createdAt: new Date().toISOString(),
        ...(result.referencedEntryIds.length
          ? { referencedEntryIds: result.referencedEntryIds }
          : {}),
      }
      await onConversationChange({ messages: [...withUser.messages, assistantMessage] })
      if (result.operations.length) {
        const expected = Object.fromEntries(
          result.operations.flatMap((operation) => {
            if (operation.type === 'create') return []
            const entry = entries.find((item) => item.id === operation.id)
            return entry ? [[operation.id, entry.updatedAt]] : []
          }),
        )
        setDrafts((current) => ({
          ...current,
          [assistantMessage.id]: {
            items: result.operations.map((operation) => ({
              key: newId(),
              selected: true,
              operation,
              expectedUpdatedAt:
                operation.type === 'create' ? undefined : expected[operation.id],
            })),
            status: 'proposed',
            confirmDeletes: false,
            error: '',
            appliedCount: 0,
          },
        }))
      }
    } catch (requestError) {
      if ((requestError as { name?: string }).name !== 'AbortError') {
        setError(errorMessage(requestError, 'AI 请求失败，本地数据未修改'))
      }
    } finally {
      abortRef.current = null
      setBusy(false)
      setProgress('')
    }
  }

  const updateDraft = (messageId: string, update: (draft: Draft) => Draft) => {
    setDrafts((current) => {
      const draft = current[messageId]
      return draft ? { ...current, [messageId]: update(draft) } : current
    })
  }

  const applyDraft = async (messageId: string) => {
    const draft = drafts[messageId]
    if (!draft) return
    const selected = draft.items.filter((item) => item.selected)
    const deletes = selected.filter((item) => item.operation.type === 'delete')
    if (deletes.length && !draft.confirmDeletes) {
      updateDraft(messageId, (current) => ({ ...current, confirmDeletes: true, error: '' }))
      return
    }

    updateDraft(messageId, (current) => ({ ...current, error: '' }))
    try {
      const fresh = await listEntries()
      const expected = Object.fromEntries(
        selected.flatMap((item) =>
          item.operation.type === 'create' || !item.expectedUpdatedAt
            ? []
            : [[item.operation.id, item.expectedUpdatedAt]],
        ),
      )
      const freshById = new Map(fresh.map((entry) => [entry.id, entry]))
      for (const [id, updatedAt] of Object.entries(expected)) {
        if (freshById.get(id)?.updatedAt !== updatedAt) {
          throw new Error('词库已发生变化，请重新生成草案')
        }
      }
      const { toPut, toDelete } = buildEntriesFromGlobalOperations(
        selected.map((item) => item.operation),
        fresh,
      )
      const applied = await applyEntryOperationsIfUnchanged(toPut, toDelete, expected)
      if (!applied) throw new Error('词库已发生变化，请重新生成草案')
      await onChanged()
      updateDraft(messageId, (current) => ({
        ...current,
        status: 'applied',
        confirmDeletes: false,
        appliedCount: selected.length,
      }))
    } catch (applyError) {
      updateDraft(messageId, (current) => ({
        ...current,
        error: errorMessage(applyError, '应用失败，本地数据未修改'),
        confirmDeletes: false,
      }))
    }
  }

  const updateOperation = (messageId: string, key: string, value: EntryDraft) => {
    updateDraft(messageId, (current) => ({
      ...current,
      items: current.items.map((item) => {
        if (item.key !== key) return item
        if (item.operation.type === 'create') {
          return { ...item, operation: { ...item.operation, entry: value } }
        }
        if (item.operation.type === 'update') {
          return { ...item, operation: { ...item.operation, after: value } }
        }
        return item
      }),
    }))
    setEditing(null)
  }

  const startNewConversation = async (exportFirst: boolean) => {
    if (exportFirst) downloadConversationMarkdown(conversation)
    await onConversationChange({ messages: [] })
    setDrafts({})
    setEditing(null)
    setError('')
    setNewChatOpen(false)
  }

  const editingDraft = editing ? drafts[editing.messageId] : null
  const editingItem = editingDraft?.items.find((item) => item.key === editing?.key)

  return (
    <section className="view ai-view assistant-view" aria-labelledby="ai-heading">
      <div className="assistant-pinned">
        <header className="view-heading assistant-heading">
          <h1 id="ai-heading">AI 辅助</h1>
          <button
            type="button"
            className="ghost-button compact new-chat-button"
            disabled={busy}
            onClick={() => {
              if (conversation.messages.length) setNewChatOpen(true)
              else void startNewConversation(false)
            }}
          >
            <PlusIcon />
            新会话
          </button>
        </header>

        {hasKey && (
          <section
            className={`balance-strip ${
              balance.balance && !balance.balance.isAvailable ? 'is-warning' : ''
            }`.trim()}
            aria-label="DeepSeek API 余额"
          >
            <div>
              <span>DeepSeek API 余额</span>
              <strong>{formatBalance(balance)}</strong>
            </div>
            {(balance.error || balance.balance) && (
              <small>
                {balance.error
                  ? balance.error
                  : `${formatTime(balance.balance!.updatedAt)} 更新`}
              </small>
            )}
          </section>
        )}
      </div>

      <div className="assistant-thread" aria-live="polite">
        {conversation.messages.map((message) => (
          <MessageBubble
            key={message.id}
            message={message}
            copied={copiedId === message.id}
            onCopy={() => void copyText(message)}
          >
            {drafts[message.id] && (
              <DraftBlock
                draft={drafts[message.id]!}
                entries={entries}
                onToggle={(key, selected) =>
                  updateDraft(message.id, (current) => ({
                    ...current,
                    confirmDeletes: false,
                    items: current.items.map((item) =>
                      item.key === key ? { ...item, selected } : item,
                    ),
                  }))
                }
                onEdit={(key) => setEditing({ messageId: message.id, key })}
                onApply={() => void applyDraft(message.id)}
                onAbandon={() =>
                  updateDraft(message.id, (current) => ({
                    ...current,
                    status: 'abandoned',
                    confirmDeletes: false,
                    error: '',
                  }))
                }
                onCancelDelete={() =>
                  updateDraft(message.id, (current) => ({
                    ...current,
                    confirmDeletes: false,
                  }))
                }
              />
            )}
          </MessageBubble>
        ))}
        {busy && (
          <div className="message-bubble is-assistant is-pending">
            {progress || '…'}
          </div>
        )}
        <div ref={threadEndRef} className="assistant-thread-end" />
      </div>

      {error && <p className="form-error assistant-error" role="alert">{error}</p>}
      {!hasKey && (
        <button type="button" className="ghost-button compact assistant-settings" onClick={onOpenSettings}>
          设置 API Key
        </button>
      )}
      <form className="chat-composer assistant-composer" onSubmit={submit}>
        <textarea
          rows={1}
          value={input}
          aria-label="输入问题或词库指令"
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault()
              event.currentTarget.form?.requestSubmit()
            }
          }}
        />
        <button
          className="primary-button compact send-button"
          type="submit"
          aria-label="发送"
          disabled={disabled || !input.trim()}
        >
          <SendIcon />
        </button>
      </form>

      <Modal open={newChatOpen} title="新会话" onClose={() => setNewChatOpen(false)}>
        <div className="new-chat-actions">
          <button type="button" className="secondary-button" onClick={() => void startNewConversation(true)}>
            导出 Markdown 并开始
          </button>
          <button type="button" className="ghost-button" onClick={() => void startNewConversation(false)}>
            直接开始
          </button>
          <button type="button" className="ghost-button" onClick={() => downloadConversationMarkdown(conversation)}>
            仅导出 Markdown
          </button>
        </div>
      </Modal>

      <EntryEditor
        open={Boolean(editingItem)}
        initial={
          editingItem?.operation.type === 'create'
            ? editingItem.operation.entry
            : editingItem?.operation.type === 'update'
              ? editingItem.operation.after
              : undefined
        }
        apiKey={apiKey}
        online={online}
        title="编辑 AI 草案"
        onClose={() => setEditing(null)}
        onSave={(draft) => {
          if (editing) updateOperation(editing.messageId, editing.key, draft)
        }}
      />
    </section>
  )
}

function MessageBubble({
  message,
  copied,
  onCopy,
  children,
}: {
  message: AiMessage
  copied: boolean
  onCopy: () => void
  children?: React.ReactNode
}) {
  const timerRef = useRef<number | null>(null)
  const startRef = useRef<{ x: number; y: number } | null>(null)

  const cancel = () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = null
    startRef.current = null
  }

  const begin = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    cancel()
    startRef.current = { x: event.clientX, y: event.clientY }
    timerRef.current = window.setTimeout(() => {
      onCopy()
      cancel()
    }, 520)
  }

  const move = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = startRef.current
    if (!start) return
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 9) cancel()
  }

  useEffect(() => cancel, [])

  return (
    <article
      className={`assistant-message is-${message.role}`}
      onPointerDown={begin}
      onPointerMove={move}
      onPointerUp={cancel}
      onPointerCancel={cancel}
      onContextMenu={(event) => {
        event.preventDefault()
        onCopy()
      }}
    >
      <div className={`message-bubble is-${message.role}`}>
        {message.role === 'assistant' ? (
          <div className="message-markdown">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{message.content}</ReactMarkdown>
          </div>
        ) : (
          <p>{message.content}</p>
        )}
      </div>
      {copied && <span className="copy-notice" role="status">已复制</span>}
      {children}
    </article>
  )
}

function DraftBlock({
  draft,
  entries,
  onToggle,
  onEdit,
  onApply,
  onAbandon,
  onCancelDelete,
}: {
  draft: Draft
  entries: Entry[]
  onToggle: (key: string, selected: boolean) => void
  onEdit: (key: string) => void
  onApply: () => void
  onAbandon: () => void
  onCancelDelete: () => void
}) {
  if (draft.status === 'applied') {
    return <p className="draft-status">已应用 {draft.appliedCount} 项</p>
  }
  if (draft.status === 'abandoned') return <p className="draft-status">已放弃</p>
  const selected = draft.items.filter((item) => item.selected)
  const deleteCount = selected.filter((item) => item.operation.type === 'delete').length

  return (
    <section className="operation-review assistant-draft" aria-label="AI 修改草案">
      <div className="operation-list">
        {draft.items.map((item) => {
          const { operation } = item
          const existing =
            operation.type === 'create'
              ? null
              : entries.find((entry) => entry.id === operation.id) ?? null
          return (
            <article
              key={item.key}
              className={`operation-card is-${operation.type} ${
                item.selected ? '' : 'is-muted'
              }`.trim()}
            >
              <div className="operation-head">
                <label className="operation-check">
                  <input
                    type="checkbox"
                    checked={item.selected}
                    onChange={(event) => onToggle(item.key, event.target.checked)}
                  />
                  <span className="operation-type">
                    {operation.type === 'create'
                      ? '新增'
                      : operation.type === 'update'
                        ? '修改'
                        : '删除'}
                  </span>
                </label>
                {(operation.type === 'create' || operation.type === 'update') && (
                  <button type="button" className="ghost-button compact" onClick={() => onEdit(item.key)}>
                    编辑
                  </button>
                )}
              </div>
              {operation.reason && <p className="operation-reason">{operation.reason}</p>}
              {operation.type === 'create' && <EntryPreview value={operation.entry} showList />}
              {operation.type === 'update' && existing && (
                <div className="diff-pair">
                  <div>
                    <span>修改前</span>
                    <EntryPreview value={existing} showList />
                  </div>
                  <div>
                    <span>修改后</span>
                    <EntryPreview value={operation.after} showList />
                  </div>
                </div>
              )}
              {operation.type === 'delete' && existing && (
                <div className="delete-preview">
                  <TrashIcon />
                  <EntryPreview value={existing} showList />
                </div>
              )}
              {operation.type !== 'create' && !existing && (
                <p className="form-error">条目已不存在</p>
              )}
            </article>
          )
        })}
      </div>
      {draft.error && <p className="form-error" role="alert">{draft.error}</p>}
      {draft.confirmDeletes ? (
        <div className="confirm-strip danger">
          <span>将永久删除 {deleteCount} 条词条并与其余修改一并写入。</span>
          <div className="button-row">
            <button type="button" className="ghost-button" onClick={onCancelDelete}>返回检查</button>
            <button type="button" className="danger-button" onClick={onApply}>确认删除并应用</button>
          </div>
        </div>
      ) : (
        <div className="draft-actions">
          <button type="button" className="ghost-button compact" onClick={onAbandon}>放弃</button>
          <button
            type="button"
            className={deleteCount ? 'danger-button compact' : 'primary-button compact'}
            disabled={!selected.length}
            onClick={onApply}
          >
            {deleteCount ? `检查并删除（${deleteCount}）` : `应用（${selected.length}）`}
          </button>
        </div>
      )}
    </section>
  )
}

function formatBalance({ balance }: DeepSeekBalanceState) {
  if (!balance) return '—'
  const amount = Number(balance.totalBalance)
  if (!Number.isFinite(amount)) return `${balance.currency} ${balance.totalBalance}`
  return new Intl.NumberFormat('zh-CN', {
    style: 'currency',
    currency: balance.currency,
    minimumFractionDigits: 2,
  }).format(amount)
}

function formatTime(value: string) {
  return new Intl.DateTimeFormat('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value))
}

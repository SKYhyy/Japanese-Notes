import { useState, type FormEvent } from 'react'
import {
  DEEPSEEK_CONFIG,
  operationTargetLabel,
  proposeGlobalOperations,
} from '../ai'
import { applyEntryOperations } from '../db'
import {
  buildEntriesFromGlobalOperations,
  newId,
  type AiGlobalOperation,
  type Entry,
  type EntryDraft,
} from '../domain'
import { errorMessage } from '../errors'
import type { DeepSeekBalanceState } from '../useDeepSeekBalance'
import { EntryEditor } from './EntryEditor'
import { EntryPreview } from './EntryPreview'
import { TrashIcon } from './Icons'

type AiManageViewProps = {
  entries: Entry[]
  apiKey: string
  online: boolean
  balance: DeepSeekBalanceState
  onChanged: () => Promise<void>
  onOpenSettings: () => void
}

type DraftOperation = {
  key: string
  selected: boolean
  operation: AiGlobalOperation
}

export function AiManageView({
  entries,
  apiKey,
  online,
  balance,
  onChanged,
  onOpenSettings,
}: AiManageViewProps) {
  const [command, setCommand] = useState('')
  const [operations, setOperations] = useState<DraftOperation[] | null>(null)
  const [generating, setGenerating] = useState(false)
  const [applying, setApplying] = useState(false)
  const [confirmDeletes, setConfirmDeletes] = useState(false)
  const [editingKey, setEditingKey] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const hasKey = Boolean(apiKey.trim())
  const aiDisabled = !hasKey || !online || generating || applying
  const selectedOperations = (operations ?? []).filter((item) => item.selected)
  const selectedDeleteCount = selectedOperations.filter(
    (item) => item.operation.type === 'delete',
  ).length
  const editing = operations?.find((item) => item.key === editingKey) ?? null

  const handleGenerate = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    setSuccess('')
    if (!hasKey) {
      setError('请先在设置中填写 DeepSeek API Key')
      return
    }
    if (!online) {
      setError('当前离线，AI 管理需要联网')
      return
    }
    setGenerating(true)
    setConfirmDeletes(false)
    try {
      const result = await proposeGlobalOperations(apiKey, command, entries)
      setOperations(
        result.map((operation) => ({
          key: newId(),
          selected: true,
          operation,
        })),
      )
    } catch (generateError) {
      setOperations(null)
      setError(errorMessage(generateError))
    } finally {
      setGenerating(false)
    }
  }

  const applySelected = async () => {
    const selected = selectedOperations.map((item) => item.operation)
    if (!selected.length) return
    if (selectedDeleteCount > 0 && !confirmDeletes) {
      setConfirmDeletes(true)
      return
    }

    setApplying(true)
    setError('')
    setSuccess('')
    try {
      const { toPut, toDelete } = buildEntriesFromGlobalOperations(selected, entries)
      await applyEntryOperations(toPut, toDelete)
      await onChanged()
      setOperations(null)
      setCommand('')
      setConfirmDeletes(false)
      setSuccess(`已应用 ${selected.length} 项修改。`)
    } catch (applyError) {
      setError(errorMessage(applyError, '应用修改失败，本地数据未修改'))
    } finally {
      setApplying(false)
    }
  }

  const updateOperationDraft = (key: string, draft: EntryDraft) => {
    setOperations((current) =>
      current?.map((item) => {
        if (item.key !== key) return item
        if (item.operation.type === 'create') {
          return {
            ...item,
            operation: { ...item.operation, entry: draft },
          }
        }
        if (item.operation.type === 'update') {
          return {
            ...item,
            operation: { ...item.operation, after: draft },
          }
        }
        return item
      }) ?? null,
    )
    setEditingKey(null)
  }

  return (
    <section className="view ai-view" aria-labelledby="ai-heading">
      <header className="view-heading">
        <p className="eyebrow">{DEEPSEEK_CONFIG.modelLabel} · 推理强度：{DEEPSEEK_CONFIG.effortLabel}</p>
        <h1 id="ai-heading">AI 管理</h1>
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
          <small>
            {balance.error ? (
              <span>{balance.error}</span>
            ) : balance.balance ? (
              <>
                <span>{balance.balance.isAvailable ? '可用' : '余额不足'}</span>
                <span>{formatTime(balance.balance.updatedAt)} 更新 · 每分钟自动刷新</span>
              </>
            ) : (
              <span>{balance.loading ? '正在查询余额…' : '等待联网更新'}</span>
            )}
          </small>
        </section>
      )}

      <form className="command-box" onSubmit={handleGenerate}>
        <label htmlFor="ai-command">用一句话描述要怎样整理词库</label>
        <textarea
          id="ai-command"
          rows={3}
          value={command}
          onChange={(event) => setCommand(event.target.value)}
          placeholder="例：把所有名词释义里的“…的”精简为更自然的说法"
        />
        <div className="capture-footer">
          <span className="field-note">AI 只提出草案；你确认前不会改动任何条目。</span>
          <button className="primary-button compact" type="submit" disabled={aiDisabled}>
            {generating ? '生成中…' : '生成修改草案'}
          </button>
        </div>
      </form>

      {!hasKey && (
        <div className="inline-callout">
          <span>需要 DeepSeek API Key 才能生成修改草案。</span>
          <button type="button" className="ghost-button compact" onClick={onOpenSettings}>
            去设置
          </button>
        </div>
      )}
      {!online && (
        <p className="form-error">当前离线，词库仍可正常查看和编辑；AI 管理需联网使用。</p>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
      {success && <p className="form-notice" role="status">{success}</p>}

      {operations === null ? (
        <div className="empty-state ai-empty">
          <strong>先让 AI 读懂整座词库</strong>
          <p>
            它会一次读取全部 {entries.length} 条词条，再给出新增、修改或删除草案。
          </p>
        </div>
      ) : operations.length === 0 ? (
        <div className="empty-state">
          <strong>没有需要修改的条目</strong>
          <p>可以换成更明确的指令，或清空当前指令重新描述。</p>
          <button type="button" className="ghost-button compact" onClick={() => setOperations(null)}>
            返回
          </button>
        </div>
      ) : (
        <section className="operation-review" aria-label="AI 修改草案">
          <div className="section-topline">
            <div>
              <h2>修改草案</h2>
              <p>取消勾选的项目不会执行；新增和修改内容可直接编辑。</p>
            </div>
            <button
              type="button"
              className="ghost-button compact"
              disabled={applying}
              onClick={() => {
                setOperations(null)
                setConfirmDeletes(false)
              }}
            >
              放弃草案
            </button>
          </div>

          <div className="operation-list">
            {operations.map((item) => {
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
                        onChange={(event) =>
                          setOperations((current) =>
                            current?.map((entry) =>
                              entry.key === item.key
                                ? { ...entry, selected: event.target.checked }
                                : entry,
                            ) ?? null,
                          )
                        }
                      />
                      <span className="operation-type">
                        {operation.type === 'create'
                          ? '新增'
                          : operation.type === 'update'
                            ? '修改'
                            : '删除'}
                      </span>
                      <span className="operation-target">
                        {operationTargetLabel(operation, entries)}
                      </span>
                    </label>
                    {(operation.type === 'create' || operation.type === 'update') && (
                      <button
                        type="button"
                        className="ghost-button compact"
                        onClick={() => setEditingKey(item.key)}
                      >
                        编辑
                      </button>
                    )}
                  </div>

                  {operation.reason && <p className="operation-reason">{operation.reason}</p>}

                  {operation.type === 'create' && (
                    <EntryPreview value={operation.entry} showList />
                  )}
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
                </article>
              )
            })}
          </div>

          {confirmDeletes && selectedDeleteCount > 0 && (
            <div className="confirm-strip danger">
              <span>
                将永久删除 {selectedDeleteCount} 条词条，并与其余选中修改一并写入。此操作无法撤销。
              </span>
              <div className="button-row">
                <button
                  type="button"
                  className="ghost-button"
                  onClick={() => setConfirmDeletes(false)}
                >
                  返回检查
                </button>
                <button
                  type="button"
                  className="danger-button"
                  disabled={applying}
                  onClick={applySelected}
                >
                  {applying ? '应用中…' : '确认删除并应用'}
                </button>
              </div>
            </div>
          )}

          {!confirmDeletes && (
            <div className="sticky-actions">
              <span className="field-note">已选 {selectedOperations.length} 项</span>
              <button
                type="button"
                className={selectedDeleteCount > 0 ? 'danger-button' : 'primary-button'}
                disabled={applying || selectedOperations.length === 0}
                onClick={applySelected}
              >
                {selectedDeleteCount > 0
                  ? `检查并删除（${selectedDeleteCount}）`
                  : `应用选中的修改（${selectedOperations.length}）`}
              </button>
            </div>
          )}
        </section>
      )}

      <EntryEditor
        open={Boolean(editing)}
        initial={
          editing?.operation.type === 'create'
            ? editing.operation.entry
            : editing?.operation.type === 'update'
              ? editing.operation.after
              : undefined
        }
        apiKey={apiKey}
        online={online}
        title="编辑 AI 草案"
        onClose={() => setEditingKey(null)}
        onSave={(draft) => {
          if (editing) updateOperationDraft(editing.key, draft)
        }}
      />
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

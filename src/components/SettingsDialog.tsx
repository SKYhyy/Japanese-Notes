import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { DEEPSEEK_CONFIG } from '../ai'
import {
  backupFilename,
  createBackup,
  downloadBackup,
  parseBackup,
} from '../backup'
import { replaceEntriesFromBackup } from '../db'
import {
  LIST_META,
  LIBRARY_LISTS,
  type AiConversation,
  type BackupData,
  type Entry,
  type ReviewHistory,
  type ReviewScope,
  type WaitingItem,
} from '../domain'
import { errorMessage } from '../errors'
import { clearApiKey, getApiKey, saveApiKey } from '../settings'
import { Modal } from './Modal'

type SettingsDialogProps = {
  open: boolean
  entries: Entry[]
  waitingItems: WaitingItem[]
  reviewScope: ReviewScope
  aiConversation: AiConversation
  reviewHistory: ReviewHistory
  onClose: () => void
  onKeyChanged: () => void
  onRestored: () => Promise<void>
}

export function SettingsDialog({
  open,
  entries,
  waitingItems,
  reviewScope,
  aiConversation,
  reviewHistory,
  onClose,
  onKeyChanged,
  onRestored,
}: SettingsDialogProps) {
  const [keyValue, setKeyValue] = useState('')
  const [keyNotice, setKeyNotice] = useState('')
  const [backupNotice, setBackupNotice] = useState('')
  const [backupError, setBackupError] = useState('')
  const [pendingBackup, setPendingBackup] = useState<BackupData | null>(null)
  const [importing, setImporting] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setKeyValue(getApiKey())
    setKeyNotice('')
    setBackupNotice('')
    setBackupError('')
    setPendingBackup(null)
  }, [open])

  const handleSaveKey = () => {
    saveApiKey(keyValue)
    setKeyValue(getApiKey())
    setKeyNotice(keyValue.trim() ? 'API Key 已保存在此设备。' : 'API Key 已清除。')
    onKeyChanged()
  }

  const handleClearKey = () => {
    clearApiKey()
    setKeyValue('')
    setKeyNotice('API Key 已清除。')
    onKeyChanged()
  }

  const handleExport = () => {
    setBackupError('')
    setBackupNotice('')
    try {
      downloadBackup(
        createBackup(entries, waitingItems, reviewScope, aiConversation, reviewHistory),
      )
      setBackupNotice(`已导出 ${backupFilename()}。API Key 不包含在备份中。`)
    } catch (error) {
      setBackupError(errorMessage(error, '导出失败，请重试'))
    }
  }

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setBackupError('')
    setBackupNotice('')
    setPendingBackup(null)
    try {
      const parsed = parseBackup(await file.text())
      setPendingBackup(parsed)
    } catch (error) {
      setBackupError(errorMessage(error, '无法读取备份文件'))
    }
  }

  const handleRestore = async () => {
    if (!pendingBackup) return
    setImporting(true)
    setBackupError('')
    try {
      await replaceEntriesFromBackup(
        pendingBackup.entries,
        pendingBackup.waitingItems,
        pendingBackup.reviewScope,
        pendingBackup.aiConversation,
        pendingBackup.reviewHistory,
      )
      await onRestored()
      setPendingBackup(null)
      setBackupNotice('备份已恢复，API Key 保留不变。')
      onClose()
    } catch (error) {
      setBackupError(errorMessage(error, '恢复失败，现有数据未改变'))
    } finally {
      setImporting(false)
    }
  }

  return (
    <Modal open={open} title="设置与备份" onClose={onClose} className="full-modal">
      <section className="settings-section">
        <h3>DeepSeek</h3>
        <p className="settings-copy">
          固定使用 {DEEPSEEK_CONFIG.modelLabel}，推理强度：{DEEPSEEK_CONFIG.effortLabel}。
          调用时需要联网。
        </p>
        <label className="field">
          <span>DeepSeek API Key</span>
          <input
            className="secret-input"
            type="text"
            name="deepseek-api-key"
            value={keyValue}
            onChange={(event) => setKeyValue(event.target.value)}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            data-lpignore="true"
            data-1p-ignore="true"
          />
        </label>
        <p className="field-note">
          密钥只保存在当前设备浏览器中，不会写入项目、日志或备份文件。
        </p>
        {keyNotice && <p className="form-notice" role="status">{keyNotice}</p>}
        <div className="button-row">
          <button type="button" className="primary-button compact" onClick={handleSaveKey}>
            保存密钥
          </button>
          <button type="button" className="ghost-button compact" onClick={handleClearKey}>
            清除密钥
          </button>
        </div>
      </section>

      <section className="settings-section">
        <h3>本地备份</h3>
        <p className="settings-copy">
          备份包含 {entries.length} 条词条、{waitingItems.length} 条待整理或历史记录，以及复习状态和当前 AI 会话。
          清除浏览器站点数据或更换设备前，请先导出。
        </p>
        <div className="button-row">
          <button type="button" className="secondary-button compact" onClick={handleExport}>
            导出备份
          </button>
          <button
            type="button"
            className="secondary-button compact"
            onClick={() => fileInputRef.current?.click()}
          >
            选择备份文件
          </button>
          <input
            ref={fileInputRef}
            className="visually-hidden"
            type="file"
            accept=".json,application/json"
            onChange={handleFile}
            aria-label="选择备份文件"
          />
        </div>
        {backupNotice && <p className="form-notice" role="status">{backupNotice}</p>}
        {backupError && <p className="form-error" role="alert">{backupError}</p>}

        {pendingBackup && (
          <div className="confirm-strip danger">
            <span>
              将用备份中的 {pendingBackup.entries.length} 条词条和{' '}
              {pendingBackup.waitingItems.length} 条待整理记录替换当前全部本地数据。此操作无法撤销。
            </span>
            <div className="backup-summary">
              {LIBRARY_LISTS.map((list) => (
                <span key={list}>
                  {LIST_META[list].label}{' '}
                  {pendingBackup.entries.filter((entry) =>
                    list === 'pattern'
                      ? entry.kind === 'pattern'
                      : entry.kind === 'word' && entry.category === list,
                  ).length}
                </span>
              ))}
            </div>
            <div className="button-row">
              <button
                type="button"
                className="ghost-button"
                onClick={() => setPendingBackup(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="danger-button"
                disabled={importing}
                onClick={handleRestore}
              >
                {importing ? '恢复中…' : '确认替换并恢复'}
              </button>
            </div>
          </div>
        )}
      </section>

      <section className="settings-section">
        <h3>安装到手机</h3>
        <p className="settings-copy">
          使用手机 Chrome 或 Edge 打开线上地址后，在浏览器菜单中选择“安装应用”或“添加到主屏幕”。
          首次打开需要联网完成缓存，安装后即可离线使用。
        </p>
      </section>
    </Modal>
  )
}

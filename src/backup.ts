import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  DEFAULT_REVIEW_SCOPE,
  backupV1Schema,
  backupV2Schema,
  migrateStoredEntry,
  normalizeEntry,
  nowIso,
  type AiConversation,
  type BackupData,
  type Entry,
  type ReviewScope,
  type WaitingItem,
} from './domain'

export function createBackup(
  entries: Entry[],
  waitingItems: WaitingItem[],
  reviewScope: ReviewScope = { ...DEFAULT_REVIEW_SCOPE },
  aiConversation: AiConversation = { messages: [] },
): BackupData {
  return backupV2Schema.parse({
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: nowIso(),
    entries: entries.map(normalizeEntry),
    waitingItems,
    reviewScope,
    aiConversation,
  })
}

export function serializeBackup(backup: BackupData) {
  return JSON.stringify(backup, null, 2)
}

export function parseBackup(text: string) {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error('这不是有效的 JSON 备份文件')
  }
  const version = raw && typeof raw === 'object' ? (raw as { version?: unknown }).version : null
  if (version === 1) {
    const parsed = backupV1Schema.safeParse(raw)
    if (!parsed.success) throw new Error('备份文件格式或版本不受支持')
    return backupV2Schema.parse({
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      exportedAt: parsed.data.exportedAt,
      entries: parsed.data.entries.map(migrateStoredEntry),
      waitingItems: parsed.data.waitingItems,
      reviewScope: { ...DEFAULT_REVIEW_SCOPE },
      aiConversation: { messages: [] },
    })
  }
  const parsed = backupV2Schema.safeParse(raw)
  if (!parsed.success) throw new Error('备份文件格式或版本不受支持')
  return {
    ...parsed.data,
    entries: parsed.data.entries.map(normalizeEntry),
  }
}

export function backupFilename(now = new Date()) {
  const date = now.toISOString().slice(0, 10)
  return `japanese-notes-backup-${date}.json`
}

export function downloadBackup(backup: BackupData) {
  const blob = new Blob([serializeBackup(backup)], {
    type: 'application/json;charset=utf-8',
  })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = backupFilename()
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

import { beforeEach, describe, expect, it } from 'vitest'
import {
  backupFilename,
  createBackup,
  parseBackup,
  serializeBackup,
} from './backup'
import { BACKUP_FORMAT, BACKUP_VERSION } from './domain'
import { saveApiKey } from './settings'
import { makeEntry, makeWaitingItem, patternDraft } from './test/fixtures'

describe('local JSON backup', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('round-trips entries, queue and chat history without exporting the API key', () => {
    saveApiKey('sk-secret-device-key')
    const waiting = makeWaitingItem('waiting', '八泊する')
    waiting.messages.push({
      id: 'message',
      role: 'assistant',
      content: '这是八晚的意思。',
      createdAt: waiting.createdAt,
    })
    const backup = createBackup([makeEntry(patternDraft, 'pattern')], [waiting])
    const serialized = serializeBackup(backup)

    expect(serialized).not.toContain('sk-secret-device-key')
    expect(parseBackup(serialized)).toEqual(backup)
    expect(backup.format).toBe(BACKUP_FORMAT)
    expect(backup.version).toBe(BACKUP_VERSION)
  })

  it('rejects malformed or unsupported files', () => {
    expect(() => parseBackup('{bad json')).toThrow('JSON')
    expect(() =>
      parseBackup(
        JSON.stringify({
          format: BACKUP_FORMAT,
          version: 99,
          exportedAt: new Date().toISOString(),
          entries: [],
          waitingItems: [],
        }),
      ),
    ).toThrow('不受支持')
  })

  it('uses a date-stamped filename', () => {
    expect(backupFilename(new Date('2026-12-19T00:00:00Z'))).toBe(
      'japanese-notes-backup-2026-12-19.json',
    )
  })
})

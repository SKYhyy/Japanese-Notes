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
    const entry = {
      ...makeEntry(patternDraft, 'pattern'),
      review: { level: 0 as const, lastReviewedAt: '2026-12-20T00:00:00.000Z' },
    }
    const backup = createBackup(
      [entry],
      [waiting],
      { lists: ['pattern'], buckets: ['unfamiliar'], direction: 'ja-zh' },
      {
        messages: [
          {
            id: 'ai-message',
            role: 'assistant',
            content: '回答',
            createdAt: '2026-12-20T00:00:00.000Z',
          },
        ],
      },
    )
    const serialized = serializeBackup(backup)

    expect(serialized).not.toContain('sk-secret-device-key')
    expect(parseBackup(serialized)).toEqual(backup)
    expect(backup.format).toBe(BACKUP_FORMAT)
    expect(backup.version).toBe(BACKUP_VERSION)
    expect(backup.entries[0]?.review.level).toBe(0)
    expect(backup.reviewScope.direction).toBe('ja-zh')
    expect(backup.aiConversation.messages).toHaveLength(1)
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

  it('imports a first-version backup and migrates old favorites to unfamiliar entries', () => {
    const entry = makeEntry(patternDraft, 'legacy')
    const { review: _review, ...withoutReview } = entry
    const parsed = parseBackup(
      JSON.stringify({
        format: BACKUP_FORMAT,
        version: 1,
        exportedAt: '2026-12-19T00:00:00.000Z',
        entries: [{ ...withoutReview, favorite: true }],
        waitingItems: [],
      }),
    )
    expect(parsed.version).toBe(BACKUP_VERSION)
    expect(parsed.entries[0]?.review).toEqual({ level: 0, lastReviewedAt: null })
    expect(parsed.reviewScope.direction).toBe('zh-ja')
    expect(parsed.aiConversation.messages).toEqual([])
  })

  it('uses a date-stamped filename', () => {
    expect(backupFilename(new Date('2026-12-19T00:00:00Z'))).toBe(
      'japanese-notes-backup-2026-12-19.json',
    )
  })
})

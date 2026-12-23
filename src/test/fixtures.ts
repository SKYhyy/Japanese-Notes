import type { Entry, EntryDraft, WaitingItem } from '../domain'

export const cleanupDraft: EntryDraft = {
  kind: 'word',
  categories: ['verb'],
  headword: '片付ける',
  secondaryForms: ['片づける', 'かたづける'],
  meaning: '整理/收拾',
  verbClass: '一段',
  transitivity: '他',
}

export const nounDraft: EntryDraft = {
  kind: 'word',
  categories: ['noun'],
  headword: '景色',
  secondaryForms: ['けしき'],
  meaning: '景色',
}

export const numberDraft: EntryDraft = {
  kind: 'word',
  categories: ['number'],
  headword: '四時(間)',
  secondaryForms: ['よじ(かん)'],
  meaning: '4点（4小时）',
}

export const patternDraft: EntryDraft = {
  kind: 'pattern',
  headword: 'AにBを詰めます',
  secondaryForms: [],
  meaning: '把B塞进A',
}

export function makeEntry(draft: EntryDraft, id: string, index = 0): Entry {
  const stamp = new Date(2026, 0, 1, 0, 0, index).toISOString()
  return {
    ...draft,
    id,
    createdAt: stamp,
    updatedAt: stamp,
    review: { level: 1, lastReviewedAt: null },
  } as Entry
}

export function makeWaitingItem(
  id: string,
  rawText: string,
  status: WaitingItem['status'] = 'queued',
  index = 0,
): WaitingItem {
  const stamp = new Date(2026, 0, 1, 0, 0, index).toISOString()
  return {
    id,
    rawText,
    status,
    messages: [],
    createdAt: stamp,
    updatedAt: stamp,
    discardedAt: status === 'discarded' ? stamp : null,
  }
}

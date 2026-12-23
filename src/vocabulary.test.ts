import { describe, expect, it } from 'vitest'
import { LIBRARY_LISTS, listOfDraft, TRANSITIVITIES } from './domain'
import { INITIAL_VOCABULARY } from './seedData'

function list(name: (typeof LIBRARY_LISTS)[number]) {
  const found = INITIAL_VOCABULARY.find((item) => item.list === name)
  if (!found) throw new Error(`Missing list ${name}`)
  return found.entries
}

describe('bundled vocabulary', () => {
  it('uses the requested library order and preserves all source entries', () => {
    expect(LIBRARY_LISTS).toEqual([
      'verb',
      'noun',
      'adjective',
      'number',
      'other',
      'pattern',
    ])
    expect(
      Object.fromEntries(INITIAL_VOCABULARY.map(({ list: name, entries }) => [name, entries.length])),
    ).toEqual({
      verb: 437,
      noun: 1300,
      adjective: 155,
      number: 83,
      other: 163,
      pattern: 121,
    })

    expect(list('verb')[0]?.headword).toBe('する')
    expect(list('verb').at(-1)?.headword).toBe('外食する')
    expect(list('noun')[0]?.headword).toBe('海亀')
    expect(list('noun').at(-1)?.headword).toBe('彼方此方')
    expect(list('adjective')[0]?.headword).toBe('涼しい')
    expect(list('adjective').at(-1)?.headword).toBe('緩い')
    expect(list('number')[0]?.headword).toBe('百')
    expect(list('number').at(-1)?.headword).toBe('八点')
    expect(list('other')[0]?.headword).toBe('まあまあ')
    expect(list('other').at(-1)?.headword).toBe('偶々')
  })

  it('annotates every verb with verb class and transitivity', () => {
    const verbs = list('verb')
    for (const entry of verbs) {
      if (entry.kind !== 'word' || !entry.categories.includes('verb')) {
        throw new Error(`Unexpected non-verb in verb list: ${entry.headword}`)
      }
      expect(entry.verbClass).toMatch(/^(一段|五段|カ变|サ变)$/u)
      expect(TRANSITIVITIES).toContain(entry.transitivity)
    }

    expect(verbs.find((entry) => entry.headword === 'する')).toMatchObject({
      transitivity: '他',
    })
    expect(verbs.find((entry) => entry.headword === '来る')).toMatchObject({
      transitivity: '自',
    })
    expect(verbs.find((entry) => entry.headword === '終わる')).toMatchObject({
      transitivity: '自他',
    })
    expect(verbs.find((entry) => entry.headword === '壊れる')).toMatchObject({
      transitivity: '自',
    })
    expect(verbs.find((entry) => entry.headword === '壊す')).toMatchObject({
      transitivity: '他',
    })
    expect(verbs.find((entry) => entry.headword === '気を付ける')).toMatchObject({
      transitivity: '他',
    })
  })

  it('moves only greeting/social formulas to the end of patterns in source order', () => {
    const patterns = list('pattern')
    const others = list('other')
    const moved = patterns.slice(99).map((entry) => entry.headword)

    for (const group of INITIAL_VOCABULARY) {
      for (const entry of group.entries) {
        expect(listOfDraft(entry)).toBe(group.list)
      }
    }
    expect(patterns).toHaveLength(121)
    expect(patterns.every((entry) => entry.kind === 'pattern')).toBe(true)
    expect(patterns.every((entry) => entry.secondaryForms.length === 0)).toBe(true)
    expect(patterns[0]?.headword).toBe('空いています/あいています')
    expect(patterns[98]?.headword).toBe('AからBに変え/換え/乗り換えます')
    expect(moved).toEqual([
      'いらっしゃい',
      'よろしくお願いします/よろしくおねがいします',
      '初めまして/はじめまして',
      'お名前は/おなまえは',
      '又明日/また明日/またあした',
      'お疲れ様でした/おつかれさまでした',
      'いただきます',
      'おはようございます',
      'お大事に/おだいじに',
      '行ってらっしゃい/いってらっしゃい',
      'お腹が一杯/お腹がいっぱい/おなかがいっぱい',
      'お久し振り/お久しぶり/おひさしぶり',
      '明けましておめでとうございます/あけましておめでとうございます',
      '申し訳ありません/もうしわけありません',
      'いらっしゃいませ',
      '御馳走様でした/ご馳走様でした/ごちそう様でした/ごちそうさまでした',
      'ようこそ',
      '只今/唯今/ただ今/ただいま',
      'ごめん',
      'お待たせしました/おまたせしました',
      'お陰様で/お陰さまで/おかげさまで',
      'おめでとうございます',
    ])
    for (const headword of moved) {
      expect(others.some((entry) => entry.headword === headword)).toBe(false)
    }
    expect(others.some((entry) => entry.headword === '大丈夫')).toBe(true)
    expect(others.some((entry) => entry.headword === 'お会計お願いします')).toBe(true)
  })

  it('preserves special forms, punctuation and parenthesized slashes', () => {
    expect(list('verb').find((entry) => entry.headword === '受付する')).toMatchObject({
      secondaryForms: ['受け付けする', 'うけつけする'],
      verbClass: 'サ变',
    })
    expect(list('number').find((entry) => entry.headword === '四時(間)')).toMatchObject({
      secondaryForms: ['よじ(かん)'],
      meaning: '4点（4小时）',
    })
    expect(
      list('pattern').find((entry) => entry.headword === 'A（形容词去い）くなくて'),
    ).toBeUndefined()
    expect(
      list('pattern').find(
        (entry) =>
          entry.headword ===
          'A（形容词去い）くなくて/（名词/形容动词）じゃなくて、B...',
      ),
    ).toMatchObject({ secondaryForms: [] })
  })
})

import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AiError,
  askWaitingQuestion,
  extractWaitingCandidates,
  getDeepSeekBalance,
  proposeGlobalOperations,
  recognizeWord,
} from './ai'
import {
  cleanupDraft,
  makeEntry,
  makeWaitingItem,
  numberDraft,
  patternDraft,
} from './test/fixtures'

function jsonResponse(content: unknown, status = 200) {
  return new Response(
    JSON.stringify({
      choices: [
        {
          message: {
            content: typeof content === 'string' ? content : JSON.stringify(content),
            reasoning_content: 'internal reasoning must not be exposed',
          },
        },
      ],
    }),
    { status, headers: { 'Content-Type': 'application/json' } },
  )
}

describe('DeepSeek integration', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
  })

  it('builds the V4.1 Flash request with medium reasoning and prior chat only', async () => {
    const fetchMock = vi.fn(async () => jsonResponse('这是回答。'))
    vi.stubGlobal('fetch', fetchMock)
    const item = makeWaitingItem('waiting', '都合がいい')
    item.messages.push({
      id: 'm1',
      role: 'user',
      content: '这里的語感是什么？',
      createdAt: item.createdAt,
    })

    const answer = await askWaitingQuestion('sk-test', item, '能举个例吗？')
    expect(answer).toBe('这是回答。')
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    const body = JSON.parse(String(init.body))
    expect(init.headers).toMatchObject({ Authorization: 'Bearer sk-test' })
    expect(body).toMatchObject({
      model: 'deepseek-flash',
      thinking: { type: 'enabled' },
      reasoning_effort: 'medium',
    })
    expect(body.messages.map((message: { role: string }) => message.role)).toEqual([
      'system',
      'user',
      'user',
    ])
    expect(JSON.stringify(body)).not.toContain('internal reasoning')
  })

  it('requires a key and online state before any network call', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(
      askWaitingQuestion('', makeWaitingItem('w', '都合がいい'), '什么意思'),
    ).rejects.toMatchObject({ code: 'missing_key' })

    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
    await expect(
      askWaitingQuestion('sk-test', makeWaitingItem('w', '都合がいい'), '什么意思'),
    ).rejects.toMatchObject({ code: 'offline' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('extracts multiple validated candidates from raw material and chat', async () => {
    const splitPattern = {
      ...patternDraft,
      headword: '…をお勧め',
      secondaryForms: ['薦めします'],
    }
    const fetchMock = vi.fn(async () =>
      jsonResponse({ candidates: [splitPattern, cleanupDraft, numberDraft] }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const item = makeWaitingItem('waiting', '鞄に荷物を詰める')
    item.messages.push({
      id: 'm1',
      role: 'assistant',
      content: '把行李装进包里。',
      createdAt: item.createdAt,
    })

    const candidates = await extractWaitingCandidates('sk-test', item)
    expect(candidates).toEqual([
      { ...patternDraft, headword: '...をお勧め/薦めします', secondaryForms: [] },
      cleanupDraft,
      numberDraft,
    ])
    const body = JSON.parse(
      String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body),
    )
    expect(body.response_format).toEqual({ type: 'json_object' })
    expect(body.messages[1].content).toContain('把行李装进包里')
    expect(body.messages[0].content).toContain('number')
    expect(body.messages[0].content).toContain('默认把所有可复用表达整理为 kind="pattern"')
    expect(body.messages[0].content).toContain('secondaryForms 永远返回 []')
    expect(body.messages[0].content).toContain('U+002E')
  })

  it('recognizes a manually entered word and rejects malformed shapes', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ draft: cleanupDraft }))
    vi.stubGlobal('fetch', fetchMock)
    expect(await recognizeWord('sk-test', '片付ける')).toEqual(cleanupDraft)

    fetchMock.mockResolvedValueOnce(jsonResponse({ draft: { kind: 'word' } }))
    await expect(recognizeWord('sk-test', '片付ける')).rejects.toBeInstanceOf(AiError)
  })

  it('validates global operation ids and duplicate targets before preview', async () => {
    const verb = makeEntry(cleanupDraft, 'verb')
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        operations: [
          {
            type: 'update',
            id: 'verb',
            after: { ...cleanupDraft, meaning: '收拾' },
            reason: '精简释义',
          },
        ],
      }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const result = await proposeGlobalOperations('sk-test', '改一下', [verb])
    expect(result).toHaveLength(1)
    const systemPrompt = JSON.parse(
      String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body),
    ).messages[0].content
    expect(systemPrompt).toContain('禁止反问')
    expect(systemPrompt).toContain('给明るい添加‘清晰’的中文释义')

    const invalidFetch = vi.fn(async () =>
      jsonResponse({ operations: [{ type: 'delete', id: 'invented' }] }),
    )
    vi.stubGlobal('fetch', invalidFetch)
    await expect(
      proposeGlobalOperations('sk-test', '删掉', [verb]),
    ).rejects.toMatchObject({ code: 'invalid_shape' })
    expect(invalidFetch).toHaveBeenCalledTimes(2)
  })

  it('accepts partial edit shapes and appends requested meanings locally', async () => {
    const verb = makeEntry(cleanupDraft, 'verb')
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        actions: [
          {
            action: 'edit',
            targetId: 'verb',
            changes: { meaning: '更简洁' },
            reason: null,
          },
        ],
      }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const operations = await proposeGlobalOperations(
      'sk-test',
      '给片付ける增加更简洁的中文释义',
      [verb],
    )
    expect(operations).toHaveLength(1)
    expect(operations[0]).toMatchObject({
      type: 'update',
      id: 'verb',
      after: { meaning: '整理/收拾/更简洁' },
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('retries once when the model returns an unusable conversational response', async () => {
    const verb = makeEntry(cleanupDraft, 'verb')
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ message: '请再描述明确一点' }))
      .mockResolvedValueOnce(
        jsonResponse({
          operations: [
            {
              type: 'update',
              id: 'verb',
              after: { ...cleanupDraft, meaning: '整理' },
            },
          ],
        }),
      )
    vi.stubGlobal('fetch', fetchMock)
    const operations = await proposeGlobalOperations(
      'sk-test',
      '给片付ける补充中文释义',
      [verb],
    )
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(operations[0]).toMatchObject({
      type: 'update',
      after: { meaning: '整理' },
    })
    const repairBody = JSON.parse(
      String((fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].body),
    )
    expect(repairBody.messages.at(-1).content).toContain('不要再解释或反问')
    expect(repairBody.messages.at(-1).content).toContain('verb')
  })

  it('normalizes pattern drafts returned by global AI operations', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        operations: [
          {
            type: 'create',
            entry: {
              kind: 'pattern',
              headword: '...をお勧め',
              secondaryForms: ['薦めします'],
              meaning: '向您推荐...',
            },
          },
        ],
      }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const operations = await proposeGlobalOperations('sk-test', '整理文型', [])
    expect(operations[0]).toMatchObject({
      type: 'create',
      entry: {
        kind: 'pattern',
        headword: '...をお勧め/薦めします',
        secondaryForms: [],
      },
    })
  })

  it('reads the DeepSeek CNY balance from the official endpoint', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          is_available: true,
          balance_infos: [
            {
              currency: 'CNY',
              total_balance: '110.00',
              granted_balance: '10.00',
              topped_up_balance: '100.00',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )
    vi.stubGlobal('fetch', fetchMock)
    const balance = await getDeepSeekBalance('sk-test')
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.deepseek.com/user/balance',
      expect.objectContaining({
        method: 'GET',
        headers: { Authorization: 'Bearer sk-test' },
      }),
    )
    expect(balance).toMatchObject({
      isAvailable: true,
      currency: 'CNY',
      totalBalance: '110.00',
      grantedBalance: '10.00',
      toppedUpBalance: '100.00',
    })
  })
})

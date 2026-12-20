import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runAiAssistant, exportConversationMarkdown } from './aiAssistant'
import { cleanupDraft, makeEntry } from './test/fixtures'

function jsonResponse(content: unknown) {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content: JSON.stringify(content) } }],
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  )
}

describe('AI assistant retrieval', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
  })

  it('plans without the corpus, then grounds an answer in selected entries', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({
          mode: 'answer',
          lists: ['verb'],
          verbClasses: [],
          transitivity: [],
          adjectiveClasses: [],
          terms: ['片付ける'],
          match: 'any',
          scanAll: false,
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ answer: '**整理**', operations: [] }))
    vi.stubGlobal('fetch', fetchMock)
    const oldMessages = Array.from({ length: 8 }, (_, index) => ({
      id: `m-${index}`,
      role: index % 2 ? ('assistant' as const) : ('user' as const),
      content: `历史${index}${'很长'.repeat(3000)}`,
      createdAt: '2026-12-20T00:00:00.000Z',
    }))

    const result = await runAiAssistant(
      'sk-test',
      '片付ける是什么意思',
      [makeEntry(cleanupDraft, 'verb')],
      { messages: oldMessages },
    )

    expect(result.answer).toBe('**整理**')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const firstBody = JSON.parse(
      String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body),
    )
    const secondBody = JSON.parse(
      String((fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].body),
    )
    expect(JSON.stringify(firstBody)).not.toContain('整理/收拾')
    expect(JSON.stringify(secondBody)).toContain('片付ける')
    const sentHistory = JSON.stringify(secondBody.messages)
    expect(sentHistory.length).toBeLessThan(10_000)
    expect(secondBody).toMatchObject({
      model: 'deepseek-flash',
      thinking: { type: 'enabled' },
      reasoning_effort: 'medium',
    })
  })

  it('refuses more than eight data batches instead of silently truncating', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      jsonResponse({
        mode: 'answer',
        lists: ['verb'],
        verbClasses: [],
        transitivity: [],
        adjectiveClasses: [],
        terms: [],
        match: 'any',
        scanAll: true,
      }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const entries = Array.from({ length: 120 }, (_, index) =>
      makeEntry(
        {
          ...cleanupDraft,
          meaning: `${index}${'长'.repeat(1800)}`,
        },
        `verb-${index}`,
        index,
      ),
    )
    await expect(
      runAiAssistant('sk-test', '总结全部动词', entries, { messages: [] }),
    ).rejects.toThrow('缩小')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('accepts alternate answer containers when operations are omitted', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({
          mode: 'answer',
          lists: ['verb'],
          verbClasses: [],
          transitivity: [],
          adjectiveClasses: [],
          terms: ['片付ける'],
          match: 'any',
          scanAll: false,
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ content: { text: '灵活答案' } }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await runAiAssistant(
      'sk-test',
      '片付ける是什么意思',
      [makeEntry(cleanupDraft, 'verb')],
      { messages: [] },
    )
    expect(result.answer).toBe('灵活答案')
    expect(result.operations).toEqual([])
  })

  it('retries an empty assistant answer once with a repair request', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({
          mode: 'answer',
          lists: ['verb'],
          verbClasses: [],
          transitivity: [],
          adjectiveClasses: [],
          terms: ['片付ける'],
          match: 'any',
          scanAll: false,
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ answer: '', operations: [] }))
      .mockResolvedValueOnce(jsonResponse({ answer: '重试后的有效回答', operations: [] }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await runAiAssistant(
      'sk-test',
      '片付ける是什么意思',
      [makeEntry(cleanupDraft, 'verb')],
      { messages: [] },
    )
    expect(result.answer).toBe('重试后的有效回答')
    expect(fetchMock).toHaveBeenCalledTimes(3)
    const retryBody = JSON.parse(
      String((fetchMock.mock.calls[2] as unknown as [string, RequestInit])[1].body),
    )
    expect(retryBody.messages.at(-1).content).toContain('上一次没有返回可用结果')
  })

  it('falls back to a local retrieval plan when both planner replies are malformed', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ unexpected: 'plan' }))
      .mockResolvedValueOnce(jsonResponse({ unexpected: 'plan' }))
      .mockResolvedValueOnce(jsonResponse({ answer: '兜底回答', operations: [] }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await runAiAssistant(
      'sk-test',
      '片付ける是什么意思',
      [makeEntry(cleanupDraft, 'verb')],
      { messages: [] },
    )
    expect(result.answer).toBe('兜底回答')
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('keeps edit proposals when a multi-batch turn also asks for an answer', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({
          mode: 'both',
          lists: ['verb'],
          verbClasses: [],
          transitivity: [],
          adjectiveClasses: [],
          terms: [],
          match: 'any',
          scanAll: true,
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          answer: '第一批事实',
          operations: [
            {
              type: 'update',
              id: 'verb-0',
              after: { ...cleanupDraft, meaning: '整理' },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ answer: '第二批事实', operations: [] }),
      )
      .mockResolvedValueOnce(jsonResponse({ answer: '**汇总回答**', operations: [] }))
    vi.stubGlobal('fetch', fetchMock)
    const entries = [0, 1].map((index) => ({
      ...makeEntry(
        { ...cleanupDraft, meaning: `${index}${'长'.repeat(15_000)}` },
        `verb-${index}`,
        index,
      ),
    }))

    const result = await runAiAssistant(
      'sk-test',
      '总结并修改释义',
      entries,
      { messages: [] },
    )
    expect(result.answer).toBe('**汇总回答**')
    expect(result.operations).toHaveLength(1)
    expect(result.operations[0]?.type).toBe('update')
  })

  it('exports the raw conversation as Markdown', () => {
    const markdown = exportConversationMarkdown({
      messages: [
        {
          id: 'm1',
          role: 'user',
          content: '问题',
          createdAt: '2026-12-20T00:00:00.000Z',
        },
        {
          id: 'm2',
          role: 'assistant',
          content: '| A | B |\n|---|---|',
          createdAt: '2026-12-20T00:00:01.000Z',
        },
      ],
    })
    expect(markdown).toContain('# 日本語ノート AI 辅助会话')
    expect(markdown).toContain('## 我')
    expect(markdown).toContain('| A | B |')
  })
})

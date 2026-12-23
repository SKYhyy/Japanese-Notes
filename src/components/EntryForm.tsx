import { useEffect, useState, type FormEvent } from 'react'
import {
  ADJECTIVE_CLASSES,
  entryDraftSchema,
  entryToDraft,
  splitSecondaryForms,
  TRANSITIVITIES,
  VERB_CLASSES,
  WORD_CATEGORIES,
  type AdjectiveClass,
  type Entry,
  type EntryDraft,
  type LibraryList,
  type Transitivity,
  type VerbClass,
  type WordCategory,
  type WordGrammar,
} from '../domain'
import { recognizeWord } from '../ai'
import { LIST_META } from '../domain'

type EntryFormProps = {
  initial?: Entry | EntryDraft
  defaultList?: LibraryList
  apiKey?: string
  online?: boolean
  allowAiRecognize?: boolean
  submitLabel?: string
  onSave: (draft: EntryDraft) => Promise<void> | void
  onCancel?: () => void
  onDelete?: () => void
}

const CATEGORY_LABELS: Record<WordCategory, string> = {
  verb: '動詞',
  adjective: '形容詞',
  noun: '名詞',
  other: '他',
  number: '数詞',
}

function defaultDraft(defaultList?: LibraryList): EntryDraft {
  if (defaultList === 'pattern') {
    return {
      kind: 'pattern',
      headword: '',
      secondaryForms: [],
      meaning: '',
    }
  }
  const category = defaultList ?? 'other'
  return wordDraft(category, '', '', [])
}

function wordDraft(
  category: WordCategory,
  headword: string,
  meaning: string,
  secondaryForms: string[],
  verbClass: VerbClass = '一段',
  transitivity: Transitivity = '他',
  adjectiveClass: AdjectiveClass = 'い',
): EntryDraft {
  if (category === 'verb') {
    return {
      kind: 'word',
      category,
      headword,
      secondaryForms,
      meaning,
      verbClass,
      transitivity,
    }
  }
  if (category === 'adjective') {
    return {
      kind: 'word',
      category,
      headword,
      secondaryForms,
      meaning,
      adjectiveClass,
    }
  }
  return {
    kind: 'word',
    category,
    headword,
    secondaryForms,
    meaning,
  }
}

function additionalGrammarFor(category: WordCategory): WordGrammar {
  if (category === 'verb') {
    return { category, verbClass: '一段', transitivity: '他' }
  }
  if (category === 'adjective') {
    return { category, adjectiveClass: 'い' }
  }
  return { category }
}

function initialDraft(initial?: Entry | EntryDraft, defaultList?: LibraryList) {
  if (initial) return 'id' in initial ? entryToDraft(initial) : initial
  return defaultDraft(defaultList)
}

export function EntryForm({
  initial,
  defaultList,
  apiKey = '',
  online = true,
  allowAiRecognize = false,
  submitLabel = '保存条目',
  onSave,
  onCancel,
  onDelete,
}: EntryFormProps) {
  const [draft, setDraft] = useState<EntryDraft>(() => initialDraft(initial, defaultList))
  const [secondaryText, setSecondaryText] = useState(
    () => initialDraft(initial, defaultList).secondaryForms.join('/'),
  )
  const [error, setError] = useState('')
  const [aiNotice, setAiNotice] = useState('')
  const [recognizing, setRecognizing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  useEffect(() => {
    const next = initialDraft(initial, defaultList)
    setDraft(next)
    setSecondaryText(next.secondaryForms.join('/'))
    setError('')
    setAiNotice('')
    setConfirmDelete(false)
  }, [initial, defaultList])

  const updateWordCategory = (category: WordCategory) => {
    setDraft((current) => {
      if (current.kind !== 'word') return current
      let next: EntryDraft
      if (category === 'verb') {
        next = wordDraft(
          category,
          current.headword,
          current.meaning,
          current.secondaryForms,
          current.category === 'verb' ? current.verbClass : '一段',
          current.category === 'verb' ? current.transitivity : '他',
        )
      } else if (category === 'adjective') {
        next = wordDraft(
          category,
          current.headword,
          current.meaning,
          current.secondaryForms,
          '一段',
          '他',
          current.category === 'adjective' ? current.adjectiveClass : 'い',
        )
      } else {
        next = wordDraft(category, current.headword, current.meaning, current.secondaryForms)
      }
      return {
        ...next,
        primaryForm: current.primaryForm,
        primaryReading: current.primaryReading,
        additionalGrammar: (current.additionalGrammar ?? []).filter(
          (grammar) => grammar.category !== category,
        ),
      } as EntryDraft
    })
  }

  const toggleAdditionalGrammar = (category: WordCategory) => {
    setDraft((current) => {
      if (current.kind !== 'word' || current.category === category) return current
      const existing = current.additionalGrammar ?? []
      return {
        ...current,
        additionalGrammar: existing.some((grammar) => grammar.category === category)
          ? existing.filter((grammar) => grammar.category !== category)
          : [...existing, additionalGrammarFor(category)],
      }
    })
  }

  const buildDraft = () =>
    (draft.kind === 'pattern'
      ? { ...draft, secondaryForms: [] }
      : {
          ...draft,
          secondaryForms: splitSecondaryForms(secondaryText),
        }) as EntryDraft

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    const parsed = entryDraftSchema.safeParse(buildDraft())
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? '请检查表单内容')
      return
    }
    setSaving(true)
    try {
      await onSave(parsed.data)
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : '保存失败，请重试')
    } finally {
      setSaving(false)
    }
  }

  const handleRecognize = async () => {
    setError('')
    setAiNotice('')
    if (!apiKey.trim()) {
      setError('请先在设置中填写 DeepSeek API Key')
      return
    }
    if (!online) {
      setError('当前离线，AI 识别需要联网')
      return
    }
    setRecognizing(true)
    try {
      const recognized = await recognizeWord(apiKey, draft.headword)
      setDraft(recognized)
      setSecondaryText(recognized.secondaryForms.join('/'))
      setAiNotice('AI 已填入草稿，请检查或修改后保存。')
    } catch (recognitionError) {
      setError(
        recognitionError instanceof Error ? recognitionError.message : 'AI 识别失败，请重试',
      )
    } finally {
      setRecognizing(false)
    }
  }

  return (
    <form className="entry-form" onSubmit={handleSubmit}>
      <fieldset className="field-group">
        <legend>条目类型</legend>
        <div className="segmented" role="group" aria-label="条目类型">
          <button
            type="button"
            className={draft.kind === 'word' ? 'is-selected' : ''}
            aria-pressed={draft.kind === 'word'}
            onClick={() => {
              if (draft.kind === 'pattern') {
                setDraft(
                  wordDraft(
                    'other',
                    draft.headword,
                    draft.meaning,
                    splitSecondaryForms(secondaryText),
                  ),
                )
              }
            }}
          >
            単語
          </button>
          <button
            type="button"
            className={draft.kind === 'pattern' ? 'is-selected' : ''}
            aria-pressed={draft.kind === 'pattern'}
            onClick={() => {
              if (draft.kind === 'word') {
                const fullHeadword = [
                  draft.headword,
                  ...splitSecondaryForms(secondaryText),
                ]
                  .filter(Boolean)
                  .join('/')
                setDraft({
                  kind: 'pattern',
                  headword: fullHeadword,
                  secondaryForms: [],
                  meaning: draft.meaning,
                })
                setSecondaryText('')
              }
            }}
          >
            文型
          </button>
        </div>
      </fieldset>

      {draft.kind === 'word' && (
        <fieldset className="field-group">
          <legend>所属列表</legend>
          <div className="choice-grid">
            {WORD_CATEGORIES.map((category) => (
              <button
                key={category}
                type="button"
                className={draft.category === category ? 'is-selected' : ''}
                aria-pressed={draft.category === category}
                onClick={() => updateWordCategory(category)}
              >
                {CATEGORY_LABELS[category]}
              </button>
            ))}
          </div>
        </fieldset>
      )}

      {draft.kind === 'word' && (
        <fieldset className="field-group">
          <legend>其他词性</legend>
          <div className="choice-grid">
            {WORD_CATEGORIES.filter((category) => category !== draft.category).map(
              (category) => {
                const selected = (draft.additionalGrammar ?? []).some(
                  (grammar) => grammar.category === category,
                )
                return (
                  <button
                    key={category}
                    type="button"
                    className={selected ? 'is-selected' : ''}
                    aria-pressed={selected}
                    onClick={() => toggleAdditionalGrammar(category)}
                  >
                    {CATEGORY_LABELS[category]}
                  </button>
                )
              },
            )}
          </div>
        </fieldset>
      )}

      <label className="field">
        <span>条目名</span>
        <input
          required
          value={draft.headword}
          onChange={(event) =>
            setDraft((current) => ({ ...current, headword: event.target.value }))
          }
          autoComplete="off"
        />
      </label>

      {allowAiRecognize && draft.kind === 'word' && (
        <div className="inline-action">
          <button
            className="secondary-button"
            type="button"
            onClick={handleRecognize}
            disabled={recognizing || !draft.headword.trim()}
          >
            {recognizing ? '识别中…' : 'AI 识别并填入'}
          </button>
          <span className="field-note">先输入条目名；识别后仍可手改。</span>
        </div>
      )}

      {aiNotice && <p className="form-notice" role="status">{aiNotice}</p>}

      {draft.kind === 'word' && (
        <label className="field">
          <span>备用写法或读音</span>
          <input
            value={secondaryText}
            onChange={(event) => setSecondaryText(event.target.value)}
            autoComplete="off"
          />
        </label>
      )}

      {draft.kind === 'word' &&
        (draft.category === 'verb' || draft.primaryForm || draft.primaryReading) && (
          <div className="field-pair">
            <label className="field">
              <span>主要词形</span>
              <input
                value={draft.primaryForm ?? draft.headword}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    primaryForm: event.target.value,
                  })
                }
                autoComplete="off"
              />
            </label>
            <label className="field">
              <span>主要读音</span>
              <input
                value={draft.primaryReading ?? ''}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    primaryReading: event.target.value,
                  })
                }
                autoComplete="off"
              />
            </label>
          </div>
        )}

      {draft.kind === 'word' &&
        (draft.additionalGrammar ?? []).map((grammar, index) => (
          <div className="grammar-card" key={grammar.category}>
            <div className="grammar-card-head">
              <strong>{CATEGORY_LABELS[grammar.category]}</strong>
              <button
                type="button"
                className="text-danger-button"
                onClick={() => toggleAdditionalGrammar(grammar.category)}
              >
                移除
              </button>
            </div>
            <div className="field-pair">
              <label className="field">
                <span>词形</span>
                <input
                  value={grammar.form ?? draft.headword}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      additionalGrammar: draft.additionalGrammar?.map((item, itemIndex) =>
                        itemIndex === index
                          ? { ...item, form: event.target.value }
                          : item,
                      ),
                    })
                  }
                  autoComplete="off"
                />
              </label>
              <label className="field">
                <span>读音</span>
                <input
                  value={grammar.reading ?? ''}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      additionalGrammar: draft.additionalGrammar?.map((item, itemIndex) =>
                        itemIndex === index
                          ? { ...item, reading: event.target.value }
                          : item,
                      ),
                    })
                  }
                  autoComplete="off"
                />
              </label>
            </div>
            {grammar.category === 'verb' && (
              <div className="field-pair">
                <label className="field">
                  <span>动词分类</span>
                  <select
                    value={grammar.verbClass}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        additionalGrammar: draft.additionalGrammar?.map((item, itemIndex) =>
                          itemIndex === index
                            ? { ...item, verbClass: event.target.value as VerbClass }
                            : item,
                        ),
                      })
                    }
                  >
                    {VERB_CLASSES.map((value) => (
                      <option key={value} value={value}>{value}</option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>自他</span>
                  <select
                    value={grammar.transitivity}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        additionalGrammar: draft.additionalGrammar?.map((item, itemIndex) =>
                          itemIndex === index
                            ? { ...item, transitivity: event.target.value as Transitivity }
                            : item,
                        ),
                      })
                    }
                  >
                    {TRANSITIVITIES.map((value) => (
                      <option key={value} value={value}>{value}</option>
                    ))}
                  </select>
                </label>
              </div>
            )}
            {grammar.category === 'adjective' && (
              <label className="field">
                <span>形容词分类</span>
                <select
                  value={grammar.adjectiveClass}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      additionalGrammar: draft.additionalGrammar?.map((item, itemIndex) =>
                        itemIndex === index
                          ? { ...item, adjectiveClass: event.target.value as AdjectiveClass }
                          : item,
                      ),
                    })
                  }
                >
                  {ADJECTIVE_CLASSES.map((value) => (
                    <option key={value} value={value}>{value}</option>
                  ))}
                </select>
              </label>
            )}
          </div>
        ))}

      {draft.kind === 'word' && draft.category === 'verb' && (
        <div className="field-pair">
          <label className="field">
            <span>动词分类</span>
            <select
              value={draft.verbClass}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  verbClass: event.target.value as VerbClass,
                })
              }
            >
              {VERB_CLASSES.map((value) => (
                <option key={value} value={value}>{value}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>自他</span>
            <select
              value={draft.transitivity}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  transitivity: event.target.value as Transitivity,
                })
              }
            >
              {TRANSITIVITIES.map((value) => (
                <option key={value} value={value}>{value}</option>
              ))}
            </select>
          </label>
        </div>
      )}

      {draft.kind === 'word' && draft.category === 'adjective' && (
        <label className="field">
          <span>形容词分类</span>
          <select
            value={draft.adjectiveClass}
            onChange={(event) =>
              setDraft({
                ...draft,
                adjectiveClass: event.target.value as AdjectiveClass,
              })
            }
          >
            {ADJECTIVE_CLASSES.map((value) => (
              <option key={value} value={value}>{value}</option>
            ))}
          </select>
        </label>
      )}

      <label className="field">
        <span>中文释义</span>
        <textarea
          rows={3}
          value={draft.meaning}
          onChange={(event) =>
            setDraft((current) => ({ ...current, meaning: event.target.value }))
          }
        />
      </label>

      {draft.kind === 'pattern' && (
        <p className="field-note">
          {LIST_META.pattern.hint}；第一个空格前的全部内容作为条目名，不另设读音标注。
        </p>
      )}
      {draft.kind === 'word' && draft.category === 'number' && (
        <p className="field-note">
          主要记录有特殊读音的数词与量词组合，例如四時(間)/よじ(かん)、二十歳/はたち。
        </p>
      )}

      {error && <p className="form-error" role="alert">{error}</p>}

      {confirmDelete && onDelete ? (
        <div className="confirm-strip">
          <span>确定删除这条词条？操作无法撤销。</span>
          <div className="button-row">
            <button type="button" className="ghost-button" onClick={() => setConfirmDelete(false)}>
              取消
            </button>
            <button type="button" className="danger-button" onClick={onDelete}>
              确认删除
            </button>
          </div>
        </div>
      ) : (
        <div className="form-actions">
          {onCancel && (
            <button type="button" className="ghost-button" onClick={onCancel}>
              取消
            </button>
          )}
          {onDelete && (
            <button
              type="button"
              className="text-danger-button"
              onClick={() => setConfirmDelete(true)}
            >
              删除
            </button>
          )}
          <button type="submit" className="primary-button" disabled={saving}>
            {saving ? '保存中…' : submitLabel}
          </button>
        </div>
      )}
    </form>
  )
}

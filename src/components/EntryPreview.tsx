import {
  draftTags,
  entryGrammars,
  entryLists,
  entryTags,
  LIST_META,
  type Entry,
  type EntryDraft,
} from '../domain'

type EntryPreviewProps = {
  value: Entry | EntryDraft
  showList?: boolean
  compact?: boolean
}

export function EntryPreview({ value, showList = false, compact = false }: EntryPreviewProps) {
  const isDraft = !('id' in value)
  const lists = isDraft
    ? value.kind === 'pattern'
      ? ['pattern' as const]
      : entryGrammars(value).map((grammar) => grammar.category)
    : entryLists(value)
  const tags = isDraft ? draftTags(value) : entryTags(value)
  const isPattern = value.kind === 'pattern'
  const wordValue = value.kind === 'word' ? value : null
  const displayHeadword = isPattern
    ? [value.headword, ...value.secondaryForms].join('/')
    : value.headword
  const secondaryForms = wordValue
    ? [
        ...new Set(
          [wordValue.primaryForm, ...wordValue.secondaryForms].filter(
            (form): form is string =>
              Boolean(form) && form !== wordValue.headword,
          ),
        ),
      ]
    : []

  return (
    <div className={`entry-preview ${compact ? 'is-compact' : ''}`.trim()}>
      <div className="entry-copy">
        <span className="entry-title-line">
          <strong className="entry-headword">{displayHeadword}</strong>
          {secondaryForms.length > 0 && (
            <span className="entry-secondary">/{secondaryForms.join('/')}</span>
          )}
          {tags.length > 0 && (
            <span className="entry-tags">
              {tags.map((tag) => (
                <span key={tag}>[{tag}]</span>
              ))}
            </span>
          )}
        </span>
        {value.meaning && (
          <span className="entry-meaning">
            {value.meaning}
          </span>
        )}
      </div>
      {showList && (
        <span className="entry-list-label">
          {lists.map((list) => LIST_META[list].label).join(' · ')}
        </span>
      )}
    </div>
  )
}

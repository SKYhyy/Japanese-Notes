import {
  draftTags,
  entryLists,
  entryTags,
  LIST_META,
  type Entry,
  type EntryDraft,
  type LibraryList,
} from '../domain'

type EntryPreviewProps = {
  value: Entry | EntryDraft
  showList?: boolean
  compact?: boolean
  contextList?: LibraryList
}

export function EntryPreview({
  value,
  showList = false,
  compact = false,
  contextList,
}: EntryPreviewProps) {
  const isDraft = !('id' in value)
  const lists = isDraft
    ? value.kind === 'pattern'
      ? ['pattern' as const]
      : value.categories
    : entryLists(value)
  const tags = isDraft
    ? draftTags(value, contextList ?? 'all')
    : entryTags(value, contextList ?? 'all')
  const isPattern = value.kind === 'pattern'
  const wordValue = value.kind === 'word' ? value : null
  const displayHeadword = isPattern
    ? [value.headword, ...value.secondaryForms].join('/')
    : value.headword
  const secondaryForms = wordValue ? wordValue.secondaryForms : []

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

import {
  draftTags,
  entryList,
  entryTags,
  LIST_META,
  listOfDraft,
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
  const list = isDraft ? listOfDraft(value) : entryList(value)
  const tags = isDraft ? draftTags(value) : entryTags(value)
  const isPattern = value.kind === 'pattern'
  const displayHeadword = isPattern
    ? [value.headword, ...value.secondaryForms].join('/')
    : value.headword
  const secondaryForms = isPattern ? [] : value.secondaryForms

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
      {showList && <span className="entry-list-label">{LIST_META[list].label}</span>}
    </div>
  )
}

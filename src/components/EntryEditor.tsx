import type { Entry, EntryDraft, LibraryList } from '../domain'
import { EntryForm } from './EntryForm'
import { Modal } from './Modal'

type EntryEditorProps = {
  open: boolean
  initial?: Entry | EntryDraft
  defaultList?: LibraryList
  apiKey: string
  online: boolean
  allowAiRecognize?: boolean
  title?: string
  onClose: () => void
  onSave: (draft: EntryDraft) => Promise<void> | void
  onDelete?: () => void
}

export function EntryEditor({
  open,
  initial,
  defaultList,
  apiKey,
  online,
  allowAiRecognize = false,
  title,
  onClose,
  onSave,
  onDelete,
}: EntryEditorProps) {
  return (
    <Modal
      open={open}
      title={title ?? (initial ? '编辑条目' : '添加条目')}
      onClose={onClose}
      className="entry-modal"
    >
      {open && (
        <EntryForm
          initial={initial}
          defaultList={defaultList}
          apiKey={apiKey}
          online={online}
          allowAiRecognize={allowAiRecognize}
          onSave={onSave}
          onCancel={onClose}
          onDelete={onDelete}
        />
      )}
    </Modal>
  )
}

import { z } from 'zod'
import vocabularyJson from './generated/vocabulary-data.json'
import {
  entryDraftSchema,
  LIBRARY_LISTS,
  listOfDraft,
  type EntryDraft,
  type LibraryList,
} from './domain'

const seedSchema = z
  .object({
    version: z.literal(1),
    lists: z.array(
      z
        .object({
          list: z.enum(LIBRARY_LISTS),
          entries: z.array(entryDraftSchema),
        })
        .strict(),
    ),
  })
  .strict()

export type SeedList = {
  list: LibraryList
  entries: EntryDraft[]
}

const parsed = seedSchema.parse(vocabularyJson)
if (
  parsed.lists.length !== LIBRARY_LISTS.length ||
  LIBRARY_LISTS.some((list) => !parsed.lists.some((item) => item.list === list))
) {
  throw new Error('内置词库缺少分类')
}
for (const group of parsed.lists) {
  for (const entry of group.entries) {
    if (listOfDraft(entry) !== group.list) {
      throw new Error(`内置词库条目归类不一致：${entry.headword}`)
    }
  }
}

export const INITIAL_VOCABULARY: SeedList[] = parsed.lists

export const INITIAL_VOCABULARY_SEED = 'japanese-notes-vocabulary-v1'

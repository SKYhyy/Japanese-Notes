import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const workspaceRoot = resolve(appRoot, '..')

const VERB_TRANSITIVITY = new Map(
  readFileSync(resolve(appRoot, 'scripts/verb-transitivity.txt'), 'utf8')
    .trim()
    .split(/\r?\n/u)
    .map((row) => {
      const [line, value] = row.trim().split(/\s+/u)
      return [Number(line), value]
    }),
)
const VERB_TRANSNESS = new Set(['自', '他', '自他'])

// Common greetings, polite responses, apologies and meal-time set phrases from 他.txt.
const GREETING_SOURCE_LINES = new Set([
  27, 33, 64, 65, 66, 81, 82, 83, 93, 99, 107, 113, 123, 126, 127, 128, 129, 141,
  147, 148, 162, 166,
])

function splitTopLevelSlash(value) {
  const parts = []
  let current = ''
  let depth = 0
  for (const char of value) {
    if (char === '(' || char === '（') depth += 1
    if (char === ')' || char === '）') depth = Math.max(0, depth - 1)
    if ((char === '/' || char === '／') && depth === 0) {
      parts.push(current.trim())
      current = ''
    } else {
      current += char
    }
  }
  parts.push(current.trim())
  return parts.filter(Boolean)
}

function parseLine(rawLine, lineNumber, list) {
  const line = rawLine.trim()
  const match = line.match(/^(\S+)\s+(.+)$/u)
  if (!match) throw new Error(`Line ${lineNumber} in ${list}: cannot split entry and meaning`)
  const sourceToken = match[1]
  let token = match[1]
  const meaning = match[2].trim()
  let verbClass
  let adjectiveClass

  if (list === 'verb' || list === 'adjective') {
    const tagMatch = token.match(/^(.*)\[([^\]]+)\]$/u)
    if (!tagMatch) throw new Error(`Line ${lineNumber} in ${list}: missing classification tag`)
    token = tagMatch[1]
    if (list === 'verb') verbClass = tagMatch[2]
    else adjectiveClass = tagMatch[2]
  } else if (/\[[^\]]+\]$/u.test(token)) {
    throw new Error(`Line ${lineNumber} in ${list}: unexpected classification tag`)
  }

  const forms = list === 'pattern' ? [token] : splitTopLevelSlash(token)
  if (!forms[0]) throw new Error(`Line ${lineNumber} in ${list}: missing headword`)
  if (!meaning) throw new Error(`Line ${lineNumber} in ${list}: missing meaning`)
  const tag = verbClass ?? adjectiveClass
  const rebuiltToken = `${forms.join('/')}${tag ? `[${tag}]` : ''}`
  if (rebuiltToken !== sourceToken || meaning !== match[2].trim()) {
    throw new Error(`Line ${lineNumber} in ${list}: parser changed source text`)
  }

  const core = {
    headword: forms[0],
    secondaryForms: forms.slice(1),
    meaning,
  }

  if (list === 'verb' || list === 'adjective') {
    if (list === 'verb') {
      return {
        kind: 'word',
        category: 'verb',
        ...core,
        verbClass,
        transitivity: '',
      }
    }
    return {
      kind: 'word',
      category: 'adjective',
      ...core,
      adjectiveClass,
    }
  }

  if (list === 'pattern') return { kind: 'pattern', ...core }
  return {
    kind: 'word',
    category: list === 'noun' ? 'noun' : list === 'number' ? 'number' : 'other',
    ...core,
  }
}

function readEntries(fileName, list, sourceTitle) {
  const lines = readFileSync(resolve(workspaceRoot, `${fileName}.txt`), 'utf8').split(/\r?\n/u)
  const firstIndex = lines.findIndex((line) => line.trim())
  if (firstIndex < 0 || lines[firstIndex].trim() !== sourceTitle) {
    throw new Error(`${fileName}.txt: unexpected title`)
  }

  const entries = []
  for (let index = firstIndex + 1; index < lines.length; index += 1) {
    const raw = lines[index]
    if (!raw.trim()) continue
    entries.push({
      sourceLine: index + 1,
      draft: parseLine(raw, index + 1, list),
    })
  }
  return entries
}

if (VERB_TRANSITIVITY.size !== 437) {
  throw new Error(`Expected 437 verb transitivity labels, got ${VERB_TRANSITIVITY.size}`)
}
for (let line = 3; line <= 439; line += 1) {
  if (!VERB_TRANSITIVITY.has(line)) throw new Error(`Missing verb line ${line} transitivity`)
}
for (const [line, value] of VERB_TRANSITIVITY) {
  if (!VERB_TRANSNESS.has(value)) {
    throw new Error(`Invalid transitivity at verb line ${line}: ${value}`)
  }
}

const parsed = {
  verb: readEntries('動詞', 'verb', '単語-動詞'),
  noun: readEntries('名詞', 'noun', '単語-名詞'),
  adjective: readEntries('形容詞', 'adjective', '単語-形容詞'),
  number: readEntries('数詞', 'number', '単語-数詞'),
  other: readEntries('他', 'other', '単語-他'),
  pattern: readEntries('文型', 'pattern', '文型'),
}

parsed.verb.forEach((entry) => {
  const transitivity = VERB_TRANSITIVITY.get(entry.sourceLine)
  if (!transitivity) throw new Error(`Missing transitivity for verb line ${entry.sourceLine}`)
  entry.draft.transitivity = transitivity
})

const movedGreetings = []
const remainingOther = []
for (const entry of parsed.other) {
  if (GREETING_SOURCE_LINES.has(entry.sourceLine)) {
    movedGreetings.push({
      kind: 'pattern',
      headword: [entry.draft.headword, ...entry.draft.secondaryForms].join('/'),
      secondaryForms: [],
      meaning: entry.draft.meaning,
    })
  } else {
    remainingOther.push(entry.draft)
  }
}
if (movedGreetings.length !== GREETING_SOURCE_LINES.size) {
  throw new Error('Not all greeting source lines were found')
}

const lists = [
  { list: 'verb', entries: parsed.verb.map((entry) => entry.draft) },
  { list: 'noun', entries: parsed.noun.map((entry) => entry.draft) },
  { list: 'adjective', entries: parsed.adjective.map((entry) => entry.draft) },
  { list: 'number', entries: parsed.number.map((entry) => entry.draft) },
  { list: 'other', entries: remainingOther },
  {
    list: 'pattern',
    entries: [...parsed.pattern.map((entry) => entry.draft), ...movedGreetings],
  },
]

const outputDir = resolve(appRoot, 'src/generated')
mkdirSync(outputDir, { recursive: true })
writeFileSync(
  resolve(outputDir, 'vocabulary-data.json'),
  `${JSON.stringify({ version: 1, lists }, null, 2)}\n`,
  'utf8',
)

console.log(
  JSON.stringify(
    {
      lists: Object.fromEntries(lists.map(({ list, entries }) => [list, entries.length])),
      movedGreetings: movedGreetings.length,
      total: lists.reduce((sum, item) => sum + item.entries.length, 0),
    },
    null,
    2,
  ),
)

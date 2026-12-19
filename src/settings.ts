const API_KEY_STORAGE = 'japanese-notes.deepseek-api-key'

export function getApiKey() {
  try {
    return localStorage.getItem(API_KEY_STORAGE) ?? ''
  } catch {
    return ''
  }
}

export function saveApiKey(value: string) {
  const trimmed = value.trim()
  if (!trimmed) {
    localStorage.removeItem(API_KEY_STORAGE)
    return
  }
  localStorage.setItem(API_KEY_STORAGE, trimmed)
}

export function clearApiKey() {
  localStorage.removeItem(API_KEY_STORAGE)
}

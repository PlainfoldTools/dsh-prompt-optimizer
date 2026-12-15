/**
 * Browser preferences, per-Session switches, and accepted original inputs
 * persisted in localStorage and scoped by Session identity.
 * @module dsh-prompt-optimizer/preferences
 */

import { DEFAULT_INSTRUCTION } from './contract.mjs'

export const STORAGE_KEY = 'dsh.promptOptimization'

/** @returns {{
 *   instruction: string,
 *   follow: boolean,
 *   history: boolean,
 *   vocabulary: boolean,
 *   enabled: boolean,
 *   words: string[],
 *   selection?: { provider: string, model: string, reasoningEffort?: string },
 * }} */
export function defaultPreferences() {
  return {
    instruction: DEFAULT_INSTRUCTION,
    follow: true,
    history: false,
    vocabulary: false,
    enabled: false,
    words: [],
  }
}

/**
 * Validate raw parsed preferences strictly; throws on malformed payloads.
 * @param {unknown} raw
 */
function parsePreferences(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('preferences must be an object')
  }
  const obj = /** @type {Record<string, unknown>} */ (raw)
  if (
    typeof obj.instruction !== 'string'
    || typeof obj.follow !== 'boolean'
    || typeof obj.history !== 'boolean'
    || typeof obj.vocabulary !== 'boolean'
    || typeof obj.enabled !== 'boolean'
    || !Array.isArray(obj.words)
    || !obj.words.every(item => typeof item === 'string')
  ) {
    throw new Error('preferences fields are invalid')
  }
  let selection
  if (obj.selection !== undefined) {
    if (
      obj.selection === null
      || typeof obj.selection !== 'object'
      || Array.isArray(obj.selection)
      || typeof obj.selection.provider !== 'string'
      || typeof obj.selection.model !== 'string'
      || (obj.selection.reasoningEffort !== undefined && typeof obj.selection.reasoningEffort !== 'string')
    ) {
      throw new Error('preferences.selection is invalid')
    }
    const { provider, model, reasoningEffort } = obj.selection
    selection = {
      provider,
      model,
      ...(reasoningEffort === undefined || reasoningEffort === '' ? {} : { reasoningEffort }),
    }
  }
  return {
    instruction: obj.instruction,
    follow: obj.follow,
    history: obj.history,
    vocabulary: obj.vocabulary,
    enabled: obj.enabled,
    words: [...obj.words],
    ...(selection === undefined ? {} : { selection }),
  }
}

/**
 * Create a preference and per-Session storage adapter bound to a Storage object.
 * @param {Storage} [storage] - defaults to globalThis.localStorage.
 */
export function createPreferenceStore(storage = globalThis.localStorage) {
  /** Read validated preferences or first-use defaults. */
  function readPreferences() {
    try {
      const value = storage?.getItem(STORAGE_KEY) ?? null
      if (value !== null) return parsePreferences(JSON.parse(value))
    } catch (error) {
      console.warn('Cannot read optimization preferences', error)
    }
    return defaultPreferences()
  }

  /** Persist preferences to storage. */
  function savePreferences(value) {
    const validated = parsePreferences(value)
    storage.setItem(STORAGE_KEY, JSON.stringify(validated))
  }

  /**
   * Read or initialize one Session's optimization switch.
   * Only brand-new blank Sessions inherit `preferences().enabled`; non-blank
   * Sessions without a stored value initialize to `false`.
   * @param {string} id - Session identity.
   * @param {boolean} blank - whether the Session has yet to receive a prompt.
   * @returns {{ enabled: boolean, save: (on: boolean) => void }}
   */
  function sessionSwitch(id, blank) {
    const name = `${STORAGE_KEY}.enabled.${id}`
    const save = (on) => { storage.setItem(name, String(Boolean(on))) }
    try {
      const stored = storage?.getItem(name) ?? null
      const enabled = stored === null ? (Boolean(blank) && readPreferences().enabled) : stored === 'true'
      if (stored === null && storage) save(enabled)
      return { enabled, save }
    } catch (error) {
      console.warn('Cannot initialize optimization switch', error)
      return { enabled: false, save }
    }
  }

  /**
   * Read accepted original inputs for one Session (strictly scoped by Session id).
   * @param {string} id - Session identity.
   * @returns {Array<{ id: string, text: string }>}
   */
  function originals(id) {
    try {
      const raw = storage?.getItem(`${STORAGE_KEY}.history.${id}`)
      if (raw === null || raw === undefined) return []
      const parsed = JSON.parse(raw)
      if (!Array.isArray(parsed)) return []
      return parsed.filter(
        item => item !== null && typeof item === 'object'
          && typeof item.id === 'string' && typeof item.text === 'string',
      ).map(item => ({ id: item.id, text: item.text }))
    } catch (error) {
      console.warn('Cannot read optimization originals', error)
      return []
    }
  }

  /**
   * Record one accepted original input keyed by Host admission requestId.
   * Never called for unconfirmed drafts, failed sends, or cancelled reviews.
   * @param {string} sessionId - owning Session identity.
   * @param {string} requestId - Host accepted rpcId / requestId.
   * @param {string} text - original pre-optimization draft.
   */
  function remember(sessionId, requestId, text) {
    if (!sessionId || !requestId) return
    const next = [...originals(sessionId), { id: requestId, text }]
    storage.setItem(`${STORAGE_KEY}.history.${sessionId}`, JSON.stringify(next))
  }

  return {
    preferences: readPreferences,
    savePreferences,
    sessionSwitch,
    originals,
    remember,
  }
}

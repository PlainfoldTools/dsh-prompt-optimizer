/**
 * Client-side per-Session prompt optimization state machine and coordinator.
 *
 * Kept free of React so every behavior — passthrough when disabled, staging,
 * editing, undo, cancel, single-shot confirm in queue mode, timeout/failure
 * preservation, late-response isolation, session-switch isolation, and plugin
 * disposal — can be tested deterministically in Node without a DOM.
 * @module dsh-prompt-optimizer/controller
 */

import { DEFAULT_TIMEOUT_MS, OPTIMIZE_ROUTE } from './contract.mjs'

/**
 * Create the per-Session prompt optimization controller.
 * @param {{
 *   store: ReturnType<import('./preferences.mjs').createPreferenceStore>,
 *   resolveSelection: (sessionId: string, config: any) => Promise<{ provider: string, model: string, reasoningEffort?: string }>,
 *   isSubagent: (sessionId: string) => boolean,
 *   isBlank: (sessionId: string) => boolean,
 *   requestOptimize?: (payload: any, signal: AbortSignal) => Promise<string>,
 *   notifyError?: (sessionId: string, text: string) => void,
 *   timeoutMs?: number,
 * }} deps
 */
export function createOptimizerController(deps) {
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const requestOptimize = deps.requestOptimize ?? defaultRequestOptimize

  /** @type {Set<() => void>} */
  const listeners = new Set()
  /** @type {Map<string, boolean>} */
  const switches = new Map()
  /**
   * Per-Session active review state.
   * @type {Map<string, {
   *   gen: number,
   *   original: string,
   *   text: string,
   *   pending: boolean,
   *   failed: boolean,
   *   submitting: boolean,
   *   submission: any,
   *   abortLocal: AbortController,
   * }>}
   */
  const reviews = new Map()
  /** @type {Map<string, { enabled: boolean, review: { text: string, pending: boolean, failed: boolean, submitting: boolean } | undefined }>} */
  const snapshots = new Map()

  let generation = 0
  let disposed = false

  function emit(sessionId) {
    snapshots.delete(sessionId)
    for (const listener of listeners) listener()
  }

  /**
   * Ensure a Session's enabled switch is initialized once using its blank state.
   * @param {string} sessionId
   * @param {boolean} [blankHint]
   * @returns {boolean}
   */
  function ensureSwitch(sessionId, blankHint) {
    if (switches.has(sessionId)) return switches.get(sessionId) === true
    const blank = blankHint !== undefined ? blankHint : deps.isBlank(sessionId)
    const entry = deps.store.sessionSwitch(sessionId, blank)
    switches.set(sessionId, entry.enabled)
    return entry.enabled
  }

  /**
   * Read the stable React snapshot for one Session.
   * @param {string} sessionId
   * @param {boolean} [blankHint]
   */
  function getSessionSnapshot(sessionId, blankHint) {
    const cached = snapshots.get(sessionId)
    if (cached !== undefined) return cached
    const enabled = ensureSwitch(sessionId, blankHint)
    const active = reviews.get(sessionId)
    const value = Object.freeze({
      enabled,
      review: active === undefined
        ? undefined
        : Object.freeze({
          text: active.text,
          pending: active.pending,
          failed: active.failed,
          submitting: active.submitting,
        }),
    })
    snapshots.set(sessionId, value)
    return value
  }

  /** Subscribe to any Session state change. */
  function subscribe(listener) {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }

  /**
   * Toggle optimization on/off for one Session only.
   * Refuses while a review is active or after disposal.
   * @param {string} sessionId
   * @param {string} [saveErrorText]
   * @returns {boolean} true if saved and updated.
   */
  function toggleSession(sessionId, saveErrorText) {
    if (disposed || reviews.has(sessionId)) return false
    const current = ensureSwitch(sessionId)
    const next = !current
    try {
      const entry = deps.store.sessionSwitch(sessionId, deps.isBlank(sessionId))
      entry.save(next)
      switches.set(sessionId, next)
      emit(sessionId)
      return true
    } catch (error) {
      console.warn('Cannot save optimization switch', error)
      if (saveErrorText) deps.notifyError?.(sessionId, saveErrorText)
      return false
    }
  }

  /**
   * Intercept a serialized plain-message submission from `ui-conversation`.
   * Returns `false` to pass straight through to native submission untouched.
   * @param {any} submission - `InterceptedSubmission` from core.
   * @returns {boolean}
   */
  function intercept(submission) {
    if (disposed) return false
    const { sessionId, text } = submission
    if (deps.isSubagent(sessionId)) return false
    if (!ensureSwitch(sessionId)) return false
    if (!text.trim()) return false
    if (reviews.has(sessionId)) return true

    generation += 1
    const gen = generation
    const abortLocal = new AbortController()
    const record = {
      gen,
      original: text,
      text,
      pending: true,
      failed: false,
      submitting: false,
      submission,
      abortLocal,
    }
    reviews.set(sessionId, record)
    emit(sessionId)

    const onSessionAbort = () => {
      const current = reviews.get(sessionId)
      if (current?.gen !== gen) return
      abortLocal.abort(submission.signal.reason)
      reviews.delete(sessionId)
      emit(sessionId)
    }
    if (submission.signal.aborted) {
      onSessionAbort()
      return true
    }
    submission.signal.addEventListener('abort', onSessionAbort, { once: true })

    void runOptimization(sessionId, gen, record)
    return true
  }

  async function runOptimization(sessionId, gen, record) {
    const deadline = AbortSignal.timeout(timeoutMs)
    const signal = AbortSignal.any([record.submission.signal, record.abortLocal.signal, deadline])

    try {
      const config = deps.store.preferences()
      const selection = await deps.resolveSelection(sessionId, config)
      signal.throwIfAborted()

      const serialized = await record.submission.serializeAttachments()
      signal.throwIfAborted()
      const images = serialized.filter(part => part && part.type === 'image')

      const payload = {
        ...selection,
        sessionId,
        instruction: config.instruction,
        text: record.original,
        images,
        ...(config.history ? { originals: deps.store.originals(sessionId) } : {}),
        ...(config.vocabulary ? { vocabulary: config.words } : {}),
      }

      const timeoutRace = new Promise((_, reject) => {
        if (signal.aborted) {
          reject(signal.reason ?? new Error('aborted'))
          return
        }
        signal.addEventListener('abort', () => {
          reject(signal.reason ?? new Error('aborted'))
        }, { once: true })
      })

      const proposed = await Promise.race([requestOptimize(payload, signal), timeoutRace])
      const live = reviews.get(sessionId)
      if (disposed || live?.gen !== gen || live.abortLocal.signal.aborted || record.submission.signal.aborted) {
        return
      }
      live.text = proposed
      live.pending = false
      live.failed = false
      emit(sessionId)
    } catch (error) {
      const live = reviews.get(sessionId)
      if (disposed || live?.gen !== gen || live.abortLocal.signal.aborted || record.submission.signal.aborted) {
        return
      }
      console.warn('Prompt optimization failed', error)
      live.text = live.original
      live.pending = false
      live.failed = true
      emit(sessionId)
    }
  }

  /**
   * Edit the proposed text in the staging box without altering `original`.
   * @param {string} sessionId
   * @param {string} text
   */
  function editReview(sessionId, text) {
    if (disposed) return
    const live = reviews.get(sessionId)
    if (!live || live.pending || live.submitting) return
    live.text = text
    emit(sessionId)
  }

  /**
   * Restore the original prompt text into the staging box without sending.
   * @param {string} sessionId
   */
  function undoReview(sessionId) {
    if (disposed) return
    const live = reviews.get(sessionId)
    if (!live || live.pending || live.submitting) return
    live.text = live.original
    emit(sessionId)
  }

  /**
   * Cancel the active optimization/review and unlock the composer without sending.
   * Original draft and attachments remain intact in the composer.
   * @param {string} sessionId
   */
  function cancelReview(sessionId) {
    const live = reviews.get(sessionId)
    if (!live || live.submitting) return
    live.abortLocal.abort(new Error('cancelled by user'))
    reviews.delete(sessionId)
    emit(sessionId)
    live.submission.cancel()
  }

  /**
   * Submit the reviewed text ONCE with held attachments in `'queue'` mode
   * (starts immediately when idle, enters existing queue when running).
   * Records accepted `{ id: requestId, text: original }` only after Host acceptance.
   * @param {string} sessionId
   * @returns {Promise<{ kind: 'success' | 'error', requestId?: string }>}
   */
  async function confirmReview(sessionId) {
    const live = reviews.get(sessionId)
    if (disposed || !live || live.pending || live.submitting || !live.text.trim()) {
      return { kind: 'error' }
    }
    const { original, text: finalText, submission } = live
    live.submitting = true
    reviews.delete(sessionId)
    emit(sessionId)

    const outcome = await submission.commit(finalText, 'queue')
    if (outcome.kind === 'success' && typeof outcome.requestId === 'string') {
      try {
        deps.store.remember(sessionId, outcome.requestId, original)
      } catch (error) {
        console.warn('Cannot save accepted original input', error)
      }
    }
    return outcome
  }

  /**
   * Dispose the controller on plugin disable/unload: cancel all active reviews
   * so no Session remains stuck in an intercepted state.
   */
  function dispose() {
    if (disposed) return
    disposed = true
    for (const [sessionId, live] of reviews.entries()) {
      live.abortLocal.abort(new Error('plugin disposed'))
      reviews.delete(sessionId)
      snapshots.delete(sessionId)
      try {
        live.submission.cancel()
      } catch (_error) {
        // Best-effort unlock during teardown.
      }
    }
    listeners.clear()
  }

  return {
    subscribe,
    getSessionSnapshot,
    toggleSession,
    intercept,
    editReview,
    undoReview,
    cancelReview,
    confirmReview,
    dispose,
  }
}

/**
 * Default browser transport posting to the plugin's loopback Host route.
 * @param {any} payload
 * @param {AbortSignal} signal
 * @returns {Promise<string>}
 */
async function defaultRequestOptimize(payload, signal) {
  const response = await fetch(OPTIMIZE_ROUTE, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(payload),
    signal,
  })
  const body = await response.json().catch(() => null)
  if (!response.ok) {
    const message = body !== null && typeof body === 'object' && typeof body.error === 'string'
      ? body.error
      : `HTTP ${String(response.status)}`
    throw new Error(message)
  }
  if (body === null || typeof body !== 'object' || typeof body.text !== 'string' || !body.text.trim()) {
    throw new Error('The model returned no complete draft.')
  }
  return body.text
}

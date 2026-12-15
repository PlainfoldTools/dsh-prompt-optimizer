/**
 * No-host-change submit interception for DeepSeek Harness 0.3.0-rc.2.
 *
 * The client has no public pre-submit hook, but the composer's plain-message
 * path funnels through `ConversationController.sendSession()` before the
 * optimistic echo and before `session.prompt()`. This adapter wraps that method
 * on the raw service instance, holds the call while the optimizer controller
 * owns the submission, and forwards the final text exactly once on commit.
 * Removing the plugin restores the original method and native behavior.
 * @module dsh-prompt-optimizer/submission-adapter
 */

import { PLUGIN_ID } from './contract.mjs'

/** Cordis traceable proxies expose their raw target under this symbol. */
const ORIGINAL = Symbol.for('cordis.original')

/**
 * Resolve the concrete service behind a Cordis traceable proxy.
 * @param {unknown} service - service view obtained from the Cordis context.
 * @returns {any} raw service instance when available.
 */
function rawService(service) {
  if (service === null || typeof service !== 'object') return service
  return service[ORIGINAL] ?? service
}

/**
 * Install the `sendSession` wrapper on the shared ConversationController.
 *
 * The wrapper builds the submission object expected by the optimizer
 * controller. A `false` from `intercept` delegates to the original method
 * unchanged; `true` keeps the composer's submit pending until `commit` or
 * `cancel` settles it.
 * @param {{
 *   ctx: any,
 *   intercept: (submission: any) => boolean,
 * }} options - client plugin context and controller interceptor.
 * @returns {{ supported: boolean, dispose: () => void }} installation handle.
 */
export function installSubmitAdapter({ ctx, intercept }) {
  const tracked = typeof ctx?.get === 'function' ? ctx.get('conversation') : ctx?.conversation
  const raw = rawService(tracked)
  const original = raw?.sendSession
  if (typeof original !== 'function') {
    console.warn(`${PLUGIN_ID}: ConversationController.sendSession is unavailable; submit interception is inactive.`)
    return { supported: false, dispose: () => {} }
  }

  /** @type {Map<string, (outcome: { kind: 'success' | 'error' }) => void>} */
  const holds = new Map()
  let disposed = false

  /**
   * Serialize draft attachments for the optimizer without consuming them.
   * @param {readonly string[]} attachmentIds - draft-local attachment ids.
   * @returns {Promise<any[]>} wire attachment parts.
   */
  const serializeAttachments = async (attachmentIds) => {
    if (typeof raw.serializeDraftAttachments === 'function') {
      const result = await raw.serializeDraftAttachments(attachmentIds)
      return Array.isArray(result?.attachments) ? result.attachments : []
    }
    const attachments = typeof raw.resolveDraftAttachments === 'function'
      ? raw.resolveDraftAttachments(attachmentIds)
      : []
    return Promise.all(attachments
      .filter(attachment => attachment?.kind === 'image')
      .map(async attachment => ({ type: 'image', ...await raw.encodeImage(attachment.file) })))
  }

  /**
   * Forward one accepted prompt while capturing the Host admission requestId
   * that `sendSession` mints internally, so the controller can key accepted
   * originals by the same rpcId as the Session's user message.
   * @param {any} caller - receiver of the original sendSession call.
   * @param {any} session - target SessionFace.
   * @param {string} finalText - reviewed prompt text.
   * @param {readonly string[]} attachmentIds - held draft attachment ids.
   * @param {string | undefined} commitMode - requested delivery mode.
   * @param {AbortSignal} signal - composer attempt signal.
   * @param {(() => void) | undefined} accept - Host acceptance callback.
   * @param {string} originalMode - mode captured at intercept time.
   * @returns {Promise<{ kind: 'success' | 'error' } & { requestId?: string }>}
   */
  const forwardCommit = async (caller, session, finalText, attachmentIds, commitMode, signal, accept, originalMode) => {
    let capturedRequestId
    let patched = false
    let originalBegin
    let hadOwn = false
    if (typeof session?.beginSubmission === 'function') {
      try {
        hadOwn = Object.prototype.hasOwnProperty.call(session, 'beginSubmission')
        originalBegin = session.beginSubmission
        session.beginSubmission = function (input) {
          const handle = originalBegin.call(this, input)
          if (typeof handle?.requestId === 'string') capturedRequestId = handle.requestId
          return handle
        }
        patched = true
      } catch (_error) {
        patched = false
      }
    }
    try {
      const outcome = await original.call(
        caller,
        session,
        finalText,
        attachmentIds,
        commitMode ?? originalMode,
        signal,
        accept,
      )
      return capturedRequestId && outcome?.kind === 'success'
        ? { ...outcome, requestId: capturedRequestId }
        : outcome
    } finally {
      if (patched) {
        try {
          if (hadOwn) session.beginSubmission = originalBegin
          else Reflect.deleteProperty(session, 'beginSubmission')
        } catch (_error) {
          // Restoring the original method is best-effort when the Session freezes during admission.
        }
      }
    }
  }

  const wrapped = function (session, text, attachmentIds, mode, signal, accept) {
    if (disposed) return original.apply(this, arguments)
    const sessionId = session?.sessionId
    if (typeof sessionId !== 'string' || sessionId === '' || holds.has(sessionId)) {
      return original.apply(this, arguments)
    }
    if (signal?.aborted === true) return original.apply(this, arguments)

    const caller = this
    const fallbackAbort = new AbortController()
    const effectiveSignal = signal && typeof signal.addEventListener === 'function' ? signal : fallbackAbort.signal
    let settle = null

    const submission = {
      sessionId,
      text,
      signal: effectiveSignal,
      serializeAttachments: () => serializeAttachments(attachmentIds),
      commit: async (finalText, commitMode) => {
        if (settle === null) return { kind: 'error' }
        const finish = settle
        try {
          const outcome = await forwardCommit(
            caller,
            session,
            finalText,
            attachmentIds,
            commitMode,
            effectiveSignal,
            accept,
            mode,
          )
          finish(outcome)
          return outcome
        } catch (error) {
          console.warn(`${PLUGIN_ID}: final submission failed`, error)
          finish({ kind: 'error' })
          return { kind: 'error' }
        }
      },
      cancel: () => { settle?.({ kind: 'error' }) },
    }

    let taken
    try {
      taken = intercept(submission)
    } catch (error) {
      console.warn(`${PLUGIN_ID}: submit interceptor failed; sending natively`, error)
      return original.apply(this, arguments)
    }
    if (!taken) return original.apply(this, arguments)

    return new Promise((resolve) => {
      let settled = false
      const onAbort = () => { finish({ kind: 'error' }) }
      const finish = (outcome) => {
        if (settled) return
        settled = true
        settle = null
        holds.delete(sessionId)
        effectiveSignal.removeEventListener?.('abort', onAbort)
        resolve(outcome)
      }
      settle = finish
      holds.set(sessionId, finish)
      effectiveSignal.addEventListener('abort', onAbort, { once: true })
      if (effectiveSignal.aborted) finish({ kind: 'error' })
    })
  }

  raw.sendSession = wrapped

  return {
    supported: true,
    dispose() {
      if (disposed) return
      disposed = true
      for (const finish of [...holds.values()]) finish({ kind: 'error' })
      holds.clear()
      if (raw.sendSession === wrapped) raw.sendSession = original
    },
  }
}

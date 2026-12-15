import assert from 'node:assert/strict'
import test from 'node:test'
import { installSubmitAdapter } from '../src/submission-adapter.mjs'

const ORIGINAL = Symbol.for('cordis.original')

function createHost() {
  const calls = []
  const raw = {
    sendSession: async function (session, text, attachmentIds, mode, signal, accept) {
      calls.push({ receiver: this, session, text, attachmentIds, mode, signal, accept })
      return { kind: 'success' }
    },
    serializeDraftAttachments: async (ids) => ({
      attachments: ids.map(id => ({ type: 'image', mediaType: 'image/png', data: `data-${id}` })),
    }),
  }
  const tracked = { [ORIGINAL]: raw }
  const ctx = { get: name => (name === 'conversation' ? tracked : undefined) }
  return { raw, tracked, ctx, calls }
}

const session = { sessionId: 's1' }

test('unsupported when sendSession cannot be found', () => {
  const adapter = installSubmitAdapter({ ctx: { get: () => undefined }, intercept: () => false })
  assert.equal(adapter.supported, false)
  adapter.dispose()
})

test('resolves the raw service behind the Cordis traceable proxy', async () => {
  const host = createHost()
  let seen = false
  const adapter = installSubmitAdapter({
    ctx: host.ctx,
    intercept: () => { seen = true; return false },
  })
  assert.equal(adapter.supported, true)
  assert.notEqual(host.raw.sendSession, Object.getPrototypeOf(host.raw))
  const outcome = await host.raw.sendSession(session, 'hi', [], 'queue', new AbortController().signal, () => {})
  assert.deepEqual(outcome, { kind: 'success' })
  assert.equal(seen, true)
  assert.equal(host.calls.length, 1)
  assert.equal(host.calls[0].receiver, host.raw)
  adapter.dispose()
})

test('passes through untouched when intercept returns false', async () => {
  const host = createHost()
  const original = host.raw.sendSession
  const adapter = installSubmitAdapter({ ctx: host.ctx, intercept: () => false })
  assert.notEqual(host.raw.sendSession, original)
  const signal = new AbortController().signal
  const accept = () => {}
  const outcome = await host.raw.sendSession(session, 'text', ['a1'], 'steer', signal, accept)
  assert.deepEqual(outcome, { kind: 'success' })
  assert.equal(host.calls.length, 1)
  assert.deepEqual(
    [host.calls[0].text, host.calls[0].attachmentIds, host.calls[0].mode, host.calls[0].signal, host.calls[0].accept],
    ['text', ['a1'], 'steer', signal, accept],
  )
  adapter.dispose()
})

test('holds the submission and commits the edited text once', async () => {
  const host = createHost()
  let submission
  const adapter = installSubmitAdapter({
    ctx: host.ctx,
    intercept: (value) => { submission = value; return true },
  })
  const controller = new AbortController()
  const pending = host.raw.sendSession(session, 'original', ['a1', 'a2'], 'steer', controller.signal, () => {})
  assert.equal(submission.sessionId, 's1')
  assert.equal(submission.text, 'original')
  assert.equal(submission.signal, controller.signal)
  assert.equal(host.calls.length, 0)

  const parts = await submission.serializeAttachments()
  assert.deepEqual(parts.map(part => part.data), ['data-a1', 'data-a2'])

  const first = submission.commit('optimized', 'queue')
  const outcome = await first
  assert.deepEqual(outcome, { kind: 'success' })
  assert.deepEqual(await pending, { kind: 'success' })
  assert.equal(host.calls.length, 1)
  assert.equal(host.calls[0].text, 'optimized')
  assert.equal(host.calls[0].mode, 'queue')
  assert.deepEqual(host.calls[0].attachmentIds, ['a1', 'a2'])

  assert.deepEqual(await submission.commit('again', 'queue'), { kind: 'error' })
  assert.equal(host.calls.length, 1)
  adapter.dispose()
})

test('cancel releases the held submission without sending', async () => {
  const host = createHost()
  let submission
  const adapter = installSubmitAdapter({
    ctx: host.ctx,
    intercept: (value) => { submission = value; return true },
  })
  const pending = host.raw.sendSession(session, 'original', [], 'queue', new AbortController().signal, () => {})
  submission.cancel()
  assert.deepEqual(await pending, { kind: 'error' })
  assert.equal(host.calls.length, 0)
  adapter.dispose()
})

test('aborting the composer signal releases the hold', async () => {
  const host = createHost()
  const adapter = installSubmitAdapter({ ctx: host.ctx, intercept: () => true })
  const controller = new AbortController()
  const pending = host.raw.sendSession(session, 'original', [], 'queue', controller.signal, () => {})
  controller.abort()
  assert.deepEqual(await pending, { kind: 'error' })
  assert.equal(host.calls.length, 0)
  adapter.dispose()
})

test('a failed commit releases the hold and returns an error outcome', async () => {
  const host = createHost()
  host.raw.sendSession = async () => { throw new Error('boom') }
  let submission
  const adapter = installSubmitAdapter({
    ctx: host.ctx,
    intercept: (value) => { submission = value; return true },
  })
  const pending = host.raw.sendSession(session, 'original', [], 'queue', new AbortController().signal, () => {})
  assert.deepEqual(await submission.commit('optimized', 'queue'), { kind: 'error' })
  assert.deepEqual(await pending, { kind: 'error' })
  adapter.dispose()
})

test('captures the Host admission requestId around commit', async () => {
  const host = createHost()
  const sessionWithAdmission = {
    sessionId: 's2',
    beginSubmission() { return { requestId: 'r-123', abandon() {} } },
  }
  host.raw.sendSession = async function (session) {
    session.beginSubmission({})
    return { kind: 'success' }
  }
  const originalBegin = sessionWithAdmission.beginSubmission
  let submission
  const adapter = installSubmitAdapter({
    ctx: host.ctx,
    intercept: (value) => { submission = value; return true },
  })
  const pending = host.raw.sendSession(sessionWithAdmission, 'orig', [], 'queue', new AbortController().signal, () => {})
  const outcome = await submission.commit('final', 'queue')
  assert.deepEqual(outcome, { kind: 'success', requestId: 'r-123' })
  assert.deepEqual(await pending, { kind: 'success', requestId: 'r-123' })
  assert.equal(sessionWithAdmission.beginSubmission, originalBegin)
  adapter.dispose()
})

test('dispose restores the original method and cancels pending holds', async () => {
  const host = createHost()
  const before = host.raw.sendSession
  const adapter = installSubmitAdapter({ ctx: host.ctx, intercept: () => true })
  const pending = host.raw.sendSession(session, 'original', [], 'queue', new AbortController().signal, () => {})
  adapter.dispose()
  assert.deepEqual(await pending, { kind: 'error' })
  assert.equal(host.raw.sendSession, before)
  assert.equal(host.calls.length, 0)
})

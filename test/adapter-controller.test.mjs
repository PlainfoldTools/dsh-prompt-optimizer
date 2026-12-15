import assert from 'node:assert/strict'
import test from 'node:test'
import { createOptimizerController } from '../src/controller.mjs'
import { createPreferenceStore } from '../src/preferences.mjs'
import { installSubmitAdapter } from '../src/submission-adapter.mjs'

const ORIGINAL = Symbol.for('cordis.original')

function createStorage() {
  const data = new Map()
  return {
    getItem(key) { return data.has(key) ? data.get(key) : null },
    setItem(key, value) { data.set(key, String(value)) },
  }
}

function createHarness() {
  const store = createPreferenceStore(createStorage())
  const optimized = []
  const controller = createOptimizerController({
    store,
    isSubagent: () => false,
    isBlank: () => true,
    resolveSelection: async () => ({ provider: 'p', model: 'm' }),
    requestOptimize: async (payload) => {
      optimized.push(payload)
      return `优化:${payload.text}`
    },
    notifyError: () => {},
  })
  const calls = []
  const raw = {
    sendSession: async function (session, text, attachmentIds, mode, signal, accept) {
      calls.push({ text, attachmentIds, mode, signal, accept })
      session.beginSubmission({})
      return { kind: 'success' }
    },
    serializeDraftAttachments: async (ids) => ({
      attachments: ids.map(id => ({ type: 'image', mediaType: 'image/png', data: `data-${id}` })),
    }),
  }
  const ctx = { get: name => (name === 'conversation' ? { [ORIGINAL]: raw } : undefined) }
  const adapter = installSubmitAdapter({ ctx, intercept: submission => controller.intercept(submission) })
  const session = {
    sessionId: 's1',
    beginSubmission() { return { requestId: 'r-1', abandon() {} } },
  }
  return { store, optimized, controller, calls, raw, adapter, session }
}

async function waitFor(predicate, message) {
  for (let i = 0; i < 50; i += 1) {
    if (predicate()) return
    await new Promise(resolve => setTimeout(resolve, 0))
  }
  assert.fail(message)
}

test('enabled session stages, edits, and commits once with queue mode and admitted requestId', async () => {
  const h = createHarness()
  assert.equal(h.controller.toggleSession('s1'), true)
  const signal = new AbortController().signal
  const accept = () => {}
  const pending = h.raw.sendSession(h.session, '原文', ['a1'], 'steer', signal, accept)
  await waitFor(() => h.controller.getSessionSnapshot('s1').review?.pending === false, 'optimization did not settle')

  const snapshot = h.controller.getSessionSnapshot('s1')
  assert.equal(snapshot.enabled, true)
  assert.equal(snapshot.review?.text, '优化:原文')
  assert.equal(h.optimized.length, 1)
  assert.equal(h.optimized[0].text, '原文')
  assert.deepEqual(h.optimized[0].images, [{ type: 'image', mediaType: 'image/png', data: 'data-a1' }])
  assert.equal(h.calls.length, 0)

  h.controller.editReview('s1', '编辑后')
  const outcome = await h.controller.confirmReview('s1')
  assert.deepEqual(outcome, { kind: 'success', requestId: 'r-1' })
  assert.deepEqual(await pending, { kind: 'success', requestId: 'r-1' })
  assert.equal(h.calls.length, 1)
  assert.equal(h.calls[0].text, '编辑后')
  assert.equal(h.calls[0].mode, 'queue')
  assert.deepEqual(h.calls[0].attachmentIds, ['a1'])
  assert.equal(h.calls[0].signal, signal)
  assert.equal(h.calls[0].accept, accept)
  assert.deepEqual(h.store.originals('s1'), [{ id: 'r-1', text: '原文' }])

  h.controller.dispose()
  h.adapter.dispose()
  assert.equal(h.controller.getSessionSnapshot('s1').review, undefined)
})

test('disabled session passes through untouched without optimizing', async () => {
  const h = createHarness()
  const outcome = await h.raw.sendSession(h.session, '原文', [], 'queue', new AbortController().signal, () => {})
  assert.deepEqual(outcome, { kind: 'success' })
  assert.equal(h.calls.length, 1)
  assert.equal(h.calls[0].text, '原文')
  assert.equal(h.optimized.length, 0)
  h.controller.dispose()
  h.adapter.dispose()
})

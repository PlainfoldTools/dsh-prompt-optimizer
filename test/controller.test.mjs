import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { DEFAULT_INSTRUCTION } from '../src/contract.mjs'
import { createOptimizerController } from '../src/controller.mjs'
import { createPreferenceStore } from '../src/preferences.mjs'

function createMemoryStorage() {
  const map = new Map()
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)) },
    removeItem: key => { map.delete(key) },
    clear: () => { map.clear() },
  }
}

function makeSubmission({
  sessionId,
  text,
  attachmentIds = [],
  images = [],
  mode = 'steer',
  commitOutcome = { kind: 'success', requestId: 'rpc-1' },
}) {
  const abortController = new AbortController()
  const commits = []
  let cancelled = 0
  return {
    submission: {
      sessionId,
      text,
      attachmentIds,
      mode,
      signal: abortController.signal,
      serializeAttachments: async () => images,
      commit: async (finalText, commitMode) => {
        commits.push({ finalText, commitMode })
        return commitOutcome
      },
      cancel: () => { cancelled += 1 },
    },
    abort: reason => abortController.abort(reason),
    commits,
    get cancelled() { return cancelled },
  }
}

describe('preferences and client optimizer controller', () => {
  it('persists preferences, default instruction, and initializes only newly created blank sessions', () => {
    const store = createPreferenceStore(createMemoryStorage())
    const initial = store.preferences()
    assert.equal(initial.instruction, DEFAULT_INSTRUCTION)
    assert.equal(initial.follow, true)
    assert.equal(initial.enabled, false)

    // Existing blank session initialized before enabling default stays false
    assert.equal(store.sessionSwitch('existing-blank', true).enabled, false)

    store.savePreferences({
      ...initial,
      enabled: true,
      follow: false,
      vocabulary: true,
      history: true,
      words: ['接触热阻'],
      selection: { provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'low' },
    })

    assert.equal(store.sessionSwitch('existing-blank', true).enabled, false)
    assert.equal(store.sessionSwitch('new-blank', true).enabled, true)
    assert.equal(store.sessionSwitch('old-nonblank', false).enabled, false)
    assert.deepEqual(store.preferences().selection, {
      provider: 'deepseek',
      model: 'deepseek-chat',
      reasoningEffort: 'low',
    })
  })

  it('passes through untouched when disabled, image-only, or subagent', () => {
    const store = createPreferenceStore(createMemoryStorage())
    const requests = []
    const controller = createOptimizerController({
      store,
      isSubagent: id => id === 'sub-1',
      isBlank: () => true,
      resolveSelection: async () => ({ provider: 'p', model: 'm' }),
      requestOptimize: async (payload) => { requests.push(payload); return 'fixed' },
    })

    // Switch OFF -> passthrough
    const offSub = makeSubmission({ sessionId: 's1', text: 'hello' })
    assert.equal(controller.intercept(offSub.submission), false)

    // Switch ON -> image-only passthrough
    assert.equal(controller.toggleSession('s1'), true)
    const imgOnly = makeSubmission({ sessionId: 's1', text: '   ', attachmentIds: ['att-1'] })
    assert.equal(controller.intercept(imgOnly.submission), false)

    // Subagent -> passthrough even if default enabled
    store.savePreferences({ ...store.preferences(), enabled: true })
    const sub = makeSubmission({ sessionId: 'sub-1', text: 'hello' })
    assert.equal(controller.intercept(sub.submission), false)
    assert.equal(requests.length, 0)
  })

  it('stages proposal, supports edit/undo without sending, commits once in queue mode, and records accepted original', async () => {
    const store = createPreferenceStore(createMemoryStorage())
    store.savePreferences({
      ...store.preferences(),
      enabled: true,
      vocabulary: true,
      history: true,
      words: ['接触热阻'],
    })
    store.remember('s1', 'prev-rpc', '旧原稿')
    store.remember('s2', 'other-rpc', '其他会话不可泄漏')

    let resolveModel
    const seenPayloads = []
    const controller = createOptimizerController({
      store,
      isSubagent: () => false,
      isBlank: () => true,
      resolveSelection: async () => ({ provider: 'p1', model: 'm1', reasoningEffort: 'medium' }),
      requestOptimize: (payload) => {
        seenPayloads.push(payload)
        return new Promise((resolve) => { resolveModel = resolve })
      },
    })

    const sub = makeSubmission({
      sessionId: 's1',
      text: '解除热阻',
      attachmentIds: ['img-1'],
      images: [{ type: 'image', mediaType: 'image/png', data: 'AQ==' }],
      mode: 'steer',
      commitOutcome: { kind: 'success', requestId: 'rpc-accepted' },
    })

    assert.equal(controller.intercept(sub.submission), true)
    assert.equal(controller.getSessionSnapshot('s1').review?.pending, true)
    assert.equal(sub.commits.length, 0)

    await new Promise(resolve => setTimeout(resolve, 10))
    assert.equal(seenPayloads.length, 1)
    assert.deepEqual(seenPayloads[0].vocabulary, ['接触热阻'])
    assert.deepEqual(seenPayloads[0].originals, [{ id: 'prev-rpc', text: '旧原稿' }])
    assert.equal(seenPayloads[0].images.length, 1)

    resolveModel('接触热阻')
    await new Promise(resolve => setTimeout(resolve, 10))
    assert.deepEqual(controller.getSessionSnapshot('s1').review, {
      text: '接触热阻',
      pending: false,
      failed: false,
      submitting: false,
    })

    controller.editReview('s1', '接触热阻分析')
    assert.equal(controller.getSessionSnapshot('s1').review?.text, '接触热阻分析')

    // Undo restores original without sending
    controller.undoReview('s1')
    assert.equal(controller.getSessionSnapshot('s1').review?.text, '解除热阻')
    assert.equal(sub.commits.length, 0)

    controller.editReview('s1', '最终确认版本')
    const [r1, r2] = await Promise.all([
      controller.confirmReview('s1'),
      controller.confirmReview('s1'),
    ])
    assert.equal(r1.kind, 'success')
    assert.equal(r2.kind, 'error')
    assert.deepEqual(sub.commits, [{ finalText: '最终确认版本', commitMode: 'queue' }])
    assert.equal(controller.getSessionSnapshot('s1').review, undefined)
    assert.deepEqual(store.originals('s1'), [
      { id: 'prev-rpc', text: '旧原稿' },
      { id: 'rpc-accepted', text: '解除热阻' },
    ])
  })

  it('preserves original without auto-sending on timeout/failure and isolates late results & other sessions', async () => {
    const store = createPreferenceStore(createMemoryStorage())
    store.savePreferences({ ...store.preferences(), enabled: true })

    let resolveLate
    const controller = createOptimizerController({
      store,
      isSubagent: () => false,
      isBlank: () => true,
      resolveSelection: async () => ({ provider: 'p1', model: 'm1' }),
      requestOptimize: () => new Promise((resolve) => { resolveLate = resolve }),
      timeoutMs: 30,
    })

    const sub1 = makeSubmission({ sessionId: 's1', text: 'session one draft' })
    assert.equal(controller.intercept(sub1.submission), true)
    assert.equal(controller.getSessionSnapshot('s2').review, undefined)

    await new Promise(resolve => setTimeout(resolve, 70))
    assert.deepEqual(controller.getSessionSnapshot('s1').review, {
      text: 'session one draft',
      pending: false,
      failed: true,
      submitting: false,
    })
    assert.equal(sub1.commits.length, 0)

    // Late resolution after timeout must not overwrite original or leak into s2
    resolveLate('stale late result')
    await new Promise(resolve => setTimeout(resolve, 10))
    assert.equal(controller.getSessionSnapshot('s1').review?.text, 'session one draft')
    assert.equal(controller.getSessionSnapshot('s2').review, undefined)
    assert.equal(sub1.commits.length, 0)

    // Cancelling unlocks composer without recording history
    controller.cancelReview('s1')
    assert.equal(sub1.cancelled, 1)
    assert.equal(controller.getSessionSnapshot('s1').review, undefined)
    assert.deepEqual(store.originals('s1'), [])
  })

  it('cleans up active reviews cleanly when plugin is disposed', () => {
    const store = createPreferenceStore(createMemoryStorage())
    store.savePreferences({ ...store.preferences(), enabled: true })
    const controller = createOptimizerController({
      store,
      isSubagent: () => false,
      isBlank: () => true,
      resolveSelection: async () => ({ provider: 'p1', model: 'm1' }),
      requestOptimize: () => new Promise(() => {}),
    })

    const sub = makeSubmission({ sessionId: 's1', text: 'pending draft' })
    assert.equal(controller.intercept(sub.submission), true)
    controller.dispose()
    assert.equal(sub.cancelled, 1)
    assert.equal(controller.intercept(makeSubmission({ sessionId: 's2', text: 'after dispose' }).submission), false)
  })
})

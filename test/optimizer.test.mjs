import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  collectStreamText,
  createPromptOptimizer,
  OptimizeModelError,
  OptimizeRequestError,
  validateOptimizeRequest,
} from '../src/optimizer.mjs'

const IMAGE_REF = { type: 'image', attachment: { id: 'picture' } }

const BASE_REQUEST = {
  sessionId: 'session-1',
  provider: 'test',
  model: 'editor',
  reasoningEffort: 'high',
  instruction: 'edit',
  text: 'current',
  vocabulary: ['接触热阻'],
  originals: [{ id: 'accepted', text: 'original' }],
  images: [{ type: 'image', mediaType: 'image/png', data: 'AQ==' }],
}

function createFixture({ vision, contextWindow = 8192, streamChunks } = {}) {
  const streamCalls = []
  const prepareCalls = []
  const observeCalls = []
  const admitCalls = []
  let disposed = false

  const stream = (options) => {
    streamCalls.push(options)
    const chunks = streamChunks ?? [
      { type: 'block-end', index: 0, block: { type: 'text', text: 'edited' } },
      { type: 'finish', reason: { kind: 'stop' } },
    ]
    return (async function * () {
      for (const chunk of chunks) yield chunk
    })()
  }

  const llm = {
    prepareCall: async (config, signal) => {
      prepareCalls.push({ config, signal })
      return {
        config,
        stream,
        inputModalities: vision ? ['text', 'image'] : ['text'],
        context: { contextWindow },
      }
    },
  }

  const userEvent = (rpcId, text) => ({
    type: 'user/message',
    surfaceOp: 'append',
    data: { source: { kind: 'user', rpcId }, content: [{ type: 'text', text }, IMAGE_REF] },
  })

  const sessionQuery = {
    observeSession: async (sessionId, options) => {
      observeCalls.push({ sessionId, options })
      return {
        inheritedEventCount: 1,
        events: [
          userEvent('parent', 'inherited-must-not-appear'),
          userEvent('before', 'earlier'),
          { type: 'assistant/message', surfaceOp: 'append', data: { content: [{ type: 'text', text: 'assistant reply' }] } },
          { type: 'tool/result', surfaceOp: 'append', data: { content: [{ type: 'text', text: 'tool log' }] } },
          { type: 'user/message', surfaceOp: { op: 'replace' }, data: { source: { kind: 'user', rpcId: 'replaced' }, content: [{ type: 'text', text: 'shadowed' }] } },
          userEvent('accepted', 'final'),
        ],
        [Symbol.dispose]: () => { disposed = true },
      }
    },
  }

  const attachments = {
    admitPromptContent: async (blocks) => {
      admitCalls.push(blocks)
      return [IMAGE_REF]
    },
  }

  return {
    optimizer: createPromptOptimizer({ llm, sessionQuery, attachments }),
    streamCalls,
    prepareCalls,
    observeCalls,
    admitCalls,
    wasDisposed: () => disposed,
  }
}

describe('Host prompt optimizer', () => {
  for (const vision of [true, false]) {
    it(`filters images for vision=${vision} and joins originals strictly to same-session accepted turns`, async () => {
      const f = createFixture({ vision })
      const signal = new AbortController().signal
      const result = await f.optimizer.optimize(validateOptimizeRequest(BASE_REQUEST), signal)

      assert.equal(result, 'edited')
      assert.equal(f.wasDisposed(), true)
      assert.equal(f.prepareCalls.length, 1)
      assert.deepEqual(f.prepareCalls[0].config, {
        provider: 'test',
        model: 'editor',
        reasoningEffort: 'high',
      })

      const options = f.streamCalls[0]
      assert.equal(options.tools, undefined)
      assert.equal(options.purpose, 'prompt-optimization')
      assert.deepEqual(
        options.messages.map(m => m.content[0]),
        [
          { type: 'text', text: JSON.stringify({ referenceHistory: { sent: 'earlier' } }) },
          { type: 'text', text: JSON.stringify({ referenceHistory: { original: 'original', sent: 'final' } }) },
          { type: 'text', text: JSON.stringify({ referenceVocabulary: ['接触热阻'], currentInput: 'current' }) },
        ],
      )
      assert.equal(options.messages.every(m => m.content.length === (vision ? 2 : 1)), true)
      assert.equal(f.admitCalls.length, vision ? 1 : 0)
      assert.equal(BASE_REQUEST.images.length, 1)
    })
  }

  it('drops the oldest full message when contextWindow is limited', async () => {
    const f = createFixture({ vision: false, contextWindow: 365 })
    await f.optimizer.optimize(validateOptimizeRequest(BASE_REQUEST), new AbortController().signal)
    const serialized = JSON.stringify(f.streamCalls[0].messages)
    assert.equal(f.streamCalls[0].messages.length, 2)
    assert.match(serialized, /final/)
    assert.doesNotMatch(serialized, /earlier/)
  })

  it('does not read session history when originals is omitted', async () => {
    const f = createFixture({ vision: false })
    const { originals: _omitted, ...withoutHistory } = BASE_REQUEST
    await f.optimizer.optimize(validateOptimizeRequest(withoutHistory), new AbortController().signal)
    assert.equal(f.observeCalls.length, 0)
  })

  it('assembles text-delta streams and rejects incomplete or empty model output', async () => {
    const delta = await collectStreamText((async function * () {
      yield { type: 'block-start', index: 0, blockType: 'reasoning' }
      yield { type: 'reasoning-delta', index: 0, text: 'thinking...' }
      yield { type: 'text-delta', index: 1, text: 'hello ' }
      yield { type: 'text-delta', index: 1, text: 'world' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    })())
    assert.deepEqual(delta, { text: 'hello world', finishKind: 'stop' })

    const truncated = createFixture({
      vision: false,
      streamChunks: [
        { type: 'text-delta', index: 0, text: 'partial' },
        { type: 'finish', reason: { kind: 'max-tokens' } },
      ],
    })
    await assert.rejects(
      () => truncated.optimizer.optimize(validateOptimizeRequest(BASE_REQUEST), new AbortController().signal),
      OptimizeModelError,
    )
  })

  it('rejects malformed requests with OptimizeRequestError', () => {
    assert.throws(() => validateOptimizeRequest(null), OptimizeRequestError)
    assert.throws(() => validateOptimizeRequest({ ...BASE_REQUEST, sessionId: '' }), OptimizeRequestError)
    assert.throws(() => validateOptimizeRequest({
      ...BASE_REQUEST,
      images: [{ type: 'image', mediaType: 'image/svg+xml', data: 'AQ==' }],
    }), OptimizeRequestError)
  })
})

import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { describe, it } from 'node:test'
import { isTrustedLocalRequest } from '../src/guard.mjs'
import { OptimizeModelError } from '../src/optimizer.mjs'
import { createRoutes } from '../src/routes.mjs'

function makeReq({ method = 'POST', headers = { host: '127.0.0.1:3080' }, body = '' }) {
  const emitter = new EventEmitter()
  emitter.method = method
  emitter.headers = headers
  emitter[Symbol.asyncIterator] = async function * () {
    if (body) yield Buffer.from(body, 'utf8')
  }
  return emitter
}

function makeRes() {
  const emitter = new EventEmitter()
  emitter.writableEnded = false
  emitter.status = 0
  emitter.headers = {}
  emitter.body = ''
  emitter.writeHead = (status, headers) => {
    emitter.status = status
    emitter.headers = headers
  }
  emitter.end = (chunk = '') => {
    emitter.body += chunk
    emitter.writableEnded = true
  }
  return emitter
}

describe('loopback guard and HTTP route', () => {
  it('allows only loopback Host with matching or absent Origin', () => {
    assert.equal(isTrustedLocalRequest({ host: '127.0.0.1:3080' }), true)
    assert.equal(isTrustedLocalRequest({ host: 'localhost:3080', origin: 'http://localhost:3080' }), true)
    assert.equal(isTrustedLocalRequest({ host: '[::1]:3080', origin: 'http://[::1]:3080' }), true)
    assert.equal(isTrustedLocalRequest({ host: 'evil.example:3080' }), false)
    assert.equal(isTrustedLocalRequest({ host: '127.999.0.1:3080' }), false)
    assert.equal(isTrustedLocalRequest({ host: '127.0.0.1:3080', origin: 'http://evil.example' }), false)
    assert.equal(isTrustedLocalRequest({ host: '127.0.0.1:3080', origin: 'null' }), false)
  })

  it('handles 403, 405, 400, 200, and 502 responses cleanly', async () => {
    const calls = []
    const [route] = createRoutes({
      optimizer: {
        optimize: async (req, signal) => {
          calls.push({ req, signal })
          if (req.text === 'fail') throw new OptimizeModelError('incomplete')
          return `fixed:${req.text}`
        },
      },
      log: () => {},
    })

    const forbidden = makeRes()
    await route.handler(makeReq({ headers: { host: 'evil.example' } }), forbidden)
    assert.equal(forbidden.status, 403)

    const wrongMethod = makeRes()
    await route.handler(makeReq({ method: 'GET' }), wrongMethod)
    assert.equal(wrongMethod.status, 405)

    const badJson = makeRes()
    await route.handler(makeReq({ body: '{invalid' }), badJson)
    assert.equal(badJson.status, 400)

    const validBody = JSON.stringify({
      sessionId: 's1',
      provider: 'p1',
      model: 'm1',
      instruction: 'fix typos',
      text: '解除热阻',
      images: [],
    })
    const ok = makeRes()
    await route.handler(makeReq({ body: validBody }), ok)
    assert.equal(ok.status, 200)
    assert.deepEqual(JSON.parse(ok.body), { text: 'fixed:解除热阻' })

    const failed = makeRes()
    await route.handler(makeReq({
      body: JSON.stringify({
        sessionId: 's1', provider: 'p1', model: 'm1', instruction: 'fix', text: 'fail', images: [],
      }),
    }), failed)
    assert.equal(failed.status, 502)
  })

  it('aborts the optimizer signal when the client disconnects before response ends', async () => {
    let seenSignal
    const [route] = createRoutes({
      optimizer: {
        optimize: (_req, signal) => new Promise((_resolve, reject) => {
          seenSignal = signal
          signal.addEventListener('abort', () => { reject(signal.reason) }, { once: true })
        }),
      },
      log: () => {},
    })

    const req = makeReq({
      body: JSON.stringify({
        sessionId: 's1', provider: 'p1', model: 'm1', instruction: 'fix', text: 'hello', images: [],
      }),
    })
    const res = makeRes()
    const pending = route.handler(req, res)
    await new Promise(resolve => setTimeout(resolve, 10))
    assert.equal(seenSignal.aborted, false)
    res.emit('close')
    await pending
    assert.equal(seenSignal.aborted, true)
    assert.equal(res.writableEnded, false)
  })
})

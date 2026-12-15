/**
 * Loopback-guarded HTTP route exposing one-shot prompt optimization to the
 * browser half of dsh-prompt-optimizer.
 * @module dsh-prompt-optimizer/routes
 */

import { OPTIMIZE_ROUTE } from './contract.mjs'
import { isTrustedLocalRequest } from './guard.mjs'
import { OptimizeModelError, OptimizeRequestError, validateOptimizeRequest } from './optimizer.mjs'

/** Body size cap in bytes (accommodates multi-image base64 payloads safely). */
const MAX_BODY_BYTES = 48 * 1024 * 1024

/**
 * Write a JSON response with no-store caching.
 * @param {any} res - HTTP response.
 * @param {number} status - HTTP status code.
 * @param {unknown} payload - JSON-serializable body.
 */
function sendJson(res, status, payload) {
  if (res.writableEnded) return
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(JSON.stringify(payload))
}

/**
 * Extract a printable error message.
 * @param {unknown} error - thrown value.
 * @returns {string}
 */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Read a bounded UTF-8 request body.
 * @param {AsyncIterable<Buffer | string>} req - incoming HTTP request.
 * @returns {Promise<string | null>} body text, or null if over limit.
 */
async function readBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk
    size += buf.length
    if (size > MAX_BODY_BYTES) return null
    chunks.push(buf)
  }
  return Buffer.concat(chunks).toString('utf8')
}

/**
 * Build the Host route table for `ctx.webServer.register`.
 * @param {{ optimizer: { optimize: Function }, log: (msg: string) => void }} deps
 */
export function createRoutes({ optimizer, log }) {
  return [
    {
      id: 'optimize',
      kind: 'exact',
      path: OPTIMIZE_ROUTE,
      handler: async (req, res) => {
        if (!isTrustedLocalRequest(req.headers)) {
          log('prompt-optimizer: refused a request whose Host/Origin is not trusted loopback')
          sendJson(res, 403, { error: 'this route is reachable from loopback only' })
          return
        }
        if (req.method !== 'POST') {
          sendJson(res, 405, { error: 'use POST to optimize a prompt draft' })
          return
        }

        const body = await readBody(req)
        if (body === null) {
          sendJson(res, 413, { error: 'request body is too large' })
          return
        }

        let parsed
        try {
          parsed = JSON.parse(body === '' ? '{}' : body)
        } catch {
          sendJson(res, 400, { error: 'body must be valid JSON' })
          return
        }

        let request
        try {
          request = validateOptimizeRequest(parsed)
        } catch (error) {
          if (error instanceof OptimizeRequestError) {
            sendJson(res, 400, { error: messageOf(error) })
            return
          }
          sendJson(res, 400, { error: 'invalid optimization request' })
          return
        }

        const controller = new AbortController()
        const onClose = () => {
          if (!res.writableEnded) controller.abort(new Error('client closed connection'))
        }
        res.on?.('close', onClose)
        req.on?.('aborted', onClose)

        try {
          const text = await optimizer.optimize(request, controller.signal)
          sendJson(res, 200, { text })
        } catch (error) {
          if (controller.signal.aborted || res.writableEnded) return
          if (error instanceof OptimizeModelError) {
            sendJson(res, 502, { error: messageOf(error) })
            return
          }
          log(`prompt-optimizer: optimization failed: ${messageOf(error)}`)
          sendJson(res, 502, { error: messageOf(error) || 'prompt optimization failed' })
        } finally {
          res.off?.('close', onClose)
          req.off?.('aborted', onClose)
        }
      },
    },
  ]
}

/**
 * Loopback trust rule for this plugin's Host route.
 *
 * The shared `webServer` does not enforce browser-auth cookies on `/plugins/*`
 * routes, so the route itself refuses non-loopback Host headers and mismatched
 * Origin headers (protecting against DNS rebinding and cross-site POSTs).
 * @module dsh-prompt-optimizer/guard
 */

const LOOPBACK = /^(?:127(?:\.\d{1,3}){3}|localhost|\[::1\]|::1)(?::\d{1,5})?$/i

/**
 * Verify every octet of a dotted-quad IPv4 Host stays within 0..255.
 * @param {string} host - raw Host header value.
 * @returns {boolean} true when valid or not a dotted-quad host.
 */
function octetsInRange(host) {
  const name = host.split(':')[0] ?? ''
  const parts = name.split('.')
  if (parts.length !== 4) return true
  return parts.every(part => Number(part) <= 255)
}

/**
 * Decide whether an incoming HTTP request may access this plugin's route.
 * @param {Record<string, string | string[] | undefined>} headers - HTTP request headers.
 * @returns {boolean} true only for loopback Host with absent or same-host Origin.
 */
export function isTrustedLocalRequest(headers) {
  const host = headers?.host
  if (typeof host !== 'string' || !LOOPBACK.test(host) || !octetsInRange(host)) return false
  const origin = headers?.origin
  if (origin === undefined) return true
  if (typeof origin !== 'string') return false
  try {
    return new URL(origin).host === host
  } catch {
    return false
  }
}

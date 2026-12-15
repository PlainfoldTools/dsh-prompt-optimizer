/**
 * Host half of the dsh-prompt-optimizer standalone plugin.
 *
 * Registers one loopback-guarded HTTP route (`POST /plugins/prompt-optimizer/optimize`)
 * over the Host's existing `llm`, `sessionQuery`, and `attachments` services so
 * one-shot draft editing works without activating an Agent, creating a Session
 * message, or touching DSH core Host packages.
 * @module dsh-prompt-optimizer
 */

import { PLUGIN_ID } from './src/contract.mjs'
import { createPromptOptimizer } from './src/optimizer.mjs'
import { createRoutes } from './src/routes.mjs'

/** Bundle id, matching package.json and cordis.patch.yml. */
export const name = PLUGIN_ID

/** Host services required before this plugin applies. */
export const inject = ['webServer', 'llm', 'sessionQuery', 'attachments']

/**
 * Activate the prompt-optimizer Host route.
 * @param {any} ctx - Cordis Host context with webServer, llm, sessionQuery, attachments live.
 */
export function apply(ctx) {
  const log = (message) => { ctx.logger?.warn?.(message) }
  const optimizer = createPromptOptimizer({
    llm: ctx.llm,
    sessionQuery: ctx.sessionQuery,
    attachments: ctx.attachments,
  })
  for (const route of createRoutes({ optimizer, log })) {
    ctx.effect(
      () => ctx.webServer.register({ kind: route.kind, path: route.path, handler: route.handler }),
      `${name}: ${route.id}`,
    )
  }
}

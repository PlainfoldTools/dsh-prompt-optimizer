/**
 * Browser half of the dsh-prompt-optimizer standalone plugin.
 *
 * Registers:
 * - Localized copy across DSH locales
 * - Scoped stylesheet
 * - Pre-submit interceptor on `ctx.conversation.registerSubmitInterceptor`
 * - Composer toolbar switch (`conversation.input.right`)
 * - Staging / review card above composer (`conversation.input.dock`)
 * - Settings section (`settings.section`)
 *
 * Disabling or unloading the plugin disposes every registration cleanly so
 * core DSH returns immediately to native submission and UI behavior.
 * @module dsh-prompt-optimizer/client
 */

import { PLUGIN_ID } from './contract.mjs'
import { createOptimizerController } from './controller.mjs'
import { LOCALE_NS, MESSAGES } from './locales.mjs'
import { createPreferenceStore } from './preferences.mjs'
import { createReviewDock } from './review-dock.js'
import { createSettings } from './settings.js'
import { installStyles } from './styles.mjs'
import { createToggle } from './toggle.js'

/** Services required before this browser plugin applies. */
export const inject = ['slots', 'locale', 'sessions', 'conversation', 'remote', 'remote.models']

/**
 * Activate the browser half of dsh-prompt-optimizer.
 * @param {any} ctx - Client Cordis root context.
 */
export function apply(ctx) {
  ctx.effect(() => ctx.locale.register(LOCALE_NS, MESSAGES), `${PLUGIN_ID}: locales`)
  ctx.effect(() => installStyles(), `${PLUGIN_ID}: styles`)

  const t = ctx.locale.bind(LOCALE_NS)
  const store = createPreferenceStore()
  const supported = typeof ctx.conversation?.registerSubmitInterceptor === 'function'

  const loadCatalog = async () => {
    const models = ctx.remote?.models
    if (typeof models?.catalog !== 'function') {
      return { ok: false, error: { message: 'Model catalog service unavailable' } }
    }
    return models.catalog()
  }

  const subscribeCatalogUpdates = (listener) => {
    const remote = ctx.remote
    if (typeof remote?.$on !== 'function') return () => {}
    const offs = ['llm/adapters-updated', 'llm/models-updated', 'settings/document-updated']
      .map(eventName => remote.$on(eventName, listener))
    return () => { for (const off of offs) off?.() }
  }

  const controller = createOptimizerController({
    store,
    isSubagent: (sessionId) => {
      const snapshot = ctx.sessions?.binding?.(sessionId)?.session?.getSnapshot?.()
      return snapshot?.subagent != null
    },
    isBlank: (sessionId) => {
      const snapshot = ctx.sessions?.binding?.(sessionId)?.session?.getSnapshot?.()
      return snapshot?.blank === true
    },
    resolveSelection: async (sessionId, config) => {
      const binding = ctx.sessions?.binding?.(sessionId)
      const projection = binding?.session?.projections?.faceOf?.('modelSelection')?.getSnapshot?.()
      let selection = config.follow ? (projection?.next ?? projection?.lastUsed) : config.selection
      if (!selection) {
        const catalog = await loadCatalog()
        if (!catalog.ok) throw new Error(catalog.error?.message ?? 'Could not load model catalog')
        selection = catalog.value?.default
      }
      if (!selection?.provider || !selection?.model) {
        throw new Error('No optimization model is available')
      }
      return selection
    },
    notifyError: (sessionId, text) => {
      try {
        const actx = ctx.sessions?.scope?.(sessionId)
        if (actx) ctx.conversation?.input?.for?.(actx)?.notify?.('error', text)
      } catch (_error) {
        // Best-effort notification when scope is absent.
      }
    },
  })

  ctx.effect(() => () => { controller.dispose() }, `${PLUGIN_ID}: controller`)

  if (supported) {
    ctx.effect(
      () => ctx.conversation.registerSubmitInterceptor({
        intercept: submission => controller.intercept(submission),
      }),
      `${PLUGIN_ID}: submit-interceptor`,
    )
  } else {
    console.warn(`${PLUGIN_ID}: ctx.conversation.registerSubmitInterceptor is unavailable; submit interception is inactive.`)
  }

  ctx.slots.inject('conversation.input.right', () => ctx.slots.register({
    name: 'conversation.input.right',
    id: 'prompt-optimizer',
    order: 90,
    locale: LOCALE_NS,
  }, createToggle({ controller, supported })))

  ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
    name: 'conversation.input.dock',
    id: 'prompt-optimizer-review',
    order: 10,
    locale: LOCALE_NS,
  }, createReviewDock({ controller })))

  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'prompt-optimizer',
    order: 27,
    locale: LOCALE_NS,
    label: () => t('title'),
  }, createSettings({ store, loadCatalog, subscribeCatalogUpdates, supported })))
}

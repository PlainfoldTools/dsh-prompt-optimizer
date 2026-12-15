/**
 * Composer toolbar switch (`conversation.input.right` slot entry).
 * Toggles prompt optimization per Session without touching core InputBar.
 * @module dsh-prompt-optimizer/toggle
 */

import * as React from 'react'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives'

const h = React.createElement

/**
 * Subscribe a component to one Session's optimizer snapshot.
 * @param {any} controller
 * @param {string} sessionId
 * @param {boolean} blank
 */
function useOptimizerSession(controller, sessionId, blank) {
  return React.useSyncExternalStore(
    React.useCallback(listener => controller.subscribe(listener), [controller]),
    React.useCallback(
      () => controller.getSessionSnapshot(sessionId, blank),
      [controller, sessionId, blank],
    ),
  )
}

/**
 * Create the `conversation.input.right` slot component.
 * @param {{ controller: any, supported: boolean }} deps
 */
export function createToggle({ controller, supported }) {
  return function PromptOptimizerToggle(props) {
    const { sessionId, useSession, useInput, useAccess, t } = props
    const session = useSession(s => s)
    const input = useInput(s => s)
    const promptDenied = typeof useAccess === 'function' ? useAccess('session/prompt') === false : false
    const blank = session?.blank === true
    const snapshot = useOptimizerSession(controller, sessionId, blank)

    if (!supported) return null
    if (session === undefined || session.subagent != null || promptDenied) return null

    const phase = input?.phase
    const machineBusy = phase === 'adjudicating' || phase === 'submitting' || phase === 'sending'
    const disabled = machineBusy || session.removed === true || snapshot.review !== undefined

    return h(Switch, {
      checked: snapshot.enabled,
      disabled,
      label: t('title'),
      title: t('title'),
      onChange: () => {
        controller.toggleSession(sessionId, t('saveError'))
      },
    })
  }
}

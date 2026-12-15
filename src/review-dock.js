/**
 * Staging / review box above the composer card (`conversation.input.dock` slot entry).
 *
 * Shows optimizing status while waiting for the model, then an editable textarea
 * with Undo (restores original prompt without sending), Cancel (unlocks composer
 * without sending), and Send (commits final text once with held attachments).
 * @module dsh-prompt-optimizer/review-dock
 */

import * as React from 'react'
import { Button, IconSendOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'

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
 * Create the `conversation.input.dock` slot component.
 * @param {{ controller: any }} deps
 */
export function createReviewDock({ controller }) {
  return function PromptOptimizerReviewDock(props) {
    const { sessionId, useSession, useAccess, t } = props
    const session = useSession(s => s)
    const promptDenied = typeof useAccess === 'function' ? useAccess('session/prompt') === false : false
    const blank = session?.blank === true
    const snapshot = useOptimizerSession(controller, sessionId, blank)
    const review = snapshot.review

    if (review === undefined) return null

    const removed = session?.removed === true

    if (review.pending) {
      return h('div', { className: 'dsh-po-review', 'data-prompt-optimizer-review': 'pending' },
        h('span', { className: 'dsh-po-pending', role: 'status' }, t('pending')),
        h('div', { className: 'dsh-po-actions' },
          h(Button, {
            variant: 'outline',
            onClick: () => { controller.cancelReview(sessionId) },
          }, t('cancel')),
        ),
      )
    }

    return h('div', { className: 'dsh-po-review', 'data-prompt-optimizer-review': review.failed ? 'failed' : 'ready' },
      review.failed
        ? h('div', { role: 'alert', className: 'dsh-po-failure' }, t('failed'))
        : null,
      h('textarea', {
        className: 'dsh-po-proposal',
        'aria-label': t('review'),
        value: review.text,
        onChange: event => { controller.editReview(sessionId, event.currentTarget.value) },
      }),
      h('div', { className: 'dsh-po-actions' },
        h(Button, {
          variant: 'outline',
          disabled: review.submitting,
          onClick: () => { controller.undoReview(sessionId) },
        }, t('undo')),
        h(Button, {
          variant: 'outline',
          disabled: review.submitting,
          onClick: () => { controller.cancelReview(sessionId) },
        }, t('cancel')),
        h(Button, {
          variant: 'primary',
          icon: h(IconSendOutlineRegular, { size: 16 }),
          disabled: removed || promptDenied || review.submitting || !review.text.trim(),
          onClick: () => { void controller.confirmReview(sessionId) },
        }, t('send')),
      ),
    )
  }
}

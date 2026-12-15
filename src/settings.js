/**
 * Settings section for dsh-prompt-optimizer (`settings.section` slot entry).
 *
 * Reuses DSH's model catalog (`remote.models.catalog()`) for model & reasoning
 * effort selection, supports following the Session model, autosaves editable
 * editing instructions, manages user vocabulary pills, and configures defaults.
 * @module dsh-prompt-optimizer/settings
 */

import * as React from 'react'
import { Button, IconPlusOutlineMedium } from '@deepseek-ai/dsh-client-ui-primitives'
import { DEFAULT_INSTRUCTION } from './contract.mjs'

const h = React.createElement

/**
 * Create the Settings section component.
 * @param {{
 *   store: ReturnType<import('./preferences.mjs').createPreferenceStore>,
 *   loadCatalog: () => Promise<any>,
 *   subscribeCatalogUpdates?: (listener: () => void) => () => void,
 *   supported: boolean,
 * }} deps
 */
export function createSettings({ store, loadCatalog, subscribeCatalogUpdates, supported }) {
  return function PromptOptimizerSettings(props) {
    const { t, useSessions } = props
    const sessions = typeof useSessions === 'function' ? useSessions(state => state.byId) : {}
    const [value, setValue] = React.useState(() => store.preferences())
    const [error, setError] = React.useState(false)
    const [catalog, setCatalog] = React.useState(undefined)
    const [editing, setEditing] = React.useState(undefined)

    const refreshCatalog = React.useCallback(() => {
      let active = true
      void loadCatalog().then(
        (result) => {
          if (active) setCatalog(result?.ok ? result.value : null)
        },
        () => {
          if (active) setCatalog(null)
        },
      )
      return () => { active = false }
    }, [])

    React.useEffect(() => {
      let cancelLoad = refreshCatalog()
      const unsubscribe = subscribeCatalogUpdates?.(() => {
        cancelLoad()
        cancelLoad = refreshCatalog()
      })
      return () => {
        unsubscribe?.()
        cancelLoad()
      }
    }, [refreshCatalog])

    const save = (patch) => {
      if (patch.enabled !== undefined && sessions && typeof sessions === 'object') {
        for (const session of Object.values(sessions)) {
          if (session?.blank && typeof session.id === 'string') {
            store.sessionSwitch(session.id, true)
          }
        }
      }
      const next = { ...value, ...patch }
      setValue(next)
      try {
        store.savePreferences(next)
        setError(false)
      } catch (cause) {
        console.warn('Cannot persist optimization preferences', cause)
        setError(true)
      }
    }

    const commitWord = (index, word) => {
      const words = [...value.words]
      words[index] = word.trim()
      setEditing(undefined)
      save({ words: [...new Set(words.filter(Boolean))] })
    }

    const selected = value.selection ?? catalog?.default
    const model = catalog?.groups
      ?.find(group => group.id === selected?.provider)
      ?.models?.find(item => item.id === selected?.model)

    const toggleKeys = ['enabled', 'follow', 'vocabulary', 'history']

    return h('section', { className: 'dsh-po-settings', 'data-prompt-optimizer-settings': '' },
      h('h3', { className: 'dsh-po-heading' }, t('title')),
      !supported
        ? h('div', { role: 'alert', className: 'dsh-po-alert' }, t('unsupportedHost'))
        : null,
      !value.follow
        ? h('div', { className: 'dsh-po-row' },
          h('label', null,
            t('model'),
            h('select', {
              className: 'dsh-po-field',
              value: selected ? JSON.stringify([selected.provider, selected.model]) : '',
              onChange: (event) => {
                if (!event.currentTarget.value) return
                const [provider, id] = JSON.parse(event.currentTarget.value)
                save({ selection: { provider, model: id } })
              },
            },
            ...(catalog?.groups ?? []).map(group => h('optgroup', { key: group.id, label: group.name },
              ...group.models.map(item => h('option', {
                key: item.id,
                value: JSON.stringify([group.id, item.id]),
              }, item.name)),
            ))),
          ),
          h('label', null,
            t('effort'),
            h('select', {
              className: 'dsh-po-field',
              disabled: !model?.reasoning,
              value: selected?.reasoningEffort ?? '',
              onChange: (event) => {
                if (!selected) return
                const effort = event.currentTarget.value
                save({
                  selection: {
                    provider: selected.provider,
                    model: selected.model,
                    ...(effort ? { reasoningEffort: effort } : {}),
                  },
                })
              },
            },
            h('option', { value: '' }, t('default')),
            ...(model?.reasoning?.efforts ?? []).map(level => h('option', {
              key: level.id,
              value: level.id,
            }, level.name))),
          ),
          catalog === null ? h('span', { role: 'alert' }, t('catalogError')) : null,
        )
        : null,
      h('div', null,
        h('div', { className: 'dsh-po-labelRow' },
          h('label', { htmlFor: 'dsh-po-instruction' }, t('instruction')),
          value.instruction !== DEFAULT_INSTRUCTION
            ? h('button', {
              type: 'button',
              className: 'dsh-po-reset',
              onClick: () => { save({ instruction: DEFAULT_INSTRUCTION }) },
            }, t('resetInstruction'))
            : null,
        ),
        h('textarea', {
          id: 'dsh-po-instruction',
          rows: 6,
          className: 'dsh-po-instruction',
          'aria-label': t('instruction'),
          value: value.instruction,
          onChange: event => { save({ instruction: event.currentTarget.value }) },
        }),
      ),
      h('div', null,
        h('div', null, t('words')),
        h('p', { className: 'dsh-po-hint' }, t('wordsHint')),
      ),
      h('div', { className: 'dsh-po-row' },
        ...value.words.map((word, index) => (index === editing
          ? null
          : h('button', {
            type: 'button',
            key: word,
            className: 'dsh-po-pill',
            onDoubleClick: () => { setEditing(index) },
          }, word))),
        editing !== undefined
          ? h('input', {
            autoFocus: true,
            'aria-label': t('words'),
            className: 'dsh-po-pill',
            defaultValue: value.words[editing] ?? '',
            onBlur: event => { commitWord(editing, event.currentTarget.value) },
            onKeyDown: (event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.currentTarget.blur()
              }
            },
          })
          : null,
        h(Button, {
          size: 'sm',
          'aria-label': t('add'),
          onClick: () => { setEditing(value.words.length) },
          icon: h(IconPlusOutlineMedium, { size: 16 }),
        }),
      ),
      ...toggleKeys.map(key => h('label', { key, className: 'dsh-po-option' },
        t(key),
        h('input', {
          type: 'checkbox',
          checked: value[key],
          onChange: event => { save({ [key]: event.currentTarget.checked }) },
        }),
      )),
      error ? h('div', { role: 'alert', className: 'dsh-po-alert' }, t('saveError')) : null,
    )
  }
}

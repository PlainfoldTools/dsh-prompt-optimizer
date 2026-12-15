/**
 * Scoped stylesheet injected once for dsh-prompt-optimizer, reusing DSH design
 * tokens and matching the previous round's visual design.
 * @module dsh-prompt-optimizer/styles
 */

import { PLUGIN_ID } from './contract.mjs'

const STYLE_ID = `${PLUGIN_ID}/client-styles.css`

export const CSS = `
.dsh-po-review {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  box-sizing: border-box;
  width: 100%;
  max-width: var(--dsh-composer-card-max-width, 100%);
  margin-inline: auto;
  margin-bottom: 8px;
  padding: 12px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.22));
  border-radius: var(--dsw-radius-panel, 16px);
  background: var(--dsw-specific-input-major, var(--dsw-alias-bg-layer-1, #fff));
  box-shadow: var(--dsw-elevation-soft, 0 2px 10px rgba(0, 0, 0, 0.06));
  color: var(--dsw-alias-label-primary);
}

.dsh-po-pending {
  flex: 1 1 auto;
  font-size: 13px;
  color: var(--dsw-alias-label-secondary);
}

.dsh-po-failure {
  flex-basis: 100%;
  font-size: 13px;
  color: var(--dsw-alias-label-secondary);
}

.dsh-po-proposal {
  flex: 1 1 160px;
  min-width: 0;
  min-height: 24px;
  max-height: 30vh;
  field-sizing: content;
  resize: vertical;
  color: inherit;
  font: inherit;
  font-size: 14px;
  line-height: 1.5;
  background: transparent;
  border: none;
  outline: none;
}

.dsh-po-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex: none;
}

.dsh-po-settings {
  display: grid;
  gap: 14px;
  min-width: 0;
  max-width: 720px;
  padding-block: 8px 24px;
  color: var(--dsw-alias-label-primary);
  font-size: 14px;
  line-height: 1.5;
}

.dsh-po-heading {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}

.dsh-po-row,
.dsh-po-option {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  accent-color: var(--dsw-alias-brand-primary, var(--dsw-alias-state-business-primary, #4d6bfe));
}

.dsh-po-option {
  justify-content: space-between;
  max-width: 280px;
  cursor: pointer;
}

.dsh-po-labelRow {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.dsh-po-hint {
  margin: 0;
  font-size: 12px;
  color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary));
}

.dsh-po-alert {
  padding: 8px 12px;
  border-radius: var(--dsw-radius-md, 8px);
  border: 1px solid var(--dsw-alias-state-error-primary, #d9534f);
  color: var(--dsw-alias-state-error-primary, #d9534f);
  font-size: 13px;
}

.dsh-po-field,
.dsh-po-instruction,
.dsh-po-pill {
  box-sizing: border-box;
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.28));
  border-radius: var(--dsw-radius-md, 8px);
  background: var(--dsw-specific-input-major, var(--dsw-alias-bg-layer-1, transparent));
  font: inherit;
  color: inherit;
  padding: 6px 10px;
}

.dsh-po-field {
  display: block;
  max-width: min(260px, 65vw);
  margin-top: 6px;
}

.dsh-po-instruction {
  display: block;
  width: 100%;
  margin-top: 8px;
  resize: vertical;
  line-height: 1.6;
}

.dsh-po-pill {
  border-radius: 999px;
  overflow-wrap: anywhere;
  max-width: 100%;
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.12));
  cursor: pointer;
}

.dsh-po-reset {
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.28));
  border-radius: var(--dsw-radius-md, 8px);
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 12px;
  padding: 3px 8px;
  cursor: pointer;
}

.dsh-po-reset:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.12));
  color: var(--dsw-alias-label-primary);
}
`

/**
 * Inject the plugin stylesheet once per document.
 * @returns {() => void} disposer removing the style tag.
 */
export function installStyles() {
  if (typeof document === 'undefined') return () => {}
  if (document.querySelector(`style[data-plugin-css="${STYLE_ID}"]`) !== null) return () => {}
  const tag = document.createElement('style')
  tag.dataset.pluginCss = STYLE_ID
  tag.textContent = CSS
  document.head.appendChild(tag)
  return () => { tag.remove() }
}

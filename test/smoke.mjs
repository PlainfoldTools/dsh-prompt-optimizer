/**
 * Smoke test over the built lib/index.js and lib/client.js artifacts.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import vm from 'node:vm'

const root = resolve(import.meta.dirname, '..')
const hostModule = await import(new URL('../lib/index.js', import.meta.url))
assert.equal(hostModule.name, 'dsh-prompt-optimizer')
assert.deepEqual(hostModule.inject, ['webServer', 'llm', 'sessionQuery', 'attachments'])
assert.equal(typeof hostModule.apply, 'function')

const clientCode = readFileSync(resolve(root, 'lib/client.js'), 'utf8')
let registered = null
const sandbox = {
  window: {
    __ModuleLoader__: {
      load(entry) { registered = entry },
    },
  },
  console,
}
vm.runInNewContext(clientCode, sandbox)
assert.ok(registered, 'client bundle must register via window.__ModuleLoader__.load')
assert.equal(registered.id, 'dsh-prompt-optimizer')
assert.equal(typeof registered.factory, 'function')

const fakeModules = {
  react: {
    createElement: () => null,
    useState: init => [typeof init === 'function' ? init() : init, () => {}],
    useEffect: () => {},
    useCallback: fn => fn,
    useSyncExternalStore: (_sub, get) => get(),
  },
  'react-dom': { createPortal: x => x },
  '@deepseek-ai/dsh-client-ui-primitives': {
    Button: () => null,
    Switch: () => null,
    IconPlusOutlineMedium: () => null,
    IconSendOutlineRegular: () => null,
  },
}
const clientExports = registered.factory((id) => {
  if (!(id in fakeModules)) throw new Error(`unexpected module require: ${id}`)
  return fakeModules[id]
})
assert.deepEqual(Array.from(clientExports.inject), ['slots', 'locale', 'sessions', 'conversation', 'remote', 'remote.models'])
assert.equal(typeof clientExports.apply, 'function')

// Exercise apply(ctx) with a `this`-sensitive remote.$on to catch unbound method bugs.
const registeredSlots = new Map()
const remoteObj = {
  events: new Set(),
  models: { catalog: async () => ({ ok: true, value: { default: { provider: 'p', model: 'm' }, groups: [] } }) },
  $on(name, fn) {
    this.events.add(name)
    return () => { this.events.delete(name); void fn }
  },
}
const disposers = []
const fakeCtx = {
  effect(fn) {
    const off = fn()
    if (typeof off === 'function') disposers.push(off)
  },
  locale: {
    register: () => () => {},
    bind: () => key => key,
  },
  sessions: { binding: () => undefined, scope: () => undefined },
  conversation: { sendSession: async () => ({ kind: 'success' }) },
  remote: remoteObj,
  slots: {
    inject(_name, fn) { fn() },
    register(opts, comp) {
      registeredSlots.set(opts.name, { opts, comp })
      return () => {}
    },
  },
}
clientExports.apply(fakeCtx)
assert.ok(registeredSlots.has('conversation.input.right'))
assert.ok(registeredSlots.has('conversation.input.dock'))
assert.ok(registeredSlots.has('settings.section'))

// Invoke settings component effect hook through our fake React to verify remote.$on keeps `this`.
const effects = []
fakeModules.react.useEffect = (fn) => { effects.push(fn) }
const settingsEntry = registeredSlots.get('settings.section')
settingsEntry.comp({ t: k => k, useSessions: sel => sel({ byId: {} }) })
for (const eff of effects) {
  const cleanup = eff()
  if (typeof cleanup === 'function') cleanup()
}
for (const off of disposers) off()

console.log('smoke: host & client bundles verified')

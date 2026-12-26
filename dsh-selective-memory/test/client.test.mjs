import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import { test, run } from './runner.mjs'

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (...parts) => fs.readFileSync(path.join(DIR, ...parts), 'utf8')
const readJson = (...parts) => JSON.parse(read(...parts))
const CLIENT_SOURCE = read('client.js')

function loadClientModule() {
  let definition = null
  const styleNodes = []
  const sandbox = {
    window: { __ModuleLoader__: { load(loaded) { definition = loaded } } },
    document: {
      createElement(tag) {
        assert.equal(tag, 'style')
        const node = {
          dataset: {},
          textContent: '',
          connected: true,
          remove() { this.connected = false },
        }
        styleNodes.push(node)
        return node
      },
      head: { appendChild() {} },
    },
    console: { error() {}, warn() {}, log() {} },
  }
  vm.runInNewContext(CLIENT_SOURCE, sandbox, { filename: 'client.js' })
  assert.ok(definition, 'client.js must call window.__ModuleLoader__.load')
  return { definition, styleNodes }
}

test('CL-01 包清单声明客户端半边、样式资源与显示元数据', () => {
  const manifest = readJson('package.json')
  assert.equal(manifest.dsh?.client?.platform, 'web')
  assert.equal(manifest.dsh?.client?.immediately, true)
  assert.equal(manifest.exports['./client'], './client.js')
  assert.equal(manifest.exports['./icon'], './icon.svg')
  assert.equal(manifest.exports['./locale/*.json'], './locale/*.json')
  for (const entry of ['client.js', 'icon.svg', 'locale/*.json']) {
    assert.ok(manifest.files.includes(entry), 'files should include ' + entry)
  }
  const zh = readJson('locale', 'zh.json')
  const en = readJson('locale', 'en.json')
  assert.ok(zh.meta.title && en.meta.title)
  assert.ok(zh.meta.description && en.meta.description)
  assert.notEqual(zh.meta.title, en.meta.title)
  const icon = read('icon.svg')
  assert.match(icon, /^<svg\b/)
  assert.match(icon, /viewBox="0 0 36 36"/)
  assert.doesNotMatch(icon, /<script\b|<style\b|<foreignObject\b/i)
  assert.ok(Buffer.byteLength(icon) <= 256 * 1024)
})

test('CL-02 客户端工厂注册侧栏入口、主面板与确认层，中英字典键一致', () => {
  const { definition, styleNodes } = loadClientModule()
  assert.equal(definition.id, '@local/dsh-selective-memory')

  const react = {
    createElement() { return null },
    useEffect() {},
    useMemo() {},
    useRef() {},
    useState() {},
    useSyncExternalStore() {},
  }
  const plugin = definition.factory((name) => {
    if (name === 'react') return react
    if (name === 'react-dom') return { createPortal(content) { return content } }
    throw new Error('unexpected module: ' + name)
  })
  assert.deepEqual(Array.from(plugin.inject), ['slots', 'locale'])

  let dictionaries = null
  const registrations = []
  const slotInjections = []
  const effects = []
  const ctx = {
    effect(setup, label) {
      const cleanup = setup()
      effects.push({ label, cleanup })
    },
    locale: {
      register(ns, dicts) {
        dictionaries = { ns, dicts }
        return () => {}
      },
      bind(ns) {
        assert.equal(ns, 'selectiveMemory')
        return (key) => key
      },
      getLocale() { return { active: 'zh' } },
    },
    slots: {
      inject(name, callback) {
        slotInjections.push(name)
        return callback()
      },
      register(descriptor, component) {
        registrations.push({ descriptor, component })
        return () => {}
      },
    },
  }
  plugin.apply(ctx)

  assert.equal(dictionaries.ns, 'selectiveMemory')
  assert.deepEqual(Object.keys(dictionaries.dicts).sort(), ['en', 'zh'])
  const zhKeys = Object.keys(dictionaries.dicts.zh).sort()
  const enKeys = Object.keys(dictionaries.dicts.en).sort()
  assert.deepEqual(enKeys, zhKeys, 'zh and en dictionaries must have the same keys')
  for (const key of zhKeys) {
    assert.equal(typeof dictionaries.dicts.zh[key], 'string')
    assert.equal(typeof dictionaries.dicts.en[key], 'string')
    assert.ok(dictionaries.dicts.zh[key].length > 0, 'empty zh string: ' + key)
    assert.ok(dictionaries.dicts.en[key].length > 0, 'empty en string: ' + key)
  }

  const literalKeys = [...CLIENT_SOURCE.matchAll(/(?<![A-Za-z0-9_$.])t\('([^']+)'/g)].map((match) => match[1])
  assert.ok(literalKeys.length > 50)
  for (const key of new Set(literalKeys)) {
    assert.ok(key in dictionaries.dicts.zh, 'missing zh translation: ' + key)
    assert.ok(key in dictionaries.dicts.en, 'missing en translation: ' + key)
  }

  assert.deepEqual(slotInjections.sort(), ['conversation.input.dock', 'conversation.input.left', 'main', 'shell.overlay', 'sidebar.panellist'])
  const bySlot = new Map(registrations.map((entry) => [entry.descriptor.name, entry]))
  assert.equal(bySlot.get('sidebar.panellist').descriptor.id, 'selective-memory')
  assert.equal(bySlot.get('sidebar.panellist').descriptor.order, 30)
  assert.equal(bySlot.get('sidebar.panellist').descriptor.locale, 'selectiveMemory')
  assert.equal(typeof bySlot.get('sidebar.panellist').descriptor.label, 'function')
  assert.equal(bySlot.get('sidebar.panellist').descriptor.label(), 'panel')
  assert.equal(typeof bySlot.get('sidebar.panellist').component, 'function')

  assert.equal(bySlot.get('main').descriptor.key, 'selective-memory')
  assert.equal(bySlot.get('main').descriptor.locale, 'selectiveMemory')
  assert.equal(typeof bySlot.get('main').component, 'function')

  assert.equal(bySlot.get('shell.overlay').descriptor.id, 'selective-memory.confirm')
  assert.equal(bySlot.get('shell.overlay').descriptor.locale, 'selectiveMemory')
  assert.equal(typeof bySlot.get('shell.overlay').component, 'function')

  const composerPill = registrations.find((entry) => entry.descriptor.name === 'conversation.input.left')
  assert.ok(composerPill, 'composer input-left control should be registered')
  assert.equal(composerPill.descriptor.id, 'selective-memory.composer')
  assert.equal(composerPill.descriptor.locale, 'selectiveMemory')
  assert.equal(typeof composerPill.component, 'function')
  const composerDock = registrations.find((entry) => entry.descriptor.name === 'conversation.input.dock')
  assert.ok(composerDock, 'composer selected-memory dock should be registered')
  assert.equal(composerDock.descriptor.id, 'selective-memory.selection')
  assert.equal(composerDock.descriptor.locale, 'selectiveMemory')
  assert.equal(typeof composerDock.component, 'function')

  const styleEntry = effects.find((entry) => String(entry.label).includes('styles'))
  assert.ok(styleEntry, 'apply should register a stylesheet effect')
  assert.equal(styleNodes.length, 1)
  assert.equal(styleNodes[0].dataset.dshPlugin, 'selective-memory')
  assert.match(styleNodes[0].textContent, /\.sm-page\{/)
  assert.match(styleNodes[0].textContent, /\.sm-overlay\{/)
  assert.match(styleNodes[0].textContent, /\.sm-mempill\{/)
  assert.match(styleNodes[0].textContent, /\.sm-mem-pick\{/)
  assert.match(styleNodes[0].textContent, /\.sm-mem-switch\{/)
  assert.ok(!styleNodes[0].textContent.split('\n').some((line) => line.startsWith('+')), 'styles must not contain patch markers')
  assert.doesNotMatch(styleNodes[0].textContent, /@deepseek-ai\//)
  assert.doesNotMatch(styleNodes[0].textContent, /#[0-9a-fA-F]{3,8}\b/, 'client styles should use theme tokens, not literal hex colors')
  styleEntry.cleanup()
  assert.equal(styleNodes[0].connected, false, 'style cleanup should remove the injected element')
})

test('CL-03 客户端不直接载入 Harness 客户端包，只用模块表里的 react 与 react-dom', () => {
  const requires = [...CLIENT_SOURCE.matchAll(/\brequire\('([^']+)'\)/g)].map((match) => match[1])
  assert.deepEqual([...new Set(requires)], ['react', 'react-dom'])
  assert.doesNotMatch(CLIENT_SOURCE, /from ['"]@deepseek-ai\//)
  assert.doesNotMatch(CLIENT_SOURCE, /import\s*\(/)
  assert.doesNotMatch(CLIENT_SOURCE, /window\.__DSH_BOOT__/)
})

if (process.argv[1] && process.argv[1].endsWith('client.test.mjs')) { await run('CLIENT'); }

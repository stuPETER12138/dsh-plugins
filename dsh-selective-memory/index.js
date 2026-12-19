import path from 'node:path'
import { openDatabase, closeDatabase, defaultDbPath } from './src/db.js'
import { SelectiveMemoryService } from './src/service.js'
import { resolveConfig, buildConfigSchema } from './src/config.js'
import { createLlm, registerSessionHooks, registerMaintenance } from './src/host/session.js'
import { registerTools, registerCommands } from './src/host/actions.js'
import { registerPanel } from './src/host/panel.js'

export const name = 'dsh-selective-memory'

// Auto-generated settings form from the exported Schemastery Config (when the host provides it).
export let Config
try {
  const mod = await import('@deepseek-ai/schemastery')
  const Schema = mod.default ?? mod
  if (Schema && typeof Schema.object === 'function') {
    Config = buildConfigSchema(Schema)
  }
} catch {
  // Outside a DSH host (tests) there is no @deepseek-ai/schemastery to import; Config stays undefined.
}

export const inject = ['tools', 'commands', 'llm']

export function apply(ctx, rawConfig = {}) {
  const logger = ctx?.logger ?? console
  const config = resolveConfig(rawConfig ?? {})
  const dbPath = rawConfig?.dbPath || defaultDbPath(config)
  const dataDir = dbPath === ':memory:' ? null : path.dirname(dbPath)
  let db
  try {
    db = openDatabase(dbPath)
  } catch (error) {
    logger.error?.(`[selective-memory] cannot open database at ${dbPath}: ${error?.stack || error}`)
    return
  }

  let service
  try {
    service = new SelectiveMemoryService({ db, config, llm: createLlm(ctx), logger })
  } catch (error) {
    logger.error?.(`[selective-memory] failed to init service: ${error?.stack || error}`)
    closeDatabase(db)
    return
  }

  ctx.effect(() => () => closeDatabase(db), 'dsh-selective-memory: close db')
  registerSessionHooks(ctx, service, logger)
  registerTools(ctx, service, logger)
  registerCommands(ctx, service, logger, dataDir)
  // Only the panel waits for webServer. Its routes follow the child context's lifetime.
  if (typeof ctx.inject === 'function') {
    ctx.inject(['webServer'], function mountMemoryPanel(web) {
      registerPanel(web, service, logger)
    })
  } else {
    registerPanel(ctx, service, logger)
  }
  registerMaintenance(ctx, service, logger, config)
}

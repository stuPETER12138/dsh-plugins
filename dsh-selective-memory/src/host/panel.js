import { renderPanelHtml, sendJson, readJsonBody, isLoopbackRequest } from '../../panel.js'
import { buildPanelState, applyPanelAction } from '../management.js'

function registerHttpRoutes(routeCtx, webServer, service, logger) {
  const guard = (handler) => async (req, res) => {
    try {
      if (!isLoopbackRequest(req)) { sendJson(res, 403, { ok: false, error: 'loopback only' }); return }
      await handler(req, res)
    } catch (error) {
      try { sendJson(res, 500, { ok: false, error: String(error?.message || error) }) } catch {}
    }
  }
  try {
    routeCtx.effect(() => webServer.register({ kind: 'exact', path: '/selective-memory', handler: guard((req, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); res.end(renderPanelHtml()) }) }), 'dsh-selective-memory: panel page')
    routeCtx.effect(() => webServer.register({ kind: 'exact', path: '/selective-memory/api/state', handler: guard((req, res) => { sendJson(res, 200, buildPanelState(service)) }) }), 'dsh-selective-memory: panel state')
    routeCtx.effect(() => webServer.register({ kind: 'exact', path: '/selective-memory/api/session', handler: guard((req, res) => {
      let sessionId = null
      let query = ''
      try { const u = new URL(req.url || '/', 'http://localhost'); sessionId = u.searchParams.get('sessionId'); query = u.searchParams.get('q') || '' } catch {}
      sendJson(res, 200, service.getComposerState(sessionId, query, 30))
    }) }), 'dsh-selective-memory: composer state')
    routeCtx.effect(() => webServer.register({ kind: 'exact', path: '/selective-memory/api/action', handler: guard(async (req, res) => { const body = await readJsonBody(req); sendJson(res, 200, applyPanelAction(service, body)) }) }), 'dsh-selective-memory: panel action')
  } catch (error) { try { logger.warn?.(`[selective-memory] panel routes failed: ${error?.message || error}`) } catch {} }
}

export function registerPanel(ctx, service, logger) {
  // Web UI is optional so the plugin also runs in headless/TUI hosts. In a
  // real Cordis host the optional service becomes visible only through a
  // scoped inject; a plain ctx.get/ctx.webServer read at apply time can miss it.
  if (typeof ctx.inject === 'function') {
    try {
      ctx.inject(['webServer'], (webCtx) => {
        let webServer = null
        try { webServer = typeof webCtx.get === 'function' ? webCtx.get('webServer') : null } catch {}
        if (!webServer) { try { webServer = webCtx.webServer ?? null } catch {} }
        if (webServer && typeof webServer.register === 'function') registerHttpRoutes(webCtx, webServer, service, logger)
      })
    } catch (error) { try { logger.warn?.(`[selective-memory] webServer injection failed: ${error?.message || error}`) } catch {} }
    return
  }
  // Reduced contexts without Cordis injection (unit tests) still receive routes directly.
  let webServer = null
  try { webServer = typeof ctx.get === 'function' ? ctx.get('webServer') : null } catch {}
  if (!webServer) { try { webServer = ctx.webServer ?? null } catch {} }
  if (webServer && typeof webServer.register === 'function') registerHttpRoutes(ctx, webServer, service, logger)
}

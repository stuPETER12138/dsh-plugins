import { renderPanelHtml, sendJson, readJsonBody, isLoopbackRequest } from '../../panel.js'
import { buildPanelState, applyPanelAction } from '../management.js'

export function registerPanel(ctx, service, logger) {
  // ── HTTP management panel (loopback only) ──────────────────────────────
  const guard = (handler) => async (req, res) => {
    try {
      if (!isLoopbackRequest(req)) { sendJson(res, 403, { ok: false, error: 'loopback only' }); return }
      await handler(req, res)
    } catch (error) {
      try { sendJson(res, 500, { ok: false, error: String(error?.message || error) }) } catch {}
    }
  }
  if (ctx.webServer && typeof ctx.webServer.register === 'function') {
    try {
      ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: '/selective-memory', handler: guard((req, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); res.end(renderPanelHtml()) }) }), 'dsh-selective-memory: panel page')
      ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: '/selective-memory/api/state', handler: guard((req, res) => { sendJson(res, 200, buildPanelState(service)) }) }), 'dsh-selective-memory: panel state')
      ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: '/selective-memory/api/action', handler: guard(async (req, res) => { const body = await readJsonBody(req); sendJson(res, 200, applyPanelAction(service, body)) }) }), 'dsh-selective-memory: panel action')
    } catch (error) { try { logger.warn?.(`[selective-memory] panel routes failed: ${error?.message || error}`) } catch {} }
  }
}

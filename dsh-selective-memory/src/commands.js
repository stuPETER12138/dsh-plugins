export async function handleRememberCommand(service, sessionId, rawInput, opts = {}) {
  const input = String(rawInput ?? '').trim()
  if (!input) return { kind: 'error', text: '用法：/remember <text> 或 /remember <space> :: <text>' }
  const sep = input.indexOf('::')
  if (sep > 0) {
    const space = input.slice(0, sep).trim()
    const text = input.slice(sep + 2).trim()
    if (!space || !text) return { kind: 'error', text: '用法：/remember <space> :: <text>' }
    const res = await service.rememberExplicit(sessionId, text, { ...opts, space })
    return { kind: res.ok ? 'success' : 'error', text: res.text }
  }
  const res = await service.rememberExplicit(sessionId, input, opts)
  return { kind: res.ok ? 'success' : 'error', text: res.text }
}

export async function handleCommand(service, sessionId, rawInput, opts = {}) {
  const result = await _handleCommand(service, sessionId, rawInput, opts)
  try {
    // Policy changes made through commands must prune a draft-like pending
    // selection just as the button UI does.
    const policy = service._effectivePolicy(sessionId)
    service._selectionView(sessionId, policy, service.now())
  } catch {}
  return result
}

async function _handleCommand(service, sessionId, rawInput, opts = {}) {
  const now = service.now()
  const input = String(rawInput ?? '').trim()
  const parts = input.split(/\s+/)
  const cmd = (parts.shift() ?? '').toLowerCase()
  const arg = parts.join(' ').trim()
  const policy = service.policy.ensurePolicy(sessionId, opts.cwd ?? null, now)
  if (policy.ephemeral && !['', 'status', 'show', 'help', 'off'].includes(cmd)) {
    return { kind: 'error', text: 'DENIED: 本会话为 ephemeral（敏感/临时），不读写记忆' }
  }
  service.rt(sessionId).injected.clear()
  const ok = (text) => ({ kind: 'success', text })
  const err = (text) => ({ kind: 'error', text })
  const showPolicy = () => {
    const p = service.policy.getPolicy(sessionId)
    return [`read_mode=${p.readMode}`, `write_mode=${p.writeMode}`, `read_spaces=[${p.readSpaces.join(', ')}]`, `write_space=${p.writeSpace ?? '(未设置)'}`].join('  ')
  }
  if (!cmd || cmd === 'status' || cmd === 'show') return ok(`${showPolicy()}\n可用：/memory off | on-demand | auto | write off|candidates|auto | attach <space> | detach <space> | write-space <space> | spaces | space-add <id> <kind> [desc] | approve <id> | reject <id> | pin <id> | unpin <id> | forget <id> | dream | procedure ... | export-skill <id>`)
  if (cmd === 'help') return ok('命令：off, on-demand, auto, write <off|candidates|auto>, attach <space>, detach <space>, write-space <space>, spaces, space-add <id> <kind> [desc], approve <id>, reject <id>, pin <id>, unpin <id>, forget <id>, dream, procedure <name> :: <when> :: <steps>, export-skill <id>')
  if (cmd === 'off') {
    const r = service.policy.updatePolicy(sessionId, { readMode: 'off', writeMode: 'off' }, 'user', now)
    return r.ok ? ok(`已关闭记忆：${showPolicy()}`) : err(r.error)
  }
  if (cmd === 'on-demand' || cmd === 'auto') {
    const r = service.policy.updatePolicy(sessionId, { readMode: cmd }, 'user', now)
    return r.ok ? ok(`已设置：${showPolicy()}`) : err(r.error)
  }
  if (cmd === 'write') {
    if (!['off', 'candidates', 'auto'].includes(arg)) return err('用法：/memory write off|candidates|auto')
    const r = service.policy.updatePolicy(sessionId, { writeMode: arg }, 'user', now)
    return r.ok ? ok(`已设置：${showPolicy()}`) : err(r.error)
  }
  if (cmd === 'attach') {
    if (!arg) return err('用法：/memory attach <space>')
    const sp = service.policy.getSpace(arg)
    if (!sp) return err(`空间不存在：${arg}。可用：${service.policy.listSpaces().map((s) => s.id).join(', ')}`)
    const readSpaces = [...new Set([...(policy.readSpaces ?? []), arg])]
    const patch = { readSpaces }
    if (policy.readMode === 'off') patch.readMode = 'on-demand'
    const r = service.policy.updatePolicy(sessionId, patch, 'user', now)
    return r.ok ? ok(`已 attach：${arg}。${showPolicy()}`) : err(r.error)
  }
  if (cmd === 'detach') {
    if (!arg) return err('用法：/memory detach <space>')
    const readSpaces = (policy.readSpaces ?? []).filter((s) => s !== arg)
    const patch = { readSpaces }
    if (readSpaces.length === 0) patch.readMode = 'off'
    const r = service.policy.updatePolicy(sessionId, patch, 'user', now)
    return r.ok ? ok(`已 detach：${arg}。${showPolicy()}`) : err(r.error)
  }
  if (cmd === 'write-space') {
    if (!arg) return err('用法：/memory write-space <space>')
    const sp = service.policy.getSpace(arg)
    if (!sp) return err(`空间不存在：${arg}。可用：${service.policy.listSpaces().map((s) => s.id).join(', ')}`)
    const r = service.policy.updatePolicy(sessionId, { writeSpace: arg }, 'user', now)
    return r.ok ? ok(`已设置：${showPolicy()}`) : err(r.error)
  }
  if (cmd === 'spaces') {
    return ok(service.policy.listSpaces().map((s) => `${s.id} [${s.kind}] ${s.description || ''}`).join('\n') || '(无空间)')
  }
  if (cmd === 'space-add') {
    const [id, kind = 'topic', ...rest] = parts
    if (!id) return err('用法：/memory space-add <id> <kind:profile|project|topic|other> [desc...]')
    const r = service.policy.createSpace({ id, kind, description: rest.join(' ') }, now)
    return r.ok ? ok(`空间已就绪：${r.space.id}`) : err(r.error)
  }
  if (cmd === 'approve' || cmd === 'reject') {
    if (!arg) return err(`用法：/memory ${cmd} <id>`)
    const res = cmd === 'approve' ? service.approveMemory(arg) : service.rejectMemory(arg)
    return { kind: res.ok ? 'success' : 'error', text: res.text }
  }
  if (cmd === 'pin' || cmd === 'unpin') {
    if (!arg) return err(`用法：/memory ${cmd} <id>`)
    const res = service.pinMemory(arg, cmd === 'pin')
    return { kind: res.ok ? 'success' : 'error', text: res.text }
  }
  if (cmd === 'forget') {
    if (!arg) return err('用法：/memory forget <id>')
    const res = service.forgetMemory(arg, { actor: 'user', sessionId })
    return { kind: res.ok ? 'success' : 'error', text: res.text }
  }
  if (cmd === 'dream') {
    const summary = service.consolidate()
    return ok(`巩固完成：expired=${summary.expired}, procedures=${summary.proceduresCreated}, reflections=${summary.reflectionsCreated}, retired=${summary.retired}, archived=${summary.archived}`)
  }
  if (cmd === 'procedure') {
    if (!arg) return err('用法：/memory procedure <name> :: <when_to_use> :: <step1; step2; ...>')
    const parts2 = arg.split('::').map((s) => s.trim())
    if (parts2.length < 3) return err('用法：/memory procedure <name> :: <when_to_use> :: <step1; step2; ...>')
    const [name, when, stepsRaw] = parts2
    const steps = stepsRaw.split(/\s*(?:;|；|→|->)\s*/).map((s) => s.trim()).filter(Boolean)
    if (!name || !steps.length) return err('流程需要 name 与至少一步')
    if (!policy.writeSpace) return err('请先 /memory write-space <space>')
    const mem = service.createProcedure({ spaceId: policy.writeSpace, sessionId, proc: { name, whenToUse: when, preconditions: '', steps, pitfalls: '', keywords: [name, when].filter(Boolean).join(' ') }, status: 'active', actor: 'user', now })
    return ok(`已登记流程：${mem.id}（${name}）`)
  }
  if (cmd === 'export-skill') {
    if (!arg) return err('用法：/memory export-skill <procedure-id>')
    const r = service.exportProcedureSkill(arg, { write: Boolean(opts.dataDir), dataDir: opts.dataDir })
    return { kind: r.ok ? 'success' : 'error', text: r.text + '\n' + (r.ok ? r.markdown : '') }
  }
  if (cmd === 'panel') return ok('打开左侧栏「记忆」管理面板；独立管理页在 /selective-memory（若已启用 webServer）')
  return err(`未知命令：${cmd}。输入 /memory help 查看帮助`)
}

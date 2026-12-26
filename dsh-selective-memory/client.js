/**
 * Selective memory — the browser half of `@local/dsh-selective-memory`.
 *
 * Registers a global "Memory" entry in `sidebar.panellist` and its full page
 * in `main`. The page reads and mutates the Host-owned SQLite store through
 * the loopback-only, authentication-protected HTTP routes provided by the
 * Host half, so the sidebar and the standalone `/selective-memory` page share
 * one source of truth.
 *
 * The host theme owns every color. React comes from the module loader table;
 * there are no imports, no build step, and no third-party dependencies.
 *
 * @module @local/dsh-selective-memory/client
 */

window.__ModuleLoader__.load({
  id: '@local/dsh-selective-memory',
  factory: (require) => {
    const React = require('react')
    const { createPortal } = require('react-dom')
    const h = React.createElement
    const { useEffect, useMemo, useRef, useState, useSyncExternalStore } = React

    const NS = 'selectiveMemory'
    const PANEL_ID = 'selective-memory'
    const STATE_URL = '/selective-memory/api/state'
    const ACTION_URL = '/selective-memory/api/action'
    const EMPTY_LIST = []
    const EMPTY_MAP = {}
    const PENDING_STATUSES = ['candidate', 'draft', 'disputed']
    const TAB_IDS = ['review', 'memories', 'spaces', 'activity']
    const KIND_OPTIONS = ['semantic', 'episodic', 'procedural', 'reflective']
    const STATUS_OPTIONS = ['active', 'candidate', 'draft', 'disputed', 'superseded', 'rejected', 'archived', 'retired']
    const SPACE_KIND_OPTIONS = ['topic', 'project', 'profile', 'other']
    const SPACE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/
    const LAST_CONSOLIDATION_KEY = 'dsh.selective-memory.last-consolidation.v1'

    const STRINGS = {
      zh: {
        panel: '记忆',
        title: '选择性记忆',
        subtitle: '默认不记、默认不带。会话级开关在输入区的「记忆」按钮里；这里管理被记住的内容。',
        refresh: '刷新',
        refreshing: '刷新中…',
        tabReview: '待审核',
        tabMemories: '记忆库',
        tabSpaces: '记忆空间',
        tabActivity: '活动记录',
        loading: '正在读取记忆库…',
        retry: '重试',
        errorTitle: '无法读取记忆库',
        errorBody: '请确认本机 DSH 服务仍在运行，然后重试。',
        refreshFailed: '刷新失败：{message}',
        search: '搜索标题、正文或关键词',
        clearSearch: '清空搜索',
        filterKind: '按类型筛选',
        filterStatus: '按状态筛选',
        filterSpace: '按空间筛选',
        allKinds: '全部类型',
        allStatuses: '全部状态',
        allSpaces: '全部空间',
        clearFilters: '清空筛选',
        showingCount: '显示 {shown} / 共 {total} 条',
        showingLoadedCount: '显示 {shown} / 已加载 {loaded} 条（共 {total} 条）',
        libraryLimited: '这里只加载了最近 {shown} 条，共 {total} 条记忆；更早的记忆未参与本页的搜索和筛选。',
        emptyMemoriesTitle: '还没有记忆',
        emptyMemoriesBody: '在会话里用 /remember 明确记一条，或开启写入模式收集候选。',
        emptyFilteredTitle: '没有匹配的记忆',
        emptyFilteredBody: '换一个搜索词或筛选条件，或者清空全部筛选。',
        reviewHint: '候选、草稿反思和待裁决的冲突会停在这里。批准后才会参与召回；拒绝后不再使用。',
        reviewLimited: '仅显示最近 {shown} 条，共 {total} 条待审核。',
        reviewEmptyTitle: '没有待审核的记忆',
        reviewEmptyBody: '当会话写入候选、起草反思或遇到冲突时，它们会出现在这里。',
        kindSemantic: '语义事实',
        kindEpisodic: '情景经历',
        kindProcedural: '程序流程',
        kindReflective: '反思规律',
        kindWorking: '工作记忆',
        statusActive: '活跃',
        statusCandidate: '待批准',
        statusDraft: '草稿',
        statusDisputed: '有争议',
        statusSuperseded: '已替代',
        statusRejected: '已拒绝',
        statusArchived: '已归档',
        statusRetired: '已停用',
        pinned: '置顶',
        approve: '批准',
        reject: '拒绝',
        pin: '置顶',
        unpin: '取消置顶',
        challenge: '标记争议',
        delete: '删除',
        confidence: '置信 {value}',
        importance: '重要 {value}',
        usedTimes: '召回 {n} 次',
        updatedAt: '更新于 {time}',
        untitled: '未命名记忆',
        actionOn: '{action}：{title}',
        confirm: '确认',
        cancel: '取消',
        close: '关闭',
        deleteTitle: '删除这条记忆？',
        deleteBody: '「{title}」将从本机记忆库永久删除，无法恢复。',
        deleteConfirm: '删除',
        rejectTitle: '拒绝这条待审核记忆？',
        rejectBody: '「{title}」会被标记为已拒绝，不再参与召回。记录保留用于审计，但面板不提供恢复；如需重新启用，请使用命令行或直接处理数据。',
        rejectConfirm: '拒绝',
        challengeTitle: '把这条反思标记为争议？',
        challengeBody: '「{title}」的置信度会降低，并停止注入，直到你重新批准。',
        challengeConfirm: '标记争议',
        approved: '已批准「{title}」',
        rejected: '已拒绝「{title}」',
        pinnedDone: '已置顶「{title}」',
        unpinnedDone: '已取消置顶「{title}」',
        deletedDone: '已删除「{title}」',
        challengedDone: '已标记争议：「{title}」',
        spaceHint: '记忆按空间隔离；只有附加到会话的空间才会被读取或写入。',
        newSpace: '新增空间',
        spaceId: '空间 ID',
        spaceIdPlaceholder: '例如 topic:reading',
        spaceIdHint: '必须以字母或数字开头，共 1–64 位，可用字母、数字或 . _ : -',
        spaceIdRequired: '请填写空间 ID。',
        spaceIdInvalid: '空间 ID 必须以字母或数字开头，只能包含字母、数字或 . _ : -，长度 1–64 位。',
        spaceKind: '类型',
        spaceDescription: '说明（可选）',
        spaceDescriptionPlaceholder: '这个空间记什么',
        createSpace: '创建空间',
        creatingSpace: '正在创建…',
        spaceCreated: '已创建记忆空间 {id}',
        spaceExisted: '记忆空间 {id} 已存在',
        spaceCount: '共 {total} 条 · 活跃 {active} · 待审核 {pending}',
        spaceCreatedAt: '创建于 {time}',
        noDescription: '暂无说明',
        noSpaces: '还没有记忆空间。',
        spaceKindProfile: '个人',
        spaceKindProject: '项目',
        spaceKindTopic: '主题',
        spaceKindOther: '其他',
        maintenanceTitle: '巩固与整理',
        maintenanceBody: '立即运行一次巩固：清理过期的候选，推断可复用的流程与反思，并归档长期未使用的记忆。',
        consolidate: '立即巩固',
        consolidating: '正在巩固…',
        consolidated: '巩固完成：新增流程 {procedures} 条，新增反思 {reflections} 条；过期候选 {expired} 条，停用 {retired} 条，归档 {archived} 条。',
        lastConsolidation: '上次巩固：{time}；新增流程 {procedures} 条，新增反思 {reflections} 条，过期候选 {expired} 条，停用 {retired} 条，归档 {archived} 条。',
        windowsTitle: '抽取窗口',
        windowsHint: '多轮内容在空闲、压缩或会话结束等边界才合并抽取。最近 {total} 个窗口：收集中 {open}，待抽取 {ready}，失败 {failed}。',
        windowsEmpty: '还没有抽取窗口。',
        colWindow: '窗口',
        colWindowStatus: '状态',
        colTurns: '轮数',
        colAttempts: '尝试',
        colWindowError: '最后错误',
        colActions: '操作',
        windowStatusOpen: '收集中',
        windowStatusReady: '待抽取',
        windowStatusProcessing: '抽取中',
        windowStatusDone: '已完成',
        windowStatusFailed: '失败',
        retryWindow: '重试',
        discardWindow: '丢弃',
        windowRetried: '已安排重试抽取窗口。',
        windowDiscarded: '已丢弃抽取窗口。',
        discardWindowTitle: '丢弃抽取窗口？',
        discardWindowBody: '将丢弃该窗口保存的对话快照；已经写入的记忆不受影响。',
        discardWindowConfirm: '丢弃',
        policiesTitle: '最近会话策略',
        policiesHint: '只显示最近 30 个会话；每个会话的读写开关与附加空间互相独立。',
        policiesEmpty: '还没有会话策略记录。',
        colSession: '会话',
        colReadMode: '读取',
        colWriteMode: '写入',
        colQuota: '配额',
        colSpaces: '空间',
        colUpdatedAt: '更新时间',
        colTime: '时间',
        colMemoryCount: '记忆条数',
        colTokens: 'Tokens',
        colLatency: '耗时',
        colInjectionForm: '方式',
        injectionFormAuto: '自动',
        injectionFormManual: '手动',
        colAction: '动作',
        colMemory: '记忆',
        colActor: '执行者',
        colDetail: '详情',
        readSpaces: '读取',
        writeSpace: '写入',
        injectionsTitle: '最近注入',
        injectionsHint: '显示最近 50 次注入，包括每次注入的会话与记忆 ID。',
        injectionsEmpty: '还没有注入记录。',
        eventsTitle: '最近审计事件',
        eventsHint: '显示最近 50 条写入、审批、删除与整理记录。',
        eventsEmpty: '还没有审计记录。',
        eventCreate: '创建',
        eventUpdate: '更新',
        eventApprove: '批准',
        eventDelete: '删除',
        eventReject: '拒绝',
        eventDispute: '争议',
        eventSupersede: '替代',
        eventArchive: '归档',
        eventRetire: '停用',
        eventExportSkill: '导出 Skill',
        eventRestore: '恢复',
        eventReopen: '退回候选',
        eventDemote: '降级',
        eventExtractFailed: '抽取失败',
        eventWindowDiscarded: '丢弃窗口',
        eventRecallTimeout: '召回超时',
        actorUser: '用户',
        actorSystem: '系统',
        actorModel: '模型',
        actorConsolidator: '巩固器',
        modeOff: '关闭',
        modeOnDemand: '按需',
        modeAuto: '自动',
        modeCandidates: '先入候选',
        composerPill: '记忆',
        composerPillSelected: '记忆，已选 {count} 条',
        composerPickTitle: '选择记忆',
        composerSettings: '会话设置',
        composerBack: '返回选择',
        composerPickHint: '只用于下一条消息',
        composerSearch: '搜索记忆…',
        composerSearchLabel: '搜索可带入的记忆',
        composerLoading: '正在读取记忆…',
        composerReadOff: '读取已关闭。到「会话设置」选择读取空间。',
        composerSelectedSummary: '本轮已选 {count} / {max}',
        composerClear: '清空',
        composerRemove: '移除 {title}',
        composerSelectedGroup: '本轮选择的记忆',
        composerNoMemories: '还没有可带入的记忆',
        composerNoMatches: '没有匹配的记忆',
        composerNoMatchesHint: '换个关键词，或确认读取空间和读取设置。',
        composerReadSpaces: '读取空间',
        composerReadSpacesHint: '只在勾选的空间里读取。',
        composerReadMode: '读取方式',
        composerReadEnabled: '读取记忆',
        composerReadEnabledHint: '关闭后，本会话不读取，也不带入记忆。',
        composerReadAuto: '自动带入',
        composerReadAutoHint: '开启后按当前消息自动召回；关闭时仍可手动选择或搜索记忆。',
        composerWriteSpace: '写入空间',
        composerWriteSpaceNone: '未选择',
        composerWriteEnabled: '自动收集',
        composerWriteEnabledHint: '自动提取的内容先进入「待审核」，批准后才可能被召回。',
        composerWriteHint: '明确说“记住…”仍可写入，不受这个开关影响。',
        composerWriteAutoNote: '当前为自动写入（由命令设置）。切换本开关会改为待审核或关闭。',
        composerWriteSpaceRequired: '先选择写入空间，才能开启自动收集。',
        composerNoSpaces: '还没有记忆空间，请先在左侧「记忆」页新建。',
        composerEphemeral: '当前会话是临时会话，不读取也不写入记忆。',
        composerSelectionLimit: '本轮最多选择 {count} 条记忆。',
        composerSpaceRequired: '先勾选至少一个读取空间。',
        composerSettingSaved: '这些设置只影响当前会话，更改立即保存。',
        errorAuth: '登录状态已失效，请重新加载 DSH 页面。',
        errorForbidden: '当前页面无权访问本机记忆库。',
        errorNetwork: '无法连接本机记忆服务。',
        errorBadResponse: '记忆服务返回了无法识别的响应。',
        errorNotFound: '这条记忆已经不存在，列表已更新。',
        errorBadStatus: '这条记忆的当前状态不能执行该操作。',
        actionFailed: '操作失败。',
      },
      en: {
        panel: 'Memory',
        title: 'Selective memory',
        subtitle: 'Off by default. Use the Memory button in the composer for this session; manage what has been kept here.',
        refresh: 'Refresh',
        refreshing: 'Refreshing…',
        tabReview: 'Review',
        tabMemories: 'Library',
        tabSpaces: 'Spaces',
        tabActivity: 'Activity',
        loading: 'Loading memory…',
        retry: 'Retry',
        errorTitle: 'Could not load memory',
        errorBody: 'Make sure the local DSH host is still running, then try again.',
        refreshFailed: 'Refresh failed: {message}',
        search: 'Search title, text, or keywords',
        clearSearch: 'Clear search',
        filterKind: 'Filter by kind',
        filterStatus: 'Filter by status',
        filterSpace: 'Filter by space',
        allKinds: 'All kinds',
        allStatuses: 'All statuses',
        allSpaces: 'All spaces',
        clearFilters: 'Clear filters',
        showingCount: 'Showing {shown} of {total}',
        showingLoadedCount: 'Showing {shown} / {loaded} loaded ({total} total)',
        libraryLimited: 'Only the newest {shown} of {total} memories are loaded here; older memories are not searched or filtered on this page.',
        emptyMemoriesTitle: 'No memories yet',
        emptyMemoriesBody: 'Use /remember in a session to save one explicitly, or enable write mode to collect candidates.',
        emptyFilteredTitle: 'No matching memories',
        emptyFilteredBody: 'Try another search or filter, or clear them all.',
        reviewHint: 'Candidates, draft reflections, and unresolved conflicts wait here. Approve to make them eligible for recall; reject to stop using them.',
        reviewLimited: 'Showing the {shown} most recent items of {total} awaiting review.',
        reviewEmptyTitle: 'Nothing to review',
        reviewEmptyBody: 'Candidates, draft reflections, and conflicts appear here when sessions write them.',
        kindSemantic: 'Semantic fact',
        kindEpisodic: 'Episode',
        kindProcedural: 'Procedure',
        kindReflective: 'Reflection',
        kindWorking: 'Working memory',
        statusActive: 'Active',
        statusCandidate: 'Pending',
        statusDraft: 'Draft',
        statusDisputed: 'Disputed',
        statusSuperseded: 'Superseded',
        statusRejected: 'Rejected',
        statusArchived: 'Archived',
        statusRetired: 'Retired',
        pinned: 'Pinned',
        approve: 'Approve',
        reject: 'Reject',
        pin: 'Pin',
        unpin: 'Unpin',
        challenge: 'Mark disputed',
        delete: 'Delete',
        confidence: 'Confidence {value}',
        importance: 'Importance {value}',
        usedTimes: 'Recalled {n} times',
        updatedAt: 'Updated {time}',
        untitled: 'Untitled memory',
        actionOn: '{action}: {title}',
        confirm: 'Confirm',
        cancel: 'Cancel',
        close: 'Close',
        deleteTitle: 'Delete this memory?',
        deleteBody: '“{title}” will be permanently removed from the local memory store. This cannot be undone.',
        deleteConfirm: 'Delete',
        rejectTitle: 'Reject this pending memory?',
        rejectBody: '“{title}” will be marked rejected and will no longer be recalled. It stays for audit purposes, but this panel cannot restore it; use a command or edit the store directly to re-enable it.',
        rejectConfirm: 'Reject',
        challengeTitle: 'Mark this reflection as disputed?',
        challengeBody: '“{title}” loses confidence and stops being injected until you approve it again.',
        challengeConfirm: 'Mark disputed',
        approved: 'Approved “{title}”',
        rejected: 'Rejected “{title}”',
        pinnedDone: 'Pinned “{title}”',
        unpinnedDone: 'Unpinned “{title}”',
        deletedDone: 'Deleted “{title}”',
        challengedDone: 'Marked disputed: “{title}”',
        spaceHint: 'Memory is isolated by space. A session can read or write only spaces explicitly attached to it.',
        newSpace: 'New space',
        spaceId: 'Space ID',
        spaceIdPlaceholder: 'e.g. topic:reading',
        spaceIdHint: 'Must start with a letter or digit; 1–64 characters from letters, digits, or . _ : -',
        spaceIdRequired: 'Enter a space ID.',
        spaceIdInvalid: 'A space ID must start with a letter or digit and contain 1–64 letters, digits, or . _ : -',
        spaceKind: 'Kind',
        spaceDescription: 'Description (optional)',
        spaceDescriptionPlaceholder: 'What belongs in this space',
        createSpace: 'Create space',
        creatingSpace: 'Creating…',
        spaceCreated: 'Created memory space {id}',
        spaceExisted: 'Memory space {id} already exists',
        spaceCount: '{total} total · {active} active · {pending} pending',
        spaceCreatedAt: 'Created {time}',
        noDescription: 'No description',
        noSpaces: 'No memory spaces yet.',
        spaceKindProfile: 'Personal',
        spaceKindProject: 'Project',
        spaceKindTopic: 'Topic',
        spaceKindOther: 'Other',
        maintenanceTitle: 'Consolidate and tidy',
        maintenanceBody: 'Run consolidation now: expire stale candidates, infer reusable procedures and reflections, and archive memories unused for a long time.',
        consolidate: 'Consolidate now',
        consolidating: 'Consolidating…',
        consolidated: 'Consolidation finished: {procedures} new procedures and {reflections} new reflections; {expired} expired candidates, {retired} retired, and {archived} archived.',
        lastConsolidation: 'Last consolidation: {time}; {procedures} new procedures, {reflections} new reflections, {expired} expired candidates, {retired} retired, archived {archived}.',
        windowsTitle: 'Extraction windows',
        windowsHint: 'Multi-turn content is extracted together only at idle, compaction, or session-end boundaries. Recent {total} windows: {open} collecting, {ready} ready, {failed} failed.',
        windowsEmpty: 'No extraction windows yet.',
        colWindow: 'Window',
        colWindowStatus: 'Status',
        colTurns: 'Turns',
        colAttempts: 'Attempts',
        colWindowError: 'Last error',
        colActions: 'Actions',
        windowStatusOpen: 'Collecting',
        windowStatusReady: 'Ready',
        windowStatusProcessing: 'Extracting',
        windowStatusDone: 'Done',
        windowStatusFailed: 'Failed',
        retryWindow: 'Retry',
        discardWindow: 'Discard',
        windowRetried: 'Retry scheduled for the extraction window.',
        windowDiscarded: 'The extraction window was discarded.',
        discardWindowTitle: 'Discard extraction window?',
        discardWindowBody: 'The saved conversation snapshot for this window will be discarded; memories already written are not affected.',
        discardWindowConfirm: 'Discard',
        policiesTitle: 'Recent session policies',
        policiesHint: 'Shows the 30 most recent sessions; each session has its own read and write switches and attached spaces.',
        policiesEmpty: 'No session policies yet.',
        colSession: 'Session',
        colReadMode: 'Read',
        colWriteMode: 'Write',
        colQuota: 'Quota',
        colSpaces: 'Spaces',
        colUpdatedAt: 'Updated',
        colTime: 'Time',
        colMemoryCount: 'Memories',
        colTokens: 'Tokens',
        colLatency: 'Latency',
        colInjectionForm: 'Mode',
        injectionFormAuto: 'Auto',
        injectionFormManual: 'Manual',
        colAction: 'Action',
        colMemory: 'Memory',
        colActor: 'Actor',
        colDetail: 'Detail',
        readSpaces: 'Read',
        writeSpace: 'Write',
        injectionsTitle: 'Recent injections',
        injectionsHint: 'Shows the 50 most recent injections, including the session and memory IDs for each.',
        injectionsEmpty: 'No injections yet.',
        eventsTitle: 'Recent audit events',
        eventsHint: 'Shows the 50 most recent creates, approvals, deletes, and consolidation changes.',
        eventsEmpty: 'No audit events yet.',
        eventCreate: 'Create',
        eventUpdate: 'Update',
        eventApprove: 'Approve',
        eventDelete: 'Delete',
        eventReject: 'Reject',
        eventDispute: 'Dispute',
        eventSupersede: 'Supersede',
        eventArchive: 'Archive',
        eventRetire: 'Retire',
        eventExportSkill: 'Export skill',
        eventRestore: 'Restore',
        eventReopen: 'Return to candidates',
        eventDemote: 'Demote',
        eventExtractFailed: 'Extraction failed',
        eventWindowDiscarded: 'Discard window',
        eventRecallTimeout: 'Recall timed out',
        actorUser: 'User',
        actorSystem: 'System',
        actorModel: 'Model',
        actorConsolidator: 'Consolidator',
        modeOff: 'Off',
        modeOnDemand: 'On demand',
        modeAuto: 'Auto',
        modeCandidates: 'Candidates first',
        composerPill: 'Memory',
        composerPillSelected: 'Memory, {count} selected',
        composerPickTitle: 'Choose memory',
        composerSettings: 'Session settings',
        composerBack: 'Back to memory',
        composerPickHint: 'For your next message only',
        composerSearch: 'Search memories…',
        composerSearchLabel: 'Search memories to include',
        composerLoading: 'Loading memories…',
        composerReadOff: 'Reading is off. Choose readable spaces in Session settings.',
        composerSelectedSummary: 'Selected {count} / {max}',
        composerClear: 'Clear',
        composerRemove: 'Remove {title}',
        composerSelectedGroup: 'Memories selected for this message',
        composerNoMemories: 'No memories available to include',
        composerNoMatches: 'No matching memories',
        composerNoMatchesHint: 'Try another search, or check the readable spaces and settings.',
        composerReadSpaces: 'Readable spaces',
        composerReadSpacesHint: 'Read only from checked spaces.',
        composerReadMode: 'Reading mode',
        composerReadEnabled: 'Read memory',
        composerReadEnabledHint: 'When off, this session reads nothing and adds no memories.',
        composerReadAuto: 'Recall automatically',
        composerReadAutoHint: 'Recalls relevant memories for each message. When off, you can still pick memories or search.',
        composerWriteSpace: 'Write space',
        composerWriteSpaceNone: 'Not selected',
        composerWriteEnabled: 'Automatic capture',
        composerWriteEnabledHint: 'Automatic extractions go to Review and are used only after approval.',
        composerWriteHint: 'An explicit “remember…” request can still write memory regardless of this switch.',
        composerWriteAutoNote: 'Write mode is currently Auto (set by command). Toggling this switch changes it to the review queue or Off.',
        composerWriteSpaceRequired: 'Choose a write space before enabling automatic capture.',
        composerNoSpaces: 'No memory spaces yet. Create one in the Memory page on the left.',
        composerEphemeral: 'This is a temporary session: memory is neither read nor written.',
        composerSelectionLimit: 'You can select at most {count} memories for one message.',
        composerSpaceRequired: 'Choose at least one readable space first.',
        composerSettingSaved: 'These settings apply only to this session and save immediately.',
        errorAuth: 'The login session expired. Reload the DSH page.',
        errorForbidden: 'This page cannot access the local memory store.',
        errorNetwork: 'Could not reach the local memory service.',
        errorBadResponse: 'The memory service returned an unreadable response.',
        errorNotFound: 'That memory no longer exists; the list has been updated.',
        errorBadStatus: 'This memory cannot perform that action in its current state.',
        actionFailed: 'The action failed.',
      },
    }

    // ── small utilities ───────────────────────────────────────────────────

    function createSignal(initial) {
      let value = initial
      const listeners = new Set()
      return {
        get() { return value },
        set(next) {
          if (Object.is(next, value)) return
          value = next
          for (const listener of [...listeners]) listener()
        },
        subscribe(listener) {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
      }
    }

    const dateFormatCache = new Map()

    function dateFormatter(locale, withTime) {
      const key = (locale || '') + '|' + (withTime ? 'datetime' : 'date')
      let formatter = dateFormatCache.get(key)
      if (formatter !== undefined) return formatter
      const options = withTime
        ? { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }
        : { year: 'numeric', month: 'short', day: 'numeric' }
      try {
        formatter = new Intl.DateTimeFormat(locale || undefined, options)
      } catch (_error) {
        formatter = new Intl.DateTimeFormat(undefined, options)
      }
      dateFormatCache.set(key, formatter)
      return formatter
    }

    function formatDate(ms, locale, withTime = false) {
      const value = Number(ms)
      if (!Number.isFinite(value) || value <= 0) return '—'
      try {
        return dateFormatter(locale, withTime).format(new Date(value))
      } catch (_error) {
        return '—'
      }
    }

    function fullDate(ms, locale) {
      const value = Number(ms)
      if (!Number.isFinite(value) || value <= 0) return '—'
      try {
        return new Date(value).toLocaleString(locale || undefined)
      } catch (_error) {
        return ''
      }
    }

    function shortId(value, max = 10) {
      const text = String(value ?? '')
      return text.length > max ? text.slice(0, max) + '…' : text
    }

    function truncate(value, max = 80) {
      const text = String(value ?? '').replace(/\s+/g, ' ').trim()
      return text.length > max ? text.slice(0, Math.max(1, max - 1)) + '…' : text
    }

    function percent(value) {
      const number = Number(value)
      if (!Number.isFinite(number)) return '—'
      return Math.round(number * 100) + '%'
    }

    function isPending(memory) {
      return memory !== null && typeof memory === 'object' && PENDING_STATUSES.includes(memory.status)
    }

    function memoryTitle(memory, t) {
      const title = String(memory?.title ?? '').trim()
      if (title !== '') return title
      const fromBody = truncate(memory?.body, 48)
      return fromBody !== '' ? fromBody : t('untitled')
    }

    function shortBody(memory) {
      const body = String(memory?.body ?? '').trim()
      return body
    }

    function kindLabel(t, kind) {
      if (kind === 'semantic') return t('kindSemantic')
      if (kind === 'episodic') return t('kindEpisodic')
      if (kind === 'procedural') return t('kindProcedural')
      if (kind === 'reflective') return t('kindReflective')
      if (kind === 'working') return t('kindWorking')
      return String(kind ?? '')
    }

    function statusLabel(t, status) {
      if (status === 'active') return t('statusActive')
      if (status === 'candidate') return t('statusCandidate')
      if (status === 'draft') return t('statusDraft')
      if (status === 'disputed') return t('statusDisputed')
      if (status === 'superseded') return t('statusSuperseded')
      if (status === 'rejected') return t('statusRejected')
      if (status === 'archived') return t('statusArchived')
      if (status === 'retired') return t('statusRetired')
      return String(status ?? '')
    }

    function statusTone(status) {
      if (status === 'active') return 'good'
      if (status === 'candidate' || status === 'draft') return 'warn'
      if (status === 'disputed') return 'bad'
      return 'muted'
    }

    function spaceKindLabel(t, kind) {
      if (kind === 'profile') return t('spaceKindProfile')
      if (kind === 'project') return t('spaceKindProject')
      if (kind === 'topic') return t('spaceKindTopic')
      if (kind === 'other') return t('spaceKindOther')
      return String(kind ?? '')
    }

    function readModeLabel(t, mode) {
      if (mode === 'off') return t('modeOff')
      if (mode === 'on-demand') return t('modeOnDemand')
      if (mode === 'auto') return t('modeAuto')
      return String(mode ?? '')
    }

    function writeModeLabel(t, mode) {
      if (mode === 'off') return t('modeOff')
      if (mode === 'candidates') return t('modeCandidates')
      if (mode === 'auto') return t('modeAuto')
      return String(mode ?? '')
    }

    function injectionFormLabel(t, form) {
      return form === 'manual' ? t('injectionFormManual') : t('injectionFormAuto')
    }

    function eventActionLabel(t, action) {
      if (action === 'create') return t('eventCreate')
      if (action === 'update') return t('eventUpdate')
      if (action === 'approve') return t('eventApprove')
      if (action === 'delete') return t('eventDelete')
      if (action === 'reject') return t('eventReject')
      if (action === 'dispute') return t('eventDispute')
      if (action === 'supersede') return t('eventSupersede')
      if (action === 'archive') return t('eventArchive')
      if (action === 'retire') return t('eventRetire')
      if (action === 'export-skill') return t('eventExportSkill')
      if (action === 'restore') return t('eventRestore')
      if (action === 'reopen') return t('eventReopen')
      if (action === 'demote') return t('eventDemote')
      if (action === 'extract-failed') return t('eventExtractFailed')
      if (action === 'window-discarded') return t('eventWindowDiscarded')
      if (action === 'recall-timeout') return t('eventRecallTimeout')
      return String(action ?? '')
    }

    function windowStatusText(t, status) {
      if (status === 'open') return t('windowStatusOpen')
      if (status === 'ready') return t('windowStatusReady')
      if (status === 'processing') return t('windowStatusProcessing')
      if (status === 'done') return t('windowStatusDone')
      if (status === 'failed') return t('windowStatusFailed')
      return String(status ?? '')
    }

    function actorLabel(t, actor) {
      if (actor === 'user') return t('actorUser')
      if (actor === 'system') return t('actorSystem')
      if (actor === 'model') return t('actorModel')
      if (actor === 'consolidator') return t('actorConsolidator')
      return String(actor ?? '')
    }

    function tabLabel(t, id) {
      if (id === 'review') return t('tabReview')
      if (id === 'memories') return t('tabMemories')
      if (id === 'spaces') return t('tabSpaces')
      return t('tabActivity')
    }

    function detailText(detail) {
      if (detail === null || detail === undefined) return '—'
      try {
        const text = JSON.stringify(detail)
        if (text === undefined || text === 'null' || text === '{}') return '—'
        return text
      } catch (_error) {
        return '—'
      }
    }

    function errorText(t, error) {
      if (!error) return t('actionFailed')
      if (error.code === 'AUTH') return t('errorAuth')
      if (error.code === 'FORBIDDEN') return t('errorForbidden')
      if (error.code === 'NETWORK') return t('errorNetwork')
      if (error.code === 'BAD_RESPONSE') return t('errorBadResponse')
      if (error.code === 'NOT_FOUND') return t('errorNotFound')
      if (error.code === 'BAD_STATUS') return t('errorBadStatus')
      const message = String(error.message ?? '').trim()
      return message !== '' ? message : t('actionFailed')
    }

    function actionErrorText(t, result) {
      if (result?.code === 'NOT_FOUND') return t('errorNotFound')
      if (result?.code === 'BAD_STATUS') return t('errorBadStatus')
      const message = String(result?.error ?? result?.text ?? '').trim()
      return message !== '' ? message : t('actionFailed')
    }

    async function panelRequest(url, init) {
      let response
      try {
        response = await fetch(url, init)
      } catch (cause) {
        const error = new Error(String(cause?.message || 'network error'))
        error.code = 'NETWORK'
        throw error
      }
      let payload = null
      try {
        payload = await response.json()
      } catch (_error) {
        payload = null
      }
      if (!response.ok) {
        const error = new Error(String(payload?.error || payload?.text || ('HTTP ' + String(response.status))))
        error.status = response.status
        error.code = response.status === 401 ? 'AUTH' : response.status === 403 ? 'FORBIDDEN' : 'HTTP'
        throw error
      }
      if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
        const error = new Error('invalid response')
        error.code = 'BAD_RESPONSE'
        throw error
      }
      return payload
    }

    function fetchPanelState() {
      return panelRequest(STATE_URL, {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { accept: 'application/json' },
      })
    }

    function postPanelAction(payload) {
      return panelRequest(ACTION_URL, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })
    }

    const COMPOSER_STATE_URL = '/selective-memory/api/session'
    const composerSignals = new Map()

    function composerSignal(sessionId) {
      const key = String(sessionId ?? '')
      let signal = composerSignals.get(key)
      if (signal === undefined) {
        signal = createSignal(0)
        composerSignals.set(key, signal)
      }
      return signal
    }

    function notifyComposerChange(sessionId) {
      const signal = composerSignal(sessionId)
      signal.set(signal.get() + 1)
    }

    function fetchComposerState(sessionId, query = '') {
      const url = COMPOSER_STATE_URL + '?sessionId=' + encodeURIComponent(String(sessionId ?? '')) + '&q=' + encodeURIComponent(String(query ?? ''))
      return panelRequest(url, {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { accept: 'application/json' },
      })
    }

    function useComposerData(sessionId, query = '') {
      const signal = useMemo(() => composerSignal(sessionId), [sessionId])
      const revision = useSyncExternalStore(signal.subscribe, signal.get)
      const [data, setData] = useState(null)
      const [loading, setLoading] = useState(true)
      const [error, setError] = useState(null)
      useEffect(() => {
        let cancelled = false
        setLoading(true)
        fetchComposerState(sessionId, query).then((next) => {
          if (cancelled) return
          if (next && next.ok) { setData(next); setError(null) }
          else { setError({ message: String(next?.error ?? ''), code: next?.code }) }
        }).catch((cause) => {
          if (!cancelled) setError(cause)
        }).finally(() => {
          if (!cancelled) setLoading(false)
        })
        return () => { cancelled = true }
      }, [sessionId, query, revision])
      return { data, loading, error }
    }

    function readLastConsolidation() {
      try {
        const raw = window.localStorage.getItem(LAST_CONSOLIDATION_KEY)
        if (!raw) return null
        const value = JSON.parse(raw)
        if (!value || !Number.isFinite(Number(value.at)) || !value.summary || typeof value.summary !== 'object') return null
        return {
          at: Number(value.at),
          summary: {
            proceduresCreated: Number(value.summary.proceduresCreated) || 0,
            reflectionsCreated: Number(value.summary.reflectionsCreated) || 0,
            expired: Number(value.summary.expired) || 0,
            retired: Number(value.summary.retired) || 0,
            archived: Number(value.summary.archived) || 0,
          },
        }
      } catch (_error) {
        return null
      }
    }

    function writeLastConsolidation(value) {
      try {
        window.localStorage.setItem(LAST_CONSOLIDATION_KEY, JSON.stringify(value))
      } catch (_error) {
        // A blocked browser storage does not make the consolidation itself fail.
      }
    }

    // ── glyphs ────────────────────────────────────────────────────────────

    const GLYPHS = {
      pin: ['M8 1.9c1.9 0 3.5 1.5 3.5 3.4 0 1.3-.7 2.4-1.7 3l.7 3H5.5l.7-3a3.5 3.5 0 0 1-1.7-3C4.5 3.4 6.1 1.9 8 1.9Z', 'M8 11.3v2.6'],
      search: ['M7 2.8a4.2 4.2 0 1 1 0 8.4 4.2 4.2 0 0 1 0-8.4Z', 'M10.1 10.1 13.6 13.6'],
      close: ['M4 4l8 8', 'M12 4l-8 8'],
      chevron: ['M3.3 6 8 10.7 12.7 6'],
      check: ['M3.4 8.2 6.4 11.2 12.6 4.7'],
      back: ['M9.3 3.2 4.5 8l4.8 4.8'],
    }

    function Glyph({ name, size = 16 }) {
      const paths = GLYPHS[name]
      if (paths === undefined) return null
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true', focusable: 'false', style: { display: 'block', flex: 'none' } },
        paths.map((d, index) => h('path', {
          key: index,
          d,
          stroke: 'currentColor',
          strokeWidth: 1.25,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        })),
      )
    }

    /** The sidebar glyph: a checked card with a card behind it. */
    function MemoryIcon({ size = 16 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true', focusable: 'false', style: { display: 'block', flex: 'none' } },
        h('path', { d: 'M4.4 4.3V3.3c0-.8.6-1.4 1.4-1.4h6.4c.8 0 1.4.6 1.4 1.4v7.6c0 .8-.6 1.4-1.4 1.4h-.8', stroke: 'currentColor', strokeWidth: 1.2, strokeLinejoin: 'round' }),
        h('rect', { x: 2.4, y: 4.6, width: 8.8, height: 9.1, rx: 1.7, stroke: 'currentColor', strokeWidth: 1.2 }),
        h('path', { d: 'M4.7 9.1 6.2 10.6 9 7.8', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round', strokeLinejoin: 'round' }),
      )
    }

    // ── shared pieces ─────────────────────────────────────────────────────

    function ButtonContent({ busy, label }) {
      return h(
        'span',
        { className: 'sm-btn-content' },
        busy ? h('span', { className: 'sm-spinner', 'aria-hidden': 'true' }) : null,
        h('span', null, label),
      )
    }

    function TabBar({ t, tab, counts, onChange }) {
      function move(event, id) {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
        event.preventDefault()
        const index = TAB_IDS.indexOf(id)
        const next = event.key === 'Home'
          ? TAB_IDS[0]
          : event.key === 'End'
            ? TAB_IDS[TAB_IDS.length - 1]
            : TAB_IDS[(index + (event.key === 'ArrowRight' ? 1 : TAB_IDS.length - 1)) % TAB_IDS.length]
        onChange(next)
        window.requestAnimationFrame(() => document.getElementById('sm-tab-' + next)?.focus())
      }

      return h(
        'div',
        { className: 'sm-tabs', role: 'tablist', 'aria-label': t('title') },
        TAB_IDS.map((id) => {
          const count = counts[id]
          const hasCount = typeof count === 'number'
          const attention = id === 'review' && hasCount && count > 0
          return h(
            'button',
            {
              key: id,
              id: 'sm-tab-' + id,
              type: 'button',
              role: 'tab',
              'aria-selected': tab === id,
              'aria-controls': tab === id ? 'sm-panel-' + id : undefined,
              tabIndex: tab === id ? 0 : -1,
              className: 'sm-tab' + (tab === id ? ' is-active' : ''),
              onClick: () => onChange(id),
              onKeyDown: (event) => move(event, id),
            },
            h('span', null, tabLabel(t, id)),
            hasCount ? h('span', { className: 'sm-tab-count' + (attention ? ' is-attention' : '') }, String(count)) : null,
          )
        }),
      )
    }

    function EmptyState({ title, body, actionLabel, onAction }) {
      return h(
        'div',
        { className: 'sm-empty' },
        h('p', { className: 'sm-empty-title' }, title),
        body ? h('p', { className: 'sm-empty-body' }, body) : null,
        actionLabel ? h('button', { type: 'button', className: 'sm-link-button', onClick: onAction }, actionLabel) : null,
      )
    }

    function MemoryItem({ t, locale, memory, busyKey, onApprove, onReject, onPin, onChallenge, onDelete }) {
      const id = memory.id
      const title = memoryTitle(memory, t)
      const display = truncate(title, 52)
      const body = shortBody(memory)
      const pending = isPending(memory)
      const pinned = memory.injectPolicy === 'pinned'
      const busyApprove = busyKey === 'approve:' + id
      const busyPin = busyKey === 'pin:' + id || busyKey === 'unpin:' + id

      function actionButton(key, labelKey, variant, busy, onClick) {
        const label = t(labelKey)
        return h(
          'button',
          {
            key,
            type: 'button',
            className: 'sm-btn sm-btn-sm' + (variant ? ' ' + variant : ''),
            'aria-label': t('actionOn', { action: label, title: display }),
            'aria-busy': busy ? 'true' : undefined,
            disabled: busy,
            onClick,
          },
          h(ButtonContent, { busy, label }),
        )
      }

      const buttons = []
      if (pending) {
        buttons.push(actionButton('approve', 'approve', 'sm-btn-primary', busyApprove, onApprove))
        buttons.push(actionButton('reject', 'reject', '', false, onReject))
      }
      if (memory.status === 'active' && memory.kind === 'semantic') {
        buttons.push(actionButton('pin', pinned ? 'unpin' : 'pin', '', busyPin, onPin))
      }
      if (memory.status === 'active' && memory.kind === 'reflective') {
        buttons.push(actionButton('challenge', 'challenge', '', false, onChallenge))
      }
      buttons.push(actionButton('delete', 'delete', 'sm-btn-danger', false, onDelete))

      const meta = [
        h('span', { key: 'confidence' }, t('confidence', { value: percent(memory.confidence) })),
        h('span', { key: 'importance' }, t('importance', { value: percent(memory.importance) })),
        h('time', {
          key: 'updated',
          dateTime: Number.isFinite(Number(memory.updatedAt)) ? new Date(Number(memory.updatedAt)).toISOString() : undefined,
          title: fullDate(memory.updatedAt, locale),
        }, t('updatedAt', { time: formatDate(memory.updatedAt, locale) })),
      ]
      if (Number(memory.useCount) > 0) meta.push(h('span', { key: 'uses' }, t('usedTimes', { n: Number(memory.useCount) })))

      return h(
        'article',
        { className: 'sm-item' + (pending ? ' is-pending' : ''), role: 'listitem' },
        h(
          'div',
          { className: 'sm-item-main' },
          h(
            'div',
            { className: 'sm-item-meta' },
            h('span', { className: 'sm-status is-' + statusTone(memory.status) }, h('span', { className: 'sm-dot', 'aria-hidden': 'true' }), statusLabel(t, memory.status)),
            h('span', { className: 'sm-tag' }, kindLabel(t, memory.kind)),
            h('span', { className: 'sm-space-tag', title: String(memory.spaceId ?? '') }, String(memory.spaceId ?? '')),
            pinned ? h('span', { className: 'sm-pin-tag', title: t('pinned') }, h(Glyph, { name: 'pin', size: 11 }), t('pinned')) : null,
          ),
          h('h3', { className: 'sm-item-title' }, title),
          body !== '' ? h('p', { className: 'sm-item-body' }, body) : null,
          h('div', { className: 'sm-item-foot' }, meta),
        ),
        h('div', { className: 'sm-item-actions' }, buttons),
      )
    }

    function ConfirmHost({ t, confirm }) {
      const current = useSyncExternalStore(confirm.subscribe, confirm.get)
      const [busy, setBusy] = useState(false)
      const panelRef = useRef(null)
      const returnRef = useRef(null)
      const openId = current === null ? null : current.id

      useEffect(() => {
        if (openId === null) return undefined
        const previous = document.activeElement
        returnRef.current = previous instanceof HTMLElement ? previous : null
        setBusy(false)
        const frame = window.requestAnimationFrame(() => {
          const target = panelRef.current?.querySelector('[data-sm-cancel]')
          if (target !== null && target !== undefined) target.focus()
        })
        return () => {
          window.cancelAnimationFrame(frame)
          const node = returnRef.current
          if (node !== null && node.isConnected) node.focus()
        }
      }, [openId])

      useEffect(() => {
        if (openId === null) return undefined
        const onKey = (event) => {
          if (event.key !== 'Escape') return
          event.preventDefault()
          event.stopPropagation()
          if (!busy) confirm.close()
        }
        window.addEventListener('keydown', onKey, true)
        return () => window.removeEventListener('keydown', onKey, true)
      }, [openId, busy, confirm])

      if (current === null) return null

      function trapTab(event) {
        if (event.key !== 'Tab') return
        const panel = panelRef.current
        if (panel === null) return
        const focusable = Array.from(panel.querySelectorAll('button:not(:disabled)'))
        if (focusable.length === 0) return
        const first = focusable[0]
        const last = focusable[focusable.length - 1]
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault()
          last.focus()
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault()
          first.focus()
        }
      }

      async function run() {
        if (busy) return
        setBusy(true)
        try {
          await current.run()
        } catch (error) {
          console.error('[selective-memory] confirmed action failed:', error)
        } finally {
          setBusy(false)
        }
        const latest = confirm.get()
        if (latest !== null && latest.id === current.id) confirm.close()
      }

      return h(
        'div',
        {
          className: 'sm-overlay',
          onMouseDown: (event) => {
            if (event.target !== event.currentTarget || busy) return
            confirm.close()
          },
        },
        h(
          'div',
          {
            className: 'sm-dialog',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-labelledby': 'sm-confirm-title',
            'aria-describedby': 'sm-confirm-body',
            ref: panelRef,
            onKeyDown: trapTab,
          },
          h('h2', { id: 'sm-confirm-title', className: 'sm-dialog-title' }, current.title),
          h('p', { id: 'sm-confirm-body', className: 'sm-dialog-body' }, current.body),
          h(
            'div',
            { className: 'sm-dialog-actions' },
            h('button', {
              type: 'button',
              className: 'sm-btn',
              'data-sm-cancel': '',
              disabled: busy,
              onClick: () => confirm.close(),
            }, t('cancel')),
            h('button', {
              type: 'button',
              className: 'sm-btn' + (current.danger ? ' sm-btn-danger' : ' sm-btn-primary'),
              disabled: busy,
              'aria-busy': busy ? 'true' : undefined,
              onClick: () => { void run() },
            }, h(ButtonContent, { busy, label: current.confirmLabel })),
          ),
        ),
      )
    }

    // ── page ──────────────────────────────────────────────────────────────

    function MemoryPage({ t, confirm, getLocaleId }) {
      const locale = getLocaleId()
      const [data, setData] = useState(null)
      const [loading, setLoading] = useState(true)
      const [refreshing, setRefreshing] = useState(false)
      const [loadProblem, setLoadProblem] = useState(null)
      const [tab, setTab] = useState('memories')
      const [query, setQuery] = useState('')
      const [kindFilter, setKindFilter] = useState('all')
      const [statusFilter, setStatusFilter] = useState('all')
      const [spaceFilter, setSpaceFilter] = useState('all')
      const [busyKey, setBusyKey] = useState(null)
      const [notice, setNotice] = useState(null)
      const [formOpen, setFormOpen] = useState(false)
      const [spaceIdInput, setSpaceIdInput] = useState('')
      const [spaceIdError, setSpaceIdError] = useState('')
      const [spaceKindInput, setSpaceKindInput] = useState('topic')
      const [spaceDescriptionInput, setSpaceDescriptionInput] = useState('')
      const [creatingSpace, setCreatingSpace] = useState(false)
      const [consolidating, setConsolidating] = useState(false)
      const [lastConsolidation, setLastConsolidation] = useState(readLastConsolidation)
      const mountedRef = useRef(true)
      const scrollRef = useRef(null)
      const searchRef = useRef(null)
      const inFlightRef = useRef(false)
      const queuedLoadRef = useRef(null)
      const initialTabAppliedRef = useRef(false)
      const tabChosenRef = useRef(false)
      const noticeTimerRef = useRef(0)
      const pendingBusyRef = useRef(null)
      const pendingFocusRef = useRef(false)

      async function loadState(mode = 'silent') {
        if (inFlightRef.current) {
          if (mode === 'manual') queuedLoadRef.current = 'manual'
          else if (mode === 'action') queuedLoadRef.current = queuedLoadRef.current ?? 'action'
          return
        }
        inFlightRef.current = true
        if (mode === 'initial') setLoading(true)
        if (mode === 'manual') setRefreshing(true)
        try {
          const next = await fetchPanelState()
          if (!mountedRef.current) return
          setData(next)
          setLoadProblem(null)
          if (!initialTabAppliedRef.current && !tabChosenRef.current) {
            initialTabAppliedRef.current = true
            const pending = Number(next?.summary?.pendingReviews ?? (next?.candidates?.length ?? 0))
            if (pending > 0) setTab('review')
          }
        } catch (error) {
          if (mountedRef.current) setLoadProblem(error)
        } finally {
          inFlightRef.current = false
          if (mountedRef.current) {
            if (mode === 'initial') setLoading(false)
            if (mode === 'manual') setRefreshing(false)
          }
          const queued = queuedLoadRef.current
          queuedLoadRef.current = null
          if (queued !== null && mountedRef.current) void loadState(queued)
        }
      }

      useEffect(() => {
        mountedRef.current = true
        void loadState('initial')
        const onFocus = () => {
          if (!document.hidden && initialTabAppliedRef.current) void loadState('silent')
        }
        window.addEventListener('focus', onFocus)
        return () => {
          mountedRef.current = false
          window.removeEventListener('focus', onFocus)
          window.clearTimeout(noticeTimerRef.current)
        }
        // The initial load and focus listener are owned by this page's lifetime.
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [])

      useEffect(() => {
        if (pendingBusyRef.current !== null) {
          pendingBusyRef.current = null
          setBusyKey(null)
        }
        if (pendingFocusRef.current) {
          pendingFocusRef.current = false
          const active = document.activeElement
          const inPanel = active !== null && active !== document.body && active.isConnected
            && typeof active.closest === 'function' && active.closest('.sm-page') !== null
          if (!inPanel) {
            const fallback = document.getElementById('sm-tab-' + tab)
            if (fallback !== null) fallback.focus()
          }
        }
      }, [data, loadProblem, tab])

      function showNotice(kind, text) {
        window.clearTimeout(noticeTimerRef.current)
        setNotice({ kind, text })
        noticeTimerRef.current = window.setTimeout(() => {
          if (mountedRef.current) setNotice(null)
        }, kind === 'error' ? 9000 : 6000)
      }

      function chooseTab(next) {
        tabChosenRef.current = true
        initialTabAppliedRef.current = true
        setTab(next)
        if (scrollRef.current !== null) scrollRef.current.scrollTop = 0
      }

      function clearFilters() {
        setQuery('')
        setKindFilter('all')
        setStatusFilter('all')
        setSpaceFilter('all')
        window.requestAnimationFrame(() => {
          if (searchRef.current !== null) searchRef.current.focus()
        })
      }

      function clearSearch() {
        setQuery('')
        window.requestAnimationFrame(() => {
          if (searchRef.current !== null) searchRef.current.focus()
        })
      }

      async function perform(payload, successText) {
        const key = String(payload.action) + ':' + String(payload.id ?? '')
        pendingFocusRef.current = true
        setBusyKey(key)
        try {
          const result = await postPanelAction(payload)
          if (!result.ok) {
            showNotice('error', actionErrorText(t, result))
            pendingFocusRef.current = false
            if (result.code === 'NOT_FOUND' || result.code === 'BAD_STATUS') void loadState('action')
            if (mountedRef.current) setBusyKey(null)
            return result
          }
          if (successText) showNotice('success', successText)
          pendingBusyRef.current = key
          void loadState('action')
          return result
        } catch (error) {
          showNotice('error', errorText(t, error))
          pendingFocusRef.current = false
          if (mountedRef.current) setBusyKey(null)
          return { ok: false }
        }
      }

      function approveMemory(memory) {
        const title = truncate(memoryTitle(memory, t), 60)
        void perform({ action: 'approve', id: memory.id }, t('approved', { title }))
      }

      function pinMemory(memory) {
        const title = truncate(memoryTitle(memory, t), 60)
        if (memory.injectPolicy === 'pinned') {
          void perform({ action: 'unpin', id: memory.id }, t('unpinnedDone', { title }))
        } else {
          void perform({ action: 'pin', id: memory.id }, t('pinnedDone', { title }))
        }
      }

      function askDelete(memory) {
        const title = truncate(memoryTitle(memory, t), 90)
        confirm.open({
          title: t('deleteTitle'),
          body: t('deleteBody', { title }),
          confirmLabel: t('deleteConfirm'),
          danger: true,
          run: () => perform({ action: 'forget', id: memory.id }, t('deletedDone', { title: truncate(title, 60) })),
        })
      }

      function askReject(memory) {
        const title = truncate(memoryTitle(memory, t), 90)
        confirm.open({
          title: t('rejectTitle'),
          body: t('rejectBody', { title }),
          confirmLabel: t('rejectConfirm'),
          danger: true,
          run: () => perform({ action: 'reject', id: memory.id }, t('rejected', { title: truncate(title, 60) })),
        })
      }

      function askChallenge(memory) {
        const title = truncate(memoryTitle(memory, t), 90)
        confirm.open({
          title: t('challengeTitle'),
          body: t('challengeBody', { title }),
          confirmLabel: t('challengeConfirm'),
          danger: true,
          run: () => perform({ action: 'challenge', id: memory.id, note: '' }, t('challengedDone', { title: truncate(title, 60) })),
        })
      }

      async function submitSpace(event) {
        event.preventDefault()
        if (creatingSpace) return
        const id = spaceIdInput.trim()
        if (id === '') {
          setSpaceIdError(t('spaceIdRequired'))
          return
        }
        if (!SPACE_ID_RE.test(id)) {
          setSpaceIdError(t('spaceIdInvalid'))
          return
        }
        setSpaceIdError('')
        setCreatingSpace(true)
        try {
          const result = await postPanelAction({
            action: 'create-space',
            id,
            kind: spaceKindInput,
            description: spaceDescriptionInput.trim(),
          })
          if (!result.ok) {
            showNotice('error', actionErrorText(t, result))
            return
          }
          showNotice(result.existed ? 'info' : 'success', t(result.existed ? 'spaceExisted' : 'spaceCreated', { id }))
          setSpaceIdInput('')
          setSpaceIdError('')
          setSpaceKindInput('topic')
          setSpaceDescriptionInput('')
          setFormOpen(false)
          void loadState('action')
        } catch (error) {
          showNotice('error', errorText(t, error))
        } finally {
          if (mountedRef.current) setCreatingSpace(false)
        }
      }

      async function consolidateMemory() {
        if (consolidating) return
        setConsolidating(true)
        try {
          const result = await postPanelAction({ action: 'consolidate' })
          if (!result.ok) {
            showNotice('error', actionErrorText(t, result))
            return
          }
          const summary = result.summary ?? {}
          const summaryValues = {
            proceduresCreated: Number(summary.proceduresCreated ?? 0),
            reflectionsCreated: Number(summary.reflectionsCreated ?? 0),
            expired: Number(summary.expired ?? 0),
            retired: Number(summary.retired ?? 0),
            archived: Number(summary.archived ?? 0),
          }
          showNotice('success', t('consolidated', {
            procedures: summaryValues.proceduresCreated,
            reflections: summaryValues.reflectionsCreated,
            expired: summaryValues.expired,
            retired: summaryValues.retired,
            archived: summaryValues.archived,
          }))
          const last = { at: Date.now(), summary: summaryValues }
          setLastConsolidation(last)
          writeLastConsolidation(last)
          void loadState('action')
        } catch (error) {
          showNotice('error', errorText(t, error))
        } finally {
          if (mountedRef.current) setConsolidating(false)
        }
      }

      const memories = data?.memories ?? EMPTY_LIST
      const candidates = data?.candidates ?? EMPTY_LIST
      const spaces = data?.spaces ?? EMPTY_LIST
      const policies = data?.policies ?? EMPTY_LIST
      const injections = data?.injections ?? EMPTY_LIST
      const events = data?.events ?? EMPTY_LIST
      const windows = data?.extractionWindows ?? EMPTY_LIST
      const windowSummary = data?.extractionWindowSummary ?? EMPTY_MAP
      const consolidationRuns = data?.consolidationRuns ?? EMPTY_LIST
      const summary = data?.summary ?? EMPTY_MAP
      const counts = data?.counts ?? EMPTY_MAP
      const bySpace = counts.bySpace ?? EMPTY_MAP
      const totalMemories = Number(summary.totalMemories ?? memories.length)
      const pendingCount = Number(summary.pendingReviews ?? candidates.length)
      const tabCounts = data === null
        ? {}
        : { review: pendingCount, memories: totalMemories, spaces: spaces.length }

      const filteredMemories = useMemo(() => {
        const needle = query.trim().toLowerCase()
        return memories.filter((memory) => {
          if (kindFilter !== 'all' && memory.kind !== kindFilter) return false
          if (statusFilter !== 'all' && memory.status !== statusFilter) return false
          if (spaceFilter !== 'all' && memory.spaceId !== spaceFilter) return false
          if (needle === '') return true
          const haystack = [memory.title, memory.body, memory.keywords, memory.spaceId, memory.kind, memory.status].join('\n').toLowerCase()
          return haystack.includes(needle)
        })
      }, [memories, query, kindFilter, statusFilter, spaceFilter])

      const spaceFilterOptions = useMemo(() => {
        const known = new Set(spaces.map((space) => space.id))
        const extra = []
        for (const memory of memories) {
          if (typeof memory.spaceId === 'string' && !known.has(memory.spaceId)) {
            known.add(memory.spaceId)
            extra.push({ id: memory.spaceId, name: memory.spaceId, kind: 'other' })
          }
        }
        return [...spaces, ...extra]
      }, [spaces, memories])

      const filtersActive = query.trim() !== '' || kindFilter !== 'all' || statusFilter !== 'all' || spaceFilter !== 'all'
      const libraryLimited = totalMemories > memories.length

      const itemHandlers = (memory) => ({
        t,
        locale,
        memory,
        busyKey,
        onApprove: () => approveMemory(memory),
        onReject: () => askReject(memory),
        onPin: () => pinMemory(memory),
        onChallenge: () => askChallenge(memory),
        onDelete: () => askDelete(memory),
      })

      const actionButtons = (busy, label, onClick, className) => h(
        'button',
        {
          type: 'button',
          className: 'sm-btn' + (className ? ' ' + className : ''),
          disabled: Boolean(busy),
          'aria-busy': busy ? 'true' : undefined,
          onClick,
        },
        h(ButtonContent, { busy: Boolean(busy), label }),
      )

      function renderReview() {
        return h(
          React.Fragment,
          null,
          h('p', { className: 'sm-hint' }, t('reviewHint')),
          pendingCount > candidates.length
            ? h('p', { className: 'sm-hint sm-hint-note' }, t('reviewLimited', { shown: candidates.length, total: pendingCount }))
            : null,
          candidates.length === 0
            ? h(EmptyState, { title: t('reviewEmptyTitle'), body: t('reviewEmptyBody') })
            : h('div', { className: 'sm-list', role: 'list' }, candidates.map((memory) => h(MemoryItem, { key: memory.id, ...itemHandlers(memory) }))),
        )
      }

      function renderLibrary() {
        const toolbar = h(
          'div',
          { className: 'sm-toolbar' },
          h(
            'label',
            { className: 'sm-search' },
            h(Glyph, { name: 'search', size: 14 }),
            h('input', {
              type: 'search',
              ref: searchRef,
              value: query,
              placeholder: t('search'),
              'aria-label': t('search'),
              onChange: (event) => setQuery(event.target.value),
            }),
            query === '' ? null : h('button', {
              type: 'button',
              className: 'sm-search-clear',
              'aria-label': t('clearSearch'),
              onClick: clearSearch,
            }, h(Glyph, { name: 'close', size: 12 })),
          ),
          h(
            'select',
            {
              className: 'sm-select',
              value: kindFilter,
              'aria-label': t('filterKind'),
              onChange: (event) => setKindFilter(event.target.value),
            },
            h('option', { value: 'all' }, t('allKinds')),
            KIND_OPTIONS.map((kind) => h('option', { key: kind, value: kind }, kindLabel(t, kind))),
          ),
          h(
            'select',
            {
              className: 'sm-select',
              value: statusFilter,
              'aria-label': t('filterStatus'),
              onChange: (event) => setStatusFilter(event.target.value),
            },
            h('option', { value: 'all' }, t('allStatuses')),
            STATUS_OPTIONS.map((status) => h('option', { key: status, value: status }, statusLabel(t, status))),
          ),
          h(
            'select',
            {
              className: 'sm-select',
              value: spaceFilter,
              'aria-label': t('filterSpace'),
              onChange: (event) => setSpaceFilter(event.target.value),
            },
            h('option', { value: 'all' }, t('allSpaces')),
            spaceFilterOptions.map((space) => h('option', { key: space.id, value: space.id }, space.id)),
          ),
          filtersActive ? h('button', { type: 'button', className: 'sm-link-button sm-clear-filters', onClick: clearFilters }, t('clearFilters')) : null,
          h('span', { className: 'sm-filter-meta', role: 'status', 'aria-live': 'polite' }, libraryLimited
            ? t('showingLoadedCount', { shown: filteredMemories.length, loaded: memories.length, total: totalMemories })
            : t('showingCount', { shown: filteredMemories.length, total: totalMemories })),
        )

        let content
        if (memories.length === 0) {
          content = h(EmptyState, { title: t('emptyMemoriesTitle'), body: t('emptyMemoriesBody') })
        } else if (filteredMemories.length === 0) {
          content = h(EmptyState, { title: t('emptyFilteredTitle'), body: t('emptyFilteredBody'), actionLabel: t('clearFilters'), onAction: clearFilters })
        } else {
          content = h('div', { className: 'sm-list', role: 'list' }, filteredMemories.map((memory) => h(MemoryItem, { key: memory.id, ...itemHandlers(memory) })))
        }
        return h(
          React.Fragment,
          null,
          toolbar,
          libraryLimited
            ? h('p', { className: 'sm-hint sm-hint-note' }, t('libraryLimited', { shown: memories.length, total: totalMemories }))
            : null,
          content,
        )
      }

      function renderSpaces() {
        const form = formOpen
          ? h(
            'form',
            { className: 'sm-create', onSubmit: submitSpace },
            h(
              'div',
              { className: 'sm-form-grid' },
              h(
                'label',
                { className: 'sm-field' },
                h('span', { className: 'sm-field-label' }, t('spaceId')),
                h('input', {
                  className: 'sm-input' + (spaceIdError !== '' ? ' is-invalid' : ''),
                  type: 'text',
                  value: spaceIdInput,
                  placeholder: t('spaceIdPlaceholder'),
                  autoFocus: true,
                  spellCheck: false,
                  autoComplete: 'off',
                  maxLength: 64,
                  'aria-invalid': spaceIdError !== '' ? 'true' : 'false',
                  'aria-describedby': 'sm-space-id-help',
                  onChange: (event) => {
                    setSpaceIdInput(event.target.value)
                    if (spaceIdError !== '') setSpaceIdError('')
                  },
                }),
                h('span', {
                  id: 'sm-space-id-help',
                  className: spaceIdError !== '' ? 'sm-field-error' : 'sm-form-hint',
                  role: spaceIdError !== '' ? 'alert' : undefined,
                }, spaceIdError !== '' ? spaceIdError : t('spaceIdHint')),
              ),
              h(
                'label',
                { className: 'sm-field' },
                h('span', { className: 'sm-field-label' }, t('spaceKind')),
                h(
                  'select',
                  {
                    className: 'sm-select',
                    value: spaceKindInput,
                    onChange: (event) => setSpaceKindInput(event.target.value),
                  },
                  SPACE_KIND_OPTIONS.map((kind) => h('option', { key: kind, value: kind }, spaceKindLabel(t, kind))),
                ),
              ),
              h(
                'label',
                { className: 'sm-field sm-field-wide' },
                h('span', { className: 'sm-field-label' }, t('spaceDescription')),
                h('input', {
                  className: 'sm-input',
                  type: 'text',
                  value: spaceDescriptionInput,
                  placeholder: t('spaceDescriptionPlaceholder'),
                  maxLength: 400,
                  onChange: (event) => setSpaceDescriptionInput(event.target.value),
                }),
              ),
            ),
            h(
              'div',
              { className: 'sm-form-actions' },
              h('button', { type: 'button', className: 'sm-btn', disabled: creatingSpace, onClick: () => { setFormOpen(false); setSpaceIdError('') } }, t('cancel')),
              h('button', { type: 'submit', className: 'sm-btn sm-btn-primary', disabled: creatingSpace, 'aria-busy': creatingSpace ? 'true' : undefined }, h(ButtonContent, { busy: creatingSpace, label: creatingSpace ? t('creatingSpace') : t('createSpace') })),
            ),
          )
          : null

        const grid = spaces.length === 0
          ? h(EmptyState, { title: t('noSpaces') })
          : h(
            'div',
            { className: 'sm-space-grid' },
            spaces.map((space) => {
              const bucket = Object.hasOwn(bySpace, space.id) ? bySpace[space.id] : { total: 0, active: 0, pending: 0 }
              const description = String(space.description ?? '').trim()
              const displayName = String(space.name || space.id)
              return h(
                'article',
                { className: 'sm-space-card', key: space.id },
                h(
                  'div',
                  { className: 'sm-space-head' },
                  h('h3', { className: 'sm-space-name' }, displayName),
                  h('span', { className: 'sm-tag' }, spaceKindLabel(t, space.kind)),
                ),
                displayName !== String(space.id) ? h('code', { className: 'sm-space-id' }, String(space.id)) : null,
                h('p', { className: 'sm-space-desc' + (description === '' ? ' is-muted' : '') }, description === '' ? t('noDescription') : description),
                h('p', { className: 'sm-space-count' }, t('spaceCount', { total: Number(bucket.total ?? 0), active: Number(bucket.active ?? 0), pending: Number(bucket.pending ?? 0) })),
                h('p', { className: 'sm-space-created' }, t('spaceCreatedAt', { time: formatDate(space.createdAt, locale) })),
              )
            }),
          )

        return h(
          React.Fragment,
          null,
          h(
            'div',
            { className: 'sm-tab-head' },
            h('p', { className: 'sm-hint' }, t('spaceHint')),
            actionButtons(false, formOpen ? t('cancel') : t('newSpace'), () => {
              setFormOpen((open) => !open)
              setSpaceIdError('')
            }, formOpen ? '' : 'sm-btn-primary'),
          ),
          form,
          grid,
        )
      }

      function renderTable(title, columns, rows, emptyText) {
        if (rows.length === 0) {
          return h('div', { className: 'sm-inline-empty' }, emptyText)
        }
        return h(
          'div',
          { className: 'sm-table-wrap' },
          h(
            'table',
            { className: 'sm-table', 'aria-label': title },
            h('thead', null, h('tr', null, columns.map((column) => h('th', { key: column.key, scope: 'col' }, column.label)))),
            h('tbody', null, rows),
          ),
        )
      }

      function renderActivity() {
        const policyRows = policies.map((policy) => h(
          'tr',
          { key: policy.sessionId },
          h('td', null, h('code', { className: 'sm-code sm-code-wrap' }, policy.sessionId)),
          h('td', null, readModeLabel(t, policy.readMode), h('div', { className: 'sm-subline' }, h('code', { className: 'sm-code' }, String(policy.readMode ?? '')))),
          h('td', null, writeModeLabel(t, policy.writeMode), h('div', { className: 'sm-subline' }, h('code', { className: 'sm-code' }, String(policy.writeMode ?? '')))),
          h('td', null, String(Number(policy.writesUsed ?? 0)) + ' / ' + String(policy.maxWritesPerSession ?? '—')),
          h(
            'td',
            null,
            h('div', null, h('span', { className: 'sm-cell-label' }, t('readSpaces') + ' '), Array.isArray(policy.readSpaces) && policy.readSpaces.length > 0 ? policy.readSpaces.join(', ') : '—'),
            h('div', { className: 'sm-subline' }, h('span', { className: 'sm-cell-label' }, t('writeSpace') + ' '), policy.writeSpace || '—'),
          ),
          h('td', null, h('time', { title: fullDate(policy.updatedAt, locale), dateTime: Number.isFinite(Number(policy.updatedAt)) ? new Date(Number(policy.updatedAt)).toISOString() : undefined }, formatDate(policy.updatedAt, locale, true))),
        ))

        const injectionRows = injections.map((log) => {
          const ids = Array.isArray(log.memoryIds) ? log.memoryIds : []
          return h(
            'tr',
            { key: log.id },
            h('td', null, h('time', { title: fullDate(log.createdAt, locale) }, formatDate(log.createdAt, locale, true))),
            h('td', null, h('code', { className: 'sm-code sm-code-wrap' }, log.sessionId)),
            h('td', null, h('span', { className: 'sm-tag' }, injectionFormLabel(t, log.form ?? 'auto'))),
            h('td', null, String(ids.length), ids.length > 0 ? h('div', { className: 'sm-subline sm-id-list' }, ids.join(', ')) : null),
            h('td', null, String(Number(log.tokens) || 0)),
            h('td', null, log.latencyMs === null || log.latencyMs === undefined ? '—' : String(log.latencyMs) + ' ms'),
          )
        })

        const eventRows = events.map((event) => h(
          'tr',
          { key: event.id },
          h('td', null, h('time', { title: fullDate(event.createdAt, locale) }, formatDate(event.createdAt, locale, true))),
          h('td', null, eventActionLabel(t, event.action)),
          h('td', null, event.memoryId ? h('code', { className: 'sm-code sm-code-wrap' }, event.memoryId) : '—'),
          h('td', null, actorLabel(t, event.actor)),
          h('td', null, h('code', { className: 'sm-code sm-detail-code' }, detailText(event.detail))),
        ))

        const askDiscardWindow = (win) => {
          confirm.open({
            title: t('discardWindowTitle'),
            body: t('discardWindowBody'),
            confirmLabel: t('discardWindowConfirm'),
            danger: true,
            run: () => perform({ action: 'discard-window', id: win.id }, t('windowDiscarded')),
          })
        }

        const windowRows = windows.map((win) => {
          const retryable = win.status === 'open' || win.status === 'ready' || win.status === 'failed'
          const tone = win.status === 'done' ? 'good' : win.status === 'failed' ? 'bad' : (win.status === 'ready' || win.status === 'processing') ? 'warn' : 'muted'
          const actions = []
          if (retryable) {
            actions.push(h('button', { type: 'button', key: 'retry', className: 'sm-btn sm-btn-sm', disabled: busyKey === 'retry-window:' + String(win.id), onClick: () => { void perform({ action: 'retry-window', id: win.id }, t('windowRetried')) } }, t('retryWindow')))
            actions.push(h('button', { type: 'button', key: 'discard', className: 'sm-btn sm-btn-sm sm-btn-danger', disabled: busyKey === 'discard-window:' + String(win.id), onClick: () => { askDiscardWindow(win) } }, t('discardWindow')))
          }
          return h(
            'tr',
            { key: win.id },
            h('td', null, h('code', { className: 'sm-code sm-code-wrap' }, shortId(win.sessionId, 12) + ' · #' + String(win.windowNo))),
            h('td', null, h('span', { className: 'sm-status is-' + tone }, windowStatusText(t, win.status))),
            h('td', null, String(win.turnsCount ?? 0)),
            h('td', null, String(win.attempts ?? 0)),
            h('td', null, h('time', { title: fullDate(win.updatedAt, locale) }, formatDate(win.updatedAt, locale, true))),
            h('td', null, win.lastError ? h('code', { className: 'sm-code sm-detail-code' }, win.lastError) : '—'),
            h('td', null, actions.length ? actions : '—'),
          )
        })

        const latestRun = consolidationRuns.length > 0 ? consolidationRuns[0] : null
        const shownConsolidation = latestRun && (!lastConsolidation || Number(latestRun.at) >= Number(lastConsolidation.at))
          ? { at: latestRun.at, summary: latestRun }
          : lastConsolidation
        const maintenance = h(
          'div',
          { className: 'sm-maintenance' },
          h(
            'div',
            { className: 'sm-maintenance-copy' },
            h('h2', { className: 'sm-section-title' }, t('maintenanceTitle')),
            h('p', { className: 'sm-section-hint' }, t('maintenanceBody')),
            shownConsolidation !== null
              ? h('p', { className: 'sm-maintenance-last' }, t('lastConsolidation', {
                time: formatDate(shownConsolidation.at, locale, true),
                procedures: shownConsolidation.summary.proceduresCreated,
                reflections: shownConsolidation.summary.reflectionsCreated,
                expired: shownConsolidation.summary.expired,
                retired: shownConsolidation.summary.retired,
                archived: shownConsolidation.summary.archived,
              }))
              : null,
          ),
          actionButtons(consolidating, consolidating ? t('consolidating') : t('consolidate'), () => { void consolidateMemory() }),
        )

        return h(
          React.Fragment,
          null,
          maintenance,
          h(
            'section',
            { className: 'sm-section' },
            h('div', { className: 'sm-section-head' }, h('div', { className: 'sm-section-heading' }, h('h2', { className: 'sm-section-title' }, t('windowsTitle')), h('p', { className: 'sm-section-hint' }, t('windowsHint', {
              total: Number(windowSummary.total ?? 0), open: Number(windowSummary.open ?? 0), ready: Number(windowSummary.ready ?? 0), failed: Number(windowSummary.failed ?? 0),
            })))),
            renderTable(t('windowsTitle'), [
              { key: 'window', label: t('colWindow') },
              { key: 'status', label: t('colWindowStatus') },
              { key: 'turns', label: t('colTurns') },
              { key: 'attempts', label: t('colAttempts') },
              { key: 'updated', label: t('colUpdatedAt') },
              { key: 'error', label: t('colWindowError') },
              { key: 'actions', label: t('colActions') },
            ], windowRows, t('windowsEmpty')),
          ),
          h(
            'section',
            { className: 'sm-section' },
            h('div', { className: 'sm-section-head' }, h('div', { className: 'sm-section-heading' }, h('h2', { className: 'sm-section-title' }, t('policiesTitle')), h('p', { className: 'sm-section-hint' }, t('policiesHint')))),
            renderTable(t('policiesTitle'), [
              { key: 'session', label: t('colSession') },
              { key: 'read', label: t('colReadMode') },
              { key: 'write', label: t('colWriteMode') },
              { key: 'quota', label: t('colQuota') },
              { key: 'spaces', label: t('colSpaces') },
              { key: 'updated', label: t('colUpdatedAt') },
            ], policyRows, t('policiesEmpty')),
          ),
          h(
            'section',
            { className: 'sm-section' },
            h('div', { className: 'sm-section-head' }, h('div', { className: 'sm-section-heading' }, h('h2', { className: 'sm-section-title' }, t('injectionsTitle')), h('p', { className: 'sm-section-hint' }, t('injectionsHint')))),
            renderTable(t('injectionsTitle'), [
              { key: 'time', label: t('colTime') },
              { key: 'session', label: t('colSession') },
              { key: 'form', label: t('colInjectionForm') },
              { key: 'count', label: t('colMemoryCount') },
              { key: 'tokens', label: t('colTokens') },
              { key: 'latency', label: t('colLatency') },
            ], injectionRows, t('injectionsEmpty')),
          ),
          h(
            'section',
            { className: 'sm-section' },
            h('div', { className: 'sm-section-head' }, h('div', { className: 'sm-section-heading' }, h('h2', { className: 'sm-section-title' }, t('eventsTitle')), h('p', { className: 'sm-section-hint' }, t('eventsHint')))),
            renderTable(t('eventsTitle'), [
              { key: 'time', label: t('colTime') },
              { key: 'action', label: t('colAction') },
              { key: 'memory', label: t('colMemory') },
              { key: 'actor', label: t('colActor') },
              { key: 'detail', label: t('colDetail') },
            ], eventRows, t('eventsEmpty')),
          ),
        )
      }

      let panel
      if (loading && data === null) {
        panel = h('div', { className: 'sm-empty', role: 'status' }, h('span', { className: 'sm-spinner sm-spinner-large', 'aria-hidden': 'true' }), h('p', { className: 'sm-empty-title' }, t('loading')))
      } else if (data === null) {
        panel = h(
          'div',
          { className: 'sm-empty' },
          h('p', { className: 'sm-empty-title' }, t('errorTitle')),
          h('p', { className: 'sm-empty-body' }, t('errorBody')),
          h('p', { className: 'sm-error-detail' }, errorText(t, loadProblem)),
          h('button', { type: 'button', className: 'sm-btn', onClick: () => { void loadState('manual') }, disabled: refreshing }, h(ButtonContent, { busy: refreshing, label: t('retry') })),
        )
      } else {
        const panelBody = tab === 'review'
          ? renderReview()
          : tab === 'memories'
            ? renderLibrary()
            : tab === 'spaces'
              ? renderSpaces()
              : renderActivity()
        panel = h(
          'div',
          {
            id: 'sm-panel-' + tab,
            className: 'sm-panel',
            role: 'tabpanel',
            'aria-labelledby': 'sm-tab-' + tab,
          },
          panelBody,
        )
      }

      return h(
        'section',
        { className: 'sm-page', 'aria-label': t('title') },
        h(
          'div',
          { className: 'sm-scroll', ref: scrollRef },
          h(
            'div',
            { className: 'sm-content' },
            h(
              'div',
              { className: 'sm-bar' },
              h(
                'header',
                { className: 'sm-head' },
                h(
                  'div',
                  { className: 'sm-head-main' },
                  h('h1', { className: 'sm-title' }, t('title')),
                  h('p', { className: 'sm-subtitle' }, t('subtitle')),
                ),
                h(
                  'div',
                  { className: 'sm-head-actions' },
                  h('button', {
                    type: 'button',
                    className: 'sm-btn',
                    disabled: loading || refreshing,
                    'aria-busy': refreshing ? 'true' : undefined,
                    onClick: () => { void loadState('manual') },
                  }, h(ButtonContent, { busy: refreshing, label: refreshing ? t('refreshing') : t('refresh') })),
                ),
              ),
              h(TabBar, { t, tab, counts: tabCounts, onChange: chooseTab }),
              notice !== null
                ? h(
                  'div',
                  { className: 'sm-notice is-' + notice.kind, role: notice.kind === 'error' ? 'alert' : 'status', 'aria-live': notice.kind === 'error' ? 'assertive' : 'polite' },
                  h('span', { className: 'sm-notice-text' }, notice.text),
                  h('button', { type: 'button', className: 'sm-icon-btn', 'aria-label': t('close'), title: t('close'), onClick: () => { window.clearTimeout(noticeTimerRef.current); setNotice(null) } }, h(Glyph, { name: 'close', size: 12 })),
                )
                : null,
              data !== null && loadProblem !== null
                ? h(
                  'div',
                  { className: 'sm-notice is-error', role: 'alert' },
                  h('span', { className: 'sm-notice-text' }, t('refreshFailed', { message: errorText(t, loadProblem) })),
                  h('button', { type: 'button', className: 'sm-btn sm-btn-sm', onClick: () => { void loadState('manual') }, disabled: refreshing }, t('retry')),
                )
                : null,
            ),
            panel,
          ),
        ),
      )
    }

    // ── styles ────────────────────────────────────────────────────────────

    // ── composer memory picker ─────────────────────────────────────────────

    function MemoryChip({ t, memory, disabled, onRemove }) {
      const title = memoryTitle(memory, t)
      return h(
        'span',
        { className: 'sm-mem-chip' },
        h('span', { className: 'sm-mem-chip-text', title }, truncate(title, 28)),
        h('button', {
          type: 'button',
          className: 'sm-chip-x',
          disabled,
          'aria-label': t('composerRemove', { title }),
          title: t('composerRemove', { title }),
          onClick: onRemove,
        }, h(Glyph, { name: 'close', size: 10 })),
      )
    }

    function MemorySwitch({ label, description, checked, disabled, onToggle }) {
      return h(
        'div',
        { className: 'sm-mem-switchrow' },
        h(
          'span',
          { className: 'sm-mem-switchcopy' },
          h('span', { className: 'sm-mem-switchlabel' }, label),
          description ? h('span', { className: 'sm-mem-switchdesc' }, description) : null,
        ),
        h('button', {
          type: 'button',
          role: 'switch',
          'aria-checked': checked,
          'aria-label': label,
          title: description,
          className: 'sm-mem-switch' + (checked ? ' is-on' : ''),
          disabled,
          onClick: () => onToggle(!checked),
        }, h('span', { className: 'sm-mem-switchthumb', 'aria-hidden': 'true' })),
      )
    }

    function MemoryComposerPill({ sessionId, t }) {
      const [open, setOpen] = useState(false)
      const [view, setView] = useState('pick')
      const [query, setQuery] = useState('')
      const [searchQuery, setSearchQuery] = useState('')
      const [busy, setBusy] = useState(null)
      const [notice, setNotice] = useState(null)
      const [popStyle, setPopStyle] = useState(null)
      const buttonRef = useRef(null)
      const popoverRef = useRef(null)
      const searchRef = useRef(null)
      const { data, loading, error } = useComposerData(sessionId, searchQuery)

      useEffect(() => {
        setOpen(false)
        setView('pick')
        setQuery('')
        setSearchQuery('')
        setNotice(null)
      }, [sessionId])

      useEffect(() => {
        const timer = window.setTimeout(() => setSearchQuery(query.trim()), 180)
        return () => window.clearTimeout(timer)
      }, [query])

      useEffect(() => {
        if (!open) return undefined
        function place() {
          const rect = buttonRef.current?.getBoundingClientRect()
          if (!rect) return
          const width = Math.min(380, Math.max(240, window.innerWidth - 16))
          const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))
          setPopStyle({ left, width, bottom: Math.max(8, window.innerHeight - rect.top + 8), maxHeight: Math.max(180, Math.min(window.innerHeight - 16, rect.top - 12)) })
        }
        function outside(event) {
          if (buttonRef.current?.contains(event.target) || popoverRef.current?.contains(event.target)) return
          setOpen(false)
        }
        function keydown(event) {
          if (event.key !== 'Escape') return
          setOpen(false)
          if (buttonRef.current) buttonRef.current.focus()
        }
        place()
        window.addEventListener('resize', place)
        window.addEventListener('scroll', place, true)
        document.addEventListener('pointerdown', outside, true)
        document.addEventListener('keydown', keydown)
        return () => {
          window.removeEventListener('resize', place)
          window.removeEventListener('scroll', place, true)
          document.removeEventListener('pointerdown', outside, true)
          document.removeEventListener('keydown', keydown)
        }
      }, [open])

      useEffect(() => {
        if (!open || view !== 'pick') return undefined
        const timer = window.setTimeout(() => { if (searchRef.current) searchRef.current.focus() }, 0)
        return () => window.clearTimeout(timer)
      }, [open, view])

      const policy = data?.policy
      const spaces = data?.spaces ?? EMPTY_LIST
      const memories = data?.memories ?? EMPTY_LIST
      const selectedIds = data?.selection?.memoryIds ?? EMPTY_LIST
      const limit = Number(data?.limits?.manualTopK ?? 5)
      const controlsDisabled = busy !== null

      async function act(payload) {
        setBusy(String(payload.action))
        setNotice(null)
        try {
          const result = await postPanelAction(payload)
          if (!result?.ok) {
            setNotice({ kind: 'error', text: actionErrorText(t, result) })
            return result
          }
          notifyComposerChange(sessionId)
          return result
        } catch (cause) {
          setNotice({ kind: 'error', text: errorText(t, cause) })
          return { ok: false }
        } finally {
          setBusy(null)
        }
      }

      function toggleOpen() {
        setNotice(null)
        if (open) { setOpen(false); return }
        setView('pick')
        setOpen(true)
      }

      function toggleMemory(memoryId) {
        if (controlsDisabled) return
        const checked = selectedIds.includes(memoryId)
        if (!checked && selectedIds.length >= limit) {
          setNotice({ kind: 'error', text: t('composerSelectionLimit', { count: limit }) })
          return
        }
        const next = checked ? selectedIds.filter((id) => id !== memoryId) : [...selectedIds, memoryId]
        void act({ action: 'set-session-selection', sessionId, memoryIds: next })
      }

      function savePolicy(patch) {
        if (controlsDisabled) return
        void act({ action: 'set-session-policy', sessionId, policy: patch })
      }

      function toggleReadSpace(spaceId, checked) {
        const current = policy?.readSpaces ?? []
        const next = checked ? [...new Set([...current, spaceId])] : current.filter((id) => id !== spaceId)
        const patch = { readSpaces: next }
        if (next.length === 0) patch.readMode = 'off'
        else if ((policy?.readMode ?? 'off') === 'off') patch.readMode = 'on-demand'
        savePolicy(patch)
      }

      function setReadEnabled(enabled) {
        if (enabled && (policy?.readSpaces?.length ?? 0) === 0) {
          setNotice({ kind: 'error', text: t('composerSpaceRequired') })
          return
        }
        savePolicy({ readMode: enabled ? 'on-demand' : 'off' })
      }

      function setAutoRead(enabled) {
        if (enabled && (policy?.readSpaces?.length ?? 0) === 0) {
          setNotice({ kind: 'error', text: t('composerSpaceRequired') })
          return
        }
        savePolicy({ readMode: enabled ? 'auto' : 'on-demand' })
      }

      function setAutoCapture(enabled) {
        if (enabled && !policy?.writeSpace) {
          setNotice({ kind: 'error', text: t('composerWriteSpaceRequired') })
          return
        }
        savePolicy({ writeMode: enabled ? 'candidates' : 'off' })
      }

      function chooseWriteSpace(value) {
        savePolicy(value === '' ? { writeSpace: null, writeMode: 'off' } : { writeSpace: value })
      }

      function renderPickerFooter() {
        if (!policy || policy.ephemeral) return null
        const left = selectedIds.length > 0
          ? h('div', { className: 'sm-mempop-foot-left' },
              h('span', { className: 'sm-mempop-footnote' }, t('composerSelectedSummary', { count: selectedIds.length, max: limit })),
              h('button', { type: 'button', className: 'sm-mempop-link', disabled: controlsDisabled, onClick: () => { void act({ action: 'set-session-selection', sessionId, memoryIds: [] }) } }, t('composerClear')),
            )
          : h('span', { className: 'sm-mempop-footnote' }, t('composerPickHint'))
        return h('div', { className: 'sm-mempop-foot' },
          left,
          h('button', { type: 'button', className: 'sm-mempop-link', onClick: () => { setNotice(null); setView('settings') } }, t('composerSettings')),
        )
      }

      function renderPicker() {
        if (!policy) return null
        if (policy.ephemeral) return h('div', { className: 'sm-mempop-empty' }, h('p', { className: 'sm-mempop-note' }, t('composerEphemeral')))
        if (policy.readMode === 'off' || (policy.readSpaces?.length ?? 0) === 0) {
          return h('div', { className: 'sm-mempop-empty' }, h('p', { className: 'sm-mempop-note' }, t('composerReadOff')))
        }
        const needle = query.trim()
        return h(
          React.Fragment,
          null,
          h('div', { className: 'sm-search sm-mempop-search' },
            h(Glyph, { name: 'search', size: 14 }),
            h('input', {
              ref: searchRef,
              type: 'search',
              value: query,
              placeholder: t('composerSearch'),
              'aria-label': t('composerSearchLabel'),
              onChange: (event) => setQuery(event.target.value),
            }),
            query !== '' ? h('button', { type: 'button', className: 'sm-search-clear', 'aria-label': t('composerClear'), onClick: () => setQuery('') }, h(Glyph, { name: 'close', size: 11 })) : null,
          ),
          loading && memories.length === 0
            ? h('div', { className: 'sm-mempop-empty' }, h('p', { className: 'sm-mempop-note' }, t('composerLoading')))
            : memories.length === 0
              ? h('div', { className: 'sm-mempop-empty' },
                  h('p', { className: 'sm-mempop-note' }, t(needle === '' ? 'composerNoMemories' : 'composerNoMatches')),
                  needle === '' ? null : h('p', { className: 'sm-mempop-hint' }, t('composerNoMatchesHint')),
                )
              : h('div', { className: 'sm-mempop-list', role: 'group', 'aria-label': t('composerPickTitle') }, memories.map((memory) => {
                  const checked = selectedIds.includes(memory.id)
                  const title = memoryTitle(memory, t)
                  const raw = String(memory.body ?? '').replace(/\s+/g, ' ').trim()
                  return h('button', {
                    key: memory.id,
                    type: 'button',
                    className: 'sm-mem-pick' + (checked ? ' is-selected' : ''),
                    'aria-pressed': checked,
                    title: raw || title,
                    disabled: controlsDisabled,
                    onClick: () => toggleMemory(memory.id),
                  },
                    h('span', { className: 'sm-mem-pick-mark', 'aria-hidden': 'true' }, checked ? h(Glyph, { name: 'check', size: 11 }) : null),
                    h('span', { className: 'sm-mem-pick-copy' },
                      h('span', { className: 'sm-mem-pick-title' }, title),
                      raw !== '' ? h('span', { className: 'sm-mem-pick-body' }, truncate(raw, 84)) : null,
                      h('span', { className: 'sm-mem-pick-meta' },
                        h('span', null, kindLabel(t, memory.kind)),
                        h('span', null, ' · '),
                        h('span', null, String(memory.spaceId ?? '')),
                        memory.injectPolicy === 'pinned' ? h('span', null, ' · ' + t('pinned')) : null,
                      ),
                    ),
                  )
                })),
        )
      }

      function renderSettings() {
        if (!policy) return null
        if (policy.ephemeral) return h('div', { className: 'sm-mempop-empty' }, h('p', { className: 'sm-mempop-note' }, t('composerEphemeral')))
        const readSpaces = policy.readSpaces ?? []
        const readOn = policy.readMode !== 'off'
        const autoOn = policy.readMode === 'auto'
        const captureOn = policy.writeMode !== 'off'
        return h(
          React.Fragment,
          null,
          h('div', { className: 'sm-mem-field' },
            h('h3', { className: 'sm-mem-field-title' }, t('composerReadSpaces')),
            spaces.length === 0
              ? h('p', { className: 'sm-mempop-note' }, t('composerNoSpaces'))
              : h('div', { className: 'sm-space-pills', role: 'group', 'aria-label': t('composerReadSpaces') }, spaces.map((space) => {
                  const on = readSpaces.includes(space.id)
                  return h('button', {
                    key: space.id, type: 'button', className: 'sm-space-pill' + (on ? ' is-selected' : ''),
                    'aria-pressed': on, disabled: controlsDisabled, title: space.description || space.id,
                    onClick: () => toggleReadSpace(space.id, !on),
                  }, on ? h(Glyph, { name: 'check', size: 10 }) : null, h('span', { className: 'sm-space-pill-text' }, space.id))
                })),
            h('p', { className: 'sm-mempop-hint' }, t('composerReadSpacesHint')),
          ),
          h('div', { className: 'sm-mem-field' },
            h('h3', { className: 'sm-mem-field-title' }, t('composerReadMode')),
            h(MemorySwitch, { label: t('composerReadEnabled'), description: t('composerReadEnabledHint'), checked: readOn, disabled: controlsDisabled || spaces.length === 0, onToggle: setReadEnabled }),
            h(MemorySwitch, { label: t('composerReadAuto'), description: t('composerReadAutoHint'), checked: autoOn, disabled: controlsDisabled || !readOn, onToggle: setAutoRead }),
            spaces.length > 0 && readSpaces.length === 0 ? h('p', { className: 'sm-mempop-hint' }, t('composerSpaceRequired')) : null,
          ),
          h('div', { className: 'sm-mem-field' },
            h('h3', { className: 'sm-mem-field-title' }, t('composerWriteSpace')),
            h('select', { className: 'sm-select sm-mem-select', value: policy.writeSpace ?? '', disabled: controlsDisabled, 'aria-label': t('composerWriteSpace'), onChange: (event) => chooseWriteSpace(event.target.value) },
              h('option', { value: '' }, t('composerWriteSpaceNone')),
              spaces.map((space) => h('option', { key: space.id, value: space.id }, space.id)),
            ),
            h(MemorySwitch, { label: t('composerWriteEnabled'), description: t('composerWriteEnabledHint'), checked: captureOn, disabled: controlsDisabled, onToggle: setAutoCapture }),
            policy.writeMode === 'auto' ? h('p', { className: 'sm-mempop-hint' }, t('composerWriteAutoNote')) : null,
            !policy.writeSpace ? h('p', { className: 'sm-mempop-hint' }, t('composerWriteSpaceRequired')) : null,
            h('p', { className: 'sm-mempop-hint' }, t('composerWriteHint')),
          ),
          h('p', { className: 'sm-mempop-footnote sm-mem-settings-note' }, t('composerSettingSaved')),
        )
      }

      const body = !data
        ? loading ? h('div', { className: 'sm-mempop-empty' }, h('p', { className: 'sm-mempop-note' }, h('span', { className: 'sm-spinner', 'aria-hidden': 'true' }), ' ', t('composerLoading'))) : null
        : view === 'pick' ? renderPicker() : renderSettings()
      const popover = open ? createPortal(
        h('div', { ref: popoverRef, className: 'sm-mempop', style: popStyle ?? undefined, role: 'dialog', 'aria-label': view === 'pick' ? t('composerPickTitle') : t('composerSettings') },
          h('div', { className: 'sm-mempop-head' },
            h('div', { className: 'sm-mempop-headmain' },
              view === 'settings' ? h('button', { type: 'button', className: 'sm-mempop-back', 'aria-label': t('composerBack'), title: t('composerBack'), onClick: () => { setNotice(null); setView('pick') } }, h(Glyph, { name: 'back', size: 14 })) : null,
              h('h2', { className: 'sm-mempop-title' }, view === 'settings' ? t('composerSettings') : t('composerPickTitle')),
              loading && data ? h('span', { className: 'sm-spinner', 'aria-hidden': 'true' }) : null,
            ),
            h('button', { type: 'button', className: 'sm-icon-btn', 'aria-label': t('close'), title: t('close'), onClick: () => { setOpen(false); if (buttonRef.current) buttonRef.current.focus() } }, h(Glyph, { name: 'close', size: 12 })),
          ),
          h('div', { className: 'sm-mempop-body' }, body),
          error ? h('div', { className: 'sm-mempop-notice is-error', role: 'alert' }, h('span', null, errorText(t, error)), h('button', { type: 'button', className: 'sm-mempop-link', onClick: () => notifyComposerChange(sessionId) }, t('retry'))) : null,
          notice ? h('div', { className: 'sm-mempop-notice is-' + notice.kind, role: notice.kind === 'error' ? 'alert' : 'status' }, h('span', null, notice.text)) : null,
          data && view === 'pick' ? renderPickerFooter() : null,
        ),
        document.body,
      ) : null

      return h(
        React.Fragment,
        null,
        h('button', {
          ref: buttonRef,
          type: 'button',
          className: 'sm-mempill',
          'aria-label': selectedIds.length > 0 ? t('composerPillSelected', { count: selectedIds.length }) : t('composerPill'),
          'aria-expanded': open,
          'aria-haspopup': 'dialog',
          onClick: toggleOpen,
        },
          h('span', { className: 'sm-mempill-icon', 'aria-hidden': 'true' }, h(MemoryIcon, { size: 15 })),
          h('span', { className: 'sm-mempill-label', 'aria-hidden': 'true' }, t('composerPill')),
          selectedIds.length > 0 ? h('span', { className: 'sm-mempill-count', 'aria-hidden': 'true' }, String(selectedIds.length)) : null,
          h('span', { className: 'sm-mempill-chevron', 'aria-hidden': 'true' }, h(Glyph, { name: 'chevron', size: 12 })),
        ),
        popover,
      )
    }

    function MemoryComposerDock({ sessionId, t }) {
      const { data } = useComposerData(sessionId, '')
      const [busy, setBusy] = useState(false)
      const [problem, setProblem] = useState(null)
      const selected = data?.selection?.memories ?? EMPTY_LIST
      const selectedIds = data?.selection?.memoryIds ?? EMPTY_LIST

      async function save(nextIds) {
        if (busy) return
        setBusy(true)
        setProblem(null)
        try {
          const result = await postPanelAction({ action: 'set-session-selection', sessionId, memoryIds: nextIds })
          if (!result?.ok) { setProblem(actionErrorText(t, result)); return }
          notifyComposerChange(sessionId)
        } catch (cause) {
          setProblem(errorText(t, cause))
        } finally {
          setBusy(false)
        }
      }

      if (selected.length === 0) return null
      return h(
        'div',
        { className: 'sm-selrow', role: 'group', 'aria-label': t('composerSelectedGroup') },
        h('span', { className: 'sm-selrow-label' }, t('composerSelectedSummary', { count: selectedIds.length, max: data?.limits?.manualTopK ?? selectedIds.length })),
        ...selected.map((memory) => h(MemoryChip, { key: memory.id, t, memory, disabled: busy, onRemove: () => { void save(selectedIds.filter((id) => id !== memory.id)) } })),
        h('button', { type: 'button', className: 'sm-link-button sm-selrow-clear', disabled: busy, onClick: () => { void save([]) } }, t('composerClear')),
        problem ? h('span', { className: 'sm-selrow-error', role: 'alert' }, problem) : null,
      )
    }

    const STYLES = `
.sm-page{position:relative;display:flex;flex-direction:column;width:100%;height:100%;min-height:0;overflow:hidden;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-family:var(--dsw-font-family,inherit);font-size:14px;line-height:1.6}
.sm-scroll{flex:1;min-height:0;overflow:auto;scrollbar-gutter:stable}
.sm-content{max-width:1120px;margin:0 auto;padding:0 clamp(24px,4vw,48px) 72px}
.sm-bar{position:sticky;top:0;z-index:3;padding-top:30px;margin-bottom:16px;background:var(--dsw-alias-bg-base)}
[data-platform=darwin] .sm-bar{padding-top:calc(30px + var(--dsh-frame-top-clearance,0px))}
.sm-head{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:16px;margin-bottom:16px}
.sm-head-main{min-width:0;flex:1 1 360px}
.sm-head-actions{display:flex;align-items:center;gap:8px;flex:none;padding-top:2px}
.sm-title{margin:0;font-size:22px;font-weight:600;line-height:30px;letter-spacing:-.01em}
.sm-subtitle{margin:4px 0 0;max-width:680px;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:20px}
.sm-tabs{display:flex;align-items:center;gap:2px;margin:0;border-bottom:.5px solid var(--dsw-alias-border-l3);overflow-x:auto;overflow-y:hidden}
.sm-tab{position:relative;display:inline-flex;align-items:center;gap:6px;height:34px;padding:0 10px;border:0;border-radius:var(--dsw-radius-sm) var(--dsw-radius-sm) 0 0;background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:13px;line-height:20px;white-space:nowrap;cursor:pointer;transition:background .12s,color .12s}
.sm-tab:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.sm-tab.is-active{color:var(--dsw-alias-label-primary);font-weight:500}
.sm-tab.is-active::after{content:'';position:absolute;right:8px;bottom:-1px;left:8px;height:2px;border-radius:2px;background:var(--dsw-alias-state-business-primary)}
.sm-tab-count{display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:16px;padding:0 4px;border-radius:3px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:16px;font-variant-numeric:tabular-nums}
.sm-tab.is-active .sm-tab-count{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 14%,transparent);color:var(--dsw-alias-state-business-primary)}
.sm-tab-count.is-attention{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 14%,transparent);color:var(--dsw-alias-state-warn-primary)}
.sm-tab.is-active .sm-tab-count.is-attention{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 18%,transparent);color:var(--dsw-alias-state-warn-primary)}
.sm-panel{min-height:120px}
.sm-hint{margin:0 0 12px;color:var(--dsw-alias-label-secondary);font-size:12.5px;line-height:20px}
.sm-hint-note{margin-top:-6px;color:var(--dsw-alias-label-tertiary)}
.sm-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:2px 0 12px}
.sm-search{display:flex;align-items:center;gap:6px;flex:1 1 220px;min-width:160px;max-width:360px;height:32px;padding:0 9px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);color:var(--dsw-alias-label-tertiary);transition:border-color .15s}
.sm-search:hover{border-color:var(--dsw-alias-border-l4)}
.sm-search:focus-within{border-color:var(--dsw-alias-state-business-primary)}
.sm-search input{width:100%;min-width:0;padding:0;border:0;outline:none;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:20px}
.sm-search input::placeholder{color:var(--dsw-alias-label-caption)}
.sm-search input::-webkit-search-cancel-button{display:none}
.sm-search-clear{display:inline-flex;align-items:center;justify-content:center;flex:none;width:20px;height:20px;padding:0;border:0;border-radius:var(--dsw-radius-xs);background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer}
.sm-search-clear:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.sm-select{height:32px;min-width:108px;padding:0 8px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:20px;cursor:pointer}
.sm-select:hover{border-color:var(--dsw-alias-border-l4)}
.sm-select:focus{border-color:var(--dsw-alias-state-business-primary)}
.sm-filter-meta{margin-left:auto;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:20px;white-space:nowrap;font-variant-numeric:tabular-nums}
.sm-clear-filters{white-space:nowrap}
.sm-list{display:flex;flex-direction:column;overflow:hidden;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1)}
.sm-item{display:flex;align-items:flex-start;gap:16px;padding:14px 16px;border-top:.5px solid var(--dsw-alias-border-l2);transition:background .12s}
.sm-item:first-child{border-top:0}
.sm-item:hover{background:var(--dsw-alias-interactive-bg-hover)}
.sm-item-main{flex:1;min-width:0}
.sm-item-meta{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-bottom:5px}
.sm-status{display:inline-flex;align-items:center;gap:5px;height:20px;padding:0 6px;border-radius:var(--dsw-radius-xs);font-size:11px;font-weight:500;line-height:20px;white-space:nowrap}
.sm-status.is-good{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 12%,transparent);color:var(--dsw-alias-state-success-primary)}
.sm-status.is-warn{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 14%,transparent);color:var(--dsw-alias-state-warn-primary)}
.sm-status.is-bad{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,transparent);color:var(--dsw-alias-state-error-primary)}
.sm-status.is-muted{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}
.sm-dot{width:5px;height:5px;border-radius:50%;background:currentColor}
.sm-tag{display:inline-flex;align-items:center;height:20px;padding:0 6px;border-radius:var(--dsw-radius-xs);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:11px;line-height:20px;white-space:nowrap}
.sm-space-tag{display:inline-flex;align-items:center;height:20px;max-width:240px;padding:0 6px;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-xs);color:var(--dsw-alias-label-tertiary);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:10.5px;line-height:19px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sm-pin-tag{display:inline-flex;align-items:center;gap:3px;height:20px;padding:0 6px;border-radius:var(--dsw-radius-xs);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 12%,transparent);color:var(--dsw-alias-state-business-primary);font-size:11px;font-weight:500;line-height:20px;white-space:nowrap}
.sm-item-title{margin:0;font-size:14px;font-weight:600;line-height:22px;overflow-wrap:anywhere}
.sm-item-body{margin:4px 0 0;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:21px;white-space:pre-wrap;overflow-wrap:anywhere}
.sm-item-foot{display:flex;flex-wrap:wrap;align-items:center;gap:5px 14px;margin-top:8px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:18px;font-variant-numeric:tabular-nums}
.sm-item-actions{display:flex;flex:none;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:6px;max-width:270px;padding-top:2px}
.sm-btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;height:28px;padding:0 11px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:20px;white-space:nowrap;cursor:pointer;transition:background .15s,border-color .15s,color .15s,opacity .15s}
.sm-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.sm-btn:disabled{opacity:.45;cursor:default}
.sm-btn-sm{height:26px;padding:0 9px;font-size:12.5px}
.sm-btn-primary{border-color:transparent;background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground);font-weight:500}
.sm-btn-primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover)}
.sm-btn-danger{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 42%,var(--dsw-alias-border-l3));color:var(--dsw-alias-state-error-primary)}
.sm-btn-danger:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 9%,transparent);border-color:var(--dsw-alias-state-error-primary)}
.sm-btn-content{display:inline-flex;align-items:center;justify-content:center;gap:5px}
.sm-spinner{display:inline-block;flex:none;width:12px;height:12px;box-sizing:border-box;border:1.5px solid currentColor;border-right-color:transparent;border-radius:50%;animation:sm-spin .7s linear infinite;opacity:.75}
.sm-spinner-large{width:18px;height:18px;border-width:2px}
.sm-icon-btn{display:inline-flex;align-items:center;justify-content:center;flex:none;width:24px;height:24px;padding:0;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer;transition:background .12s,color .12s}
.sm-icon-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.sm-link-button{padding:0;border:0;border-radius:2px;background:transparent;color:var(--dsw-alias-state-business-primary);font:inherit;font-size:12px;line-height:20px;cursor:pointer}
.sm-link-button:hover{text-decoration:underline}
.sm-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;padding:56px 24px;text-align:center;color:var(--dsw-alias-label-tertiary)}
.sm-empty-title{margin:0;color:var(--dsw-alias-label-secondary);font-size:14px;font-weight:600;line-height:22px}
.sm-empty-body{max-width:460px;margin:0;font-size:13px;line-height:21px}
.sm-error-detail{max-width:460px;margin:2px 0 10px;color:var(--dsw-alias-state-error-primary);font-size:12px;line-height:19px;overflow-wrap:anywhere}
.sm-notice{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;padding:8px 10px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);font-size:12.5px;line-height:20px}
.sm-bar .sm-notice{margin-top:12px}
.sm-bar .sm-notice + .sm-notice{margin-top:8px}
.sm-notice.is-success{border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 36%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 8%,transparent)}
.sm-notice.is-info{border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary) 36%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 8%,transparent)}
.sm-notice.is-error{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 42%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,transparent)}
.sm-notice-text{min-width:0;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.sm-notice .sm-icon-btn{margin-top:-2px}
.sm-tab-head{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:12px}
.sm-tab-head .sm-hint{margin-bottom:0;flex:1 1 320px}
.sm-create{margin:14px 0 16px;padding:14px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1)}
.sm-form-grid{display:grid;grid-template-columns:minmax(180px,1.3fr) minmax(140px,.7fr);gap:12px}
.sm-field{display:flex;flex-direction:column;gap:4px;min-width:0;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
.sm-field-wide{grid-column:1/-1}
.sm-field-label{color:var(--dsw-alias-label-secondary);font-size:12px;font-weight:500}
.sm-input{box-sizing:border-box;width:100%;height:32px;padding:0 9px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:20px;outline:none}
.sm-input:hover{border-color:var(--dsw-alias-border-l4)}
.sm-input:focus{border-color:var(--dsw-alias-state-business-primary)}
.sm-input.is-invalid{border-color:var(--dsw-alias-state-error-primary)}
.sm-input::placeholder{color:var(--dsw-alias-label-caption)}
.sm-form-hint{color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:17px}
.sm-field-error{color:var(--dsw-alias-state-error-primary);font-size:11px;line-height:17px}
.sm-form-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:14px}
.sm-space-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px}
.sm-space-card{display:flex;flex-direction:column;min-width:0;padding:14px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1)}
.sm-space-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.sm-space-name{margin:0;min-width:0;font-size:14px;font-weight:600;line-height:22px;overflow-wrap:anywhere}
.sm-space-id{margin-top:2px;color:var(--dsw-alias-label-tertiary);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11px;line-height:18px;overflow-wrap:anywhere}
.sm-space-desc{margin:8px 0 0;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:20px;overflow-wrap:anywhere}
.sm-space-desc.is-muted{color:var(--dsw-alias-label-tertiary)}
.sm-space-count{margin:12px 0 0;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;font-variant-numeric:tabular-nums}
.sm-space-created{margin:2px 0 0;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:17px}
.sm-maintenance{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:16px;padding:14px 16px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1)}
.sm-maintenance-copy{flex:1 1 360px;min-width:0}
.sm-maintenance-last{margin:6px 0 0;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:18px}
.sm-section{margin-top:24px}
.sm-section-head{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:10px}
.sm-section-heading{min-width:0;flex:1}
.sm-section-title{margin:0;font-size:14px;font-weight:600;line-height:22px}
.sm-section-hint{margin:3px 0 0;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:19px}
.sm-table-wrap{overflow:auto;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1)}
.sm-table{width:100%;border-collapse:collapse;font-size:12px;line-height:18px}
.sm-table th{padding:8px 10px;border-bottom:.5px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-tertiary);font-size:11px;font-weight:500;text-align:left;white-space:nowrap}
.sm-table td{padding:8px 10px;border-top:.5px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);vertical-align:top;overflow-wrap:anywhere}
.sm-table tbody tr:first-child td{border-top:0}
.sm-code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11px;line-height:17px;color:var(--dsw-alias-label-secondary)}
.sm-code-wrap{display:inline-block;max-width:190px;white-space:normal;overflow-wrap:anywhere}
.sm-id-list{max-width:250px;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:10px;line-height:16px;overflow-wrap:anywhere}
.sm-detail-code{display:inline-block;max-width:360px;color:var(--dsw-alias-label-tertiary);white-space:normal;overflow-wrap:anywhere}
.sm-subline{margin-top:2px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:17px}
.sm-cell-label{color:var(--dsw-alias-label-tertiary);font-size:10.5px}
.sm-inline-empty{padding:14px 16px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);color:var(--dsw-alias-label-tertiary);font-size:12.5px;line-height:20px;background:var(--dsw-alias-bg-layer-1)}
.sm-overlay{position:fixed;inset:0;z-index:60;display:flex;align-items:flex-start;justify-content:center;padding:14vh 24px 24px;background:color-mix(in srgb,var(--dsw-alias-bg-base) 74%,transparent);pointer-events:auto;animation:sm-fade .12s ease-out}
.sm-dialog{box-sizing:border-box;width:100%;max-width:440px;padding:16px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-elevation-panel)}
.sm-dialog-title{margin:0;font-size:15px;font-weight:600;line-height:23px}
.sm-dialog-body{margin:8px 0 0;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:21px;overflow-wrap:anywhere}
.sm-dialog-actions{display:flex;align-items:center;justify-content:flex-end;gap:8px;margin-top:16px;padding-top:12px;border-top:.5px solid var(--dsw-alias-border-l2)}
.sm-page :focus-visible,.sm-overlay :focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.sm-search input:focus-visible,.sm-input:focus-visible,.sm-select:focus-visible{outline:none}
.sm-mempill{display:inline-flex;align-items:center;gap:4px;flex:none;min-width:0;height:28px;padding:0 6px 0 8px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;line-height:20px;font-weight:500;white-space:nowrap;cursor:pointer;appearance:none;transition:background .12s,color .12s}
.sm-mempill:hover:not(:disabled),.sm-mempill[aria-expanded=true]{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.sm-mempill:disabled{color:var(--dsw-alias-label-dimmed);cursor:default}
.sm-mempill-icon{display:inline-flex;align-items:center;flex:none}
.sm-mempill-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sm-mempill-count{display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:16px;padding:0 4px;border-radius:999px;background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 18%,transparent);color:var(--dsw-alias-state-business-primary);font-size:10px;font-weight:600;line-height:16px;font-variant-numeric:tabular-nums}
.sm-mempill-chevron{display:inline-flex;align-items:center;flex:none;color:var(--dsw-alias-label-caption);transition:transform .12s ease}
.sm-mempill[aria-expanded=true] .sm-mempill-chevron{transform:rotate(180deg)}
.sm-mempill:focus-visible{box-shadow:0 0 0 2px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline:none}
.sm-mempop{position:fixed;z-index:80;box-sizing:border-box;display:flex;flex-direction:column;overflow:hidden;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-elevation-panel);font-size:13px;line-height:20px}
.sm-mempop-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px 10px 8px 14px;flex:none}
.sm-mempop-headmain{display:flex;align-items:center;gap:4px;min-width:0}
.sm-mempop-title{margin:0;color:var(--dsw-alias-label-primary);font-size:14px;font-weight:600;line-height:22px;white-space:nowrap}
.sm-mempop-head .sm-spinner{width:11px;height:11px}
.sm-mempop-back{display:inline-flex;align-items:center;justify-content:center;flex:none;width:24px;height:24px;padding:0;border:0;border-radius:var(--dsw-radius-xs);background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer}
.sm-mempop-back:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.sm-mempop-body{flex:1;min-height:0;overflow:auto;padding:0 12px 4px}
.sm-mempop-search{box-sizing:border-box;max-width:none;min-width:0;flex-basis:100%;width:100%;height:34px;margin:2px 0 8px}
.sm-mempop-list{display:flex;flex-direction:column;padding-bottom:4px}
.sm-mem-pick{display:flex;align-items:center;gap:9px;width:100%;padding:8px 6px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer;appearance:none;transition:background .12s}
.sm-mem-pick:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.sm-mem-pick.is-selected{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 8%,transparent)}
.sm-mem-pick.is-selected:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 12%,transparent)}
.sm-mem-pick:disabled{opacity:.55;cursor:default}
.sm-mem-pick-mark{display:inline-flex;align-items:center;justify-content:center;flex:none;width:18px;height:18px;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l4);border-radius:50%;color:var(--dsw-alias-label-primary-foreground)}
.sm-mem-pick.is-selected .sm-mem-pick-mark{border-color:var(--dsw-alias-state-business-primary);background:var(--dsw-alias-state-business-primary)}
.sm-mem-pick-copy{display:flex;flex-direction:column;gap:1px;flex:1;min-width:0}
.sm-mem-pick-title{overflow:hidden;color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px;text-overflow:ellipsis;white-space:nowrap}
.sm-mem-pick-body{overflow:hidden;color:var(--dsw-alias-label-secondary);font-size:11.5px;line-height:18px;text-overflow:ellipsis;white-space:nowrap}
.sm-mem-pick-meta{display:flex;flex-wrap:wrap;align-items:center;gap:4px;color:var(--dsw-alias-label-tertiary);font-size:10.5px;line-height:16px}
.sm-mempop-empty{display:flex;flex-direction:column;gap:4px;padding:18px 4px 24px}
.sm-mempop-note{margin:0;color:var(--dsw-alias-label-secondary);font-size:12.5px;line-height:20px}
.sm-mempop-hint{margin:2px 0 0;color:var(--dsw-alias-label-tertiary);font-size:11.5px;line-height:18px}
.sm-mempop-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;flex:none;min-height:34px;padding:7px 12px 8px;border-top:.5px solid var(--dsw-alias-border-l2)}
.sm-mempop-foot-left{display:flex;align-items:center;gap:6px;min-width:0}
.sm-mempop-footnote{color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:17px;white-space:nowrap}
.sm-mempop-link{padding:0;border:0;border-radius:2px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:20px;white-space:nowrap;cursor:pointer}
.sm-mempop-link:hover:not(:disabled){color:var(--dsw-alias-label-primary);text-decoration:underline}
.sm-mempop-link:disabled{opacity:.45;cursor:default}
.sm-mem-field{padding:10px 0 2px}
.sm-mem-field + .sm-mem-field{border-top:.5px solid var(--dsw-alias-border-l2)}
.sm-mem-field-title{margin:0 0 7px;color:var(--dsw-alias-label-secondary);font-size:12px;font-weight:600;line-height:19px}
.sm-space-pills{display:flex;flex-wrap:wrap;gap:5px;margin-bottom:7px}
.sm-space-pill{display:inline-flex;align-items:center;gap:4px;max-width:100%;height:26px;padding:0 9px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:18px;white-space:nowrap;cursor:pointer;appearance:none}
.sm-space-pill:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.sm-space-pill.is-selected{border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary) 48%,var(--dsw-alias-border-l3));background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 12%,transparent);color:var(--dsw-alias-label-primary)}
.sm-space-pill:disabled{opacity:.5;cursor:default}
.sm-space-pill-text{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sm-mem-switchrow{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:7px 0}
.sm-mem-switchcopy{display:flex;flex-direction:column;gap:1px;min-width:0}
.sm-mem-switchlabel{color:var(--dsw-alias-label-primary);font-size:12.5px;line-height:19px}
.sm-mem-switchdesc{color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:17px}
.sm-mem-switch{position:relative;display:inline-flex;align-items:center;flex:none;box-sizing:border-box;width:32px;height:18px;padding:2px;border:0;border-radius:999px;background:var(--dsw-alias-border-l4);cursor:pointer;appearance:none;transition:background .15s ease}
.sm-mem-switch.is-on{background:var(--dsw-alias-state-business-primary)}
.sm-mem-switch:disabled{opacity:.45;cursor:default}
.sm-mem-switchthumb{width:14px;height:14px;border-radius:50%;background:var(--dsw-alias-label-primary-foreground);transition:transform .15s ease}
.sm-mem-switch.is-on .sm-mem-switchthumb{transform:translateX(14px)}
.sm-mem-select{box-sizing:border-box;width:100%;max-width:none;height:30px;margin:5px 0 2px}
.sm-mem-settings-note{padding:12px 0 4px;white-space:normal}
.sm-mempop-notice{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;flex:none;margin:0 12px 10px;padding:8px 10px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);font-size:12px;line-height:19px}
.sm-mempop-notice.is-error{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 42%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,transparent);color:var(--dsw-alias-state-error-primary)}
.sm-selrow{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:0 0 4px;padding:0 2px;color:var(--dsw-alias-label-tertiary);font-size:11.5px;line-height:18px}
.sm-selrow-label{flex:none}
.sm-selrow-clear{flex:none;color:var(--dsw-alias-label-tertiary);font-size:11.5px}
.sm-selrow-error{color:var(--dsw-alias-state-error-primary);font-size:11px;line-height:17px}
.sm-mem-chip{display:inline-flex;align-items:center;gap:1px;max-width:100%;height:22px;padding:0 2px 0 8px;border:.5px solid var(--dsw-alias-border-l2);border-radius:6px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:11.5px;line-height:18px}
.sm-mem-chip-text{max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sm-chip-x{display:inline-flex;align-items:center;justify-content:center;flex:none;width:18px;height:18px;padding:0;border:0;border-radius:999px;background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer}
.sm-chip-x:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.sm-chip-x:disabled{opacity:.45;cursor:default}
.sm-mempop-back:focus-visible,.sm-mempop-link:focus-visible,.sm-mem-pick:focus-visible,.sm-space-pill:focus-visible,.sm-mem-switch:focus-visible,.sm-chip-x:focus-visible,.sm-selrow .sm-link-button:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
@keyframes sm-spin{to{transform:rotate(360deg)}}
@keyframes sm-fade{from{opacity:0}to{opacity:1}}
@media (max-width:760px){
  .sm-content{padding:0 16px 48px}
  .sm-bar{padding-top:24px}
  .sm-search{flex-basis:100%;max-width:none}
  .sm-filter-meta{margin-left:0;flex-basis:100%}
  .sm-item{flex-wrap:wrap;gap:10px;padding:12px}
  .sm-item-actions{justify-content:flex-start;max-width:none;padding-top:0}
  .sm-form-grid{grid-template-columns:1fr}
  .sm-tab-head .sm-btn{width:auto}
  .sm-overlay{padding:9vh 16px 16px}
}
@media (prefers-reduced-motion:reduce){
  .sm-spinner{animation:none}
  .sm-overlay{animation:none}
  .sm-tab,.sm-btn,.sm-item,.sm-icon-btn{transition:none}
}
`

    // ── plugin ────────────────────────────────────────────────────────────

    const inject = ['slots', 'locale']

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, STRINGS), 'selective-memory: dictionaries')
      const t = ctx.locale.bind(NS)
      const getLocaleId = () => {
        try {
          return ctx.locale.getLocale()?.active || 'en'
        } catch (_error) {
          return 'en'
        }
      }

      ctx.effect(() => {
        const style = document.createElement('style')
        style.dataset.dshPlugin = PANEL_ID
        style.textContent = STYLES
        document.head.appendChild(style)
        return () => style.remove()
      }, 'selective-memory: styles')

      const confirm = createSignal(null)
      let confirmSequence = 0
      confirm.open = (spec) => {
        confirmSequence += 1
        confirm.set({ id: confirmSequence, ...spec })
      }
      confirm.close = () => confirm.set(null)

      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist',
        id: PANEL_ID,
        order: 30,
        locale: NS,
        label: () => t('panel'),
      }, MemoryIcon))

      const Page = (props) => h(MemoryPage, { ...props, t, confirm, getLocaleId })
      ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID, locale: NS }, Page))

      const ComposerPill = (props) => h(MemoryComposerPill, { ...props, t })
      ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
        name: 'conversation.input.left',
        id: PANEL_ID + '.composer',
        order: 30,
        locale: NS,
      }, ComposerPill))

      const ComposerDock = (props) => h(MemoryComposerDock, { ...props, t })
      ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
        name: 'conversation.input.dock',
        id: PANEL_ID + '.selection',
        order: 30,
        locale: NS,
      }, ComposerDock))

      const Confirm = (props) => h(ConfirmHost, { ...props, t, confirm })
      ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay',
        id: PANEL_ID + '.confirm',
        order: 40,
        locale: NS,
      }, Confirm))
    }

    return { inject, apply }
  },
})

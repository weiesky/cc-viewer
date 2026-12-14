/**
 * 18-locale i18n coverage test for the newly added UI keys (the non-"expert settings" part).
 *
 * expert-i18n.test.js only guards the expert-settings batch of keys; this working tree has
 * additional new/reused keys already translated into all 18 languages but lacking automated
 * guards — a missing locale silently falls back to en / the key itself via t().
 * Same pattern as test/expert-i18n.test.js / test/quick-settings-i18n.test.js.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const LOCALES = ['zh', 'en', 'zh-TW', 'ko', 'ja', 'de', 'es', 'fr', 'it', 'da', 'pl', 'ru', 'ar', 'no', 'pt-BR', 'th', 'tr', 'uk'];
const I18N_SRC = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'i18n.js'), 'utf-8');

// Use '\n  }' rather than the first '}' to end the block, so a translation value containing
// '}' does not truncate early and skip checking the following locales (same as
// expert-i18n.test.js).
function localeBlockOf(key) {
  const start = I18N_SRC.indexOf(`"${key}": {`);
  assert.ok(start >= 0, `key ${key} not found in src/i18n.js`);
  const end = I18N_SRC.indexOf('\n  }', start);
  assert.ok(end > start, `unterminated block for ${key}`);
  return I18N_SRC.slice(start, end);
}

const KEYS = [
  'ui.openFolder',
  'ui.memoryOpenDir',   // persistent memory "open directory" button (server/routes/files-fs.js openMemoryDir)
  'ui.proxy.editProxy', // proxy settings "edit" standalone Modal title (ProxyModal.jsx)
  'ui.proxy.effort',        // proxy hot-switch effort dropdown label (ProxyModal.jsx)
  'ui.proxy.effortDefault', // proxy hot-switch effort "not enforced by default" option (ProxyModal.jsx)
  'ui.proxy.modelMapHint',  // proxy hot-switch extended-model field description (ProxyModal.jsx)
  'ui.proxy.setGlobalDefault',  // per-session proxy: "set as global default" button (ProxyModal.jsx)
  'ui.proxy.globalDefaultSet',  // per-session proxy: toast after setting the global default
  'ui.proxy.sessionPickNotPersisted', // per-session proxy: toast when a session switch isn't saved to disk (AppBase.jsx)
  'ui.systemMessage',       // mid-conversation role:"system" meta row label (ChatMessage/ChatView role filter)
  // remote plugin panel shell (PanelHost.jsx / PluginPanelModal.jsx):
  'ui.pluginPanel.loading',
  'ui.pluginPanel.loadFailed',
  'ui.pluginPanel.renderFailed',
  'ui.pluginPanel.retry',
  'ui.pluginPanel.close',
  'ui.pluginPanel.serviceNotReady',
  // plugin management: service/panel badges + restart + directory hints (PluginModal.jsx)
  'ui.plugins.type.service',
  'ui.plugins.type.panel',
  'ui.plugins.restart',
  'ui.plugins.serviceHint',
  'ui.plugins.deleteDirConfirm',
  'ui.proxyStats.tabConfig', // proxy retry-config & stats panel "config" tab
  'ui.proxyStats.tabStats',  // proxy retry-config & stats panel "stats" tab
  'ui.retryConfig.groupStrategy',  // proxy retry-config "strategy config" group heading
  'ui.retryConfig.groupExecution', // proxy retry-config "execution params" group heading
  // file explorer "New Workspace (Session)" context-menu item (fileContextMenu.js/actions):
  'ui.contextMenu.newWorkspace',
  'ui.contextMenu.newWorkspaceLaunching',
  'ui.contextMenu.newWorkspaceFailed',
  'ui.contextMenu.copyFilePath', // copy-path label is type-aware (file)
  'ui.contextMenu.copyDirPath',  // copy-path label is type-aware (dir/container)
  'ui.workspaces.launchFailed', // transport-failure fallback toast (WorkspaceList launch)
  'ui.ultraplan.noneTemplate', // UltraPlan "empty template" tab (UltraplanPanel none tab / ScheduleTaskModal default)
  'ui.ultraplan.uploadTooLarge', // attachment upload size-cap error (ScheduleTaskModal)
  'ui.ultraplan.uploadFailed',   // attachment upload generic failure (ScheduleTaskModal)
  // retry-burden 5-bucket distribution labels (retryStatsHelpers.js burdenBucketLabel):
  'ui.proxyStats.retryBurdenBuckets.0',
  'ui.proxyStats.retryBurdenBuckets.1_5',
  'ui.proxyStats.retryBurdenBuckets.6_20',
  'ui.proxyStats.retryBurdenBuckets.21_50',
  'ui.proxyStats.retryBurdenBuckets.over50',
  // retry-mode Segmented labels (RetryConfigModal.jsx mode options):
  'ui.retryConfig.modeLabel.off',
  'ui.retryConfig.modeLabel.serial',
  'ui.retryConfig.modeLabel.race',
  'ui.retryConfig.modeLabel.stagger',
  // Split by role (ProxyModal assignment area + AppHeader chip):
  'ui.proxy.assignmentTitle',
  'ui.proxy.roleMain',
  'ui.proxy.roleSubagent',
  'ui.proxy.roleTeammate',
  'ui.proxy.followMainResolved',
  'ui.proxy.badgeMain',
  'ui.proxy.badgeSubagent',
  'ui.proxy.badgeTeammate',
  'ui.proxy.roleSummary',
  // SDK-mode path fix (wsOpen restored + error channel + P1 UI):
  'ui.sdkError',     // SDK query-level failure toast (ChatView sdk-error branch)
  'ui.sdkSlowUpstream', // SDK slow-upstream advisory toast (ChatView sdk-slow-upstream branch)
  'ui.sdkCompacted', // SDK compact_boundary notice bar (ChatView sdk-compact branch)
  'ui.sdkSlashHint', // SDK slash-command hint (above the composer, when typing `/`)
  'ui.sdkModel', // SDK launch-model chip (AppHeader proxy-chip slot, hot-switch fallback)
  // `/` skill menu (SlashCommandMenu.jsx; grouped personal/builtin listbox):
  'ui.slashMenu.personalSkills', // personal-skills group title
  'ui.slashMenu.builtinSkills',  // builtin-skills group title
  'ui.slashMenu.loading',        // loading placeholder while sources land
  'ui.slashMenu.noResults',      // empty-filter placeholder
  'ui.slashMenu.ariaLabel',      // listbox aria-label
  'ui.slashMenu.footerHint',     // keyboard-nav footer hint
  // Busy-queue bubbles above the composer (Enter-while-streaming; ChatView queue-state branch):
  'ui.chatInput.queueSendNow', // per-bubble "interrupt + inject now" button
  'ui.chatInput.queueDispatching', // per-bubble non-actionable dispatch-in-progress label
  'ui.chatInput.queueRemove',  // per-bubble discard (×) button
  'ui.chatInput.queueHint',    // bubble-stack aria-label / explainer
  'ui.chatInput.queueFull',    // toast when the server rejects an enqueue (queue full)
  'ui.chatInput.queueRestored', // restart-survivor bubble chip ("recovered after restart")
  'ui.chatInput.queueRestoredUncertain', // restart-survivor chip variant ("may already have been sent")
  // Busy-queue bubble "re-edit" (QueueEditModal.jsx): hover pencil button + popup labels/toasts:
  'ui.chatInput.queueEdit', // per-bubble re-edit (pencil) button aria/title
  'ui.chatInput.queueEditTitle', // re-edit popup title
  'ui.chatInput.queueEditPlaceholder', // re-edit textarea placeholder
  'ui.chatInput.queueEditEmpty', // toast when the edited message is empty
  'ui.chatInput.queueEditTooLong', // toast when the edited message exceeds the length cap ({max})
  'ui.chatInput.queueEditFailed', // toast when the server rejects an in-place edit
  // Git changes panel: unpushed-section tooltip when the branch has no upstream (GitChanges.jsx):
  'ui.gitChanges.noUpstreamTip',
  // Git changes panel: current-branch row label + detached/unknown fallback (GitChanges.jsx):
  'ui.gitChanges.currentBranch',
  'ui.gitChanges.detachedHead',
  // Task checklist HUD docked above the composer (TaskProgressHud.jsx; fed by task-bridge hooks):
  'ui.tasks.title',
  'ui.tasks.progress',
  'ui.tasks.status.pending',
  'ui.tasks.status.inProgress',
  'ui.tasks.status.completed',
  'ui.tasks.status.failed',
  'ui.tasks.owner',
  // Minimal-chat preference toggle (AppHeader / Mobile / PreferencesForm; merges tool-only turns):
  'ui.minimalChat',
  'ui.minimalChat.help',
  // Strict skill-spec validation error messages shared by all skill-add entries
  // (skillImportErrors.js; served by /api/skills/import + /api/im/:id/skills/import):
  'ui.skills.missingSkillMd',
  'ui.skills.invalidFrontmatter',
  'ui.skills.missingName',
  'ui.skills.invalidName',
  'ui.skills.missingDescription',
  'ui.skills.tooLarge',
  'ui.skills.invalidZip',
  'ui.skills.exists',
  // Skill scope row labels in the token-bar popover (CachePopoverContent.jsx):
  'ui.skillScopeRow.global',
  'ui.skillScopeRow.project',
  'ui.skillScopeRow.plugin',
  // /resume hover list: status tooltips + new-project button (ResumeSessionsPopover.jsx / AppHeader.jsx):
  'ui.resume.statusInactive',
  'ui.resume.switchTimeout',
  'ui.resume.noSession',
  'ui.resume.returnToCurrent',
  'ui.resume.newProject',
  // Multi-project tab bar: × close tooltip / confirm / failure messages (AppHeader.jsx HeaderProjectTabs):
  'ui.projectTabs.closeTip',
  'ui.projectTabs.closeConfirm',
  'ui.projectTabs.closeFailed',
  'ui.projectTabs.closeForbidden',
  // Multi-project tab bar: busy status dot tooltip/aria-label (2026-12):
  'ui.projectTabs.running',
  // File explorer load failure with the server-provided reason (FileExplorer.jsx):
  'ui.fileExplorer.loadFailed',
  // New-workspace picker "show more" row (WorkspaceList.jsx):
  'ui.workspaces.showMore',
  // Workspace help modal (WorkspaceList.jsx subtitle "(?)" trigger):
  'ui.workspaces.help',
  'ui.workspaces.helpTitle',
  'ui.workspaces.helpBody',
  // Mobile workspace manager modal (WorkspaceManagerModal.jsx):
  'ui.workspaceManager.title',
  'ui.workspaceManager.switchTitle',
  'ui.workspaceManager.currentTag',
  'ui.workspaceManager.emptyLive',
  // SDK resilience + 502 inline retry (sdk-error rows / retry bar, ChatView.jsx):
  'ui.sdkErrorCode.turn-stuck',
  'ui.sdkErrorCode.session-ended',
  'ui.sdkRetry.retrying',
  'ui.sdkRetry.retryingNetwork',
  'ui.sdkRetry.retry',
  'ui.sdkRetry.recovering',
  'ui.sdkRetry.busy',
  'ui.sdkRetry.stale',
  'ui.sdkRetry.unavailable',
  // SSE slow-reconnect toast (AppBase.jsx):
  'ui.sseReconnectExhausted',
  // voice-pack agent-loop lifecycle event labels (VoicePackSettings.jsx rows):
  'ui.voicePack.event.agentLoopStart',
  'ui.voicePack.event.agentLoopEnd',
  // SDK active subAgent/teammate card (ActiveAgentsBar.jsx):
  'ui.activeAgents.title',
  // Messaging integration per-platform proxy-profile selector (ImPlatformSettings.jsx advanced section):
  'ui.im.proxyProfile',
  'ui.im.proxyProfileHelp',
  'ui.im.proxyProfileFollowGlobal',
  'ui.im.proxyProfileDeleted',
  'ui.im.proxyProfileRestartHint',
  'ui.im.proxyProfileLoadFailed',
  // Git full-file diff view: Unified/Split side-by-side toggle (GitDiffView.jsx):
  'ui.diffViewUnified',
  'ui.diffViewSplit',
  'ui.diffViewMode',
  // Git diff unchanged-run expand bar (FullFileDiffView.jsx):
  'ui.diffExpandLines',
  // Prompt-nav footer entry opening the AppHeader-hosted full-screen stats modal:
  'ui.projectStats.cumulative',
  // File-explorer "Extract here" context-menu item for .zip (fileContextMenu.js/actions):
  'ui.contextMenu.extractArchive',
  'ui.contextMenu.extracting',
  'ui.contextMenu.extractDone',
  'ui.contextMenu.extractConflict',
  'ui.contextMenu.extractFailed',
  'ui.contextMenu.extractArchiveError.notZip',
  'ui.contextMenu.extractArchiveError.notFound',
  'ui.contextMenu.extractArchiveError.tooLarge',
  'ui.contextMenu.extractArchiveError.invalidZip',
  'ui.contextMenu.extractArchiveError.unsafeEntry',
  'ui.contextMenu.extractArchiveError.encrypted',
];

describe('new UI key i18n coverage', () => {
  for (const key of KEYS) {
    it(`${key} 覆盖全部 18 个 locale`, () => {
      const block = localeBlockOf(key);
      for (const loc of LOCALES) {
        assert.ok(block.includes(`"${loc}":`), `${key} 缺少 locale ${loc}`);
      }
    });
  }

  // Keys with an interpolation placeholder must keep the placeholder in EVERY
  // locale — a locale that drops `{reason}` silently renders a static string
  // (t() replaceAll finds nothing) and the user never sees the real cause.
  const PLACEHOLDER_KEYS = [
    ['ui.fileExplorer.loadFailed', '{reason}'],
    ['ui.workspaces.showMore', '{count}'],
    ['ui.contextMenu.newWorkspaceFailed', '{error}'],
    ['ui.ultraplan.uploadTooLarge', '{max}'],
    // SDK「Context 用量」面板的插值键。
    ['ui.contextUsage.updatedAt', '{time}'],
    ['ui.contextUsage.usedOf', '{used}'],
    ['ui.contextUsage.usedOf', '{max}'],
    ['ui.contextUsage.tokens', '{tokens}'],
    ['ui.contextUsage.tokensEstimated', '{tokens}'],
    ['ui.contextUsage.autoCompactAt', '{tokens}'],
    // SDK 会话模型 chip 与「MCP 状态」面板的插值键。
    ['ui.sdkModel', '{model}'],
    ['ui.mcpStatus.updatedAt', '{time}'],
    ['ui.mcpStatus.toolCount', '{count}'],
    // SDK 502 inline retry bar interpolation keys.
    ['ui.sdkRetry.retrying', '{status}'],
    ['ui.sdkRetry.retrying', '{attempt}'],
    ['ui.sdkRetry.retrying', '{max}'],
    ['ui.sdkRetry.retryingNetwork', '{attempt}'],
    ['ui.sdkRetry.retryingNetwork', '{max}'],
    // SDK slow-upstream advisory toast interpolation key.
    ['ui.sdkSlowUpstream', '{seconds}'],
    // SDK active-agents card header count interpolation key (reused from workflow).
    ['ui.workflow.agentsShort', '{count}'],
    // IM proxy-profile selector interpolation keys (ImPlatformSettings.jsx).
    ['ui.im.proxyProfileFollowGlobal', '{name}'],
    ['ui.im.proxyProfileDeleted', '{id}'],
    // Diff unchanged-run expand bar interpolation key (FullFileDiffView.jsx).
    ['ui.diffExpandLines', '{count}'],
    // Queue re-edit length-cap toast interpolation key (QueueEditModal/ChatView).
    ['ui.chatInput.queueEditTooLong', '{max}'],
    // Extract-here toasts (fileContextMenuActions.jsx extractArchive).
    ['ui.contextMenu.extractDone', '{count}'],
    ['ui.contextMenu.extractConflict', '{name}'],
    ['ui.contextMenu.extractConflict', '{count}'],
    ['ui.contextMenu.extractFailed', '{error}'],
  ];
  for (const [key, placeholder] of PLACEHOLDER_KEYS) {
    it(`${key} 每个 locale 保留占位符 ${placeholder}`, () => {
      const block = localeBlockOf(key);
      for (const loc of LOCALES) {
        // Match a JSON string body, honoring \" escapes so a translation may
        // legitimately contain straight double quotes (e.g. English "...").
        const m = block.match(new RegExp(`"${loc.replace('-', '\\-')}":\\s*"((?:[^"\\\\]|\\\\.)*)"`));
        assert.ok(m, `${key} 缺少 locale ${loc}`);
        assert.ok(m[1].includes(placeholder), `${key} 的 ${loc} 译文丢占位符 ${placeholder}: ${m[1]}`);
      }
    });
  }
});

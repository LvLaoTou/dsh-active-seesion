/**
 * dsh-active-sessions — 浏览器端。
 *
 * 一个左侧栏入口（排在 插件 / 更多 之上）加一个 main 面板，用来一眼看清
 * 现在哪些会话在跑、哪些在等你处理、哪些已经结束但还没看过。
 *
 * 数据全部来自已经装配好的根级 standard share，不新增任何 Host 侧接口：
 *   - useSessions      → ctx.sessions.list（会话列表快照）
 *   - useSessionStatus → ui-session 的 unified status（running / pendingInteraction / completionUnread）
 *   - useWorkspaces    → ctx.workspaces.list（工作区、归档集、置顶集）
 *
 * 打开会话复用 uiWorkspace.openSession()：它内部 retain 会话并把 main 面板
 * 切回对话（selectPanel(null)），所以这里不需要再动 layout。
 *
 * 视角两种：
 *   - 按天：最近 N 个自然日（N 默认 1 = 今天，可手输），窗口内按状态分组
 *   - 按活跃：不看时间，只要 运行中 / 待确认 / 已结束未查看
 */

window.__ModuleLoader__.load({
  id: "dsh-active-sessions",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

    const React = require("react");

    /** 侧栏入口与 main 面板共用的唯一 id。 */
    const PANEL_ID = "active-sessions";
    const NS = "activeSessions";
    const STORAGE_KEY = "dsh-active-sessions:settings";
    const DAY_MS = 86400000;
    const TICK_MS = 30000;
    /** 上下文搜索的去抖时长：内容查询带服务端工作预算，不该每敲一个字就发。 */
    const SEARCH_DEBOUNCE_MS = 350;
    /**
     * Host 侧投影的 key（见 `lib/index.js`）。重命名时必须两边一起改。
     */
    const TURN_OUTCOME_KEY = "activeSessionsTurn";

    // ---- 更新入口（GitHub tag → DSH 插件管理页里的「活跃会话更新」标签） ----
    /** 插件在 profile 中的包名，pluginManager 用它查找安装信息和执行更新。 */
    const BUNDLE_NAME = "dsh-active-sessions";
    /** 发布 release tag 的 GitHub 仓库；换仓库时这里和 package.json 的 repository 一起改。 */
    const UPDATE_SLUG = "LvLaoTou/dsh-active-seesion";
    const UPDATE_INSTALL_URL = "https://github.com/" + UPDATE_SLUG;
    const UPDATE_GIT_PREFIX = "github:" + UPDATE_SLUG + "#";
    const UPDATE_TAGS_URL = "https://api.github.com/repos/" + UPDATE_SLUG + "/tags?per_page=100";
    // 版本校验也走 api.github.com（contents API），不依赖在很多网络下不可达的 raw.githubusercontent.com。
    const UPDATE_CONTENTS_URL = "https://api.github.com/repos/" + UPDATE_SLUG + "/contents/package.json?ref=";
    const UPDATE_FETCH_TIMEOUT_MS = 15000;
    const UPDATE_TAG_PAGES = 3;

    // #region 文案
    const zh = {
      "panel": "活跃会话",
      "title": "活跃会话",
      "subtitle": "哪些在跑、哪些在等你、哪些看过了",
      "hero.eyebrow": "SESSION PULSE · 会话总览",
      "hero.live": "实时更新",
      "refresh.hint": "每 30 秒自动刷新",
      "list.eyebrow": "SESSION QUEUE",
      "list.title": "会话列表",
      "list.hint": "点开任意会话进入对话",
      "list.count": "{n} 个会话",
      "workspace.title": "工作区分布",
      "workspace.scope": "当前视图",
      "workspace.count": "{n} 个会话",
      "workspace.empty": "当前视图没有会话",
      "workspace.none": "未归属工作区",
      "workspace.more": "另有 {n} 个工作区",
      "workspace.hint": "按待处理、失败、运行中的优先顺序标注",
      "mode.day": "按天",
      "mode.activity": "按活跃",
      "mode.day.hint": "最近几天内有动作的会话，按状态分组",
      "mode.activity.hint": "只看正在跑、待你确认、已结束未查看",
      "days.label": "天数",
      "days.unit": "天",
      "days.today": "今天",
      "preset.3": "近 3 天",
      "preset.7": "近 7 天",
      "preset.30": "近 30 天",
      "sum.running": "运行中",
      "sum.waiting": "待你处理",
      "sum.unread": "未查看",
      "sum.idle": "空转",
      "sum.failed": "失败",
      "sum.label": "按状态筛选会话",
      "sum.filter.show": "仅显示{label}的会话（{n}）",
      "sum.filter.hide": "取消{label}筛选",
      "filter.active": "仅显示：{label}（{n}）",
      "filter.clear": "查看全部",
      "filter.empty": "当前视图下没有{label}的会话",
      "filter.noTitle": "当前筛选下没有标题匹配「{q}」的会话",
      "filter.noContent": "当前筛选下没有内容匹配「{q}」的会话",
      "row.archive": "归档会话",
      "row.archive.aria": "归档会话「{title}」",
      "row.archive.hint": "从活跃列表移除；可在侧栏「全部对话（显示已归档）」恢复",
      "row.archive.pending": "正在归档…",
      "archive.done": "已归档「{title}」。可在侧栏「全部对话（显示已归档）」恢复。",
      "archive.failed": "归档失败：{msg}",
      "archive.unavailable": "当前 DSH 不支持归档会话",
      "archive.confirm.title": "停止并归档此会话？",
      "archive.confirm.desc": "「{title}」仍有正在进行的工作。归档会先停止这些工作；之后可在侧栏「全部对话（显示已归档）」中恢复会话，被停止的工作不会自动继续。",
      "archive.confirm.activity": "将被停止的工作",
      "archive.confirm.turn": "进行中的回合",
      "archive.confirm.subagents.one": "{n} 个运行中的子智能体：{names}",
      "archive.confirm.subagents.other": "{n} 个运行中的子智能体：{names}",
      "archive.confirm.jobs.one": "{n} 个后台任务：{names}",
      "archive.confirm.jobs.other": "{n} 个后台任务：{names}",
      "archive.confirm.schedules.one": "{n} 条定时提醒：{names}",
      "archive.confirm.schedules.other": "{n} 条定时提醒：{names}",
      "archive.confirm.other.one": "{n} 项其他工作（{kind}）",
      "archive.confirm.other.other": "{n} 项其他工作（{kind}）",
      "archive.confirm.separator": "、",
      "archive.confirm.cancel": "取消",
      "archive.confirm.action": "停止并归档",
      "archive.confirm.pending": "正在停止并归档…",
      "notice.dismiss": "关闭提示",
      "group.failed": "执行失败",
      "state.failed": "失败",
      "state.failed.interrupted": "进程中断",
      "state.failed.signedOut": "登录失效",
      "fail.hint": "点开查看错误详情",
      "group.running": "正在执行",
      "group.waiting": "等你处理",
      "group.unread": "已结束 · 未查看",
      "group.idle": "最近有动作",
      "state.running": "执行中",
      "state.approval": "等批准",
      "state.plan": "等确认计划",
      "state.question": "等你回答",
      "state.unread": "已完成未看",
      "state.idle": "空转",
      "meta.subagents": "{n} 个子代理在跑",
      "meta.current": "当前",
      "empty.activity": "现在没有在跑、待确认或未查看的会话",
      "empty.day": "最近 {n} 天内没有会话动作",
      "empty.dayOne": "今天还没有会话动作",
      "loading": "正在读取会话列表…",
      "search.placeholder": "搜索会话标题…",
      "search.placeholderContent": "搜索消息内容…",
      "search.mode.title": "按标题",
      "search.mode.content": "搜上下文",
      "search.clear": "清空搜索",
      "search.searching": "正在搜索消息内容…",
      "search.noTitle": "没有标题匹配「{q}」的会话",
      "search.noContent": "消息内容里没有匹配「{q}」的会话",
      "search.contentHint": "在全部会话的消息正文里查找，命中项显示原文片段",
      "search.resultCount": "{n} 条结果",
      "search.partial": "只显示前 {n} 条，换个更精确的词试试",
      "search.error": "内容搜索失败：{msg}",
      "search.snippetLabel": "命中片段",
      "search.title": "搜索会话",
      "search.enterHint": "回车打开第一条",
      "search.escHint": "Esc 关闭",
      "search.seeAll": "在面板中查看全部",
      "search.charHint": "输入关键词开始搜索",
      "search.runningOne": "1 个在跑",
      "search.tip": "搜索会话（{keys}）",
      "time.now": "刚刚",
      "time.min": "{n} 分钟前",
      "time.hour": "{n} 小时前",
      "time.day": "{n} 天前",
      "update.tab": "活跃会话更新",
      "update.eyebrow": "ACTIVE SESSIONS",
      "update.subtitle": "检查并更新从 GitHub 安装的活跃会话插件；每次更新都在插件管理器中确认，失败时自动恢复当前版本。",
      "update.current": "当前版本",
      "update.managedBy": "更新由插件管理器完成，点击更新后会先弹出确认。",
      "update.openInstalled": "查看已安装插件",
      "update.check": "检查更新",
      "update.retry": "重试",
      "update.errorTitle": "检查更新失败",
      "update.status.idle": "待检查",
      "update.status.checking": "检查中",
      "update.status.upToDate": "已是最新",
      "update.status.available": "可更新",
      "update.status.unsupported": "需重新安装",
      "update.status.error": "检查失败",
      "update.checking": "正在检查更新…",
      "update.checkingDesc": "正在读取安装信息与 GitHub 发布标签。",
      "update.idleTitle": "检查是否有新版本",
      "update.idleDesc": "点击「检查更新」读取 GitHub 上最新的发布 tag。",
      "update.upToDateTitle": "已是最新版本",
      "update.upToDateDesc": "当前安装的 v{version} 已经是最新发布版本。",
      "update.availableTitle": "发现新版本 {tag}",
      "update.availableDesc": "插件管理器会先向你确认，再安装 {tag}；失败时会恢复当前版本。",
      "update.updateTo": "更新到 {tag}",
      "update.unsupportedTitle": "当前安装方式不支持在插件管理中更新",
      "update.unsupported": "这个版本是通过本地链接或路径安装的；请让插件管理器从 GitHub 重新安装。",
      "update.unsupportedHint": "在插件管理器的「添加插件」中填入这个 GitHub 地址：{spec}",
      "update.noManager": "插件管理器不可用，无法检查更新",
      "update.checkFailed": "检查更新失败：{msg}",
      "update.rateLimit": "GitHub 接口返回 403（可能是匿名 API 限流），请稍后重试。"
    };
    const en = {
      "panel": "Active sessions",
      "title": "Active sessions",
      "subtitle": "What is running, what waits for you, what you have not read",
      "hero.eyebrow": "SESSION PULSE · OVERVIEW",
      "hero.live": "Live updates",
      "refresh.hint": "Refreshes every 30s",
      "list.eyebrow": "SESSION QUEUE",
      "list.title": "Sessions",
      "list.hint": "Open any session to continue",
      "list.count": "{n} sessions",
      "workspace.title": "Workspaces",
      "workspace.scope": "This view",
      "workspace.count": "{n} sessions",
      "workspace.empty": "No sessions in this view",
      "workspace.none": "No workspace",
      "workspace.more": "{n} more workspaces",
      "workspace.hint": "Badged by waiting, then failed, then running",
      "mode.day": "By day",
      "mode.activity": "By activity",
      "mode.day.hint": "Sessions with activity in the last few days, grouped by state",
      "mode.activity.hint": "Only running, awaiting you, and finished-unread",
      "days.label": "Days",
      "days.unit": "d",
      "days.today": "Today",
      "preset.3": "3 days",
      "preset.7": "7 days",
      "preset.30": "30 days",
      "sum.running": "Running",
      "sum.waiting": "Waiting",
      "sum.unread": "Unread",
      "sum.idle": "Idle",
      "sum.failed": "Failed",
      "sum.label": "Filter sessions by state",
      "sum.filter.show": "Show {label} sessions ({n})",
      "sum.filter.hide": "Clear the {label} filter",
      "filter.active": "Showing: {label} ({n})",
      "filter.clear": "Show all",
      "filter.empty": "No {label} sessions in this view",
      "filter.noTitle": "No session title under this filter matches “{q}”",
      "filter.noContent": "No message content under this filter matches “{q}”",
      "row.archive": "Archive session",
      "row.archive.aria": "Archive session “{title}”",
      "row.archive.hint": "Removes it from the active list; restore it from “All conversations (show archived)” in the sidebar",
      "row.archive.pending": "Archiving…",
      "archive.done": "Archived “{title}”. Restore it from “All conversations (show archived)” in the sidebar.",
      "archive.failed": "Archive failed: {msg}",
      "archive.unavailable": "This DSH does not support archiving sessions",
      "archive.confirm.title": "Stop and archive this session?",
      "archive.confirm.desc": "“{title}” still has work in progress. Archiving stops it first; you can restore the session later from the “All conversations (show archived)” filter in the sidebar, and the stopped work will not resume on its own.",
      "archive.confirm.activity": "Work that will be stopped",
      "archive.confirm.turn": "The turn in progress",
      "archive.confirm.subagents.one": "{n} running subagent: {names}",
      "archive.confirm.subagents.other": "{n} running subagents: {names}",
      "archive.confirm.jobs.one": "{n} background job: {names}",
      "archive.confirm.jobs.other": "{n} background jobs: {names}",
      "archive.confirm.schedules.one": "{n} scheduled reminder: {names}",
      "archive.confirm.schedules.other": "{n} scheduled reminders: {names}",
      "archive.confirm.other.one": "{n} other item of work ({kind})",
      "archive.confirm.other.other": "{n} other items of work ({kind})",
      "archive.confirm.separator": ", ",
      "archive.confirm.cancel": "Cancel",
      "archive.confirm.action": "Stop and archive",
      "archive.confirm.pending": "Stopping and archiving…",
      "notice.dismiss": "Dismiss notice",
      "group.failed": "Failed",
      "state.failed": "Failed",
      "state.failed.interrupted": "Interrupted",
      "state.failed.signedOut": "Signed out",
      "fail.hint": "Open the session for the error details",
      "group.running": "Running now",
      "group.waiting": "Waiting for you",
      "group.unread": "Finished · unread",
      "group.idle": "Recent activity",
      "state.running": "Running",
      "state.approval": "Needs approval",
      "state.plan": "Plan review",
      "state.question": "Answer needed",
      "state.unread": "Unread result",
      "state.idle": "Idle",
      "meta.subagents": "{n} subagents running",
      "meta.current": "Current",
      "empty.activity": "Nothing running, waiting, or unread right now",
      "empty.day": "No session activity in the last {n} days",
      "empty.dayOne": "No session activity today",
      "loading": "Reading the session list…",
      "search.placeholder": "Search session titles…",
      "search.placeholderContent": "Search message contents…",
      "search.mode.title": "By title",
      "search.mode.content": "Search content",
      "search.clear": "Clear search",
      "search.searching": "Searching message contents…",
      "search.noTitle": "No session title matches “{q}”",
      "search.noContent": "No message content matches “{q}”",
      "search.contentHint": "Looks inside message text across all sessions; matches show the original snippet",
      "search.resultCount": "{n} results",
      "search.partial": "Showing the first {n}; try a more specific word",
      "search.error": "Content search failed: {msg}",
      "search.snippetLabel": "Matched text",
      "search.title": "Search sessions",
      "search.enterHint": "Enter opens the first match",
      "search.escHint": "Esc to close",
      "search.seeAll": "Open in the panel",
      "search.charHint": "Type to search",
      "search.runningOne": "1 running",
      "search.tip": "Search sessions ({keys})",
      "time.now": "now",
      "time.min": "{n} min ago",
      "time.hour": "{n} h ago",
      "time.day": "{n} d ago",
      "update.tab": "Active sessions updates",
      "update.eyebrow": "ACTIVE SESSIONS",
      "update.subtitle": "Check for and update the Active Sessions plugin installed from GitHub. The plugin manager confirms each update and restores the current version if installation fails.",
      "update.current": "Current version",
      "update.managedBy": "Updates are handled by the plugin manager; a confirmation appears before anything is installed.",
      "update.openInstalled": "Open installed plugin",
      "update.check": "Check for updates",
      "update.retry": "Retry",
      "update.errorTitle": "Update check failed",
      "update.status.idle": "Not checked",
      "update.status.checking": "Checking",
      "update.status.upToDate": "Up to date",
      "update.status.available": "Update available",
      "update.status.unsupported": "Manual install",
      "update.status.error": "Check failed",
      "update.checking": "Checking for updates…",
      "update.checkingDesc": "Reading the installed package and GitHub release tags.",
      "update.idleTitle": "Check for a new version",
      "update.idleDesc": "Choose Check for updates to read the latest GitHub release tag.",
      "update.upToDateTitle": "You are up to date",
      "update.upToDateDesc": "The installed v{version} is the latest release.",
      "update.availableTitle": "New version {tag} is available",
      "update.availableDesc": "The plugin manager asks for confirmation before installing {tag}; it restores the current version if installation fails.",
      "update.updateTo": "Update to {tag}",
      "update.unsupportedTitle": "This installation cannot be updated from the plugin manager",
      "update.unsupported": "This copy was installed from a local link or path. Reinstall it from GitHub in the plugin manager first.",
      "update.unsupportedHint": "Enter this GitHub address in Plugins → Add plugin: {spec}",
      "update.noManager": "The plugin manager is unavailable; cannot check for updates",
      "update.checkFailed": "Update check failed: {msg}",
      "update.rateLimit": "GitHub returned 403 (possibly anonymous API rate limiting). Try again later."
    };
    // #endregion

    // #region 样式
    const css = `
.as-root{box-sizing:border-box;height:100%;overflow:auto;padding:26px 22px 56px;color:var(--dsw-alias-label-primary);font-size:14px;line-height:1.5}
.as-wrap{max-width:940px;margin:0 auto;display:flex;flex-direction:column;gap:16px}
.as-head{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;flex-wrap:wrap}
.as-title{margin:0;font-size:19px;font-weight:600;letter-spacing:.01em}
.as-sub{margin:4px 0 0;font-size:12px;color:var(--dsw-alias-label-tertiary)}
.as-modes{display:flex;gap:2px;padding:2px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-2);border:.5px solid var(--dsw-alias-border-l3)}
.as-mode{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;padding:5px 12px;border-radius:calc(var(--dsw-radius-md) - 2px);cursor:pointer}
.as-mode:hover{background:var(--dsw-alias-interactive-bg-hover)}
.as-mode[aria-pressed="true"]{background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);box-shadow:0 1px 2px rgb(0 0 0 / .12)}
.as-mode:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}
.as-daybar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;color:var(--dsw-alias-label-tertiary)}
.as-chip{appearance:none;border:.5px solid var(--dsw-alias-border-l3);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;padding:3px 10px;border-radius:999px;cursor:pointer}
.as-chip:hover{background:var(--dsw-alias-interactive-bg-hover)}
.as-chip[aria-pressed="true"]{border-color:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-label-primary);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 12%,transparent)}
.as-days{display:inline-flex;align-items:center;gap:6px;margin-left:2px}
.as-days input{width:58px;box-sizing:border-box;font:inherit;font-size:12px;padding:3px 6px;border-radius:var(--dsw-radius-sm);border:.5px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary)}
.as-days input:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:0}
.as-sums{display:flex;gap:8px;flex-wrap:wrap}
.as-sum{appearance:none;display:flex;align-items:baseline;gap:6px;padding:6px 12px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-2);border:.5px solid var(--dsw-alias-border-l3);color:inherit;font:inherit;line-height:inherit;text-align:left;cursor:pointer}
@media (hover:hover){.as-sum:hover{background:var(--dsw-alias-interactive-bg-hover);border-color:var(--dsw-alias-border-l2)}}
.as-sum:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}
.as-sum b{font-size:16px;font-weight:600;font-variant-numeric:tabular-nums}
.as-sum span{font-size:12px;color:var(--dsw-alias-label-tertiary)}
.as-sum[data-tone="running"] b{color:var(--dsw-alias-state-success-primary)}
.as-sum[data-tone="waiting"] b{color:var(--dsw-alias-state-warn-primary)}
.as-sum[data-tone="unread"] b{color:var(--dsw-alias-state-business-primary)}
.as-sum[data-tone="failed"] b{color:var(--dsw-alias-state-error-primary)}
.as-sum[data-tone="running"][aria-pressed="true"]{border-color:var(--dsw-alias-state-success-primary);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 12%,var(--dsw-alias-bg-layer-2))}
.as-sum[data-tone="waiting"][aria-pressed="true"]{border-color:var(--dsw-alias-state-warn-primary);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 14%,var(--dsw-alias-bg-layer-2))}
.as-sum[data-tone="unread"][aria-pressed="true"]{border-color:var(--dsw-alias-state-business-primary);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 12%,var(--dsw-alias-bg-layer-2))}
.as-sum[data-tone="failed"][aria-pressed="true"]{border-color:var(--dsw-alias-state-error-primary);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,var(--dsw-alias-bg-layer-2))}
.as-sum[data-tone="idle"][aria-pressed="true"]{border-color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-interactive-bg-hover)}
.as-filterbar{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:6px 10px;border-radius:var(--dsw-radius-md);border:.5px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-2);font-size:12px;color:var(--dsw-alias-label-secondary)}
.as-filterClear,.as-linkButton{appearance:none;border:0;background:transparent;color:var(--dsw-alias-link);font:inherit;font-size:12px;line-height:1.4;padding:2px 6px;border-radius:var(--dsw-radius-sm);cursor:pointer;white-space:nowrap}
.as-filterClear:hover,.as-linkButton:hover{background:var(--dsw-alias-interactive-bg-hover)}
.as-filterClear:focus-visible,.as-linkButton:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}
.as-linkButton{margin-top:8px}
.as-notice{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;padding:7px 10px;border-radius:var(--dsw-radius-md);border:.5px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-2);font-size:12px;line-height:1.45}
.as-notice[data-tone="success"]{color:var(--dsw-alias-state-success-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 32%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 8%,var(--dsw-alias-bg-layer-2))}
.as-notice[data-tone="error"]{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 34%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,var(--dsw-alias-bg-layer-2))}
.as-noticeDismiss{appearance:none;flex:none;border:0;background:transparent;color:inherit;font:inherit;font-size:15px;line-height:1;padding:0 3px;cursor:pointer;border-radius:var(--dsw-radius-sm);opacity:.7}
.as-noticeDismiss:hover{opacity:1;background:var(--dsw-alias-interactive-bg-hover)}
.as-noticeDismiss:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}
.as-dialogBackdrop{position:fixed;inset:0;z-index:1300;display:flex;align-items:center;justify-content:center;padding:20px;background:rgb(0 0 0 / .42)}
.as-dialog{box-sizing:border-box;width:min(460px,100%);max-height:min(80vh,560px);overflow:auto;padding:18px 18px 16px;border-radius:var(--dsw-radius-lg);border:.5px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);box-shadow:0 16px 48px rgb(0 0 0 / .28)}
.as-dialog h3{margin:0 0 8px;font-size:15px;font-weight:600}
.as-dialog p{margin:0;font-size:13px;line-height:1.55;color:var(--dsw-alias-label-secondary)}
.as-dialogActivity{margin:12px 0 0;padding:10px 12px;border-radius:var(--dsw-radius-md);border:.5px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-2);font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary)}
.as-dialogActivity h4{margin:0 0 4px;font-size:11.5px;font-weight:600;color:var(--dsw-alias-label-tertiary)}
.as-dialogActivity ul{margin:0;padding-left:18px}
.as-dialogError{margin-top:10px;font-size:12px;line-height:1.45;color:var(--dsw-alias-state-error-primary)}
.as-dialogStatus{margin-top:10px;font-size:12px;color:var(--dsw-alias-label-tertiary)}
.as-dialogActions{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:8px;margin-top:16px}
.as-button{appearance:none;border:.5px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;line-height:1.4;padding:6px 12px;border-radius:var(--dsw-radius-md);cursor:pointer}
.as-button:hover{background:var(--dsw-alias-interactive-bg-hover)}
.as-button:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}
.as-button[disabled]{opacity:.55;cursor:default}
.as-button[data-variant="danger"]{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 50%,transparent);color:var(--dsw-alias-state-error-primary);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,var(--dsw-alias-bg-base))}
.as-button[data-variant="danger"]:not([disabled]):hover{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 15%,var(--dsw-alias-bg-base))}
.as-button[data-variant="primary"]{border-color:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-state-business-primary);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 8%,var(--dsw-alias-bg-base))}
.as-button[data-variant="primary"]:not([disabled]):hover{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 15%,var(--dsw-alias-bg-base))}
.as-update{display:flex;align-items:center;justify-content:space-between;gap:10px 12px;flex-wrap:wrap;padding:8px 10px;border-radius:var(--dsw-radius-md);border:.5px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-2);font-size:12px;color:var(--dsw-alias-label-tertiary)}
.as-updateMain{display:flex;flex-direction:column;gap:3px;min-width:0;flex:1}
.as-updateHead{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;color:var(--dsw-alias-label-secondary)}
.as-updateTitle{font-size:12px;font-weight:500}
.as-updateVersion{font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-tertiary)}
.as-updateMsg{min-height:1.45em;line-height:1.45;overflow-wrap:anywhere}
.as-update[data-tone="error"] .as-updateMsg{color:var(--dsw-alias-state-error-primary)}
.as-update[data-tone="success"] .as-updateMsg{color:var(--dsw-alias-state-success-primary)}
.as-update[data-tone="info"] .as-updateMsg{color:var(--dsw-alias-state-business-primary)}
.as-update[data-tone="warn"] .as-updateMsg{color:var(--dsw-alias-state-warn-primary)}
.as-updateHint{color:var(--dsw-alias-label-tertiary);line-height:1.45;overflow-wrap:anywhere}
.as-updateActions{display:flex;align-items:center;justify-content:flex-end;gap:6px;flex-wrap:wrap}
.as-updateSwitch{appearance:none;display:inline-flex;align-items:center;gap:6px;padding:4px 6px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer}
.as-updateSwitch:hover{background:var(--dsw-alias-interactive-bg-hover)}
.as-updateSwitch:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}
.as-updateSwitch i{position:relative;flex:none;display:inline-block;width:26px;height:16px;border-radius:999px;background:var(--dsw-alias-border-l3);transition:background .15s ease}
.as-updateSwitch i::after{content:"";position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:50%;background:var(--dsw-alias-label-primary-inverted);box-shadow:0 1px 2px rgb(0 0 0 / .22);transition:transform .15s ease}
.as-updateSwitch[aria-checked="true"] i{background:var(--dsw-alias-state-business-primary)}
.as-updateSwitch[aria-checked="true"] i::after{transform:translateX(10px)}
@media (prefers-reduced-motion:reduce){.as-updateSwitch i,.as-updateSwitch i::after{transition:none}}
.as-group{display:flex;flex-direction:column;gap:2px}
.as-grouphead{display:flex;align-items:center;gap:8px;margin:0;padding:4px 2px;font-size:12px;font-weight:500;color:var(--dsw-alias-label-secondary)}
.as-grouphead em{font-style:normal;font-weight:400;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.as-row{display:flex;align-items:center;width:100%;box-sizing:border-box;border-radius:var(--dsw-radius-md);background:transparent}
.as-rowOpen{display:grid;grid-template-columns:14px minmax(0,1fr) auto;align-items:center;gap:10px;flex:1;min-width:0;box-sizing:border-box;padding:9px 4px 9px 10px;border:0;border-radius:inherit;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
@media (hover:hover){.as-row:hover{background:var(--dsw-alias-interactive-bg-hover)}}
.as-rowOpen:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-2px}
.as-rowAction{appearance:none;flex:none;display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;margin:0 6px 0 0;padding:0;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer}
@media (hover:hover){.as-rowAction:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}}
.as-rowAction:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:0}
.as-rowAction[disabled]{opacity:.45;cursor:progress}
.as-dot{width:8px;height:8px;border-radius:50%;justify-self:center;background:var(--dsw-alias-border-l3)}
.as-dot[data-state="running"]{background:var(--dsw-alias-state-success-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-success-primary) 22%,transparent);animation:as-pulse 1.6s ease-in-out infinite}
.as-dot[data-state="waiting"]{background:var(--dsw-alias-state-warn-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-warn-primary) 22%,transparent)}
.as-dot[data-state="unread"]{background:var(--dsw-alias-state-business-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-business-primary) 20%,transparent)}
.as-dot[data-state="failed"]{background:var(--dsw-alias-state-error-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-error-primary) 20%,transparent)}
@keyframes as-pulse{0%,100%{opacity:1}50%{opacity:.45}}
@media (prefers-reduced-motion:reduce){.as-dot[data-state="running"]{animation:none}}
.as-main{min-width:0;display:flex;flex-direction:column;gap:2px}
.as-rowtitle{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13.5px}
.as-rowmeta{display:flex;align-items:center;gap:6px;font-size:11.5px;color:var(--dsw-alias-label-tertiary);min-width:0}
.as-rowmeta span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.as-rowmeta i{font-style:normal;opacity:.45}
.as-tail{display:flex;align-items:center;gap:8px;flex:none}
.as-badge{font-size:11px;padding:1px 7px;border-radius:999px;white-space:nowrap;border:.5px solid transparent}
.as-badge[data-tone="running"]{color:var(--dsw-alias-state-success-primary);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 12%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 32%,transparent)}
.as-badge[data-tone="waiting"]{color:var(--dsw-alias-state-warn-primary);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 14%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 34%,transparent)}
.as-badge[data-tone="unread"]{color:var(--dsw-alias-state-business-primary);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 12%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary) 30%,transparent)}
.as-badge[data-tone="failed"]{color:var(--dsw-alias-state-error-primary);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 34%,transparent)}
.as-failMsg{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11.5px;color:var(--dsw-alias-state-error-primary);opacity:.85;max-width:100%}
.as-badge[data-tone="muted"]{color:var(--dsw-alias-label-tertiary);background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l3)}
.as-time{font-size:11.5px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;white-space:nowrap;min-width:56px;text-align:right}
.as-empty{padding:34px 8px;text-align:center;font-size:13px;color:var(--dsw-alias-label-tertiary)}
.as-searchbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.as-searchbox{position:relative;display:flex;align-items:center;flex:1;min-width:220px;box-sizing:border-box;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-2);padding:0 8px}
.as-searchbox:focus-within{border-color:var(--dsw-alias-state-business-primary);box-shadow:0 0 0 1px var(--dsw-alias-state-business-primary)}
.as-searchbox input{flex:1;min-width:0;box-sizing:border-box;font:inherit;font-size:13px;padding:7px 4px;border:0;background:transparent;color:var(--dsw-alias-label-primary);outline:none}
.as-searchbox input::placeholder{color:var(--dsw-alias-label-tertiary)}
.as-searchIcon{flex:none;display:inline-flex;color:var(--dsw-alias-label-tertiary)}
.as-searchClear{appearance:none;border:0;background:transparent;cursor:pointer;padding:2px 4px;border-radius:var(--dsw-radius-sm);color:var(--dsw-alias-label-tertiary);font-size:14px;line-height:1}
.as-searchClear:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.as-searchToggle{appearance:none;display:inline-flex;align-items:center;gap:6px;font:inherit;font-size:12px;padding:6px 11px;border-radius:var(--dsw-radius-md);border:.5px solid var(--dsw-alias-border-l3);background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;white-space:nowrap}
.as-searchToggle:hover{background:var(--dsw-alias-interactive-bg-hover)}
.as-searchToggle[aria-pressed="true"]{border-color:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-label-primary);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 12%,transparent)}
.as-searchToggle:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}
.as-searchState{font-size:12px;color:var(--dsw-alias-label-tertiary);padding:2px 2px 0}
.as-searchState[data-tone="error"]{color:var(--dsw-alias-state-error-primary)}
.as-snippet{display:block;margin-top:4px;padding:6px 8px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-2);border-left:2px solid var(--dsw-alias-state-business-primary);font-size:11.5px;line-height:1.45;color:var(--dsw-alias-label-secondary);white-space:pre-wrap;word-break:break-word;max-height:3.6em;overflow:hidden}
.as-snippet mark{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 38%,transparent);color:var(--dsw-alias-label-primary);border-radius:2px;padding:0 1px}

/* ---- 侧栏搜索入口 ---- */
.as-foot{position:relative;display:flex;align-items:center;width:100%;min-width:0}
.as-footButton{display:flex;align-items:center;gap:var(--dsh-sidebar-label-gap,6px);box-sizing:border-box;width:100%;min-width:0;min-height:36px;padding:7px 9px;border:0;border-radius:var(--dsw-radius-md);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;text-align:left;cursor:pointer;line-height:22px}
.as-footButton:hover{background:var(--dsw-alias-interactive-bg-hover)}
.as-footButton:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-2px}
.as-footButton[aria-expanded="true"]{background:var(--dsw-alias-interactive-bg-hover)}
.as-footGlyph{flex:none;display:inline-flex;justify-content:center;align-items:center;color:var(--dsw-alias-label-secondary)}
.as-footLabel{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;color:var(--dsw-alias-label-secondary)}
.as-footRail{justify-content:center;width:36px;height:36px;padding:0}

/* 弹出层挂在 body 上（侧栏有 overflow:hidden，就地定位会被裁掉） */
.as-pop{position:fixed;z-index:1200;box-sizing:border-box;display:flex;flex-direction:column;max-height:min(60vh,520px);width:min(430px,calc(100vw - 24px));border-radius:var(--dsw-radius-lg);border:.5px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-base);box-shadow:0 10px 34px rgb(0 0 0 / .22);overflow:hidden}
.as-popHead{display:flex;flex-direction:column;gap:8px;padding:10px;border-bottom:.5px solid var(--dsw-alias-border-l3)}
.as-popBox{display:flex;align-items:center;gap:6px;box-sizing:border-box;padding:0 8px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-2)}
.as-popBox:focus-within{border-color:var(--dsw-alias-state-business-primary);box-shadow:0 0 0 1px var(--dsw-alias-state-business-primary)}
.as-popBox input{flex:1;min-width:0;font:inherit;font-size:13px;padding:7px 3px;border:0;background:transparent;color:var(--dsw-alias-label-primary);outline:none}
.as-popBox input::placeholder{color:var(--dsw-alias-label-tertiary)}
.as-popModes{display:flex;align-items:center;gap:6px}
.as-popMode{appearance:none;font:inherit;font-size:11.5px;padding:3px 9px;border-radius:999px;border:.5px solid var(--dsw-alias-border-l3);background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}
.as-popMode[aria-pressed="true"]{border-color:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-label-primary);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 12%,transparent)}
.as-popState{margin-left:auto;font-size:11px;color:var(--dsw-alias-label-tertiary)}
.as-popState[data-tone="error"]{color:var(--dsw-alias-state-error-primary)}
.as-popBody{flex:1;min-height:0;overflow-y:auto;padding:4px}
.as-popBody .as-snippet{max-height:3em}
.as-popEmpty{padding:22px 10px;text-align:center;font-size:12px;color:var(--dsw-alias-label-tertiary)}
.as-popItem{display:flex;align-items:center;gap:8px;box-sizing:border-box;width:100%;padding:7px 9px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
.as-popItem:hover,.as-popItem[data-active="true"]{background:var(--dsw-alias-interactive-bg-hover)}
.as-popItem:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-2px}
.as-popItemMain{display:flex;flex-direction:column;gap:1px;min-width:0;flex:1}
.as-popItemTitle{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px}
.as-popItemMeta{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;color:var(--dsw-alias-label-tertiary)}
.as-popFoot{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 10px;border-top:.5px solid var(--dsw-alias-border-l3);font-size:11px;color:var(--dsw-alias-label-tertiary)}
.as-popFoot button{appearance:none;border:0;background:transparent;color:var(--dsw-alias-link);font:inherit;font-size:11px;cursor:pointer;padding:2px 4px;border-radius:var(--dsw-radius-sm)}
.as-popFoot button:hover{background:var(--dsw-alias-interactive-bg-hover)}
.as-glyph{position:relative;display:inline-flex;align-items:center;justify-content:center}
.as-glyphBadge{position:absolute;top:-4px;right:-6px;min-width:14px;height:14px;padding:0 3px;box-sizing:border-box;border-radius:999px;background:var(--dsw-alias-state-business-primary);color:var(--dsw-static-neutral-00);font-size:9.5px;font-weight:600;line-height:14px;text-align:center;font-variant-numeric:tabular-nums}
.as-glyphBadge[data-tone="waiting"]{background:var(--dsw-alias-state-warn-primary)}
.as-glyphBadge[data-tone="running"]{background:var(--dsw-alias-state-success-primary)}

/* 工作区行角标：ui-workspace 的工作区行没有可用于挂载内容的 slot，
   所以角标由一个伪元素画出来，内容取自本插件写在行上的 data-as-count。
   伪元素不进 tab 序、不可点、不参与无障碍树，纯粹是视觉补充。 */
[data-row-key^="workspace:"][data-as-count]::after{content:attr(data-as-count);display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;min-width:16px;height:16px;padding:0 4px;margin-left:6px;border-radius:999px;font-size:10px;font-weight:600;line-height:16px;font-variant-numeric:tabular-nums;letter-spacing:0;flex:none;color:var(--dsw-alias-label-primary-inverted);background:var(--dsw-alias-state-success-primary)}
[data-row-key^="workspace:"][data-as-count][data-as-tone="waiting"]::after{background:var(--dsw-alias-state-warn-primary)}
[data-row-key^="workspace:"][data-as-count][data-as-tone="running"]::after{animation:as-count-breathe 2.4s ease-in-out infinite}
@keyframes as-count-breathe{0%,100%{opacity:1}50%{opacity:.72}}
@media (prefers-reduced-motion:reduce){[data-row-key^="workspace:"][data-as-count][data-as-tone="running"]::after{animation:none}}
/* 收成 56px 竖条时行内已没有标题文字，角标只会挤在一起，所以隐藏。 */
[data-sidebar-collapsed] [data-row-key^="workspace:"][data-as-count]::after{display:none}

/* ==========================================================================
   会话面板视觉改版：浅蓝雾面画布、白色浮层卡片、深色胶囊切换与图标统计卡。
   业务结构不变；以下覆盖只作用于主面板（.as-root）与搜索弹层（.as-pop），
   不触碰宿主控件的样式，也不依赖任何额外前端包。
   ========================================================================== */
.as-root,.as-pop,.as-pluginUpdate{
  --as-blue:var(--dsw-alias-state-business-primary);
  --as-green:var(--dsw-alias-state-success-primary);
  --as-orange:var(--dsw-alias-state-warn-primary);
  --as-red:var(--dsw-alias-state-error-primary);
  --as-ink:var(--dsw-alias-label-primary);
  --as-muted:var(--dsw-alias-label-secondary);
  --as-faint:var(--dsw-alias-label-tertiary);
  --as-surface:var(--dsw-alias-bg-base);
  --as-card:color-mix(in srgb,var(--as-surface) 92%,transparent);
  --as-card-soft:color-mix(in srgb,var(--as-surface) 76%,transparent);
  --as-line:color-mix(in srgb,var(--as-ink) 8%,transparent);
  --as-line-strong:color-mix(in srgb,var(--as-ink) 15%,transparent);
  --as-shadow:0 18px 48px color-mix(in srgb,var(--as-blue) 13%,transparent);
  --as-shadow-soft:0 8px 24px color-mix(in srgb,var(--as-ink) 6%,transparent);
  --as-shadow-card:0 14px 34px color-mix(in srgb,var(--as-blue) 12%,transparent);
  --as-r-xl:28px;
  --as-r-lg:22px;
  --as-r-md:16px;
  --as-r-sm:12px;
  --as-dur:.16s;
  --as-ease:cubic-bezier(.32,.72,0,1);
}
.as-root{
  box-sizing:border-box;height:100%;overflow:auto;padding:18px;color:var(--as-ink);
  font-size:14px;line-height:1.5;
  background:
    radial-gradient(60% 46% at 10% 0%,color-mix(in srgb,var(--as-blue) 20%,transparent) 0%,transparent 74%),
    radial-gradient(48% 40% at 94% 2%,color-mix(in srgb,var(--as-orange) 11%,transparent) 0%,transparent 72%),
    linear-gradient(160deg,color-mix(in srgb,var(--as-blue) 11%,var(--as-surface)) 0%,var(--as-surface) 50%,color-mix(in srgb,var(--as-blue) 7%,var(--as-surface)) 100%);
}
.as-canvas{
  box-sizing:border-box;max-width:1280px;min-height:calc(100% - 2px);margin:0 auto;
  padding:22px 24px 26px;border-radius:var(--as-r-xl);
  border:1px solid color-mix(in srgb,var(--as-ink) 5%,transparent);
  background:linear-gradient(155deg,color-mix(in srgb,var(--as-surface) 62%,transparent),color-mix(in srgb,var(--as-surface) 36%,transparent));
  box-shadow:var(--as-shadow);display:flex;flex-direction:column;gap:18px;
}
.as-root button:focus-visible,.as-root [role="switch"]:focus-visible{
  outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--as-blue));outline-offset:2px;
}
@media (prefers-reduced-motion:reduce){
  .as-root *,.as-root *::before,.as-root *::after{
    animation:none!important;transition:none!important;scroll-behavior:auto!important;
  }
}

/* —— 顶栏与主标题 —— */
.as-root .as-topbar{display:flex;align-items:center;justify-content:space-between;gap:12px 18px;flex-wrap:wrap}
.as-brand{display:inline-flex;align-items:center;gap:11px;min-width:0}
.as-brandMark{
  flex:none;display:inline-flex;align-items:center;justify-content:center;width:38px;height:38px;border-radius:13px;
  background:linear-gradient(145deg,var(--as-blue),color-mix(in srgb,var(--as-blue) 62%,var(--as-ink)));
  color:var(--dsw-alias-label-primary-inverted);box-shadow:0 6px 16px color-mix(in srgb,var(--as-blue) 30%,transparent);
}
.as-brandName{font-size:20px;font-weight:600;letter-spacing:-.02em;line-height:1;white-space:nowrap}
.as-brandName b{font-weight:800;color:var(--as-blue)}
.as-topActions{display:flex;align-items:center;justify-content:flex-end;gap:10px;flex-wrap:wrap;margin-left:auto}
.as-live{
  display:inline-flex;align-items:center;gap:7px;padding:8px 12px;border-radius:999px;
  background:var(--as-card-soft);border:1px solid var(--as-line);color:var(--as-muted);font-size:12px;white-space:nowrap;
}
.as-liveDot{
  width:7px;height:7px;border-radius:50%;background:var(--as-green);flex:none;
  box-shadow:0 0 0 3px color-mix(in srgb,var(--as-green) 17%,transparent);animation:as-breathe 2.6s ease-in-out infinite;
}
@keyframes as-breathe{0%,100%{opacity:1}50%{opacity:.5}}
.as-root .as-modes{
  display:flex;gap:3px;padding:4px;border-radius:999px;background:var(--as-card-soft);
  border:1px solid var(--as-line);box-shadow:inset 0 1px 0 color-mix(in srgb,var(--as-surface) 65%,transparent);
}
.as-root .as-mode{
  appearance:none;border:0;background:transparent;color:var(--as-muted);font:inherit;font-size:12.5px;font-weight:600;
  line-height:1.4;padding:7px 15px;border-radius:999px;cursor:pointer;white-space:nowrap;
  transition:background var(--as-dur) var(--as-ease),color var(--as-dur) var(--as-ease),box-shadow var(--as-dur) var(--as-ease);
}
@media (hover:hover){.as-root .as-mode:hover{background:color-mix(in srgb,var(--as-ink) 7%,transparent);color:var(--as-ink)}}
.as-root .as-mode[aria-pressed="true"]{
  background:color-mix(in srgb,var(--as-ink) 88%,var(--as-blue));color:var(--dsw-alias-label-primary-inverted);
  box-shadow:0 5px 14px color-mix(in srgb,var(--as-ink) 22%,transparent);
}
.as-root .as-hero{display:flex;align-items:flex-end;justify-content:space-between;gap:16px 26px;flex-wrap:wrap;padding:5px 4px 2px}
.as-heroMain{min-width:0}
.as-eyebrow{margin:0 0 8px;color:var(--as-blue);font-size:10.5px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;line-height:1.3}
.as-root .as-title{margin:0;font-size:38px;line-height:1.12;font-weight:700;letter-spacing:-.035em;color:var(--as-ink)}
.as-root .as-sub{margin:8px 0 0;font-size:13px;color:var(--as-muted);max-width:62ch}
.as-heroSide{display:flex;flex-direction:column;align-items:flex-end;gap:3px;text-align:right;flex:none}
.as-heroDate{font-size:13.5px;font-weight:600;color:var(--as-ink);white-space:nowrap}
.as-heroHint{font-size:11.5px;color:var(--as-muted);white-space:nowrap}

/* —— 状态统计卡（点击即筛选） —— */
.as-root .as-sums{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:12px}
.as-root .as-sum{
  position:relative;appearance:none;display:flex;align-items:center;gap:11px;min-width:0;padding:16px 15px;border-radius:var(--as-r-lg);
  background:linear-gradient(155deg,color-mix(in srgb,var(--as-surface) 96%,transparent),color-mix(in srgb,var(--as-surface) 83%,transparent));
  border:1px solid var(--as-line);color:inherit;font:inherit;line-height:1.2;text-align:left;cursor:pointer;
  box-shadow:var(--as-shadow-soft);
  transition:transform var(--as-dur) var(--as-ease),box-shadow var(--as-dur) var(--as-ease),border-color var(--as-dur) var(--as-ease),background var(--as-dur) var(--as-ease);
}
.as-root .as-sum[data-tone="running"]{--as-tone:var(--as-green)}
.as-root .as-sum[data-tone="waiting"]{--as-tone:var(--as-orange)}
.as-root .as-sum[data-tone="failed"]{--as-tone:var(--as-red)}
.as-root .as-sum[data-tone="unread"]{--as-tone:var(--as-blue)}
.as-root .as-sum[data-tone="idle"]{--as-tone:var(--as-muted)}
@media (hover:hover){
  .as-root .as-sum:hover{
    transform:translateY(-2px);box-shadow:var(--as-shadow-card);
    border-color:color-mix(in srgb,var(--as-tone,var(--as-blue)) 24%,var(--as-line));
  }
  .as-root .as-sum:hover .as-sumGo{
    color:var(--as-tone,var(--as-blue));background:color-mix(in srgb,var(--as-tone,var(--as-blue)) 13%,transparent);
  }
}
.as-root .as-sumIcon{
  flex:none;display:inline-flex;align-items:center;justify-content:center;width:40px;height:40px;border-radius:13px;
  color:var(--as-tone,var(--as-muted));background:color-mix(in srgb,var(--as-tone,var(--as-muted)) 12%,transparent);
}
.as-root .as-sum .as-sumText{display:flex;flex-direction:column;gap:3px;min-width:0;color:inherit;font-size:inherit}
.as-root .as-sum .as-sumLabel{
  display:block;font-size:12px;font-weight:600;color:var(--as-muted);line-height:1.3;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
}
.as-root .as-sum .as-sumValue{
  display:block;font-size:28px;line-height:1.05;font-weight:700;letter-spacing:-.03em;
  font-variant-numeric:tabular-nums;color:var(--as-ink);
}
.as-root .as-sum .as-sumGo{
  flex:none;margin-left:auto;align-self:flex-start;display:inline-flex;align-items:center;justify-content:center;
  width:26px;height:26px;border-radius:50%;color:var(--as-faint);background:color-mix(in srgb,var(--as-ink) 4%,transparent);
  transition:color var(--as-dur) var(--as-ease),background var(--as-dur) var(--as-ease);
}
.as-root .as-sum[aria-pressed="true"]{
  background:color-mix(in srgb,var(--as-tone,var(--as-blue)) 10%,var(--as-surface));
  border-color:color-mix(in srgb,var(--as-tone,var(--as-blue)) 46%,transparent);
  box-shadow:0 12px 28px color-mix(in srgb,var(--as-tone,var(--as-blue)) 17%,transparent),inset 0 0 0 1px color-mix(in srgb,var(--as-tone,var(--as-blue)) 24%,transparent);
}
.as-root .as-sum[aria-pressed="true"] .as-sumGo{
  color:var(--as-tone,var(--as-blue));background:color-mix(in srgb,var(--as-tone,var(--as-blue)) 16%,transparent);
}

/* —— 工具栏：时间窗 + 搜索 —— */
.as-root .as-tools{display:flex;align-items:center;gap:10px 14px;flex-wrap:wrap}
.as-root .as-tools .as-daybar{flex:0 1 auto}
.as-root .as-daybar{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:12px;color:var(--as-faint)}
.as-root .as-chip{
  appearance:none;border:1px solid var(--as-line);background:var(--as-card-soft);color:var(--as-muted);font:inherit;
  font-size:12px;font-weight:600;padding:7px 13px;border-radius:999px;cursor:pointer;white-space:nowrap;
  transition:background var(--as-dur) var(--as-ease),color var(--as-dur) var(--as-ease),border-color var(--as-dur) var(--as-ease),box-shadow var(--as-dur) var(--as-ease);
}
@media (hover:hover){.as-root .as-chip:hover{background:var(--as-card);color:var(--as-ink);border-color:var(--as-line-strong)}}
.as-root .as-chip[aria-pressed="true"]{
  border-color:transparent;background:color-mix(in srgb,var(--as-ink) 86%,var(--as-blue));
  color:var(--dsw-alias-label-primary-inverted);box-shadow:0 4px 12px color-mix(in srgb,var(--as-ink) 18%,transparent);
}
.as-root .as-days{display:inline-flex;align-items:center;gap:6px;margin-left:4px;font-size:12px;color:var(--as-faint);white-space:nowrap}
.as-root .as-days input{
  width:54px;height:34px;box-sizing:border-box;border:1px solid var(--as-line);border-radius:999px;
  background:var(--as-card-soft);color:var(--as-ink);font:inherit;font-size:12px;text-align:center;padding:0 6px;
}
.as-root .as-days input:focus-visible{border-color:var(--as-blue);outline:none;box-shadow:0 0 0 3px color-mix(in srgb,var(--as-blue) 16%,transparent)}
.as-root .as-tools .as-searchbar{flex:1 1 330px;display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap}
.as-root .as-searchbox{
  position:relative;display:flex;align-items:center;flex:1;min-width:210px;max-width:480px;height:40px;box-sizing:border-box;
  gap:8px;border:1px solid var(--as-line);border-radius:999px;background:var(--as-card);padding:0 14px;
  box-shadow:inset 0 1px 0 color-mix(in srgb,var(--as-surface) 60%,transparent);
  transition:border-color var(--as-dur) var(--as-ease),box-shadow var(--as-dur) var(--as-ease),background var(--as-dur) var(--as-ease);
}
.as-root .as-searchbox:focus-within{
  border-color:color-mix(in srgb,var(--as-blue) 70%,transparent);
  box-shadow:0 0 0 3px color-mix(in srgb,var(--as-blue) 15%,transparent);background:var(--as-surface);
}
.as-root .as-searchbox input{flex:1;min-width:0;box-sizing:border-box;border:0;background:transparent;outline:none;padding:0;font:inherit;font-size:13px;color:var(--as-ink)}
.as-root .as-searchbox input::placeholder{color:var(--as-faint)}
.as-root .as-searchIcon{flex:none;display:inline-flex;color:var(--as-faint)}
.as-root .as-searchClear{
  appearance:none;border:0;background:transparent;cursor:pointer;padding:2px 4px;border-radius:999px;
  color:var(--as-faint);font-size:14px;line-height:1;
}
.as-root .as-searchClear:hover{background:color-mix(in srgb,var(--as-ink) 7%,transparent);color:var(--as-ink)}
.as-root .as-searchToggle{
  appearance:none;display:inline-flex;align-items:center;gap:6px;height:40px;box-sizing:border-box;font:inherit;
  font-size:12px;font-weight:600;padding:0 14px;border-radius:999px;border:1px solid var(--as-line);
  background:var(--as-card-soft);color:var(--as-muted);cursor:pointer;white-space:nowrap;
  transition:background var(--as-dur) var(--as-ease),color var(--as-dur) var(--as-ease),border-color var(--as-dur) var(--as-ease);
}
@media (hover:hover){.as-root .as-searchToggle:hover{background:var(--as-card);color:var(--as-ink)}}
.as-root .as-searchToggle[aria-pressed="true"]{
  border-color:color-mix(in srgb,var(--as-blue) 38%,transparent);color:var(--as-blue);
  background:color-mix(in srgb,var(--as-blue) 11%,var(--as-surface));
}
.as-root .as-searchState{font-size:12px;color:var(--as-muted);padding:0 4px}
.as-root .as-searchState[data-tone="error"]{color:var(--as-red)}

/* —— 筛选提示、通知和更新卡片 —— */
.as-root .as-filterbar{
  display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 14px;border-radius:14px;
  border:1px solid color-mix(in srgb,var(--as-blue) 22%,transparent);background:color-mix(in srgb,var(--as-blue) 8%,var(--as-surface));
  font-size:12px;color:var(--as-muted);
}
.as-root .as-filterClear,.as-root .as-linkButton{
  appearance:none;border:0;background:transparent;color:var(--as-blue);font:inherit;font-size:12px;font-weight:600;
  line-height:1.4;padding:3px 7px;border-radius:999px;cursor:pointer;white-space:nowrap;
}
.as-root .as-filterClear:hover,.as-root .as-linkButton:hover{background:color-mix(in srgb,var(--as-blue) 10%,transparent)}
.as-root .as-linkButton{margin-top:8px}
.as-root .as-notice{
  display:flex;align-items:flex-start;justify-content:space-between;gap:10px;padding:10px 14px;border-radius:14px;
  border:1px solid var(--as-line);background:var(--as-card);font-size:12px;line-height:1.5;color:var(--as-muted);
}
.as-root .as-notice[data-tone="success"]{
  color:var(--as-green);border-color:color-mix(in srgb,var(--as-green) 32%,transparent);
  background:color-mix(in srgb,var(--as-green) 8%,var(--as-surface));
}
.as-root .as-notice[data-tone="error"]{
  color:var(--as-red);border-color:color-mix(in srgb,var(--as-red) 34%,transparent);
  background:color-mix(in srgb,var(--as-red) 8%,var(--as-surface));
}
.as-root .as-noticeDismiss{
  appearance:none;flex:none;border:0;background:transparent;color:inherit;font:inherit;font-size:15px;line-height:1;
  padding:0 3px;cursor:pointer;border-radius:999px;opacity:.7;
}
.as-root .as-noticeDismiss:hover{opacity:1;background:color-mix(in srgb,currentColor 10%,transparent)}

/* —— 面板网格：左侧会话列表，右侧工作区分布与在线更新 —— */
.as-grid{display:grid;grid-template-columns:minmax(0,1fr) 292px;gap:16px;align-items:start}
.as-board{
  min-width:0;padding:20px 20px 12px;border-radius:var(--as-r-xl);border:1px solid var(--as-line);
  background:var(--as-card);box-shadow:var(--as-shadow-soft);
}
.as-boardHead{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:2px 2px 14px}
.as-cardEyebrow{margin:0 0 5px;color:var(--as-blue);font-size:10px;font-weight:700;letter-spacing:.13em;text-transform:uppercase;line-height:1.3}
.as-cardTitle{margin:0;font-size:20px;line-height:1.25;font-weight:700;letter-spacing:-.02em;color:var(--as-ink)}
.as-cardHint{margin:5px 0 0;font-size:12px;color:var(--as-muted)}
.as-countPill{
  display:inline-flex;align-items:center;gap:6px;padding:7px 12px;border-radius:999px;white-space:nowrap;
  background:color-mix(in srgb,var(--as-blue) 9%,var(--as-surface));
  border:1px solid color-mix(in srgb,var(--as-blue) 18%,transparent);color:var(--as-blue);font-size:12px;font-weight:600;
}
.as-boardBody{display:flex;flex-direction:column;min-width:0}

.as-root .as-group{display:flex;flex-direction:column;gap:2px;padding:12px 0 8px}
.as-root .as-group:first-child{padding-top:2px}
.as-root .as-group + .as-group{border-top:1px solid var(--as-line)}
.as-root .as-group[data-tone="running"]{--as-tone:var(--as-green)}
.as-root .as-group[data-tone="waiting"]{--as-tone:var(--as-orange)}
.as-root .as-group[data-tone="failed"]{--as-tone:var(--as-red)}
.as-root .as-group[data-tone="unread"]{--as-tone:var(--as-blue)}
.as-root .as-group[data-tone="idle"]{--as-tone:var(--as-muted)}
.as-root .as-grouphead{
  display:flex;align-items:center;gap:8px;margin:0 0 4px;padding:2px 6px;font-size:12px;font-weight:700;
  color:var(--as-muted);letter-spacing:.01em;
}
.as-groupDot{
  flex:none;width:7px;height:7px;border-radius:50%;background:var(--as-tone,var(--as-muted));
  box-shadow:0 0 0 3px color-mix(in srgb,var(--as-tone,var(--as-muted)) 13%,transparent);
}
.as-root .as-grouphead em{
  font-style:normal;font-weight:600;font-size:10.5px;line-height:1.6;padding:1px 8px;border-radius:999px;
  color:var(--as-muted);background:color-mix(in srgb,var(--as-surface) 55%,transparent);border:1px solid var(--as-line);
  font-variant-numeric:tabular-nums;
}
.as-root .as-row{
  position:relative;display:flex;align-items:center;width:100%;box-sizing:border-box;border-radius:var(--as-r-md);
  background:transparent;border:1px solid transparent;
  transition:background var(--as-dur) var(--as-ease),border-color var(--as-dur) var(--as-ease),box-shadow var(--as-dur) var(--as-ease);
}
@media (hover:hover){
  .as-root .as-row:hover{
    background:color-mix(in srgb,var(--as-blue) 6%,var(--as-surface));
    border-color:color-mix(in srgb,var(--as-blue) 12%,transparent);
    box-shadow:0 6px 18px color-mix(in srgb,var(--as-blue) 8%,transparent);
  }
}
.as-root .as-rowOpen{
  display:grid;grid-template-columns:32px minmax(0,1fr) auto;align-items:center;gap:11px;flex:1;min-width:0;
  box-sizing:border-box;padding:10px 6px 10px 10px;border:0;border-radius:inherit;background:transparent;
  color:inherit;font:inherit;text-align:left;cursor:pointer;
}
.as-stateIcon{
  flex:none;display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;border-radius:11px;
  color:var(--as-tone,var(--as-muted));background:color-mix(in srgb,var(--as-tone,var(--as-muted)) 11%,transparent);
}
.as-stateIcon[data-state="running"]{--as-tone:var(--as-green);animation:as-ring 2.6s ease-out infinite}
.as-stateIcon[data-state="waiting"]{--as-tone:var(--as-orange)}
.as-stateIcon[data-state="failed"]{--as-tone:var(--as-red)}
.as-stateIcon[data-state="unread"]{--as-tone:var(--as-blue)}
.as-stateIcon[data-state="idle"]{--as-tone:var(--as-muted)}
@keyframes as-ring{
  0%{box-shadow:0 0 0 0 color-mix(in srgb,var(--as-green) 26%,transparent)}
  70%,100%{box-shadow:0 0 0 7px transparent}
}
.as-root .as-main{min-width:0;display:flex;flex-direction:column;gap:2px}
.as-root .as-rowtitle{
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13.5px;font-weight:600;
  letter-spacing:-.005em;color:var(--as-ink);
}
.as-root .as-rowmeta{display:flex;align-items:center;gap:6px;font-size:11.5px;color:var(--as-muted);min-width:0}
.as-root .as-rowmeta span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.as-root .as-rowmeta i{font-style:normal;opacity:.45}
.as-root .as-tail{display:flex;align-items:center;gap:8px;flex:none}
.as-root .as-badge{
  font-size:10.5px;font-weight:600;line-height:1.55;padding:2px 9px;border-radius:999px;white-space:nowrap;border:1px solid transparent;
}
.as-root .as-badge[data-tone="running"]{
  color:var(--as-green);background:color-mix(in srgb,var(--as-green) 12%,transparent);
  border-color:color-mix(in srgb,var(--as-green) 26%,transparent);
}
.as-root .as-badge[data-tone="waiting"]{
  color:var(--as-orange);background:color-mix(in srgb,var(--as-orange) 13%,transparent);
  border-color:color-mix(in srgb,var(--as-orange) 28%,transparent);
}
.as-root .as-badge[data-tone="unread"]{
  color:var(--as-blue);background:color-mix(in srgb,var(--as-blue) 11%,transparent);
  border-color:color-mix(in srgb,var(--as-blue) 24%,transparent);
}
.as-root .as-badge[data-tone="failed"]{
  color:var(--as-red);background:color-mix(in srgb,var(--as-red) 11%,transparent);
  border-color:color-mix(in srgb,var(--as-red) 26%,transparent);
}
.as-root .as-badge[data-tone="muted"]{
  color:var(--as-muted);background:color-mix(in srgb,var(--as-surface) 55%,transparent);border-color:var(--as-line);
}
.as-root .as-failMsg{
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11.5px;color:var(--as-red);opacity:.9;max-width:100%;
}
.as-root .as-time{
  font-size:11.5px;color:var(--as-muted);font-variant-numeric:tabular-nums;white-space:nowrap;min-width:56px;text-align:right;
}
.as-root .as-rowAction{
  appearance:none;flex:none;display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;
  margin:0 8px 0 0;padding:0;border:0;border-radius:10px;background:transparent;color:var(--as-faint);cursor:pointer;
  transition:background var(--as-dur) var(--as-ease),color var(--as-dur) var(--as-ease);
}
@media (hover:hover){.as-root .as-rowAction:hover{background:color-mix(in srgb,var(--as-ink) 7%,transparent);color:var(--as-ink)}}
.as-root .as-rowAction[disabled]{opacity:.45;cursor:progress}
.as-root .as-empty{
  margin:6px 0 10px;padding:48px 18px;text-align:center;font-size:13px;line-height:1.6;color:var(--as-muted);
  border:1px dashed color-mix(in srgb,var(--as-ink) 15%,transparent);border-radius:18px;
  background:color-mix(in srgb,var(--as-surface) 42%,transparent);
}
.as-root .as-emptyFilter .as-linkButton{margin-top:6px}
.as-root .as-snippet{
  display:block;margin-top:5px;padding:7px 10px;border-radius:10px;border-left:2px solid var(--as-blue);
  background:color-mix(in srgb,var(--as-blue) 6%,var(--as-surface));font-size:11.5px;line-height:1.45;color:var(--as-muted);
  white-space:pre-wrap;word-break:break-word;max-height:3.6em;overflow:hidden;
}
.as-root .as-snippet mark{
  background:color-mix(in srgb,var(--as-orange) 32%,transparent);color:var(--as-ink);border-radius:3px;padding:0 2px;
}

/* —— 右侧栏 —— */
.as-rail{display:flex;flex-direction:column;gap:14px;min-width:0}
.as-sideCard{
  min-width:0;padding:18px;border-radius:var(--as-r-lg);border:1px solid var(--as-line);
  background:var(--as-card);box-shadow:var(--as-shadow-soft);
}
.as-sideHead{display:flex;align-items:baseline;justify-content:space-between;gap:10px;margin-bottom:10px}
.as-sideTitle{margin:0;font-size:16px;font-weight:700;letter-spacing:-.01em;color:var(--as-ink)}
.as-sideScope{font-size:11px;color:var(--as-muted);white-space:nowrap}
.as-wsList{display:flex;flex-direction:column;gap:2px}
.as-wsItem{display:flex;align-items:center;gap:10px;padding:9px 4px;border-radius:12px;min-width:0}
.as-wsAvatar{
  flex:none;display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;border-radius:12px;
  color:var(--as-tone,var(--as-blue));background:color-mix(in srgb,var(--as-tone,var(--as-blue)) 12%,transparent);
  font-size:13px;font-weight:700;line-height:1;
}
.as-wsItem[data-tone="running"]{--as-tone:var(--as-green)}
.as-wsItem[data-tone="waiting"]{--as-tone:var(--as-orange)}
.as-wsItem[data-tone="failed"]{--as-tone:var(--as-red)}
.as-wsItem[data-tone="unread"]{--as-tone:var(--as-blue)}
.as-wsItem[data-tone="idle"]{--as-tone:var(--as-muted)}
.as-wsMain{min-width:0;flex:1;display:flex;flex-direction:column;gap:1px}
.as-wsName{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;font-weight:600;color:var(--as-ink)}
.as-wsMeta{font-size:11.5px;color:var(--as-muted)}
.as-wsBadge{
  flex:none;font-size:10px;font-weight:600;line-height:1.55;padding:2px 8px;border-radius:999px;white-space:nowrap;
  color:var(--as-tone,var(--as-blue));background:color-mix(in srgb,var(--as-tone,var(--as-blue)) 11%,transparent);
}
.as-sideEmpty{padding:20px 6px;text-align:center;font-size:12px;color:var(--as-muted)}
.as-sideMore{margin:8px 2px 0;font-size:11.5px;line-height:1.5;color:var(--as-muted)}
.as-sideFoot{margin:10px 2px 0;font-size:11.5px;line-height:1.5;color:var(--as-muted)}

/* —— 在线更新：作为右栏卡片，按钮由原先的横排改为可换行的纵向卷尾 —— */
.as-root .as-update{
  display:flex;flex-direction:column;align-items:stretch;gap:10px;padding:18px;border-radius:var(--as-r-lg);
  border:1px solid var(--as-line);background:var(--as-card);box-shadow:var(--as-shadow-soft);
  font-size:12px;color:var(--as-muted);
}
.as-root .as-updateMain{display:flex;flex-direction:column;gap:5px;min-width:0;flex:1}
.as-root .as-updateHead{display:flex;align-items:baseline;justify-content:space-between;gap:8px;flex-wrap:wrap;color:var(--as-muted)}
.as-root .as-updateTitle{font-size:16px;font-weight:700;letter-spacing:-.01em;color:var(--as-ink)}
.as-root .as-updateVersion{font-size:11.5px;font-variant-numeric:tabular-nums;color:var(--as-muted)}
.as-root .as-updateMsg{min-height:1.45em;line-height:1.5;overflow-wrap:anywhere}
.as-root .as-update[data-tone="error"] .as-updateMsg{color:var(--as-red)}
.as-root .as-update[data-tone="success"] .as-updateMsg{color:var(--as-green)}
.as-root .as-update[data-tone="info"] .as-updateMsg{color:var(--as-blue)}
.as-root .as-update[data-tone="warn"] .as-updateMsg{color:var(--as-orange)}
.as-root .as-updateHint{color:var(--as-faint);line-height:1.5;overflow-wrap:anywhere}
.as-root .as-updateActions{display:flex;align-items:center;justify-content:flex-start;gap:7px;flex-wrap:wrap}
.as-root .as-button{
  appearance:none;border:1px solid var(--as-line);background:var(--as-card-soft);color:var(--as-ink);
  font:inherit;font-size:12px;font-weight:600;line-height:1.45;padding:7px 13px;border-radius:999px;cursor:pointer;
  transition:background var(--as-dur) var(--as-ease),border-color var(--as-dur) var(--as-ease),color var(--as-dur) var(--as-ease);
}
@media (hover:hover){.as-root .as-button:hover{background:var(--as-card);border-color:var(--as-line-strong)}}
.as-root .as-button[disabled]{opacity:.5;cursor:default}
.as-root .as-button[data-variant="danger"]{
  border-color:color-mix(in srgb,var(--as-red) 46%,transparent);color:var(--as-red);
  background:color-mix(in srgb,var(--as-red) 8%,var(--as-surface));
}
.as-root .as-button[data-variant="danger"]:not([disabled]):hover{background:color-mix(in srgb,var(--as-red) 15%,var(--as-surface))}
.as-root .as-button[data-variant="primary"]{
  border-color:transparent;color:var(--dsw-alias-label-primary-inverted);
  background:linear-gradient(145deg,var(--as-blue),color-mix(in srgb,var(--as-blue) 76%,var(--as-ink)));
  box-shadow:0 6px 16px color-mix(in srgb,var(--as-blue) 24%,transparent);
}
.as-root .as-button[data-variant="primary"]:not([disabled]):hover{
  filter:brightness(1.06);background:linear-gradient(145deg,var(--as-blue),color-mix(in srgb,var(--as-blue) 76%,var(--as-ink)));
}
.as-root .as-updateSwitch{
  appearance:none;display:inline-flex;align-items:center;gap:6px;padding:5px 6px;border:0;border-radius:999px;
  background:transparent;color:var(--as-muted);font:inherit;font-size:12px;font-weight:600;cursor:pointer;
}
.as-root .as-updateSwitch:hover{background:color-mix(in srgb,var(--as-ink) 7%,transparent);color:var(--as-ink)}
.as-root .as-updateSwitch i{
  position:relative;flex:none;display:inline-block;width:26px;height:16px;border-radius:999px;
  background:var(--as-line-strong);transition:background var(--as-dur) var(--as-ease);
}
.as-root .as-updateSwitch i::after{
  content:"";position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:50%;
  background:var(--dsw-alias-label-primary-inverted);box-shadow:0 1px 2px rgb(0 0 0 / .2);
  transition:transform var(--as-dur) var(--as-ease);
}
.as-root .as-updateSwitch[aria-checked="true"] i{background:var(--as-blue)}
.as-root .as-updateSwitch[aria-checked="true"] i::after{transform:translateX(10px)}

/* —— 弹窗 —— */
.as-root .as-dialogBackdrop{position:fixed;inset:0;z-index:1300;display:flex;align-items:center;justify-content:center;padding:20px;background:rgb(8 20 40 / .46)}
.as-root .as-dialog{
  box-sizing:border-box;width:min(460px,100%);max-height:min(80vh,560px);overflow:auto;padding:22px 22px 18px;
  border-radius:24px;border:1px solid var(--as-line);background:var(--as-surface);color:var(--as-ink);
  box-shadow:0 22px 60px rgb(8 20 40 / .28);
}
.as-root .as-dialog h3{margin:0 0 8px;font-size:17px;font-weight:700;letter-spacing:-.01em}
.as-root .as-dialog p{margin:0;font-size:13px;line-height:1.6;color:var(--as-muted)}
.as-root .as-dialogActivity{
  margin:14px 0 0;padding:11px 13px;border-radius:14px;border:1px solid var(--as-line);
  background:color-mix(in srgb,var(--as-surface) 52%,transparent);font-size:12px;line-height:1.55;color:var(--as-muted);
}
.as-root .as-dialogActivity h4{margin:0 0 4px;font-size:11.5px;font-weight:700;color:var(--as-muted)}
.as-root .as-dialogActivity ul{margin:0;padding-left:18px}
.as-root .as-dialogError{margin-top:10px;font-size:12px;line-height:1.45;color:var(--as-red)}
.as-root .as-dialogStatus{margin-top:10px;font-size:12px;color:var(--as-faint)}
.as-root .as-dialogActions{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:8px;margin-top:16px}

/* —— 弹层内仍沿用紧凑圆点，不套用列表的状态图标 —— */
.as-pop .as-dot{width:8px;height:8px;border-radius:50%;justify-self:center;background:var(--dsw-alias-border-l3)}
.as-pop .as-dot[data-state="running"]{background:var(--as-green);box-shadow:0 0 0 3px color-mix(in srgb,var(--as-green) 22%,transparent);animation:as-pulse 1.6s ease-in-out infinite}
.as-pop .as-dot[data-state="waiting"]{background:var(--as-orange);box-shadow:0 0 0 3px color-mix(in srgb,var(--as-orange) 22%,transparent)}
.as-pop .as-dot[data-state="unread"]{background:var(--as-blue);box-shadow:0 0 0 3px color-mix(in srgb,var(--as-blue) 20%,transparent)}
.as-pop .as-dot[data-state="failed"]{background:var(--as-red);box-shadow:0 0 0 3px color-mix(in srgb,var(--as-red) 20%,transparent)}

/* —— 响应式：平板一栏，小屏两列统计卡，手机单列并把行尾信息折到标题下方 —— */
@media (max-width:1180px){
  .as-root .as-sums{grid-template-columns:repeat(3,minmax(0,1fr))}
  .as-grid{grid-template-columns:minmax(0,1fr)}
  .as-rail{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:start}
}
@media (max-width:760px){
  .as-root{padding:10px}
  .as-canvas{padding:16px;border-radius:22px;gap:14px}
  .as-root .as-hero{align-items:flex-start}
  .as-heroSide{align-items:flex-start;text-align:left}
  .as-root .as-title{font-size:32px}
  .as-root .as-sums{grid-template-columns:repeat(2,minmax(0,1fr))}
  .as-root .as-sum:last-child{grid-column:span 2}
  .as-rail{display:flex}
  .as-root .as-tools .as-searchbar{flex-basis:100%}
  .as-root .as-searchbox{max-width:none}
  .as-board{padding:16px 12px 10px}
  .as-root .as-topActions{width:100%;justify-content:space-between;margin-left:0}
}
@media (max-width:480px){
  .as-root{padding:6px}
  .as-canvas{padding:14px;border-radius:20px}
  .as-root .as-title{font-size:28px}
  .as-brandName{font-size:18px}
  .as-brandMark{width:34px;height:34px;border-radius:12px}
  .as-live{display:none}
  .as-root .as-topActions{justify-content:flex-end}
  .as-root .as-eyebrow{display:none}
  .as-root .as-hero{gap:8px;padding-top:0}
  .as-root .as-sums{grid-template-columns:repeat(5,minmax(0,1fr));gap:6px}
  .as-root .as-sum:last-child{grid-column:auto}
  .as-root .as-sum{
    flex-direction:column;align-items:flex-start;gap:5px;min-height:98px;padding:9px 8px;border-radius:16px;
  }
  .as-root .as-sumIcon{width:28px;height:28px;border-radius:9px}
  .as-root .as-sumIcon svg{width:14px;height:14px}
  .as-root .as-sum .as-sumText{gap:2px}
  .as-root .as-sum .as-sumLabel{
    display:flex;align-items:center;min-height:2.5em;font-size:10px;white-space:normal;line-height:1.25;
    overflow:visible;text-overflow:clip;
  }
  .as-root .as-sum .as-sumValue{font-size:21px;letter-spacing:-.02em}
  .as-root .as-sum .as-sumGo{position:absolute;top:7px;right:6px;width:22px;height:22px;margin:0;align-self:auto}
  .as-root .as-sumGo svg{width:11px;height:11px}
  .as-root .as-mode{padding:7px 12px}
  .as-root .as-rowOpen{grid-template-columns:30px minmax(0,1fr);gap:9px 10px;padding:9px 4px 9px 8px}
  .as-root .as-rowOpen .as-tail{grid-column:2;justify-content:flex-start;flex-wrap:wrap;gap:4px 8px}
  .as-root .as-time{min-width:0}
  .as-root .as-rowAction{width:28px;height:28px;margin-right:2px}
  .as-root .as-searchbox{min-width:0}
  .as-root .as-chip{padding:6px 11px}
  .as-root .as-searchToggle{padding:0 12px}
  .as-root .as-heroSide{display:none}
}

/* —— 插件管理页的「活跃会话更新」标签 —— */
.as-pluginUpdate{
  box-sizing:border-box;max-width:960px;margin:0 auto;padding:34px 16px 60px;
  color:var(--as-ink);font-size:14px;line-height:1.5;
}
.as-pluginUpdate button:focus-visible{
  outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--as-blue));outline-offset:2px;
}
.as-pluginUpdateHead{display:flex;align-items:flex-start;justify-content:space-between;gap:18px 28px;flex-wrap:wrap}
.as-pluginUpdateHeadMain{min-width:0;flex:1 1 420px}
.as-pluginUpdateEyebrow{
  margin:0 0 8px;color:var(--as-blue);font-size:10.5px;font-weight:700;letter-spacing:.14em;
  text-transform:uppercase;line-height:1.3;
}
.as-pluginUpdateTitle{
  margin:0;font-size:28px;line-height:1.2;font-weight:700;letter-spacing:-.025em;color:var(--as-ink);
}
.as-pluginUpdateSub{margin:9px 0 0;max-width:68ch;font-size:13px;line-height:1.65;color:var(--as-muted)}
.as-pluginUpdateVersion{
  flex:none;display:flex;flex-direction:column;align-items:flex-end;gap:2px;padding:12px 16px;border-radius:16px;
  border:1px solid var(--as-line);background:var(--as-card);box-shadow:var(--as-shadow-soft);text-align:right;
}
.as-pluginUpdateVersionLabel{font-size:11px;font-weight:600;color:var(--as-muted);letter-spacing:.04em}
.as-pluginUpdateVersionValue{
  font-size:21px;line-height:1.15;font-weight:700;letter-spacing:-.02em;font-variant-numeric:tabular-nums;color:var(--as-ink);
}
.as-pluginUpdateCard{
  margin-top:22px;display:flex;align-items:center;justify-content:space-between;gap:18px 24px;flex-wrap:wrap;
  padding:22px;border-radius:22px;border:1px solid var(--as-line);background:var(--as-card);
  box-shadow:var(--as-shadow-soft);
  transition:border-color var(--as-dur) var(--as-ease),background var(--as-dur) var(--as-ease);
}
.as-pluginUpdateCard[data-tone="info"]{
  border-color:color-mix(in srgb,var(--as-blue) 26%,transparent);
  background:color-mix(in srgb,var(--as-blue) 6%,var(--as-card));
}
.as-pluginUpdateCard[data-tone="warn"]{
  border-color:color-mix(in srgb,var(--as-blue) 36%,transparent);
  background:color-mix(in srgb,var(--as-blue) 8%,var(--as-card));
  box-shadow:0 14px 34px color-mix(in srgb,var(--as-blue) 12%,transparent);
}
.as-pluginUpdateCard[data-tone="success"]{
  border-color:color-mix(in srgb,var(--as-green) 28%,transparent);
  background:color-mix(in srgb,var(--as-green) 5%,var(--as-card));
}
.as-pluginUpdateCard[data-tone="error"]{
  border-color:color-mix(in srgb,var(--as-red) 34%,transparent);
  background:color-mix(in srgb,var(--as-red) 6%,var(--as-card));
}
.as-pluginUpdateCardMain{min-width:0;flex:1 1 380px}
.as-pluginUpdateBadge{
  display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:999px;font-size:11px;font-weight:700;
  letter-spacing:.04em;line-height:1.5;color:var(--as-muted);background:color-mix(in srgb,var(--as-ink) 6%,transparent);
}
.as-pluginUpdateCard[data-tone="info"] .as-pluginUpdateBadge{color:var(--as-blue);background:color-mix(in srgb,var(--as-blue) 12%,transparent)}
.as-pluginUpdateCard[data-tone="warn"] .as-pluginUpdateBadge{color:var(--as-blue);background:color-mix(in srgb,var(--as-blue) 14%,transparent)}
.as-pluginUpdateCard[data-tone="success"] .as-pluginUpdateBadge{color:var(--as-green);background:color-mix(in srgb,var(--as-green) 12%,transparent)}
.as-pluginUpdateCard[data-tone="error"] .as-pluginUpdateBadge{color:var(--as-red);background:color-mix(in srgb,var(--as-red) 12%,transparent)}
.as-pluginUpdateCardTitle{
  margin:11px 0 0;font-size:20px;line-height:1.3;font-weight:700;letter-spacing:-.02em;color:var(--as-ink);
}
.as-pluginUpdateCardText{
  margin:7px 0 0;max-width:62ch;font-size:13px;line-height:1.65;color:var(--as-muted);overflow-wrap:anywhere;
}
.as-pluginUpdateHint{
  margin-top:12px;padding:10px 12px;border-radius:12px;border:1px solid var(--as-line);background:var(--as-surface);
  font-size:12px;line-height:1.6;color:var(--as-muted);overflow-wrap:anywhere;
}
.as-pluginUpdateActions{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap;flex:none}
.as-pluginUpdateButton{
  appearance:none;display:inline-flex;align-items:center;justify-content:center;min-height:36px;box-sizing:border-box;
  padding:8px 16px;border-radius:999px;border:1px solid var(--as-line);background:var(--as-card-soft);color:var(--as-ink);
  font:inherit;font-size:12.5px;font-weight:600;line-height:1.4;cursor:pointer;white-space:nowrap;
  transition:background var(--as-dur) var(--as-ease),border-color var(--as-dur) var(--as-ease),color var(--as-dur) var(--as-ease);
}
@media (hover:hover){
  .as-pluginUpdateButton:hover{background:var(--as-card);border-color:var(--as-line-strong)}
}
.as-pluginUpdateButton[disabled]{opacity:.55;cursor:default}
.as-pluginUpdateButton[data-variant="primary"]{
  border-color:transparent;color:var(--dsw-alias-label-primary-inverted);
  background:linear-gradient(145deg,var(--as-blue),color-mix(in srgb,var(--as-blue) 76%,var(--as-ink)));
  box-shadow:0 6px 16px color-mix(in srgb,var(--as-blue) 24%,transparent);
}
.as-pluginUpdateButton[data-variant="primary"]:not([disabled]):hover{
  filter:brightness(1.06);background:linear-gradient(145deg,var(--as-blue),color-mix(in srgb,var(--as-blue) 76%,var(--as-ink)));
}
.as-pluginUpdateLink{
  appearance:none;flex:none;border:0;background:transparent;color:var(--as-blue);font:inherit;font-size:12px;
  font-weight:600;line-height:1.4;padding:4px 7px;border-radius:999px;cursor:pointer;white-space:nowrap;
}
.as-pluginUpdateLink:hover{background:color-mix(in srgb,var(--as-blue) 9%,transparent)}
.as-pluginUpdateFoot{
  display:flex;align-items:center;justify-content:space-between;gap:8px 16px;flex-wrap:wrap;
  margin-top:14px;padding:0 4px;color:var(--as-muted);font-size:12px;line-height:1.55;
}
.as-pluginUpdateFootText{min-width:0;flex:1 1 300px}
@media (prefers-reduced-motion:reduce){
  .as-pluginUpdate *,.as-pluginUpdate *::before,.as-pluginUpdate *::after{animation:none!important;transition:none!important}
}
@media (max-width:680px){
  .as-pluginUpdate{padding:24px 16px 48px}
  .as-pluginUpdateTitle{font-size:24px}
  .as-pluginUpdateVersion{align-items:flex-start;text-align:left}
  .as-pluginUpdateCard{padding:18px}
  .as-pluginUpdateActions{width:100%;justify-content:flex-start}
}
`;
    const cssAnchor = "dsh-active-sessions/app.css";
    if (typeof document !== "undefined") {
      const existing = document.querySelector("style[data-plugin-css=" + JSON.stringify(cssAnchor) + "]");
      if (existing === null) {
        const tag = document.createElement("style");
        tag.dataset.plugin = "dsh-active-sessions";
        tag.dataset.pluginCss = cssAnchor;
        tag.textContent = css;
        document.head.appendChild(tag);
      } else if (existing.textContent !== css) {
        // 客户端脚本热更新时复用已有的 style 标签，但要让新样式真正生效。
        existing.textContent = css;
      }
    }
    // #endregion

    // #region 设置持久化
    const DEFAULT_SETTINGS = { mode: "day", days: 1 };

    function clampDays(value) {
      const n = Math.floor(Number(value));
      if (!Number.isFinite(n)) return DEFAULT_SETTINGS.days;
      return Math.min(365, Math.max(1, n));
    }

    function readSettings() {
      try {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        if (raw === null) return { ...DEFAULT_SETTINGS };
        const parsed = JSON.parse(raw);
        return {
          mode: parsed?.mode === "activity" ? "activity" : "day",
          days: clampDays(parsed?.days)
        };
      } catch {
        return { ...DEFAULT_SETTINGS };
      }
    }

    function writeSettings(settings) {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
      } catch {
        /* 隐私模式 / 配额满：设置退回本次页面生效，不值得打断用户 */
      }
    }
    // #endregion

    // #region 纯函数：分类 / 时间
    /** 本地时间当天 0 点。 */
    function startOfToday(now) {
      const d = new Date(now);
      d.setHours(0, 0, 0, 0);
      return d.getTime();
    }

    /** 窗口起点：最近 N 个自然日的第一天 0 点。 */
    function windowStart(days, now) {
      return startOfToday(now) - (clampDays(days) - 1) * DAY_MS;
    }

    function pendingKindOf(status) {
      const kind = status?.pendingInteraction?.kind;
      return kind === "approval" || kind === "plan-review" || kind === "question" ? kind : undefined;
    }

    /**
     * 读本插件 Host 侧折出来的"最近一轮结局"。
     *
     * 投影由 `lib/index.js` 注册，随会话列表行一起下发（`summary.projections
     * .values`），所以**不用打开会话**就能知道它上次是不是失败了。老版本 DSH
     * 或投影尚未就绪时返回 undefined，调用方按"未知"处理，不会误报失败。
     *
     * @param summary - 会话列表行
     * @returns {status, failed, message, code} 或 undefined
     */
    function turnOutcomeOf(summary) {
      const value = summary?.projectionValues?.[TURN_OUTCOME_KEY];
      if (value === null || typeof value !== "object") return undefined;
      if (typeof value.status !== "string") return undefined;
      return value;
    }

    /**
     * 补读投影：列表行里的 `projectionValues` 来自两类块——活着的会话是 Host
     * 现场算的（`sequenced`），冷会话读的是持久缓存（`cached`）。本插件的
     * 投影是后加的，旧缓存里没有这个 key，所以老会话默认"结局未知"。
     *
     * `sessions.refreshProjections(id)` 能让 Host 为一个会话现场折一遍日志，
     * 值随即出现在列表行里。但这是**整份日志重折**，对上百个会话逐个调用
     * 会把页面拖死，所以这里只补当前可见的、有上限的一批，且每个会话每次
     * 页面会话内只尝试一次。
     */
    const BACKFILL_LIMIT = 12;

    function useOutcomeBackfill(rows, refresh) {
      const attempted = React.useRef(new Set());
      const queue = React.useRef([]);
      const running = React.useRef(false);
      const alive = React.useRef(true);
      // `refresh` 可能每次渲染都是新函数（slot inject 的产物），所以放进 ref
      // 读取，绝不作为 effect 依赖——否则清理函数会掐断正在跑的补齐队列。
      const refreshRef = React.useRef(refresh);
      refreshRef.current = refresh;

      React.useEffect(
        () => () => {
          alive.current = false;
        },
        []
      );

      React.useEffect(() => {
        if (typeof refreshRef.current !== "function") return;
        for (const row of rows) {
          if (row.outcomeKnown === true) continue;
          if (attempted.current.has(row.id)) continue;
          if (attempted.current.size >= BACKFILL_LIMIT) break;
          attempted.current.add(row.id);
          queue.current.push(row.id);
        }

        if (running.current || queue.current.length === 0) return;
        running.current = true;
        (async () => {
          while (queue.current.length > 0 && alive.current) {
            const id = queue.current.shift();
            try {
              await refreshRef.current(id);
            } catch {
              // 读不到就保持"结局未知"：宁可不说，也不能报错吓人。
            }
          }
          running.current = false;
        })();
      }, [rows]);
    }

    /**
     * 一个会话的展示状态：
     * running > 待确认 > 执行失败 > 已完成未查看 > 空转。
     *
     * 失败排在未查看之前：一轮跑完但报错了，"你还没看"不是重点，"它失败了"
     * 才是。注意失败只在**最后一轮**失败时成立——后来跑成功就不再算失败。
     *
     * @param status ui-session 的 unified status（可能缺失）
     * @param summary 会话列表行（可能缺失）
     */
    function stateOf(status, summary) {
      if (status?.running === true || summary?.running === true) return "running";
      if (pendingKindOf(status) !== undefined) return "waiting";
      if (turnOutcomeOf(summary)?.failed === true) return "failed";
      if (status?.completionUnread === true) return "unread";
      return "idle";
    }

    function relTime(updatedAt, now, t) {
      if (!Number.isFinite(updatedAt)) return "";
      const diff = Math.max(0, now - updatedAt);
      if (diff < 60000) return t("time.now");
      const min = Math.floor(diff / 60000);
      if (min < 60) return t("time.min", { n: min });
      const hour = Math.floor(min / 60);
      if (hour < 24) return t("time.hour", { n: hour });
      return t("time.day", { n: Math.floor(hour / 24) });
    }

    /** 目录名：会话还没生成标题时，至少能看出是哪个项目。 */
    function baseName(path) {
      if (typeof path !== "string" || path === "") return "";
      const trimmed = path.replace(/[/\\]+$/, "");
      const index = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
      return trimmed.slice(index + 1);
    }

    function workspaceLabels(workspaces) {
      const bySession = new Map();
      for (const workspace of workspaces ?? []) {
        for (const id of workspace.sessionIds ?? []) bySession.set(id, workspace.title);
      }
      return bySession;
    }

    /** 已加载的父会话目录里还有几个子代理在跑（与左侧栏的 loader 同源）。 */
    function runningChildren(list, parentId, statuses) {
      const catalog = list.projectionsBySession?.[parentId]?.values?.subagentCatalog;
      if (!Array.isArray(catalog)) return 0;
      let count = 0;
      for (const child of catalog) {
        const status = statuses instanceof Map ? statuses.get(child.id) : undefined;
        const summary = list.byId?.[child.id];
        if (status?.running === true || (status === undefined && summary?.running === true)) count += 1;
      }
      return count;
    }

    /**
     * 把会话列表折叠成可渲染的行。
     * 与左侧栏保持一致：隐藏子代理会话、隐藏未开始的空白会话、跳过已归档会话
     * （归档是明确动作，归档件不该再占"现在在干什么"的位置）。
     *
     * 时间窗（按天模式）只筛"空转"的行。运行中 / 待确认 / 已结束未查看是
     * **此刻正在发生的状态**，不是历史记录，所以不受窗口约束——否则一个
     * 23:50 启动、跨过零点仍在跑的会话，updatedAt 还停在昨天，就会从"今天"
     * 里整个消失，而这恰恰是最该被看见的那一个。
     */
    function buildRows({ list, statuses, workspaces, now, mode, days, t }) {
      const rows = [];
      if (list === undefined || list.phase !== "ready") return { rows, ready: false };
      const archived = new Set(workspaces?.archivedSessionIds ?? []);
      const labels = workspaceLabels(workspaces?.items);
      const start = mode === "day" ? windowStart(days, now) : Number.NEGATIVE_INFINITY;
      const currentId = Object.values(list.byId).find((row) => (row.retainedBy?.mainView ?? 0) > 0)?.id;

      for (const id of list.ids ?? []) {
        const summary = list.byId[id];
        if (summary === undefined) continue;
        if (summary.origin === "subagent") continue;
        if (summary.blank === true) continue;
        if (archived.has(id)) continue;
        const updatedAt = Number(summary.updatedAt);
        const status = statuses instanceof Map ? statuses.get(id) : undefined;
        const state = stateOf(status, summary);
        if (mode === "activity" && state === "idle") continue;
        // 时间窗只管"历史结果"：空转和失败都会留在这里等你回看，所以按日期
        // 归档；运行中 / 待确认 / 未查看是当下状态，跨天也不能消失。
        if ((state === "idle" || state === "failed") && !(updatedAt >= start)) continue;
        const title = (summary.title ?? "").trim() || baseName(summary.cwd) || t("panel");
        const outcome = turnOutcomeOf(summary);
        rows.push({
          id,
          title,
          workspace: labels.get(id) ?? baseName(summary.cwd),
          updatedAt,
          state,
          pendingKind: pendingKindOf(status),
          children: runningChildren(list, id, statuses),
          current: id === currentId,
          // 失败文案直接来自 Host 记录的结构化错误，不是前端猜的。
          failureMessage: outcome?.failed === true ? String(outcome.message ?? "") : "",
          failureCode: outcome?.failed === true ? String(outcome.code ?? "") : "",
          outcomeKnown: outcome !== undefined
        });
      }

      rows.sort((left, right) => right.updatedAt - left.updatedAt);
      return { rows, ready: true };
    }

    // #region 归档
    /** 把任意 rejection 变成可以显示的文本。 */
    function errorMessageOf(error) {
      if (error instanceof Error) return error.message;
      if (error !== null && typeof error === "object" && typeof error.message === "string") return error.message;
      return String(error);
    }

    /**
     * Host 拒绝普通归档时带回的"仍在运行的工作"。
     * 与 ui-workspace 自己的判断同源：跨 bundle 不能比 instanceof，只能比 name 和 RPC code。
     */
    function activeSessionActivityOf(error) {
      if (!(error instanceof Error) || error.name !== "WorkspaceArchiveError") return undefined;
      const rpcError = error.rpcError;
      if (rpcError?.code !== "workspace/session-active") return undefined;
      const activity = rpcError.details?.activity;
      return Array.isArray(activity) ? activity : [];
    }

    /** 一行"会被停止的工作"的说明。 */
    function activityLine(entry, t) {
      const items = Array.isArray(entry?.items) ? entry.items : [];
      const names = items
        .map((item) => String(item?.label ?? item?.id ?? ""))
        .filter((name) => name !== "")
        .join(t("archive.confirm.separator"));
      const n = items.length;
      const plural = n === 1 ? "one" : "other";
      switch (entry?.kind) {
        case "turn":
          return t("archive.confirm.turn");
        case "subagent":
          return t(`archive.confirm.subagents.${plural}`, { n, names });
        case "job":
          return t(`archive.confirm.jobs.${plural}`, { n, names });
        case "schedule":
          return t(`archive.confirm.schedules.${plural}`, { n, names });
        default:
          return t(`archive.confirm.other.${plural}`, { n: Math.max(1, n), kind: String(entry?.kind ?? "work") });
      }
    }

    /** 分组标题（用于筛选提示和空状态）。 */
    function groupLabelOf(state, t) {
      switch (state) {
        case "running":
          return t("group.running");
        case "waiting":
          return t("group.waiting");
        case "failed":
          return t("group.failed");
        case "unread":
          return t("group.unread");
        default:
          return t("group.idle");
      }
    }
    // #endregion

    // #region 搜索
    /** 查询串归一化：去首尾空白、折叠连续空白、转小写。 */
    function normalizeQuery(raw) {
      return String(raw ?? "")
        .trim()
        .replace(/\s+/g, " ")
        .toLowerCase();
    }

    /**
     * 标题匹配：查询串按空白拆词，所有词都出现即命中（AND）。
     * 这样「飞书 多会话」能命中，不会因为多一个空格就搜不到。
     */
    function titleMatches(title, normalized) {
      if (normalized === "") return true;
      const haystack = String(title ?? "").toLowerCase();
      for (const token of normalized.split(" ")) {
        if (token !== "" && !haystack.includes(token)) return false;
      }
      return true;
    }

    /**
     * 把一段文本按查询词切成 [{text, hit}]，供高亮渲染。
     * 只做字面量匹配，不构造正则 —— 用户输入的 . * ( ) 不能被当成元字符。
     */
    function highlightParts(text, normalized) {
      const source = String(text ?? "");
      const tokens = (normalized ?? "").split(" ").filter((token) => token !== "");
      if (tokens.length === 0 || source === "") return [{ text: source, hit: false }];

      const lower = source.toLowerCase();
      const ranges = [];
      for (const token of tokens) {
        let from = 0;
        for (;;) {
          const at = lower.indexOf(token, from);
          if (at < 0) break;
          ranges.push([at, at + token.length]);
          from = at + token.length;
        }
      }
      if (ranges.length === 0) return [{ text: source, hit: false }];

      // 合并重叠 / 相邻区间，避免出现嵌套的 <mark>
      ranges.sort((left, right) => left[0] - right[0]);
      const merged = [];
      for (const range of ranges) {
        const last = merged[merged.length - 1];
        if (last !== undefined && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
        else merged.push([range[0], range[1]]);
      }

      const parts = [];
      let cursor = 0;
      for (const [start, end] of merged) {
        if (start > cursor) parts.push({ text: source.slice(cursor, start), hit: false });
        parts.push({ text: source.slice(start, end), hit: true });
        cursor = end;
      }
      if (cursor < source.length) parts.push({ text: source.slice(cursor), hit: false });
      return parts;
    }

    /** 按标题过滤总览行。 */
    function matchesByTitle(rows, normalized) {
      if (normalized === "") return rows;
      return rows.filter((row) => titleMatches(row.title, normalized));
    }

    /**
     * 搜索状态与副作用：面板和侧栏共用同一套逻辑。
     *
     * 标题模式是纯本地过滤，不需要副作用；内容模式走 Host 查询，按 350ms
     * 去抖，切走 / 改词 / 卸载都取消上一次请求，避免旧结果覆盖新状态。
     *
     * @param searchSessions 注入的 Host 搜索函数（可能不存在）
     * @returns 查询串、模式、命中与状态
     */
    function useSessionSearch(searchSessions) {
      const [query, setQuery] = React.useState("");
      const [contentMode, setContentMode] = React.useState(false);
      const [contentHits, setContentHits] = React.useState(null);
      const [searchState, setSearchState] = React.useState({ status: "idle", hasMore: false, error: "" });

      const normalized = normalizeQuery(query);
      const available = typeof searchSessions === "function";

      React.useEffect(() => {
        if (!contentMode || normalized === "" || !available) {
          setContentHits(null);
          setSearchState({ status: "idle", hasMore: false, error: "" });
          return undefined;
        }

        const controller = new AbortController();
        let alive = true;
        setSearchState({ status: "searching", hasMore: false, error: "" });

        const timer = window.setTimeout(() => {
          searchSessions(query, controller.signal)
            .then((result) => {
              if (!alive) return;
              setContentHits(result.items ?? []);
              setSearchState({ status: "done", hasMore: result.hasMore === true, error: "" });
            })
            .catch((error) => {
              if (!alive || controller.signal.aborted) return;
              setContentHits([]);
              setSearchState({
                status: "error",
                hasMore: false,
                error: error instanceof Error ? error.message : String(error)
              });
            });
        }, SEARCH_DEBOUNCE_MS);

        return () => {
          alive = false;
          controller.abort();
          window.clearTimeout(timer);
        };
      }, [contentMode, normalized, query, searchSessions, available]);

      return {
        query,
        setQuery,
        contentMode,
        setContentMode,
        contentHits,
        searchState,
        normalized,
        active: normalized !== "",
        searching: contentMode && searchState.status === "searching",
        available
      };
    }

    /**
     * 把内容搜索命中补成可渲染的行：命中只带 {sessionId, snippet}，其余
     * 展示信息仍取总览行。总览里没有的会话（时间窗外的旧会话）用列表快照
     * 兜底，保证也能显示。
     */
    function buildContentRows({ hits, rows, list, statuses, workspaces, t }) {
      if (hits === null) return [];
      const byId = new Map(rows.map((row) => [row.id, row]));
      const labels = workspaceLabels(workspaces?.items);
      return hits.map((hit) => {
        const existing = byId.get(hit.sessionId);
        if (existing !== undefined) return { row: existing, snippet: hit.snippet };
        const summary = list?.byId?.[hit.sessionId];
        const status = statuses instanceof Map ? statuses.get(hit.sessionId) : undefined;
        const outcome = turnOutcomeOf(summary);
        return {
          row: {
            id: hit.sessionId,
            title: (summary?.title ?? "").trim() || baseName(summary?.cwd) || t("panel"),
            workspace: labels.get(hit.sessionId) ?? baseName(summary?.cwd),
            updatedAt: Number(summary?.updatedAt) || 0,
            state: stateOf(status, summary),
            pendingKind: pendingKindOf(status),
            children: 0,
            current: false,
            failureMessage: outcome?.failed === true ? String(outcome.message ?? "") : "",
            failureCode: outcome?.failed === true ? String(outcome.code ?? "") : "",
            outcomeKnown: outcome !== undefined
          },
          snippet: hit.snippet
        };
      });
    }
    // #endregion
    // #endregion

    // #region 侧栏搜索入口
    /**
     * 侧栏底部的搜索入口 + 弹出式快速搜索。
     *
     * 为什么弹出层挂在 body 上：侧栏的 `regionArea` 是 `overflow:hidden`，
     * 在侧栏内部就地绝对定位会被裁掉。所以这里用 fixed 定位 + 手动跟随
     * 按钮的 rect，并在滚动 / 缩放时重算。
     *
     * 交互：点按钮开合、Esc 关闭、点外部关闭、↑↓ 选择、回车打开。
     */
    function SidebarSearch(props) {
      const t = props.t;
      const wide = props.wide !== false;
      const openPanel = props.openPanel;
      const search = useSessionSearch(props.searchSessions);
      const {
        query,
        setQuery,
        contentMode,
        setContentMode,
        contentHits,
        searchState,
        normalized,
        active,
        searching
      } = search;

      const useSessions = props.useSessions ?? useNothing;
      const useSessionStatus = props.useSessionStatus ?? useNothing;
      const useWorkspaces = props.useWorkspaces ?? useNothing;
      const list = useSessions((value) => value);
      const statuses = useSessionStatus((value) => value);
      const workspaces = useWorkspaces((value) => value);

      const [open, setOpen] = React.useState(false);
      const [anchor, setAnchor] = React.useState(null);
      const [cursor, setCursor] = React.useState(0);
      const rootRef = React.useRef(null);
      const buttonRef = React.useRef(null);
      const inputRef = React.useRef(null);
      const bodyRef = React.useRef(null);

      // 待办：总览行按"今天/按天"口径算——快速搜索是全局入口，不该只搜
      // 当前时间窗，所以这里用无限窗口，标题匹配覆盖全部会话。
      const rows = React.useMemo(() => {
        const built = buildRows({
          list,
          statuses,
          workspaces,
          now: Date.now(),
          mode: "day",
          days: 365,
          t
        });
        return built.rows;
      }, [list, statuses, workspaces, t]);

      const titleHits = React.useMemo(
        () => (active ? matchesByTitle(rows, normalized) : []),
        [active, rows, normalized]
      );

      const contentRows = React.useMemo(
        () =>
          contentMode
            ? buildContentRows({ hits: contentHits, rows, list, statuses, workspaces, t })
            : [],
        [contentMode, contentHits, rows, list, statuses, workspaces, t]
      );

      const results = contentMode ? contentRows : titleHits.map((row) => ({ row, snippet: undefined }));
      const limited = results.slice(0, 20);

      // 打开时定位到按钮上方，并让输入框拿到焦点
      const reposition = React.useCallback(() => {
        const node = buttonRef.current;
        if (node === null) return;
        const rect = node.getBoundingClientRect();
        const width = Math.min(430, window.innerWidth - 24);
        setAnchor({
          left: Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)),
          bottom: Math.max(12, window.innerHeight - rect.top + 6),
          width
        });
      }, []);

      const close = React.useCallback(() => {
        setOpen(false);
        setQuery("");
        setCursor(0);
      }, [setQuery]);

      React.useEffect(() => {
        if (!open) return undefined;
        reposition();

        // 对话输入框有它自己的聚焦逻辑，挂载后会把焦点抢回去，所以这里不是
        // "聚焦一次"就算完，而是在下一帧再确认一次焦点落在搜索框上。
        const steal = () => {
          const input = inputRef.current;
          if (input === null) return;
          if (document.activeElement === input) return;
          input.focus();
        };
        const frame = window.requestAnimationFrame(steal);
        const retry = window.setTimeout(steal, 120);

        const onPointerDown = (event) => {
          const target = event.target;
          if (rootRef.current?.contains(target)) return;
          if (bodyRef.current?.contains(target)) return;
          close();
        };
        const onKeyDown = (event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            close();
          }
        };
        const onViewport = () => reposition();

        document.addEventListener("pointerdown", onPointerDown, true);
        document.addEventListener("keydown", onKeyDown, true);
        window.addEventListener("resize", onViewport);
        window.addEventListener("scroll", onViewport, true);
        return () => {
          window.cancelAnimationFrame(frame);
          window.clearTimeout(retry);
          document.removeEventListener("pointerdown", onPointerDown, true);
          document.removeEventListener("keydown", onKeyDown, true);
          window.removeEventListener("resize", onViewport);
          window.removeEventListener("scroll", onViewport, true);
        };
      }, [open, reposition, close]);

      // 命中变化时把选择重置到第一条，避免游标指向已不存在的行
      React.useEffect(() => {
        setCursor(0);
      }, [normalized, contentMode, contentHits]);

      const openSession = (row) => {
        if (typeof props.openSession === "function") props.openSession(row.id);
        close();
      };

      const onInputKeyDown = (event) => {
        if (event.key === "ArrowDown") {
          event.preventDefault();
          setCursor((index) => (limited.length === 0 ? 0 : (index + 1) % limited.length));
        } else if (event.key === "ArrowUp") {
          event.preventDefault();
          setCursor((index) => (limited.length === 0 ? 0 : (index - 1 + limited.length) % limited.length));
        } else if (event.key === "Enter") {
          const pick = limited[cursor];
          if (pick !== undefined) {
            event.preventDefault();
            openSession(pick.row);
          }
        }
      };

      let body;
      if (!active) {
        body = React.createElement("div", { className: "as-popEmpty" }, t("search.charHint"));
      } else if (contentMode && searching) {
        body = React.createElement("div", { className: "as-popEmpty" }, t("search.searching"));
      } else if (contentMode && searchState.status === "error") {
        body = React.createElement(
          "div",
          { className: "as-popEmpty as-popState", "data-tone": "error" },
          t("search.error", { msg: searchState.error })
        );
      } else if (limited.length === 0) {
        body = React.createElement(
          "div",
          { className: "as-popEmpty" },
          contentMode ? t("search.noContent", { q: query.trim() }) : t("search.noTitle", { q: query.trim() })
        );
      } else {
        body = limited.map(({ row, snippet }, index) =>
          React.createElement(
            "button",
            {
              key: row.id,
              type: "button",
              className: "as-popItem",
              "data-active": index === cursor ? "true" : undefined,
              onMouseEnter: () => setCursor(index),
              onClick: () => openSession(row)
            },
            React.createElement("span", { className: "as-dot", "data-state": row.state, "aria-hidden": "true" }),
            React.createElement(
              "span",
              { className: "as-popItemMain" },
              React.createElement("span", { className: "as-popItemTitle" }, row.title),
              snippet === undefined
                ? React.createElement(
                    "span",
                    { className: "as-popItemMeta" },
                    row.workspace === "" ? stateName(row, t) : row.workspace + " · " + stateName(row, t)
                  )
                : React.createElement(
                    "span",
                    { className: "as-snippet" },
                    highlightParts(snippet, normalized).map((part, partIndex) =>
                      part.hit
                        ? React.createElement("mark", { key: partIndex }, part.text)
                        : React.createElement(React.Fragment, { key: partIndex }, part.text)
                    )
                  )
            )
          )
        );
      }

      const popover =
        open && anchor !== null
          ? React.createElement(
              "div",
              {
                ref: bodyRef,
                className: "as-pop",
                style: { left: anchor.left + "px", bottom: anchor.bottom + "px", width: anchor.width + "px" },
                role: "dialog",
                "aria-label": t("search.title")
              },
              React.createElement(
                "div",
                { className: "as-popHead" },
                React.createElement(
                  "div",
                  { className: "as-popBox" },
                  React.createElement("span", { className: "as-searchIcon" }, React.createElement(SearchGlyph, null)),
                  React.createElement("input", {
                    ref: inputRef,
                    type: "text",
                    value: query,
                    placeholder: contentMode ? t("search.placeholderContent") : t("search.placeholder"),
                    "aria-label": t("search.title"),
                    onChange: (event) => setQuery(event.target.value),
                    onKeyDown: onInputKeyDown
                  })
                ),
                React.createElement(
                  "div",
                  { className: "as-popModes" },
                  React.createElement(
                    "button",
                    {
                      type: "button",
                      className: "as-popMode",
                      "aria-pressed": contentMode ? "false" : "true",
                      onClick: () => setContentMode(false)
                    },
                    t("search.mode.title")
                  ),
                  React.createElement(
                    "button",
                    {
                      type: "button",
                      className: "as-popMode",
                      "aria-pressed": contentMode ? "true" : "false",
                      onClick: () => setContentMode(true)
                    },
                    t("search.mode.content")
                  ),
                  React.createElement(
                    "span",
                    {
                      className: "as-popState",
                      "data-tone": contentMode && searchState.status === "error" ? "error" : undefined
                    },
                    !active
                      ? ""
                      : contentMode && searchState.status === "searching"
                        ? t("search.searching")
                        : t("search.resultCount", { n: results.length })
                  )
                )
              ),
              React.createElement("div", { className: "as-popBody" }, body),
              React.createElement(
                "div",
                { className: "as-popFoot" },
                React.createElement("span", null, t("search.enterHint") + " · " + t("search.escHint")),
                React.createElement(
                  "button",
                  {
                    type: "button",
                    onClick: () => {
                      close();
                      if (typeof openPanel === "function") openPanel();
                    }
                  },
                  t("search.seeAll")
                )
              )
            )
          : null;

      return React.createElement(
        "div",
        { className: "as-foot", ref: rootRef },
        React.createElement(
          "button",
          {
            ref: buttonRef,
            type: "button",
            className: wide ? "as-footButton" : "as-footButton as-footRail",
            "aria-label": t("search.title"),
            "aria-expanded": open,
            "aria-haspopup": "dialog",
            title: wide ? undefined : t("search.title"),
            onClick: () => {
              if (open) close();
              else setOpen(true);
            }
          },
          React.createElement(
            "span",
            { className: "as-footGlyph" },
            React.createElement(SearchGlyph, null)
          ),
          wide ? React.createElement("span", { className: "as-footLabel" }, t("search.title")) : null
        ),
        popover
      );
    }
    // #endregion

    // #region 图标
    /** 侧栏图标：一个脉冲点 + 两条扩散弧，暗示"正在活动"。 */
    function ActiveSessionsGlyph(props) {
      const size = typeof props?.size === "number" ? props.size : 16;
      return React.createElement(
        "svg",
        { width: size, height: size, viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true" },
        React.createElement("circle", { cx: 6.6, cy: 8, r: 2.4, fill: "currentColor" }),
        React.createElement("path", {
          d: "M10.6 4.7a4.9 4.9 0 0 1 0 6.6",
          stroke: "currentColor",
          strokeWidth: 1.4,
          strokeLinecap: "round",
          opacity: 0.85
        }),
        React.createElement("path", {
          d: "M12.7 2.7a7.6 7.6 0 0 1 0 10.6",
          stroke: "currentColor",
          strokeWidth: 1.3,
          strokeLinecap: "round",
          opacity: 0.42
        })
      );
    }

    /** 宿主没装某个 standard source 时的稳定空 hook，保证 hook 调用顺序不变。 */
    function useNothing() {
      return undefined;
    }

    /**
     * 侧栏入口的图标：带活跃数量气泡。
     * 侧栏只把 glyph 渲染进 panelRow，标签由 sidebar 自己渲染，
     * 所以计数只能挂在图标上。
     */
    function ActiveSessionsIcon(props) {
      const useSessionStatus = props.useSessionStatus ?? useNothing;
      const statuses = useSessionStatus((value) => value);
      let running = 0;
      let waiting = 0;
      if (statuses instanceof Map) {
        for (const status of statuses.values()) {
          if (status?.running === true) running += 1;
          else if (pendingKindOf(status) !== undefined) waiting += 1;
        }
      }
      const total = running + waiting;
      const tone = waiting > 0 ? "waiting" : running > 0 ? "running" : undefined;
      const glyph = React.createElement(ActiveSessionsGlyph, { size: props.size });
      if (total === 0) return React.createElement("span", { className: "as-glyph" }, glyph);
      return React.createElement(
        "span",
        { className: "as-glyph" },
        glyph,
        React.createElement(
          "span",
          { className: "as-glyphBadge", "data-tone": tone },
          total > 99 ? "99+" : String(total)
        )
      );
    }
    // #endregion

    // #region 插件管理页里的更新入口
    /**
     * 更新入口在 DSH 插件管理页的「活跃会话更新」标签里，不在面板中重复显示。
     *
     * 只有通过插件管理器从 GitHub 安装、依赖被固定到某个完整 commit 的版本
     * （`BundleInfo.update === 'git'`）才能由 `updateBundle` 原子替换：管理器负责
     * 弹确认、校验新包、保留启用状态、失败时回滚，并在 HMR 可用时重新挂载。
     * 本插件只负责读取 GitHub tag 并在标签页里展示，不在后台自动安装。
     *
     * 发布方式：`package.json.version` 改成新版本并提交，然后打 `vX.Y.Z` 的 tag 推到 GitHub。
     */
    const UPDATE_STATE_IDLE = Object.freeze({
      phase: "idle",
      installed: "",
      latest: "",
      tag: "",
      commit: "",
      error: "",
      errorKind: ""
    });

    /** 解析 `v1.2.3` / `1.2.3-beta.1`（不接受 build metadata：release tag 用不到）。 */
    function parseSemver(raw) {
      if (typeof raw !== "string") return null;
      const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z][0-9A-Za-z.-]*))?$/.exec(raw.trim());
      if (match === null) return null;
      const major = Number(match[1]);
      const minor = Number(match[2]);
      const patch = Number(match[3]);
      if (String(major) !== match[1] || String(minor) !== match[2] || String(patch) !== match[3]) return null;
      const prerelease = match[4] === undefined ? [] : match[4].split(".");
      if (prerelease.some((part) => part === "" || (/^\d+$/.test(part) && part.length > 1 && part.startsWith("0")))) return null;
      const version = major + "." + minor + "." + patch + (prerelease.length > 0 ? "-" + prerelease.join(".") : "");
      return { major, minor, patch, prerelease, version };
    }

    /** SemVer 2.0 优先级比较：数字段 → 预发布标识（数字 < 字母）→ 无预发布 > 有预发布。 */
    function compareSemver(left, right) {
      const core = left.major - right.major || left.minor - right.minor || left.patch - right.patch;
      if (core !== 0) return core < 0 ? -1 : 1;
      const leftPre = left.prerelease;
      const rightPre = right.prerelease;
      if (leftPre.length === 0 || rightPre.length === 0) {
        if (leftPre.length === rightPre.length) return 0;
        return leftPre.length === 0 ? 1 : -1;
      }
      const length = Math.max(leftPre.length, rightPre.length);
      for (let index = 0; index < length; index += 1) {
        const a = leftPre[index];
        const b = rightPre[index];
        if (a === undefined) return -1;
        if (b === undefined) return 1;
        const aNumeric = /^\d+$/.test(a);
        const bNumeric = /^\d+$/.test(b);
        if (aNumeric && bNumeric) {
          const diff = Number(a) - Number(b);
          if (diff !== 0) return diff < 0 ? -1 : 1;
        } else if (aNumeric !== bNumeric) {
          return aNumeric ? -1 : 1;
        } else if (a !== b) {
          return a < b ? -1 : 1;
        }
      }
      return 0;
    }

    async function fetchGitHub(url) {
      if (typeof fetch !== "function") throw new Error("fetch unavailable");
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), UPDATE_FETCH_TIMEOUT_MS);
      try {
        return await fetch(url, {
          headers: { Accept: "application/vnd.github+json" },
          cache: "no-store",
          signal: controller.signal
        });
      } catch (error) {
        if (controller.signal.aborted) throw new Error("GitHub API timeout");
        throw error;
      } finally {
        clearTimeout(timer);
      }
    }

    /** 读取 GitHub 上版本号最高的 semver tag（最多翻 3 页，足够覆盖数百个版本）。 */
    async function readLatestGitHubTag() {
      let best = null;
      for (let page = 1; page <= UPDATE_TAG_PAGES; page += 1) {
        const response = await fetchGitHub(UPDATE_TAGS_URL + "&page=" + page);
        if (!response.ok) throw new Error("GitHub API HTTP " + response.status);
        let data;
        try {
          data = await response.json();
        } catch {
          throw new Error("GitHub API returned invalid JSON");
        }
        if (!Array.isArray(data)) throw new Error("GitHub API returned unexpected data");
        for (const item of data) {
          const parsed = parseSemver(item?.name);
          const commit = typeof item?.commit?.sha === "string" ? item.commit.sha.toLowerCase() : "";
          if (parsed === null || !/^[0-9a-f]{40}$/.test(commit)) continue;
          if (best === null || compareSemver(parsed, best.parsed) > 0) {
            best = { tag: item.name, commit, version: parsed.version, parsed };
          }
        }
        if (data.length < 100) break;
      }
      return best;
    }

    /** 在真正交给 pnpm 之前确认 tag 里的 package.json 版本和 tag 对得上。 */
    async function readTagManifestVersion(tag) {
      const response = await fetchGitHub(UPDATE_CONTENTS_URL + encodeURIComponent(tag));
      if (!response.ok) throw new Error("GitHub API HTTP " + response.status + " (package.json at " + tag + ")");
      let payload;
      try {
        payload = await response.json();
      } catch {
        throw new Error("package.json at " + tag + " is not valid JSON");
      }
      if (payload?.encoding !== "base64" || typeof payload.content !== "string") {
        throw new Error("GitHub API returned package.json at " + tag + " without base64 content");
      }
      let manifest;
      try {
        const binary = atob(payload.content.replace(/\s+/g, ""));
        const bytes = new Uint8Array(binary.length);
        for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
        manifest = JSON.parse(new TextDecoder().decode(bytes));
      } catch {
        throw new Error("package.json at " + tag + " is not valid JSON");
      }
      if (manifest?.name !== BUNDLE_NAME) throw new Error("tag " + tag + " does not contain " + BUNDLE_NAME);
      const parsed = parseSemver(manifest?.version);
      if (parsed === null) throw new Error("tag " + tag + " has an invalid package version");
      return parsed.version;
    }

    function createUpdater(ctx) {
      let state = { ...UPDATE_STATE_IDLE };
      const listeners = new Set();
      let disposed = false;
      let busy = false;

      function publish(patch) {
        if (disposed) return;
        state = { ...state, ...patch };
        for (const listener of Array.from(listeners)) {
          try {
            listener();
          } catch {
            /* 一个订阅者出错不影响其它界面。 */
          }
        }
      }

      function subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      }

      function getSnapshot() {
        return state;
      }

      /** 插件管理器只在宿主装了对应 bundle 时存在；remote 服务是可选读取。 */
      function managerOf() {
        // Client Remote 的 namespace 注册为 `remote.<name>` 服务；同时兼容宿主把它挂到
        // `ctx.remote.<name>` 的写法。两者都缺失时按"没装插件管理器"处理。
        let candidate;
        try {
          candidate = ctx.get("remote.pluginManager");
        } catch {
          candidate = undefined;
        }
        if (candidate === undefined || candidate === null) {
          try {
            candidate = ctx.get("remote")?.pluginManager;
          } catch {
            candidate = undefined;
          }
        }
        if (candidate === undefined || candidate === null) return undefined;
        if (typeof candidate.listBundles !== "function") return undefined;
        return candidate;
      }

      async function check() {
        if (disposed || busy) return;
        busy = true;
        try {
          const remoteManager = managerOf();
          if (remoteManager === undefined) {
            publish({ phase: "error", errorKind: "no-manager", error: "" });
            return;
          }
          publish({ phase: "checking", error: "", errorKind: "" });
          const answer = await remoteManager.listBundles({ names: [BUNDLE_NAME] });
          if (disposed) return;
          if (answer === null || typeof answer !== "object" || answer.ok !== true) {
            const message = typeof answer?.error?.message === "string" ? answer.error.message : "plugin manager listBundles failed";
            throw new Error(message);
          }
          const bundles = Array.isArray(answer.value) ? answer.value : [];
          const bundle = bundles.find((item) => item?.name === BUNDLE_NAME);
          if (bundle === undefined) throw new Error("plugin manager did not list " + BUNDLE_NAME);
          const installedRaw = typeof bundle.version === "string" ? bundle.version : "";
          const installed = parseSemver(installedRaw);
          if (installed === null) throw new Error("installed version is unknown: " + (installedRaw || "none"));
          // 先把安装版本公布出去：后面即使 GitHub 请求失败，标签页仍能显示当前版本。
          publish({ installed: installed.version });

          // 只有固定到 commit 的 Git 安装才能由 DSH 管理器热替换；link/file/仓库范围都不可更新。
          if (bundle.update !== "git") {
            publish({ phase: "unsupported", installed: installed.version, latest: "", tag: "", commit: "", error: "", errorKind: "" });
            return;
          }

          const latest = await readLatestGitHubTag();
          if (disposed) return;
          if (latest === null || compareSemver(latest.parsed, installed) <= 0) {
            publish({
              phase: "up-to-date",
              installed: installed.version,
              latest: installed.version,
              tag: "",
              commit: "",
              error: "",
              errorKind: ""
            });
            return;
          }

          const manifestVersion = await readTagManifestVersion(latest.tag);
          if (disposed) return;
          if (manifestVersion !== latest.version) {
            throw new Error(
              "tag " + latest.tag + " says " + latest.version + " but that tag's package.json has " + manifestVersion
            );
          }

          publish({
            phase: "available",
            installed: installed.version,
            latest: latest.version,
            tag: latest.tag,
            commit: latest.commit,
            error: "",
            errorKind: ""
          });
        } catch (error) {
          if (!disposed) {
            publish({ phase: "error", errorKind: "check", error: errorMessageOf(error), latest: "", tag: "", commit: "" });
          }
        } finally {
          busy = false;
        }
      }

      function dispose() {
        if (disposed) return;
        disposed = true;
        listeners.clear();
      }

      return { getSnapshot, subscribe, check, dispose };
    }

    /** 订阅更新状态；没有 updater（旧 Host 注入）时返回稳定的空闲快照。 */
    function useUpdaterState(updater) {
      const subscribe = React.useCallback(
        (listener) => (typeof updater?.subscribe === "function" ? updater.subscribe(listener) : () => {}),
        [updater]
      );
      const getSnapshot = React.useCallback(
        () =>
          updater !== null && updater !== undefined && typeof updater.getSnapshot === "function"
            ? updater.getSnapshot()
            : UPDATE_STATE_IDLE,
        [updater]
      );
      return React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
    }

    function updateTone(state) {
      switch (state.phase) {
        case "error":
          return "error";
        case "up-to-date":
          return "success";
        case "available":
          return "warn";
        case "checking":
          return "info";
        default:
          return undefined;
      }
    }

    function updateTitle(state, t) {
      const tag = state.tag !== "" ? state.tag : state.latest !== "" ? "v" + state.latest : "";
      switch (state.phase) {
        case "checking":
          return t("update.checking");
        case "up-to-date":
          return t("update.upToDateTitle");
        case "available":
          return t("update.availableTitle", { tag });
        case "unsupported":
          return t("update.unsupportedTitle");
        case "error":
          return t("update.errorTitle");
        default:
          return t("update.idleTitle");
      }
    }

    function updateStatusLabel(state, t) {
      switch (state.phase) {
        case "checking":
          return t("update.status.checking");
        case "up-to-date":
          return t("update.status.upToDate");
        case "available":
          return t("update.status.available");
        case "unsupported":
          return t("update.status.unsupported");
        case "error":
          return t("update.status.error");
        default:
          return t("update.status.idle");
      }
    }

    function updateMessage(state, t) {
      const tag = state.tag !== "" ? state.tag : state.latest !== "" ? "v" + state.latest : "";
      switch (state.phase) {
        case "checking":
          return t("update.checkingDesc");
        case "up-to-date":
          return t("update.upToDateDesc", { version: state.latest !== "" ? state.latest : state.installed });
        case "available":
          return t("update.availableDesc", { tag });
        case "unsupported":
          return t("update.unsupported");
        case "error":
          if (state.errorKind === "no-manager") return t("update.noManager");
          if (String(state.error).includes("HTTP 403")) return t("update.rateLimit");
          return t("update.checkFailed", { msg: state.error });
        default:
          return t("update.idleDesc");
      }
    }

    /**
     * DSH 插件管理页里的「活跃会话更新」标签。
     *
     * 这里只做 GitHub 版本检查与展示；点更新时把目标版本和固定 commit 交给
     * 插件管理器 owner 的 update()，由它打开标准确认框并执行带回滚的安装。
     */
    function PluginUpdatesTab(props) {
      const t = props.t;
      const updater = props.updater;
      const state = useUpdaterState(updater);
      const checking = state.phase === "checking";
      const available = state.phase === "available" && state.latest !== "" && state.commit !== "";
      const unsupported = state.phase === "unsupported";
      const noManager = state.phase === "error" && state.errorKind === "no-manager";
      const tag = state.tag !== "" ? state.tag : state.latest !== "" ? "v" + state.latest : "";
      const title = updateTitle(state, t);
      const message = updateMessage(state, t);
      const statusLabel = updateStatusLabel(state, t);
      const started = React.useRef(false);

      // 第一次打开标签时自动查一次；之后由用户点「检查更新」或「重试」。
      React.useEffect(() => {
        if (started.current) return;
        started.current = true;
        if (state.phase === "idle" && typeof updater?.check === "function") {
          void updater.check();
        }
      }, [state.phase, updater]);

      const renderCheck = (key, primary) =>
        React.createElement(
          "button",
          {
            key,
            type: "button",
            className: "as-pluginUpdateButton",
            "data-variant": primary ? "primary" : "outline",
            disabled: checking || noManager,
            onClick: () => {
              if (typeof updater?.check === "function") void updater.check();
            }
          },
          state.phase === "error" && state.errorKind !== "no-manager" ? t("update.retry") : t("update.check")
        );

      const actions = [];
      if (available) {
        actions.push(
          React.createElement(
            "button",
            {
              key: "update",
              type: "button",
              className: "as-pluginUpdateButton",
              "data-variant": "primary",
              onClick: () => {
                if (typeof props.update === "function") {
                  props.update({
                    packageName: BUNDLE_NAME,
                    version: state.latest,
                    spec: UPDATE_GIT_PREFIX + state.commit
                  });
                }
              }
            },
            t("update.updateTo", { tag })
          )
        );
        actions.push(renderCheck("check", false));
      } else if (!unsupported) {
        actions.push(renderCheck("check", state.phase !== "error"));
      }

      return React.createElement(
        "div",
        { className: "as-pluginUpdate", "data-plugin-tab": "active-sessions-update" },
        React.createElement(
          "header",
          { className: "as-pluginUpdateHead" },
          React.createElement(
            "div",
            { className: "as-pluginUpdateHeadMain" },
            React.createElement("p", { className: "as-pluginUpdateEyebrow" }, t("update.eyebrow")),
            React.createElement("h2", { className: "as-pluginUpdateTitle" }, t("update.tab")),
            React.createElement("p", { className: "as-pluginUpdateSub" }, t("update.subtitle"))
          ),
          state.installed !== ""
            ? React.createElement(
                "div",
                { className: "as-pluginUpdateVersion" },
                React.createElement("span", { className: "as-pluginUpdateVersionLabel" }, t("update.current")),
                React.createElement("strong", { className: "as-pluginUpdateVersionValue" }, "v" + state.installed)
              )
            : null
        ),
        React.createElement(
          "section",
          {
            className: "as-pluginUpdateCard",
            "data-tone": updateTone(state),
            "data-phase": state.phase,
            role: state.phase === "error" ? "alert" : "status",
            "aria-live": state.phase === "error" ? "assertive" : "polite"
          },
          React.createElement(
            "div",
            { className: "as-pluginUpdateCardMain" },
            React.createElement("span", { className: "as-pluginUpdateBadge" }, statusLabel),
            React.createElement("h3", { className: "as-pluginUpdateCardTitle" }, title),
            React.createElement("p", { className: "as-pluginUpdateCardText" }, message),
            unsupported
              ? React.createElement(
                  "div",
                  { className: "as-pluginUpdateHint" },
                  t("update.unsupportedHint", { spec: UPDATE_INSTALL_URL })
                )
              : null
          ),
          actions.length === 0
            ? null
            : React.createElement("div", { className: "as-pluginUpdateActions" }, actions)
        ),
        React.createElement(
          "footer",
          { className: "as-pluginUpdateFoot" },
          React.createElement("span", { className: "as-pluginUpdateFootText" }, t("update.managedBy")),
          typeof props.openPackage === "function"
            ? React.createElement(
                "button",
                {
                  type: "button",
                  className: "as-pluginUpdateLink",
                  onClick: () => props.openPackage(BUNDLE_NAME)
                },
                t("update.openInstalled")
              )
            : null
        )
      );
    }
    // #endregion

    // #region main 面板
    function SegmentedMode({ mode, onChange, t }) {
      const items = [
        ["day", t("mode.day")],
        ["activity", t("mode.activity")]
      ];
      return React.createElement(
        "div",
        { className: "as-modes", role: "group" },
        items.map(([value, label]) =>
          React.createElement(
            "button",
            {
              key: value,
              type: "button",
              className: "as-mode",
              "aria-pressed": mode === value ? "true" : "false",
              onClick: () => onChange(value)
            },
            label
          )
        )
      );
    }

    /** 品牌小标：一条脉冲线，和参考图的字标位对应，但不借用任何现成品牌。 */
    function BrandGlyph() {
      return React.createElement(
        "svg",
        { width: 22, height: 22, viewBox: "0 0 24 24", fill: "none", "aria-hidden": "true" },
        React.createElement("path", {
          d: "M3 12h3.2l1.8-5.2 3.2 10.4 2-7.2 1.4 2H21",
          stroke: "currentColor",
          strokeWidth: 1.8,
          strokeLinecap: "round",
          strokeLinejoin: "round"
        })
      );
    }

    /** 五种状态的线框图标，统一由状态统计卡和会话行共用。 */
    function StateGlyph({ tone }) {
      const base = {
        width: 17,
        height: 17,
        viewBox: "0 0 16 16",
        fill: "none",
        "aria-hidden": "true",
        stroke: "currentColor",
        strokeWidth: 1.55,
        strokeLinecap: "round",
        strokeLinejoin: "round"
      };
      if (tone === "running") {
        return React.createElement(
          "svg",
          base,
          React.createElement("path", { d: "M1.8 8h2.1l1-2.8 1.9 5.6 1.4-4.2.9 1.4h4.1" })
        );
      }
      if (tone === "waiting") {
        return React.createElement(
          "svg",
          base,
          React.createElement("circle", { cx: 8, cy: 8, r: 5.35 }),
          React.createElement("path", { d: "M8 4.9V8l2.05 1.35" })
        );
      }
      if (tone === "failed") {
        return React.createElement(
          "svg",
          base,
          React.createElement("circle", { cx: 8, cy: 8, r: 5.35 }),
          React.createElement("path", { d: "M8 4.9v3.5" }),
          React.createElement("path", { d: "M8 10.9h.01" })
        );
      }
      if (tone === "unread") {
        return React.createElement(
          "svg",
          base,
          React.createElement("path", { d: "M2.7 8.2 4.15 4.2h7.7l1.45 4v3.1a1 1 0 0 1-1 1H3.7a1 1 0 0 1-1-1V8.2Z" }),
          React.createElement("path", { d: "M2.7 8.2h2.75l.85 1.45h3.4l.85-1.45h2.75" })
        );
      }
      return React.createElement(
        "svg",
        base,
        React.createElement("path", { d: "M12.55 9.55A4.7 4.7 0 0 1 6.45 3.45a5.15 5.15 0 1 0 6.1 6.1Z" })
      );
    }

    /** 统计卡右上角的筛选漏斗，明确这张卡点一下是"筛"而不是"看详情"。 */
    function FilterGlyph() {
      return React.createElement(
        "svg",
        { width: 13, height: 13, viewBox: "0 0 14 14", fill: "none", "aria-hidden": "true" },
        React.createElement("path", {
          d: "M2 3h10L8.2 7.5v3.2l-2.4.9V7.5L2 3Z",
          stroke: "currentColor",
          strokeWidth: 1.35,
          strokeLinecap: "round",
          strokeLinejoin: "round"
        })
      );
    }

    function DayBar({ days, onDays, t }) {
      const presets = [
        [1, t("days.today")],
        [3, t("preset.3")],
        [7, t("preset.7")],
        [30, t("preset.30")]
      ];
      return React.createElement(
        "div",
        { className: "as-daybar" },
        presets.map(([value, label]) =>
          React.createElement(
            "button",
            {
              key: value,
              type: "button",
              className: "as-chip",
              "aria-pressed": days === value ? "true" : "false",
              onClick: () => onDays(value)
            },
            label
          )
        ),
        React.createElement(
          "label",
          { className: "as-days" },
          t("days.label"),
          React.createElement("input", {
            type: "number",
            min: 1,
            max: 365,
            step: 1,
            value: String(days),
            "aria-label": t("days.label"),
            onChange: (event) => onDays(event.target.value)
          }),
          t("days.unit")
        )
      );
    }

    function Summary({ counts, t, active, onFilter }) {
      const cells = [
        ["running", t("sum.running"), counts.running],
        ["waiting", t("sum.waiting"), counts.waiting],
        ["failed", t("sum.failed"), counts.failed],
        ["unread", t("sum.unread"), counts.unread],
        ["idle", t("sum.idle"), counts.idle]
      ];
      return React.createElement(
        "div",
        { className: "as-sums", role: "group", "aria-label": t("sum.label") },
        cells.map(([tone, label, value]) => {
          const pressed = active === tone;
          const hint = pressed
            ? t("sum.filter.hide", { label })
            : t("sum.filter.show", { label, n: value });
          return React.createElement(
            "button",
            {
              key: tone,
              type: "button",
              className: "as-sum",
              "data-tone": tone,
              "aria-pressed": pressed ? "true" : "false",
              "aria-label": hint,
              title: hint,
              onClick: () => onFilter(tone)
            },
            React.createElement(
              "span",
              { className: "as-sumIcon", "aria-hidden": "true" },
              React.createElement(StateGlyph, { tone })
            ),
            React.createElement(
              "span",
              { className: "as-sumText" },
              React.createElement("span", { className: "as-sumLabel" }, label),
              React.createElement("b", { className: "as-sumValue" }, String(value))
            ),
            React.createElement(
              "span",
              { className: "as-sumGo", "aria-hidden": "true" },
              React.createElement(FilterGlyph, null)
            )
          );
        })
      );
    }

    function stateName(row, t) {
      if (row.state === "waiting") {
        if (row.pendingKind === "approval") return t("state.approval");
        if (row.pendingKind === "plan-review") return t("state.plan");
        return t("state.question");
      }
      if (row.state === "running") return t("state.running");
      if (row.state === "failed") {
        // 失败的具体成因值得区分：进程中途退出、登录失效，和普通报错
        // 的处置方式完全不同。
        if (row.failureCode === "INTERRUPTED") return t("state.failed.interrupted");
        if (row.failureCode === "ACCOUNT_SIGNED_OUT") return t("state.failed.signedOut");
        return t("state.failed");
      }
      if (row.state === "unread") return t("state.unread");
      return t("state.idle");
    }

    /** 归档图标：带向下箭头的收纳盒，与 DSH 的"归档"语义一致（不是永久删除）。 */
    function ArchiveGlyph() {
      return React.createElement(
        "svg",
        { width: 14, height: 14, viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true" },
        React.createElement("rect", {
          x: 2,
          y: 2.8,
          width: 12,
          height: 3.2,
          rx: 0.8,
          stroke: "currentColor",
          strokeWidth: 1.25
        }),
        React.createElement("path", {
          d: "M3.2 6v6.1a1 1 0 0 0 1 1h7.6a1 1 0 0 0 1-1V6M6.3 9.2h3.4",
          stroke: "currentColor",
          strokeWidth: 1.25,
          strokeLinecap: "round"
        })
      );
    }

    function SessionRow({ row, now, onOpen, onArchive, archiving, useSessionAccess, t }) {
      // 根作用域的标准 Hook `useSessionAccess(id, action)` 给出当前用户能否归档此会话。
      // 宿主没提供该 Hook 时按"不允许"处理，绝不绕过权限只把按钮藏起来。
      const useAccess = typeof useSessionAccess === "function" ? useSessionAccess : useNothing;
      const allowed = useAccess(row.id, "workspace/archiveSession") === true;
      const canArchive = typeof onArchive === "function" && allowed;
      const label = stateName(row, t);
      const meta = [];
      if (row.workspace !== "") meta.push(row.workspace);
      if (row.children > 0) meta.push(t("meta.subagents", { n: row.children }));

      const badgeTone =
        row.state === "waiting"
          ? "waiting"
          : row.state === "unread"
            ? "unread"
            : row.state === "failed"
              ? "failed"
              : "running";

      // 失败时把 Host 记录的错误原文带出来，省得每次都要点进去才知道错在哪。
      const tip =
        row.state === "failed" && row.failureMessage !== ""
          ? row.title + " — " + label + "：" + row.failureMessage
          : row.title + " — " + label;

      return React.createElement(
        "div",
        {
          className: "as-row",
          "data-state": row.state
        },
        React.createElement(
          "button",
          {
            type: "button",
            className: "as-rowOpen",
            title: tip,
            onClick: () => onOpen(row),
            "aria-label": tip
          },
          React.createElement(
            "span",
            { className: "as-stateIcon", "data-state": row.state, "aria-hidden": "true" },
            React.createElement(StateGlyph, { tone: row.state })
          ),
          React.createElement(
            "span",
            { className: "as-main" },
            React.createElement("span", { className: "as-rowtitle" }, row.title),
            meta.length === 0
              ? null
              : React.createElement(
                "span",
                { className: "as-rowmeta" },
                meta.map((part, index) =>
                  React.createElement(
                    React.Fragment,
                    { key: index },
                    index > 0 ? React.createElement("i", null, "·") : null,
                    React.createElement("span", null, part)
                  )
                )
              ),
            row.state === "failed" && row.failureMessage !== ""
              ? React.createElement("span", { className: "as-failMsg" }, row.failureMessage)
              : null
          ),
          React.createElement(
            "span",
            { className: "as-tail" },
            row.state === "idle"
              ? null
              : React.createElement("span", { className: "as-badge", "data-tone": badgeTone }, label),
            row.current
              ? React.createElement("span", { className: "as-badge", "data-tone": "muted" }, t("meta.current"))
              : null,
            React.createElement("span", { className: "as-time" }, relTime(row.updatedAt, now, t))
          )
        ),
        canArchive
          ? React.createElement(
              "button",
              {
                type: "button",
                className: "as-rowAction",
                disabled: archiving === true,
                "aria-label": t("row.archive.aria", { title: row.title }),
                "aria-busy": archiving === true ? "true" : undefined,
                title: archiving === true ? t("row.archive.pending") : t("row.archive.hint"),
                onClick: () => onArchive(row)
              },
              React.createElement(ArchiveGlyph, null)
            )
          : null
      );
    }

    function Group({ tone, label, rows, now, onOpen, onArchive, archivingIds, useSessionAccess, t }) {
      if (rows.length === 0) return null;
      return React.createElement(
        "section",
        { className: "as-group", "data-tone": tone },
        React.createElement(
          "h2",
          { className: "as-grouphead" },
          React.createElement("span", { className: "as-groupDot", "aria-hidden": "true" }),
          label,
          React.createElement("em", null, String(rows.length))
        ),
        rows.map((row) =>
          React.createElement(SessionRow, {
            key: row.id,
            row,
            now,
            onOpen,
            onArchive,
            archiving: archivingIds instanceof Set && archivingIds.has(row.id),
            useSessionAccess,
            t
          })
        )
      );
    }

    /** 一个放大镜图标，避免为它引入额外依赖。 */
    function SearchGlyph() {
      return React.createElement(
        "svg",
        { width: 14, height: 14, viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true" },
        React.createElement("circle", { cx: 7, cy: 7, r: 4.2, stroke: "currentColor", strokeWidth: 1.5 }),
        React.createElement("path", {
          d: "m10.2 10.2 3 3",
          stroke: "currentColor",
          strokeWidth: 1.5,
          strokeLinecap: "round"
        })
      );
    }

    /**
     * 搜索栏：一个输入框 + 一个「搜上下文」开关。
     *
     * 默认只在标题上过滤（纯本地、零延迟、不打扰 Host）。打开开关才走
     * `session/search` 去翻消息正文——那是带工作预算的服务端查询，应该由
     * 用户显式要求，而不是每敲一个字就发一次。
     */
    function SearchBar({ query, onQuery, contentMode, onContentMode, searching, t }) {
      const inputRef = React.useRef(null);

      // Esc 清空；Ctrl/Cmd+K 聚焦（与左侧栏的搜索习惯保持一致）
      React.useEffect(() => {
        const onKey = (event) => {
          if (event.key === "Escape" && document.activeElement === inputRef.current) {
            onQuery("");
          }
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
      }, [onQuery]);

      return React.createElement(
        "div",
        { className: "as-searchbar" },
        React.createElement(
          "div",
          { className: "as-searchbox" },
          React.createElement("span", { className: "as-searchIcon" }, React.createElement(SearchGlyph, null)),
          React.createElement("input", {
            ref: inputRef,
            type: "search",
            value: query,
            placeholder: contentMode ? t("search.placeholderContent") : t("search.placeholder"),
            "aria-label": contentMode ? t("search.placeholderContent") : t("search.placeholder"),
            onChange: (event) => onQuery(event.target.value)
          }),
          query === ""
            ? null
            : React.createElement(
                "button",
                {
                  type: "button",
                  className: "as-searchClear",
                  "aria-label": t("search.clear"),
                  title: t("search.clear"),
                  onClick: () => {
                    onQuery("");
                    inputRef.current?.focus();
                  }
                },
                "×"
              )
        ),
        React.createElement(
          "button",
          {
            type: "button",
            className: "as-searchToggle",
            "aria-pressed": contentMode ? "true" : "false",
            onClick: () => onContentMode(!contentMode)
          },
          contentMode ? t("search.mode.content") : t("search.mode.title")
        ),
        searching ? React.createElement("span", { className: "as-searchState" }, t("search.searching")) : null
      );
    }

    /** 内容搜索命中的行：在标题下面补一段原文片段，并高亮关键词。 */
    function SnippetRow({ row, snippet, normalized, now, onOpen, onArchive, archiving, useSessionAccess, t }) {
      const label = stateName(row, t);
      const useAccess = typeof useSessionAccess === "function" ? useSessionAccess : useNothing;
      const allowed = useAccess(row.id, "workspace/archiveSession") === true;
      const canArchive = typeof onArchive === "function" && allowed;
      return React.createElement(
        "div",
        {
          className: "as-row"
        },
        React.createElement(
          "button",
          {
            type: "button",
            className: "as-rowOpen",
            title: row.title + " — " + label,
            onClick: () => onOpen(row),
            "aria-label": row.title + " · " + label
          },
          React.createElement(
            "span",
            { className: "as-stateIcon", "data-state": row.state, "aria-hidden": "true" },
            React.createElement(StateGlyph, { tone: row.state })
          ),
          React.createElement(
            "span",
            { className: "as-main" },
            React.createElement("span", { className: "as-rowtitle" }, row.title),
            React.createElement(
              "span",
              { className: "as-rowmeta" },
              row.workspace === "" ? null : React.createElement("span", null, row.workspace)
            ),
            React.createElement(
              "span",
              { className: "as-snippet", "aria-label": t("search.snippetLabel") },
              highlightParts(snippet, normalized).map((part, index) =>
                part.hit
                  ? React.createElement("mark", { key: index }, part.text)
                  : React.createElement(React.Fragment, { key: index }, part.text)
              )
            )
          ),
          React.createElement(
            "span",
            { className: "as-tail" },
            row.state === "idle"
              ? null
              : React.createElement(
                  "span",
                  {
                    className: "as-badge",
                    "data-tone":
                      row.state === "waiting"
                        ? "waiting"
                        : row.state === "unread"
                          ? "unread"
                          : row.state === "failed"
                            ? "failed"
                            : "running"
                  },
                  label
                ),
            React.createElement("span", { className: "as-time" }, relTime(row.updatedAt, now, t))
          )
        ),
        canArchive
          ? React.createElement(
              "button",
              {
                type: "button",
                className: "as-rowAction",
                disabled: archiving === true,
                "aria-label": t("row.archive.aria", { title: row.title }),
                "aria-busy": archiving === true ? "true" : undefined,
                title: archiving === true ? t("row.archive.pending") : t("row.archive.hint"),
                onClick: () => onArchive(row)
              },
              React.createElement(ArchiveGlyph, null)
            )
          : null
      );
    }

    /** 筛选后没有结果时的空状态：说明原因，并给一个回到全部会话的出口。 */
    function EmptyFiltered({ message, onClear, t }) {
      return React.createElement(
        "div",
        { className: "as-empty as-emptyFilter" },
        React.createElement("div", null, message),
        React.createElement(
          "button",
          { type: "button", className: "as-linkButton", onClick: onClear },
          t("filter.clear")
        )
      );
    }

    /**
     * "仍有工作在进行"的归档确认框。
     *
     * DSH 的普通归档会拒绝还有工作的会话，并带回正在运行的工作清单；用户确认后
     * 才带 `stopActivity: true` 重新请求。确认框跟随宿主 Modal 的基本行为：
     * role=dialog + aria-modal、打开时聚焦确认按钮、Esc 取消（忙碌时不可关）、
     * 关闭后把焦点还给之前的元素。
     */
    function ArchiveConfirmDialog(props) {
      const t = props.t;
      const request = props.request;
      const busy = props.busy === true;
      const confirmRef = React.useRef(null);
      const busyRef = React.useRef(busy);
      const cancelRef = React.useRef(props.onCancel);
      busyRef.current = busy;
      cancelRef.current = props.onCancel;

      React.useEffect(() => {
        const previous = document.activeElement;
        confirmRef.current?.focus();
        return () => {
          if (previous !== null && previous !== undefined && typeof previous.focus === "function" && document.contains(previous)) {
            try {
              previous.focus();
            } catch {
              /* 焦点落点已经不可聚焦时保持现状，不打断操作。 */
            }
          }
        };
      }, []);

      React.useEffect(() => {
        const onKey = (event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          if (!busyRef.current) cancelRef.current();
        };
        document.addEventListener("keydown", onKey, true);
        return () => document.removeEventListener("keydown", onKey, true);
      }, []);

      const activity = Array.isArray(request.activity) ? request.activity : [];
      return React.createElement(
        "div",
        {
          className: "as-dialogBackdrop",
          onMouseDown: (event) => {
            if (event.target === event.currentTarget && !busy) props.onCancel();
          }
        },
        React.createElement(
          "div",
          {
            className: "as-dialog",
            role: "dialog",
            "aria-modal": "true",
            "aria-labelledby": "as-confirm-title",
            "aria-describedby": "as-confirm-desc"
          },
          React.createElement("h3", { id: "as-confirm-title" }, t("archive.confirm.title")),
          React.createElement(
            "p",
            { id: "as-confirm-desc" },
            t("archive.confirm.desc", { title: request.row.title })
          ),
          activity.length === 0
            ? null
            : React.createElement(
                "div",
                { className: "as-dialogActivity" },
                React.createElement("h4", null, t("archive.confirm.activity")),
                React.createElement(
                  "ul",
                  null,
                  activity.map((entry, index) =>
                    React.createElement("li", { key: String(entry?.kind ?? "work") + "-" + index }, activityLine(entry, t))
                  )
                )
              ),
          busy
            ? React.createElement(
                "div",
                { className: "as-dialogStatus", role: "status" },
                t("archive.confirm.pending")
              )
            : null,
          props.error !== ""
            ? React.createElement("div", { className: "as-dialogError", role: "alert" }, props.error)
            : null,
          React.createElement(
            "div",
            { className: "as-dialogActions" },
            React.createElement(
              "button",
              {
                type: "button",
                className: "as-button",
                disabled: busy,
                onClick: props.onCancel
              },
              t("archive.confirm.cancel")
            ),
            React.createElement(
              "button",
              {
                ref: confirmRef,
                type: "button",
                className: "as-button",
                "data-variant": "danger",
                disabled: busy,
                onClick: props.onConfirm
              },
              t("archive.confirm.action")
            )
          )
        )
      );
    }

    /**
     * 右栏的工作区分布。只对当前视图里已有的会话做聚合，不新增任何数据源；
     * 每个工作区按"待处理 > 失败 > 运行中 > 未查看 > 空转"的顺序标注最需要
    * 先看的状态。名称过长时省略，完整名称放在 title 里。
     */
    function WorkspaceBreakdown({ rows, ready, t }) {
      const breakdown = React.useMemo(() => {
        const order = ["waiting", "failed", "running", "unread", "idle"];
        const entries = new Map();
        for (const row of rows) {
          const name = row.workspace === "" ? t("workspace.none") : row.workspace;
          let entry = entries.get(name);
          if (entry === undefined) {
            entry = { name, total: 0, counts: { running: 0, waiting: 0, failed: 0, unread: 0, idle: 0 } };
            entries.set(name, entry);
          }
          entry.total += 1;
          if (Object.prototype.hasOwnProperty.call(entry.counts, row.state)) entry.counts[row.state] += 1;
        }
        const sorted = Array.from(entries.values())
          .map((entry) => ({
            ...entry,
            tone: order.find((state) => entry.counts[state] > 0) ?? "idle"
          }))
          .sort(
            (left, right) =>
              order.indexOf(left.tone) - order.indexOf(right.tone) ||
              right.total - left.total ||
              left.name.localeCompare(right.name)
          );
        // 只展开前四个；多出来的工作区明说数量，避免"分布"看起来像全量。
        return { items: sorted.slice(0, 4), remaining: Math.max(0, sorted.length - 4) };
      }, [rows, t]);
      const items = breakdown.items;
      const toneLabels = {
        running: t("sum.running"),
        waiting: t("sum.waiting"),
        failed: t("sum.failed"),
        unread: t("sum.unread"),
        idle: t("sum.idle")
      };

      return React.createElement(
        "section",
        { className: "as-sideCard", "aria-label": t("workspace.title") },
        React.createElement(
          "div",
          { className: "as-sideHead" },
          React.createElement("h2", { className: "as-sideTitle" }, t("workspace.title")),
          React.createElement("span", { className: "as-sideScope" }, t("workspace.scope"))
        ),
        !ready
          ? React.createElement("div", { className: "as-sideEmpty" }, t("loading"))
          : items.length === 0
            ? React.createElement("div", { className: "as-sideEmpty" }, t("workspace.empty"))
            : React.createElement(
                "div",
                { className: "as-wsList" },
                items.map((entry) =>
                  React.createElement(
                    "div",
                    { key: entry.name, className: "as-wsItem", "data-tone": entry.tone },
                    React.createElement(
                      "span",
                      { className: "as-wsAvatar", "aria-hidden": "true" },
                      (Array.from(entry.name.trim())[0] ?? "•").toUpperCase()
                    ),
                    React.createElement(
                      "span",
                      { className: "as-wsMain" },
                      React.createElement("span", { className: "as-wsName", title: entry.name }, entry.name),
                      React.createElement("span", { className: "as-wsMeta" }, t("workspace.count", { n: entry.total }))
                    ),
                    React.createElement("span", { className: "as-wsBadge" }, toneLabels[entry.tone])
                  )
                )
              ),
        breakdown.remaining > 0
          ? React.createElement("p", { className: "as-sideMore" }, t("workspace.more", { n: breakdown.remaining }))
          : null,
        React.createElement("p", { className: "as-sideFoot" }, t("workspace.hint"))
      );
    }

    /** main 槽位里的面板本体。 */
    function ActiveSessionsPanel(props) {
      const t = props.t;
      const useSessions = props.useSessions ?? useNothing;
      const useSessionStatus = props.useSessionStatus ?? useNothing;
      const useWorkspaces = props.useWorkspaces ?? useNothing;
      const openSession = props.openSession;
      const archiveSession = props.archiveSession;

      const [settings, setSettings] = React.useState(readSettings);
      const [now, setNow] = React.useState(() => Date.now());
      // 统计栏筛选：null = 显示全部；否则只显示该状态的会话。
      const [statusFilter, setStatusFilter] = React.useState(null);
      // 正在归档的会话 id（行级按钮转禁用态），以及"仍有工作"的确认请求。
      const [archivingIds, setArchivingIds] = React.useState(() => new Set());
      const [archiveRequest, setArchiveRequest] = React.useState(null);
      const [archiveError, setArchiveError] = React.useState("");
      const [archiveNotice, setArchiveNotice] = React.useState(null);

      // 相对时间会自然过期，"今天"的边界也会跨过去；30 秒重算一次足够。
      React.useEffect(() => {
        const timer = window.setInterval(() => setNow(Date.now()), TICK_MS);
        return () => window.clearInterval(timer);
      }, []);

      const update = React.useCallback((patch) => {
        setSettings((previous) => {
          const next = { ...previous, ...patch };
          next.days = clampDays(next.days);
          writeSettings(next);
          return next;
        });
      }, []);

      const list = useSessions((value) => value);
      const statuses = useSessionStatus((value) => value);
      const workspaces = useWorkspaces((value) => value);

      const search = useSessionSearch(props.searchSessions);
      const { query, setQuery, contentMode, setContentMode, searchState, normalized } = search;
      const built = React.useMemo(
        () =>
          buildRows({
            list,
            statuses,
            workspaces,
            now,
            mode: settings.mode,
            days: settings.days,
            t
          }),
        [list, statuses, workspaces, now, settings.mode, settings.days, t]
      );

      const counts = { running: 0, waiting: 0, failed: 0, unread: 0, idle: 0 };
      for (const row of built.rows) counts[row.state] += 1;

      // 老会话的结局不在缓存里，按需补读一小批（见 useOutcomeBackfill）。
      useOutcomeBackfill(built.rows, props.refreshProjections);

      // 统计栏点哪个状态，就只看哪个状态。counts 仍然按整份当前视图计算，
      // 所以筛选后其它数字不会变成 0，随时可以切到另一个状态。
      const visibleRows = React.useMemo(
        () => (statusFilter === null ? built.rows : built.rows.filter((row) => row.state === statusFilter)),
        [built.rows, statusFilter]
      );
      const of = (state) => visibleRows.filter((row) => row.state === state);

      const hasQuery = normalized !== "";
      const titleHits = hasQuery ? matchesByTitle(visibleRows, normalized) : visibleRows;

      // 内容搜索的命中只带 {sessionId, snippet}，其余展示信息仍取总览行；
      // 总览里没有的会话（时间窗外的旧会话）用列表快照兜底，保证也能搜到。
      const contentRows = React.useMemo(
        () =>
          contentMode
            ? buildContentRows({
                hits: search.contentHits,
                rows: built.rows,
                list,
                statuses,
                workspaces,
                t
              })
            : [],
        [contentMode, search.contentHits, built.rows, list, statuses, workspaces, t]
      );
      const visibleContentRows = React.useMemo(
        () => (statusFilter === null ? contentRows : contentRows.filter(({ row }) => row.state === statusFilter)),
        [contentRows, statusFilter]
      );

      const activeLabel = statusFilter === null ? "" : groupLabelOf(statusFilter, t);
      const filterCount = hasQuery
        ? contentMode
          ? visibleContentRows.length
          : titleHits.length
        : visibleRows.length;

      const groups = [
        ["running", t("group.running"), of("running")],
        ["waiting", t("group.waiting"), of("waiting")],
        ["failed", t("group.failed"), of("failed")],
        ["unread", t("group.unread"), of("unread")]
      ];
      if (settings.mode === "day") groups.push(["idle", t("group.idle"), of("idle")]);

      const clearFilter = React.useCallback(() => setStatusFilter(null), []);
      const toggleFilter = React.useCallback((state) => {
        setStatusFilter((current) => (current === state ? null : state));
      }, []);

      const onOpen = React.useCallback(
        (row) => {
          if (typeof openSession === "function") openSession(row.id);
        },
        [openSession]
      );

      /**
       * 归档一个会话（DSH 唯一的"从列表移除"语义：保留日志、可恢复）。
       *
       * 先普通归档；如果 Host 用 workspace/session-active 拒绝，说明还有正在
       * 进行的工作，把清单交给确认框，用户点"停止并归档"后才带 stopActivity。
       */
      const onArchive = React.useCallback(
        (row, stopActivity) => {
          if (typeof archiveSession !== "function") {
            setArchiveNotice({ tone: "error", text: t("archive.unavailable") });
            return Promise.resolve(false);
          }
          setArchivingIds((previous) => {
            const next = new Set(previous);
            next.add(row.id);
            return next;
          });
          setArchiveNotice(null);
          setArchiveError("");
          return Promise.resolve()
            .then(() => archiveSession(row.id, stopActivity === true ? { stopActivity: true } : undefined))
            .then(() => {
              setArchiveRequest(null);
              setArchiveNotice({ tone: "success", text: t("archive.done", { title: row.title }) });
              return true;
            })
            .catch((error) => {
              if (stopActivity !== true) {
                const activity = activeSessionActivityOf(error);
                if (activity !== undefined) {
                  // 普通归档被"还有工作"拒绝：展示工作清单，等用户决定是否先停止。
                  setArchiveRequest({ row, activity });
                  return false;
                }
              }
              const message = errorMessageOf(error);
              if (stopActivity === true) {
                setArchiveError(message);
              } else {
                setArchiveRequest(null);
                setArchiveNotice({ tone: "error", text: t("archive.failed", { msg: message }) });
              }
              return false;
            })
            .finally(() => {
              setArchivingIds((previous) => {
                const next = new Set(previous);
                next.delete(row.id);
                return next;
              });
            });
        },
        [archiveSession, t]
      );

      const cancelArchive = React.useCallback(() => {
        setArchiveRequest(null);
        setArchiveError("");
      }, []);

      const emptyText =
        settings.mode === "activity"
          ? t("empty.activity")
          : settings.days === 1
            ? t("empty.dayOne")
            : t("empty.day", { n: settings.days });

      let body;
      if (!built.ready) {
        body = React.createElement("div", { className: "as-empty" }, t("loading"));
      } else if (contentMode && hasQuery) {
        // —— 上下文搜索结果 ——
        if (searchState.status === "searching") {
          body = React.createElement("div", { className: "as-empty" }, t("search.searching"));
        } else if (searchState.status === "error") {
          body = React.createElement(
            "div",
            { className: "as-empty as-searchState", "data-tone": "error" },
            t("search.error", { msg: searchState.error })
          );
        } else if (contentRows.length === 0) {
          body = React.createElement("div", { className: "as-empty" }, t("search.noContent", { q: query.trim() }));
        } else if (visibleContentRows.length === 0) {
          body = React.createElement(EmptyFiltered, {
            message: t("filter.noContent", { q: query.trim() }),
            onClear: clearFilter,
            t
          });
        } else {
          body = React.createElement(
            React.Fragment,
            null,
            React.createElement(
              "div",
              { className: "as-searchState" },
              t("search.resultCount", { n: visibleContentRows.length }),
              searchState.hasMore ? " · " + t("search.partial", { n: visibleContentRows.length }) : ""
            ),
            React.createElement(
              "section",
              { className: "as-group" },
              visibleContentRows.map(({ row, snippet }) =>
                React.createElement(SnippetRow, {
                  key: row.id,
                  row,
                  snippet,
                  normalized,
                  now,
                  onOpen,
                  onArchive,
                  archiving: archivingIds.has(row.id),
                  useSessionAccess: props.useSessionAccess,
                  t
                })
              )
            )
          );
        }
      } else if (hasQuery) {
        // —— 标题搜索结果 ——
        if (titleHits.length === 0) {
          body =
            statusFilter !== null && matchesByTitle(built.rows, normalized).length > 0
              ? React.createElement(EmptyFiltered, {
                  message: t("filter.noTitle", { q: query.trim() }),
                  onClear: clearFilter,
                  t
                })
              : React.createElement("div", { className: "as-empty" }, t("search.noTitle", { q: query.trim() }));
        } else {
          body = React.createElement(
            React.Fragment,
            null,
            React.createElement(
              "div",
              { className: "as-searchState" },
              t("search.resultCount", { n: titleHits.length })
            ),
            React.createElement(
              "section",
              { className: "as-group" },
              titleHits.map((row) =>
                React.createElement(SessionRow, {
                  key: row.id,
                  row,
                  now,
                  onOpen,
                  onArchive,
                  archiving: archivingIds.has(row.id),
                  useSessionAccess: props.useSessionAccess,
                  t
                })
              )
            )
          );
        }
      } else if (built.rows.length === 0) {
        body = React.createElement("div", { className: "as-empty" }, emptyText);
      } else if (statusFilter !== null && visibleRows.length === 0) {
        body = React.createElement(EmptyFiltered, {
          message: t("filter.empty", { label: activeLabel }),
          onClear: clearFilter,
          t
        });
      } else if (statusFilter !== null) {
        body = React.createElement(Group, {
          key: statusFilter,
          tone: statusFilter,
          label: activeLabel,
          rows: visibleRows,
          now,
          onOpen,
          onArchive,
          archivingIds,
          useSessionAccess: props.useSessionAccess,
          t
        });
      } else {
        body = groups.map(([key, label, rows]) =>
          React.createElement(Group, {
            key,
            tone: key,
            label,
            rows,
            now,
            onOpen,
            onArchive,
            archivingIds,
            useSessionAccess: props.useSessionAccess,
            t
          })
        );
      }

      const dateLabel = React.useMemo(() => {
        try {
          return new Intl.DateTimeFormat(undefined, {
            month: "long",
            day: "numeric",
            weekday: "short"
          }).format(new Date(now));
        } catch {
          return "";
        }
      }, [now]);
      const pageCount = built.ready ? filterCount : undefined;
      const modeHint = settings.mode === "day" ? t("mode.day.hint") : t("mode.activity.hint");

      return React.createElement(
        "div",
        { className: "as-root" },
        React.createElement(
          "div",
          { className: "as-canvas" },
          React.createElement(
            "header",
            { className: "as-topbar" },
            React.createElement(
              "div",
              { className: "as-brand" },
              React.createElement(
                "span",
                { className: "as-brandMark", "aria-hidden": "true" },
                React.createElement(BrandGlyph, null)
              ),
              React.createElement(
                "span",
                { className: "as-brandName" },
                "session",
                React.createElement("b", null, "pulse")
              )
            ),
            React.createElement(
              "div",
              { className: "as-topActions" },
              React.createElement(
                "span",
                { className: "as-live" },
                React.createElement("i", { className: "as-liveDot", "aria-hidden": "true" }),
                t("hero.live")
              ),
              React.createElement(SegmentedMode, {
                mode: settings.mode,
                onChange: (mode) => {
                  // 切换视角后「空转」等状态在另一视角下可能不再成立，先回到全部列表。
                  setStatusFilter(null);
                  update({ mode });
                },
                t
              })
            )
          ),
          React.createElement(
            "section",
            { className: "as-hero" },
            React.createElement(
              "div",
              { className: "as-heroMain" },
              React.createElement("p", { className: "as-eyebrow" }, t("hero.eyebrow")),
              React.createElement("h1", { className: "as-title" }, t("title")),
              React.createElement("p", { className: "as-sub" }, modeHint)
            ),
            React.createElement(
              "div",
              { className: "as-heroSide" },
              React.createElement("span", { className: "as-heroDate" }, dateLabel),
              React.createElement("span", { className: "as-heroHint" }, t("refresh.hint"))
            )
          ),
          built.ready
            ? React.createElement(Summary, {
                counts,
                t,
                active: statusFilter,
                onFilter: toggleFilter
              })
            : null,
          React.createElement(
            "div",
            { className: "as-tools" },
            settings.mode === "day"
              ? React.createElement(DayBar, { days: settings.days, onDays: (days) => update({ days }), t })
              : null,
            React.createElement(SearchBar, {
              query,
              onQuery: setQuery,
              contentMode,
              onContentMode: setContentMode,
              searching: contentMode && searchState.status === "searching",
              t
            })
          ),
          statusFilter !== null && built.ready
            ? React.createElement(
                "div",
                { className: "as-filterbar", role: "status" },
                React.createElement("span", null, t("filter.active", { label: activeLabel, n: filterCount })),
                React.createElement(
                  "button",
                  { type: "button", className: "as-filterClear", onClick: clearFilter },
                  t("filter.clear")
                )
              )
            : null,
          contentMode && !hasQuery
            ? React.createElement("div", { className: "as-searchState" }, t("search.contentHint"))
            : null,
          archiveNotice === null
            ? null
            : React.createElement(
                "div",
                {
                  className: "as-notice",
                  "data-tone": archiveNotice.tone,
                  role: archiveNotice.tone === "error" ? "alert" : "status"
                },
                React.createElement("span", null, archiveNotice.text),
                React.createElement(
                  "button",
                  {
                    type: "button",
                    className: "as-noticeDismiss",
                    "aria-label": t("notice.dismiss"),
                    title: t("notice.dismiss"),
                    onClick: () => setArchiveNotice(null)
                  },
                  "×"
                )
              ),
          React.createElement(
            "div",
            { className: "as-grid" },
            React.createElement(
              "section",
              { className: "as-board", "aria-label": t("list.title") },
              React.createElement(
                "div",
                { className: "as-boardHead" },
                React.createElement(
                  "div",
                  null,
                  React.createElement("p", { className: "as-cardEyebrow" }, t("list.eyebrow")),
                  React.createElement("h2", { className: "as-cardTitle" }, t("list.title")),
                  React.createElement("p", { className: "as-cardHint" }, t("list.hint"))
                ),
                pageCount === undefined
                  ? null
                  : React.createElement("span", { className: "as-countPill" }, t("list.count", { n: pageCount }))
              ),
              React.createElement("div", { className: "as-boardBody" }, body)
            ),
            React.createElement(
              "aside",
              { className: "as-rail" },
              React.createElement(WorkspaceBreakdown, { rows: built.rows, ready: built.ready, t })
            )
          )
        ),
        archiveRequest === null
          ? null
          : React.createElement(ArchiveConfirmDialog, {
              key: archiveRequest.row.id,
              request: archiveRequest,
              busy: archivingIds.has(archiveRequest.row.id),
              error: archiveError,
              onCancel: cancelArchive,
              onConfirm: () => {
                void onArchive(archiveRequest.row, true);
              },
              t
            })
      );
    }
    /**
     * 造一个"把工作区活跃数写到侧栏行上"的写入器。
     *
     * ui-workspace 的工作区行没有任何可用于挂载内容的 slot（只有会话行有
     * leading / trailing / hover 三个），所以这里不去改它的 React 树，而是
     * 在渲染之后给行元素打 data-as-count / data-as-tone，由本插件的 CSS
     * 用 ::after 把角标画出来。
     *
     * 在 DOM 上做代理总是有点脆：行元素靠 `data-row-key="workspace:<key>"`
     * 定位，这个属性是 ui-workspace 自己为拖拽和菜单加的稳定标识。找不到
     * 目标行时静默跳过——角标消失好过抛错。
     *
     * @param ctx cordis client context（用来把清理挂到 fiber 上）
     * @returns 接收 counts 的写入器
     */
    function createWorkspaceBadgeWriter(ctx) {
      let latest = new Map();

      const paint = () => {
        const rows = document.querySelectorAll('[data-row-key^="workspace:"]');
        for (const row of rows) {
          const key = (row.getAttribute("data-row-key") ?? "").slice("workspace:".length);
          const entry = latest.get(key);
          const total = entry === undefined ? 0 : entry.running + entry.waiting;
          if (total === 0) {
            row.removeAttribute("data-as-count");
            row.removeAttribute("data-as-tone");
            continue;
          }
          row.setAttribute("data-as-count", total > 99 ? "99+" : String(total));
          row.setAttribute("data-as-tone", entry.waiting > 0 ? "waiting" : "running");
        }
      };

      // ui-workspace 展开工作区、切换视图时都会插入新行，所以除了数据变化时
      // 主动重画，再挂一个窄范围的观察器兜住"行是新的、数据是旧的"这种时刻。
      let scheduled = false;
      const observer =
        typeof MutationObserver === "undefined"
          ? undefined
          : new MutationObserver(() => {
              if (scheduled) return;
              scheduled = true;
              requestAnimationFrame(() => {
                scheduled = false;
                paint();
              });
            });

      const attach = () => {
        const tree = document.querySelector('[role="tree"]');
        if (tree === null || observer === undefined) return;
        observer.observe(tree, { childList: true, subtree: true });
      };
      attach();

      ctx.effect(
        () => () => {
          observer?.disconnect();
        },
        "active-sessions: workspace badge observer"
      );

      return (counts) => {
        latest = counts;
        paint();
      };
    }

    /** 把一个会话已经算好的状态归到它所属的工作区上。 */
    function workspaceCounts(rows, workspaces) {
      const owner = new Map();
      for (const workspace of workspaces ?? []) {
        for (const id of workspace.sessionIds ?? []) owner.set(id, workspace.workspaceId);
      }
      const counts = new Map();
      for (const row of rows) {
        const key = owner.get(row.id);
        if (key === undefined) continue;
        const entry = counts.get(key) ?? { running: 0, waiting: 0 };
        if (row.state === "running") entry.running += 1;
        else if (row.state === "waiting") entry.waiting += 1;
        counts.set(key, entry);
      }
      return counts;
    }

    /**
     * 一个不渲染任何界面的旁观者，挂在 `shell.overlay` 里：
     * 每次会话状态变化时重算各工作区的活跃数，写回侧栏的工作区行。
     */
    function WorkspaceBadgeBridge(props) {
      const useSessions = props.useSessions ?? useNothing;
      const useSessionStatus = props.useSessionStatus ?? useNothing;
      const useWorkspaces = props.useWorkspaces ?? useNothing;
      const write = props.writeBadges;

      const list = useSessions((value) => value);
      const statuses = useSessionStatus((value) => value);
      const workspaces = useWorkspaces((value) => value);

      const counts = React.useMemo(() => {
        // 角标只回答"这个工作区里有几个在等我/在跑"，与面板的时间窗无关，
        // 所以固定用按活跃口径，并同样跳过子代理、空白和已归档会话。
        const built = buildRows({
          list,
          statuses,
          workspaces,
          now: Date.now(),
          mode: "activity",
          days: 1,
          t: (key) => key
        });
        return workspaceCounts(built.rows, workspaces?.items);
      }, [list, statuses, workspaces]);

      React.useEffect(() => {
        if (typeof write === "function") write(counts);
      }, [counts, write]);

      return null;
    }

    // #endregion

    // #region 注册
    /** 依赖的 Client 服务：slot 系统、词典、会话对象层、工作区投影。 */
    const inject = ["slots", "locale", "sessions", "workspaces", "uiWorkspace"];

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), "active-sessions: dictionaries");
      const t = ctx.locale.bind(NS);
      // 更新检查只在插件管理页的标签里展示；不启动后台轮询，也不绕过管理器确认直接安装。
      const updater = createUpdater(ctx);
      ctx.effect(() => () => updater.dispose(), "active-sessions: updater");

      // 两个入口共用的动作：打开会话、搜索正文。
      const openSession = (sessionId) => {
        ctx.get("uiWorkspace")?.openSession(sessionId);
      };
      // 上下文搜索：走 Host 的 session/search（翻消息正文），与左侧栏内置
      // 搜索同源。失败时把错误抛给调用方显示。
      const searchSessions = async (query, signal) => {
        const sessions = ctx.get("sessions");
        if (sessions === undefined) throw new Error("sessions service unavailable");
        const result = await sessions.search(query, signal);
        if (!result.ok) throw new Error(result.error?.message ?? "search failed");
        return result.value;
      };

      // 侧栏入口：order 取负值，排在 插件(0) / 自动化(10) / 上下文(20) 之前，
      // 也就是整个面板列表最上面、紧挨"新会话"。
      ctx.slots.inject("sidebar.panellist", () =>
        ctx.slots.register(
          {
            name: "sidebar.panellist",
            id: PANEL_ID,
            order: -10,
            label: () => t("panel"),
            locale: NS
          },
          ActiveSessionsIcon
        )
      );

      // main 面板：点击侧栏入口时由 layout.selectPanel(PANEL_ID) 选中。
      // openSession 内部会把 main 切回对话，所以点一行就到位。
      ctx.slots.inject("main", () =>
        ctx.slots.register(
          {
            name: "main",
            key: PANEL_ID,
            locale: NS,
            inject: () => ({
              openSession,
              searchSessions,
              // 归档即 DSH 侧栏的「归档会话」：保留日志、从列表移除，可在侧栏恢复。
              // 不直接操作会话存储——DSH 不提供永久删除会话的接口。
              archiveSession: (sessionId, options) => {
                const uiWorkspace = ctx.get("uiWorkspace");
                if (uiWorkspace === undefined) {
                  return Promise.reject(new Error("uiWorkspace service unavailable"));
                }
                return uiWorkspace.archiveSession(sessionId, options);
              },
              // 让 Host 为一个冷会话现场折一遍日志，补出本插件的结局投影。
              refreshProjections: (sessionId) => {
                const sessions = ctx.get("sessions");
                return sessions === undefined ? Promise.resolve() : sessions.refreshProjections(sessionId);
              }
            })
          },
          ActiveSessionsPanel
        )
      );

      // 插件管理页的「活跃会话更新」标签：检查 GitHub tag；更新按钮交给插件管理器
      // owner 的 update()，弹出标准确认框并执行带回滚的安装。
      ctx.slots.inject("plugins.tab", () =>
        ctx.slots.register(
          {
            name: "plugins.tab",
            id: "active-sessions-update",
            order: 30,
            label: () => t("update.tab"),
            locale: NS,
            inject: () => ({ updater })
          },
          PluginUpdatesTab
        )
      );

      // 侧栏底部的快速搜索：不用打开面板就能搜，弹出层定位在按钮上方。
      ctx.slots.inject("sidebar.footer.action", () =>
        ctx.slots.register(
          {
            name: "sidebar.footer.action",
            id: "active-sessions-search",
            locale: NS,
            inject: () => ({
              openSession,
              searchSessions,
              openPanel: () => {
                ctx.get("layout")?.selectPanel(PANEL_ID);
              }
            })
          },
          SidebarSearch
        )
      );

      // 工作区行角标：一个零渲染组件挂在 shell.overlay 里，只负责把各工作区的
      // 活跃数写到侧栏对应行上（CSS 再用 ::after 画出来）。
      const writeBadges = createWorkspaceBadgeWriter(ctx);
      ctx.slots.inject("shell.overlay", () =>
        ctx.slots.register(
          {
            name: "shell.overlay",
            id: "active-sessions-workspace-badges",
            inject: () => ({ writeBadges })
          },
          WorkspaceBadgeBridge
        )
      );
    }
    // #endregion

    exports.apply = apply;
    exports.inject = inject;
    return module.exports;
  }
});

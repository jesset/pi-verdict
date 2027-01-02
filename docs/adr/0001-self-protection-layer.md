# 0001 - 自保护层:门禁完整性优先于配置豁免

---
status: accepted
date: 2025-08-27
---

## 背景

pi-verdict 的安全边界(规则层 + 分类器)由运行在 agent 进程内的扩展构成,而其配置文件 `config/pi-verdict.json` 与扩展安装副本都落在被守护的 agent 写权限之内。当前两者写入均为灰区 → 分类器判定:提示注入只需说服分类器放行一次写入,即可清空 `deny`、翻转 `builtinDenyFloor`,甚至改写门禁源码自身——下一会话门禁即空门或归攻击者所有。一个能被其守护对象关闭或改写的门禁,其「风险自担」声明本身不可信。

## 决策

1. 引入**自保护层**(self-protection layer):不可经任何配置豁免的内置 deny 规则集;`builtinDenyFloor: false` 的语义收窄为只关闭危险正则与路径敏感度,**不能**关闭自保护层。
2. 保护范围:`pi-verdict.json` + 扩展安装副本。副本以运行时自锚定(`import.meta.url`)定位,覆盖单文件与 npm 目录两种安装形态,随 `PI_CODING_AGENT_DIR` 重定向自动跟随。
3. 处置语义:**硬 deny**,reason 指引用户手工编辑;读取放行。依据:门禁内一切写入按定义均由 agent 发起,故 deny 即等价于「仅用户可改」(用户经编辑器的修改不经门禁)。
4. 纵深(变更检测):一期做会话内检测——启动快照全文,每次裁决前复核;处置按文件差分:
   - **扩展副本**被改:一律从快照自动还原 + 本会话 fail-closed;
   - **`pi-verdict.json`** 被改:交互模式经 `ctx.ui.select` 双选(选项文案即动作,消除 Yes/No 映射歧义)由用户裁决——「Accept」= 重建基线、会话照常(新配置照旧下一会话生效),「Decline」= 回滚 + fail-closed,关闭对话框等同 Decline(安全侧);无 UI(headless)无人可问,取安全侧同副本处置。
   跨会话基线(持久哈希、启动比对与确认 UX)二期。

## 考虑过的替代方案

- **挂在 `builtinDenyFloor` 开关下(可关)**:自指失败——注入一步改配置关 floor,下一步任意妄为;「用户主权」变成「攻击者主权」。用户主权豁免的对象应是「我的系统的风险」,不是门禁自身的完整性。
- **ask 而非 deny**:交互确认在注入场景下依赖用户逐条火眼金睛,橡皮图章风险真实;配置本就新会话生效、`_hint` 引导手工编辑,agent 代改收益小。sudoers 必须经 visudo 是同构先例。
- **OS 级加固(chflags / 独立 uid)**:同 uid 可解 immutable 旗标;独立 uid 过重;且两者都无法干净表达「用户可改、agent 不可改」——该区分只存在于门禁层。
- **仅规则层、不做检测**：命令串正则可被混淆绕过，MCP/自定义工具不经规则层，纯 deny 只是「提高门槛」而非「保证」，故检测兜底为必要组成。
- **config 篡改无条件自动还原(初版实现)**:运行中的 pi 会把用户的合法手工编辑也回滚并砖掉会话——长驻会话下等于「用户永远无法修改配置」,与「仅用户可改」的设计初衷相悖。
- **config 篡改纯警告不还原**:警告可能被刷走/忽略,被篡改配置(如 `allow:[".*"]` + `builtinDenyFloor:false`)静默接管下一会话,无强制注意机制——故采用确认式:一次罕见且语义严重的弹窗兼作强制注意与用户裁决。
- **将 `~/.pi/agent/` 全域（mcp.json、settings.json、skills/、git/ 等）纳入保护**：显式否决。该面是 pi 宿主与用户的代理配置面，agent 代装 skill、代改 MCP 配置是合法日常操作，门禁扩展越权保护即替用户做主权决定；需要该层保护的用户应经用户规则自配 deny 正则表达，不属本扩展的完整性边界。

## 后果

- `builtinDenyFloor` 语义收窄,README/模板 `_hint`/代码头注释需同步。
- agent 永远不能代管该配置(含「帮我改下 classifierModel」类请求);用户需手工编辑。
- 会话中手工修改 `pi-verdict.json` 会触发一次确认:保留即重建基线(会话照常),拒绝则还原;headless 下修改一律还原——请避免在有 headless 会话运行时编辑该文件;扩展副本的会话中变更(无论来源)一律还原 + fail-closed。
- 扩展升级等合法变更依赖「新会话生效」流程;二期的跨会话基线将补上隔会话篡改盲区与升级确认 UX。
- 检测非实时保证(复核窗口外的异步修改最迟在下一次复核或二期基线发现),文档须诚实标注。

## Amendment (2026-10-30): the single-file form protects the whole extensions root

Security-audit run-1 traced a gap in the pi single-file install form: only the gate's own file was exact-protected, so a planted sibling under `<agentDir>/extensions/` (e.g. `evil.ts`) passed on one classifier allow and would auto-load next session as unrestricted in-process code — rewriting the gate and its config, exactly this ADR's background threat ("提示注入只需说服分类器放行一次写入……下一会话门禁即空门或归攻击者所有"). The npm package form already closes the same planting class with a whole-package-dir prefix (#26); the single-file form now follows: the entire `<agentDir>/extensions` root joins the write prefixes (agent-side writes deny at layer 0; the user installs or upgrades by hand, as with every protected file), and existing sibling files join the IntegrityWatch baseline (a sibling modified mid-session is tamper; a newly planted file is prefix-denied on write — the baseline does not diff new files, unchanged).

The omp `plugins/node_modules` roots are deliberately NOT widened: each installed package is already covered by its package-dir prefix, and `node_modules` as a whole is the package manager's surface — the 「全域保护」 veto above keeps applying outside `extensions/`. This amendment records the decision that `extensions/` is gate surface (auto-loaded in-process code), unlike `mcp.json`/`settings.json`/skills, which remain the host-and-user surface the veto protects.

## Amendment (2026-12-03): pi npm layout, case-insensitive self-protection, and deep MCP scanning

1. **pi npm install layout (`<agentDir>/npm/node_modules/<pkg>/`)**: `pi install npm:pi-verdict` installs packages under `<agentDir>/npm/node_modules/`, not `<agentDir>/extensions/` or `plugins/node_modules/`. `resolveAgentDir` and `buildProtectedSet` now recognize `npm/node_modules`, shield the package directory (leaving sibling npm packages unprotected), and protect the entire `<agentDir>/extensions/` root across all pi install forms (single-file, extensions subdir, and npm package).
2. **Case-insensitive filesystems (`darwin`/`win32`)**: `isProtectedWritePath`, `isProtectedReadPath`, and `bashPatterns` fold case so uppercase spellings of nonexistent config/verdicts targets or shell commands cannot bypass layer 0.
3. **Recursive MCP/custom tool input scanning**: Layer 0 iterates through nested objects and arrays up to a bounded node count (failing closed on overflow), checks full values with `subtree = true` against `verdicts/`, and scans embedded path/URI tokens so nested arrays (`paths: [...]`), ancestor searches, and command-shaped MCP parameters cannot bypass layer 0 while benign prose remains unaffected.

## Amendment (2027-01-02): layered self-protection for sibling extensions

The 2026-10-30 amendment placed the entire `<agentDir>/extensions/` tree inside the hard-deny write prefixes and the `IntegrityWatch` extension baseline to stop sibling-extension planting. That single-tier rule caused two operational problems tracked in issue #108. First, default denial reasons told users that a sibling extension was part of `pi-verdict` itself, which misled users working on unrelated extensions. Second, editing an existing sibling extension outside pi during an active session triggered `IntegrityWatch` auto-restore and fail-closed, overwriting manual user edits without warning. Some users also want an agent to edit a sibling extension under explicit per-call supervision without disabling `pi-verdict` or weakening protection of the gate itself.

### Decision

1. **Layered target classification (`SelfProtectTargetKind = "gate" | "sibling-extension"`).** `buildProtectedSet` and `classifyProtectedWritePath` split gate-own targets from non-gate sibling paths under `<agentDir>/extensions/`.
   - **Gate-own targets stay hard-denied unconditionally.** No configuration option can relax writes or accesses to `<agentDir>/config/pi-verdict.json`, `pi-verdict`'s own installed file or package directory (`<agentDir>/extensions/pi-verdict.ts`, `<agentDir>/extensions/<pkg>/`, `<agentDir>/npm/node_modules/<pkg>/`, or omp `plugins/node_modules/<pkg>/`), `<agentDir>/verdicts/` (read and write both denied), the `<agentDir>/extensions` root directory itself, symlinks resolving to gate-own targets, or mixed MCP and custom tool inputs that contain any gate target alongside sibling paths. `classifyProtectedWritePath` runs two passes across all rebuilt canonical forms so `"gate"` always outranks `"sibling-extension"`.
   - **Root entrypoint hijack guards and shell/MCP boundary.** Whenever `pi-verdict` is installed under `<agentDir>/extensions/` (single-file or subdirectory form), `<agentDir>/extensions/index.ts`, `<agentDir>/extensions/index.js`, and `<agentDir>/extensions/package.json` (`EXT_ROOT_HIJACK_FILES`) are classified as gate-own targets and registered in `IntegrityWatch` as `"gate-extension"`. Planting any of these three files causes Pi's `collectAutoExtensionEntries` to short-circuit directory discovery and silently unload `pi-verdict` on the next startup or `/reload`. Non-read-only `bash`, `powershell`, and MCP or custom tool accesses targeting `<agentDir>/extensions/` stay hard-denied at layer 0 under both `"deny"` and `"ask"` because shell syntax and opaque tool strings cannot be proven free of gate-target indirection (`cd ..`, globs, inline quotes, scripts). The sole bash exception is a strictly validated single read-only inspection command (`ls`, `stat`, `cat`, `head`, `tail`, or `wc`) optionally piped (`|`) to stdin-only `head`, `tail`, or `wc` (no `&&`/`||`/`;`/newlines, no globs, no `..`, no symlink-dereferencing or recursive flags such as `-L`/`-H`/`-R`/`-f`/`--files0-from`, only standalone `2>&1`/`2>/dev/null` stderr redirections, and every unquoted env-expanded operand re-checked against `bashPatterns`, `isProtectedReadPath`, and `classifyProtectedWritePath`), which passes Layer 0 into normal user-rule and classifier adjudication just like built-in `ls` and `read` tools.
2. **Opt-in `siblingExtensionsPolicy` config key (`"deny"` or `"ask"`, default `"deny"`).**
   - Under the default `"deny"` policy, agent-side writes and accesses to sibling paths under `<agentDir>/extensions/` still deny at layer 0 across `write`, `edit`, `bash`, `powershell`, and MCP or custom tools. The denial message explains that the target resides inside Pi's auto-loaded extensions directory (in-process code that can bypass or modify `pi-verdict`) instead of claiming it is part of `pi-verdict` itself. The message recommends developing in a separate project with `pi -e`, editing outside pi, or setting `"siblingExtensionsPolicy": "ask"` in `pi-verdict.json`.
   - Missing values default to `"deny"`. Any unsupported value (such as `"allow"`, a boolean, or `null`) logs a single warning at `session_start` and converges to `"deny"`.
   - Under `"siblingExtensionsPolicy": "ask"`, structured single-path `write` and `edit` calls on non-gate sibling files establish an unavoidable human-confirmation floor (shell and MCP/custom tool mutations to `<agentDir>/extensions/` remain hard-denied). User `allow` regexes, `ignoreTools`, `builtinDenyFloor: false`, in-cwd write allowance, headless subagent-artifacts exemption, and classifiers cannot bypass this floor. Stricter layers still take precedence: the built-in deny floor, user `deny` regexes, and `denyPaths` (which preserves ADR-0002 zero path plaintext leakage when a path also matches `denyPaths`).
   - Interactive UI sessions display a high-risk confirmation dialog titled `🛡️ Auto Mode: sibling extension write (in-process code)`. The dialog explains that code in this directory runs in-process with unrestricted privileges on next startup or `/reload`. If the rendered action exceeds `MAX_ACTION_CHARS` (16,384 characters), the dialog appends an explicit truncation warning. The dialog offers no per-session remember option.
   - Headless sessions (`hasUI=false`) degrade sibling-extension asks to `deny`. Interactive sessions enforce ADR-0010 `askTimeoutSeconds` (including `0` for immediate auto-deny).
   - When `audit: true` is active, sibling-extension asks record `source: "sibling-extension"` with `userAnswer` (`"allowed"`, `"declined"`, or `"timed-out"` with `timeoutAction: "deny"`). `/automode` displays `sibling extensions: ask (opt-in)` when `"ask"` is active.
3. **Differential `IntegrityWatch` handling (`WatchKind = "config" | "gate-extension" | "sibling-extension"`).**
   - Gate-extension changes (including newly planted root hijack files `extensions/index.ts`, `extensions/index.js`, and `extensions/package.json`, which `restoreAndFailClose` unlinks on a best-effort basis) and any change in headless mode continue to auto-restore and fail-close the session unconditionally.
   - In interactive sessions (`hasUI=true`), external edits to existing sibling extensions open a timed `ctx.ui.select` confirmation dialog (`🛡️ pi-verdict: SIBLING EXTENSION CHANGED (<filenames>)`, or `🛡️ pi-verdict: PROTECTED CONFIG & SIBLING EXTENSION CHANGED (<filenames>)` when edited alongside `pi-verdict.json`) instead of silently overwriting manual user edits. Choosing Accept calls `rebaselineChanged`, which updates snapshots only for the accepted changed subset and never touches `"gate-extension"` baselines. Choosing Decline, dismissing the dialog, aborting, or timing out restores from snapshot and fail-closes the session.
   - Approved sibling `write` and `edit` calls under `"siblingExtensionsPolicy": "ask"` record their canonical path forms on `tool_call` and rebaseline only that `"sibling-extension"` file on a successful `tool_result` (`!event.isError`). Failed tool calls and concurrent gate-extension changes remain detected.

### Rejected alternative

Supporting `"siblingExtensionsPolicy": "allow"` was rejected. Unsupervised agent writes to `<agentDir>/extensions/` let a single prompt injection plant in-process code that disables or rewrites `pi-verdict` on the next startup or `/reload`. That behavior would break the security invariant from the 2026-10-30 amendment.


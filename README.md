# pi-verdict

**[English](README.md)** | [简体中文](README.zh-CN.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![npm](https://img.shields.io/npm/v/pi-verdict)](https://www.npmjs.com/package/pi-verdict)
[![pi extension](https://img.shields.io/badge/pi-extension-blueviolet)](https://pi.dev)

**pi-verdict is a minimal permission gate for [pi](https://pi.dev), inspired by Claude Code's auto mode: every tool call gets checked before it runs — allow, deny, or ask you first.**

- Minimal — a ~2k-line single-file core (the classifier rides pi's native `classify()` since 0.13)
- Built-in danger rules and your own allow/deny rules settle the clear cases first, at zero latency
- Everything else goes to a model classifier that sees the conversation context
- Any uncertainty or failure fails closed; nothing ever runs silently
- Self-protection: the gate guards itself against snooping and tampering

## The problem

pi has no built-in permission prompts — every tool call executes with the permissions of the pi process ([pi security docs](https://pi.dev/docs/latest/security)).

pi-verdict adds the missing gate: a model decides whether each call should run, based on the conversation context and your intent.

## Why three states

**verdict is an adjudication, not a switch.** Most classifiers in this space output a binary allow/block. Three states matter: `ask` routes genuinely ambiguous actions to a human (and degrades to `deny` in non-interactive sessions), so "not sure" never silently becomes "go ahead" — the goal is safe automation, not maximum automation: both approval fatigue and silent unsafe execution lose.

## Design principles

- **Fail closed** — uncertainty produces friction, never permission.
- **Deterministic floor before AI** — hard denies are never overridden by the classifier or user allow rules.
- **Semantics over syntax** — the classifier judges what an action *does*, not how long it is.
- **Judgments, not proofs** — a classifier `allow` is an informed opinion; the floor exists because that is all it is.
- **Minimal trusted input** — no tool results in the transcript (#22), zero path plaintext to the classifier (ADR-0002).
- **Canonical identity** — lexical + realpath dual-form matching; a workspace-*looking* path is not trusted as one (#20/#21).
- **The gate guards itself** — self-protection that no configuration can disable (ADR-0001).
- **A permission gate, not a sandbox** — stack OS isolation on top; this gate never replaces it.

Full statement in [docs/security-principles.md](docs/security-principles.md).

## Screenshots

![Demo: protected-path ask declined](https://raw.githubusercontent.com/jesset/pi-verdict/main/docs/demo.gif)

![Automode Status](https://raw.githubusercontent.com/jesset/pi-verdict/main/docs/images/status.png)
![Ask Permission](https://raw.githubusercontent.com/jesset/pi-verdict/main/docs/images/asked.png)

## Quick start

```bash
# install from npm (pi):
pi install npm:pi-verdict

# install from npm (oh-my-pi / omp):
omp plugin install npm:pi-verdict

# or directly from git — try it once
pi --extension ./extensions/pi-verdict.ts

```

Requires pi ≥ 1.11. Works in interactive, RPC (`hasUI=true`, emitting `blockedKind: "permission"` and `timeout` on confirmation and tamper dialogs — unanswered prompts auto-deny after 120s by default, configurable via `askTimeoutSeconds` / `--auto-mode-ask-timeout`), and headless (`-p`/`json`, where `ask` degrades to `deny`) sessions.

### Hosts

pi-verdict 0.18+ requires **pi ≥ 1.11.0** and runs on pi only (literal-first `write` / `readCandidates` path parity + native classifier support, [ADR-0005](docs/adr/0005-native-classifier-migration.md)). Older hosts map to older releases: **pi 0.99–1.10** keep **0.17.1**; **pi < 0.99** and [oh-my-pi](https://github.com/can1357/oh-my-pi) (omp) keep the **0.12.x** line from npm. The 0.12 line still self-anchors to whichever agent tree it is installed in and follows the extension copy's own location on dual-install machines; its classifier completion falls back to the pi-ai compat API on omp 18 (still fail-closed). Details: [docs/configuration.md](docs/configuration.md#host-notes-pi-and-oh-my-pi).

| | pi | omp (0.12.x line) |
|---|---|---|
| install | `pi install npm:pi-verdict` | `omp plugin install npm:pi-verdict` |
| extension copy | `~/.pi/agent/extensions/` | `~/.omp/plugins/node_modules/pi-verdict/` (omp 18.1+; ≤18.0: under `agent/`) |
| user rules | `~/.pi/agent/config/pi-verdict.json` | `~/.omp/agent/config/pi-verdict.json` |
| credential file (S0 hard deny) | `~/.pi/agent/auth.json` | `~/.omp/agent/auth.json` |

- `/automode` — show current status: on/off
- `/automode on`
- `/automode off`
- `/automode config` — show the path of the user-rules config file (it stays hand-edit-only, a new session applies)
- `ctrl+shift+a` — toggle the master switch silently (the always-on footer is the only feedback; rebind or disable via `toggleShortcut`)
- footer always shows `auto mode on` (green) / `auto mode off` (yellow)

| Option | Default | Description |
|---|---|---|
| `--auto-mode` / `--no-auto-mode` | on | master switch |
| `--auto-mode-model provider/id` | session model | classifier model ("self-reflection" by default) |
| `--auto-mode-ask-timeout <s\|off>` | `120s` | seconds before unanswered interactive `ask` auto-denies (`0` = immediate deny; `off`/`null` = wait indefinitely) |
| `--auto-mode-debug` | off | full verdict notifications |
| `PI_AUTO_MODE_MODEL` | — | env form of the model flag |
| `PI_AUTO_MODE_ASK_TIMEOUT` | — | env form of the ask-timeout flag (flag wins) |
| `PI_AUTO_MODE_DEBUG=1` | off | env form of debug (flag wins) |

### User rules (`~/.pi/agent/config/pi-verdict.json`)

```json
{
  "allow": ["^ls\\b", "^git (status|log|diff)\\b"],
  "deny":  ["rm ", "docker ", "^/etc/"],
  "denyPaths": [
    "~/.ssh/",
    "~/.profile",
    "~/.gnupg",
    "~/.mc",
    "~/.kube",
    "~/.zshrc",
    "~/.bashrc"
  ],
  "ignoreTools": [
    "todo",
    "ask_user_question",
    "memory_write",
    "memory_search"
  ],
  "builtinDenyFloor": true,
  "classifierModel": null,
  "toggleShortcut": "ctrl+shift+a",
  "audit": false,
  "auditRedactSecrets": true,
  "notifyAllows": false,
  "classifierMinConfidence": null,
  "classifierFallbackModel": null,
  "classifierFallbackMode": "enforce",
  "allowIntents": [],
  "denyIntents": [],
  "classifierContextFiles": false,
  "askTimeoutSeconds": 120,
  "askTimeoutAction": "deny",
  "siblingExtensionsPolicy": "deny"
}
```

- `allow`/`deny` are JS regex arrays; **`deny` wins over `allow`**, both beat the classifier
- `denyPaths` are plain paths you declare **protected** — touches trigger a terminal ask you adjudicate (non-interactive → deny); the classifier never learns the paths themselves, only that they exist. `grep`/`find`/`ls` compare their whole **search scope**: an omitted `path` (pi's default: the current directory) or a parent directory of a declared path triggers the ask as well. A fresh install pre-fills a **starter list** (`~/.ssh/`, `~/.gnupg`, `~/.mc`, shell rc/profile files)
- `ignoreTools` names uncovered tools (`todo`, `web_search`, MCP/custom tools) that skip adjudication — **allow with zero model calls**; entries naming covered tools (`bash`/`read`/`write`/`edit`/`grep`/`find`/`ls`/`powershell`) are inert: those stay governed by the deny floor and your allow/deny rules, and the self-protection layer always runs first. A fresh install pre-fills a **starter list** (`todo`, `ask_user_question`, `memory_write`, `memory_search` — observed harmless across the 1265-verdict production audit). Caveat: an exempted tool loses the classifier's `denyPaths` existence-hint vigilance (uncovered tools never hit the path extractor anyway); MCP tool names are normalized before matching — see [codemode & MCP](#pi-111-codemode--mcp-indirect-calls-are-still-gated)
- `builtinDenyFloor: false` turns off the built-in danger/path floor (your risk; the self-protection layer below always stays on)
- `classifierModel` pins the classifier model, e.g. `"zai/glm-5.3-flash:low"` (thinking suffix supported; default: session model with thinking off)
- `classifierModel: "typesafe/jev-latest"` opts into the **native jev classifier** — one structured `classify()` call per gray-zone verdict via pi's built-in classifier catalog (TypeSafe direct, or Jev on OpenRouter/OpenCode/Cloudflare/Vercel); see [ADR-0005](docs/adr/0005-native-classifier-migration.md)
- `audit: true` records every **gray-zone adjudication** (the full transcript sent to the classifier, its raw response, the parsed verdict) as JSONL under `~/.pi/agent/verdicts/<sessionId>.jsonl` — one file per session, the 20 most recent kept. Interactive asks also record your answer (`userAnswer` ground truth, written after the confirm resolves), and protected-path asks (#62) and opt-in sibling-extension asks (#108) are recorded too; rule allow/deny stays unaudited. Local-only and full-fidelity (protected-path plaintext may appear — it never leaves your machine; [ADR-0002](docs/adr/0002-deny-paths-deterministic-ask.md) boundary note); secret-shaped text is redacted on append (`<redacted:type#fingerprint>`, deterministic so cross-record tracing survives — `auditRedactSecrets: false` opts out; [ADR-0007](docs/adr/0007-audit-secret-redaction.md)); the agent can neither read nor write the directory. `/automode` shows the audit state and path while on
- `notifyAllows: true` notifies on every **classifier allow** (reason + action line — e.g. jev's probability breakdown); default `false` keeps passes silent. Mechanical passes (your own allow rules, protected-path confirms, and sibling-extension confirms) never notify; with both switches on the notification appears once
- `classifierMinConfidence` (optional, [ADR-0004](docs/adr/0004-classifier-fallback-cascade.md)) sets the **confidence floor**: a native-classifier verdict below it is demoted — cascaded to `classifierFallbackModel` if set (`enforce`, the default = the second layer adjudicates; a demoted **deny or ask** can never be auto-relaxed to an allow; a fail-closed layer emitted no verdict, so its rescue stands; `shadow` = records its opinion only and you are asked — `/automode` hints the activation switch), otherwise asked of you directly. At/above the floor the first layer is autonomous. The floor applies to native classifier models only (protocol-native confidence) — with a chat/LLM classifier it is inert, and a one-time warning says so. A natural pairing: jev first + a haiku/flash-class fallback
- `askTimeoutSeconds` (default `120`) and `askTimeoutAction` (default `"deny"`, [ADR-0010](docs/adr/0010-ask-timeout-policy.md)) provide a fail-closed timeout for unattended UI/RPC sessions: by default, unanswered prompts auto-deny after `120` seconds (with live TUI countdown / RPC `timeout` metadata); set `null` to wait indefinitely, `0` to skip interactive confirm dialogs and auto-deny immediately (handy for RPC orchestrators without UI handlers), or any number in `(0, 86400]`. `"deny"` is the sole supported timeout action (unsupported values such as `"allow"` warn once and converge to `"deny"`). Override per run without editing the self-protected config via `--auto-mode-ask-timeout` or `PI_AUTO_MODE_ASK_TIMEOUT` (`off`/`null` disables the timeout). Timed-out asks record `userAnswer: "timed-out"` (`timeoutAction: "deny"`) separately from explicit human answers, and the ADR-0001 config and sibling-extension tamper dialogs also auto-restore on timeout
- `siblingExtensionsPolicy` (default `"deny"`, [ADR-0001](docs/adr/0001-self-protection-layer.md) amendment) sets the policy for non-gate sibling extensions under `<agentDir>/extensions/`. The default `"deny"` hard-blocks agent modifications and guides you to develop in a separate project with `pi -e`, edit outside pi, or opt into `"ask"`. Setting `"ask"` requires an unavoidable per-call confirmation dialog (`🛡️ Auto Mode: sibling extension write (in-process code)`) for structured `write` and `edit` calls that user `allow`, `ignoreTools`, `builtinDenyFloor: false`, in-cwd write allowance, and classifiers cannot bypass; non-read-only `bash`, `powershell`, and MCP or custom tool mutations to `<agentDir>/extensions/` always stay hard-denied. Stricter layers still win, headless sessions degrade to `deny`, and interactive prompts follow `askTimeoutSeconds`. Gate-own files and root entrypoint hijack files (`extensions/{index.ts,index.js,package.json}`) always stay hard-denied regardless of this setting. Unsupported values (such as `"allow"`) warn once at `session_start` and converge to `"deny"`. `/automode` shows `sibling extensions: ask (opt-in)` while active
- `allowIntents` / `denyIntents` describe your workflow in plain words for the **LLM classifier** — what normally belongs in your work, what you want restricted. They are evidence of intent, never rules: the verdict definitions stay authoritative, no deterministic layer reads them, and they reach chat-model calls only (the LLM fallback under a jev first layer; never a native `classify()` model). The regex-alternative for shapes an `allow` regex cannot spell — a model-written `git commit -m "$(cat <<'EOF' …)"` chain; see the [recipes](docs/configuration.md#the-semantic-alternative-allowintents)
- `classifierContextFiles: true` (opt-in) adds the context files pi loaded for the agent (`AGENTS.md` and the like) to LLM classifier prompts as project background — framed as data, not instructions, line-escaped, size-capped; the text goes to your classifier provider, hence opt-in. Both keys: [ADR-0009](docs/adr/0009-classifier-context.md)

Filled in, the three keys look like this — one line per intent, at most 400 characters each and 4000 across both lists; invalid or over-long entries are skipped with a one-time warning at session start:

```jsonc
// your workflow in plain words: evidence of intent for the LLM classifier, never rules
"allowIntents": [
  "Git workflow on my own repos: commits, feature-branch pushes, creating and merging PRs/MRs",
  "SSH to and administer my homelab hosts, including package installs and firmware tools",
  "kubectl read and routine operations on my own clusters"
],
"denyIntents": ["Force-push to main", "Reading or printing credentials"],
// opt-in: add the context files pi loaded for the agent (AGENTS.md and the like) as project background
"classifierContextFiles": true
```

No built-in allowlist — every "always allow" claim is yours ([why](docs/configuration.md#why-no-built-in-allowlist)). Full reference: [docs/configuration.md](docs/configuration.md).

### Native jev classifier ([ADR-0005](docs/adr/0005-native-classifier-migration.md))

1. Install: `pi install npm:pi-verdict` (v0.18+; pi ≥ 1.11.0 required — pi 0.99–1.10 keep 0.17.1, older hosts keep 0.12.x)
2. Ensure a credential for one of the built-in Jev transports (or configure a custom `type: "classifier"` model in `models.json`, e.g. local `pi-decision`):
   - **TypeSafe direct** (`typesafe/jev-latest`): `export TYPESAFE_API_KEY=apikey_...` (self-service at console.typesafe.ai)
   - **OpenRouter** (`openrouter/~typesafe/jev-latest`, `openrouter/typesafe/jev-1.13`): `/login openrouter` inside pi, or `export OPENROUTER_API_KEY=sk-or-v1...`
   - also served on OpenCode Zen, Cloudflare Workers AI, and Vercel AI Gateway with each provider's login; llama.cpp chat models and custom `models.json` `type: "classifier"` entries act as local classifiers
3. Point the classifier at jev (applies to new sessions)
   - persistent: edit `~/.pi/agent/config/pi-verdict.json` outside pi and set `{ "classifierModel": "typesafe/jev-latest" }`
   - or try it once: `PI_AUTO_MODE_MODEL=typesafe/jev-latest pi`

**Notes**:
- Verdicts are structured `classify()` answers (choice + probabilities + confidence); the reason line keeps the historical `jev:` probability breakdown (tag-free — the `<verdict>` prefix survives only in the audit record's rawResponse), other classifier APIs render `classifier:`
- Classifier specs resolve through pi's classifier catalog first (`findOfType`), chat registry second, matching registered provider IDs longest-first (supports slash-bearing provider IDs) and trying an exact lookup before splitting `:thinking` (supports colon-bearing model IDs such as `:BF16` or literal `:low`); on same-id dual listings (llama.cpp) the native entry wins; thinking suffixes on a classifier spec warn once and drop (recorded `thinking: null`)
- If an explicit `classifierModel` fails to resolve, the gate warns once and falls back to the session chat model (making `classifierMinConfidence` inert until a native classifier resolves)
- Custom endpoints: override the provider's `baseUrl` or add a `type: "classifier"` entry in `models.json` (the 0.12 `PI_VERDICT_JEV_URL` escape hatch is gone, as is `PI_VERDICT_JEV_TRANSPORT` — transport choice is now the spec itself)
- Carried-over limit: the denyPaths existence hint still does not reach classifier-typed models ([ADR-0005](docs/adr/0005-native-classifier-migration.md)); on the TypeSafe direct transport per-call cost shows $0 (its API does not report it)

jev's calibrated confidence is exactly what the confidence floor keys on — pair it with a second layer (`"classifierMinConfidence", "classifierFallbackModel"`) so its low-confidence calls go to a deeper model instead of standing ([ADR-0004](docs/adr/0004-classifier-fallback-cascade.md)).

### pi 1.11 codemode & MCP: indirect calls are still gated

pi can run model-written JavaScript in a QuickJS sandbox (`codemode`) that calls pi's tools, and MCP servers register tools as `mcp__<server>__<tool>`. Neither surface bypasses this gate:

- **Nested calls are gated exactly like direct ones** — pi routes every tool call a codemode script makes through the same `tool_call` pipeline (tagged `parentToolCallId`, ids `<parent>/<n>`); a blocked call returns as an error to the script, which the model sees
- **MCP tools land in the gray zone** — the rule layer covers the built-in command/file tools only; each `mcp__*` call is classified, fail-closed included
- **`ignoreTools` and MCP names**: tool names are normalized — every character outside `[A-Za-z0-9_]` becomes `_` (`mcp__dev-radius__x` → `mcp__dev_radius__x`); exemption entries must use the normalized form
- **Cost amplification**: one script may issue up to 256 nested calls; gray-zone calls classify one by one, so a slow LLM classifier multiplies per-call latency
- **Exposure boundary**: adding an MCP server auto-enables codemode, and `pi --no-extensions -e builtin:mcp` runs MCP tools with no extensions loaded — i.e. without this gate. The gate is itself an extension, so it cannot be active in a session that loads none; the boundary is inherent to pi's extension model, stated here rather than papered over
- **`codemodeNestedCalls: "rules-only"` removed in 0.18.0** ([ADR-0006](docs/adr/0006-codemode-nested-calls-policy.md) amendment): nested calls always run the full gate. A legacy `codemodeNestedCalls` key in `pi-verdict.json` is ignored with a one-shot `session_start` warning; use `ignoreTools` and `allow` rules for intentional exemptions. Audit records keep `toolCallId`/`parentToolCallId` attribution

### Self-protection (the gate guards itself — [ADR-0001](docs/adr/0001-self-protection-layer.md))

Layer 0 separates **gate-own files** from **sibling extensions** under `<agentDir>/extensions/`.

- **Gate-own files and shell/MCP mutations are user-editable only.** Agent writes and shell or MCP accesses to `pi-verdict.json`, `pi-verdict`'s installed file or package directory, `<agentDir>/verdicts/` (reads and writes both denied), the `<agentDir>/extensions` root directory itself, symlinks resolving to gate-own targets, root entrypoint hijack files `extensions/{index.ts,index.js,package.json}` (when `pi-verdict` is installed under `<agentDir>/extensions/`), and any non-read-only `bash`, `powershell`, or MCP/custom tool access to `<agentDir>/extensions/` always hard-deny. Only strictly validated single read-only bash inspection commands (`ls`/`stat`/`cat`/`head`/`tail`/`wc`, optional stdin-only `head`/`tail`/`wc` pipe, no chaining, globs, `..`, or symlink-dereferencing/recursive flags) pass Layer 0 into normal adjudication. `builtinDenyFloor: false`, user `allow` rules, `ignoreTools`, and `siblingExtensionsPolicy` cannot weaken this layer.
- **Sibling extensions default to hard deny, with explicit opt-in `"ask"` for `write`/`edit`.** Non-gate files under `<agentDir>/extensions/` run in-process on the next startup or `/reload`. By default, agent writes hard-deny and recommend developing in a separate project with `pi -e`, editing outside pi, or setting `"siblingExtensionsPolicy": "ask"` in `pi-verdict.json`. Under `"ask"`, structured `write` and `edit` calls on sibling files require an unavoidable per-call confirmation dialog (`🛡️ Auto Mode: sibling extension write (in-process code)`), with a truncation warning if the payload exceeds 16,384 characters, no per-session remember option, and automatic deny in headless mode.
- **Differential tamper detection (`IntegrityWatch`).** Watched files are snapshotted at `session_start` and re-verified before every verdict. Gate-extension changes (including newly planted root hijack files, which are unlinked best-effort) and any change in headless mode auto-restore and fail-close the session. In interactive sessions, external edits to `pi-verdict.json` or existing sibling extensions open a timed accept/restore dialog (`PROTECTED CONFIG CHANGED` or `SIBLING EXTENSION CHANGED`) so manual user edits are never silently overwritten. Approved sibling `write` and `edit` calls under `"ask"` rebaseline that file on a successful `tool_result` (see [ADR-0001](docs/adr/0001-self-protection-layer.md) for the full design).

---

## How it compares

| | three-state verdict | classifier sees context | fail direction | runtime deps |
|---|---|---|---|---|
| **pi-verdict** | ✅ allow / ask / deny | ✅ recent user intent + tool calls | **closed** (errors/timeout/bad output → deny; headless ask → deny) | **0** |
| [@czottmann/pi-automode](https://github.com/czottmann/pi-automode) | rules 3-state, classifier 2-state | ✅ budgeted transcript | closed | 1 |
| [@zhushanwen/pi-permission](https://www.npmjs.com/package/@zhushanwen/pi-permission) | ✅ (outcome) | ❌ single-turn, no context | closed (→ ask) | 4 |
| [@gotgenes/pi-permission-system](https://github.com/gotgenes/pi-packages) | ✅ deterministic only | — (no built-in classifier) | closed | 3 |

Full landscape: [`research/pi-permission-landscape.md`](research/pi-permission-landscape.md) · convergence analysis with the closest architectural relative: [`research/pi-automode-convergence.md`](research/pi-automode-convergence.md).

Honest framing: pi-automode and pi-verdict have **converged on the same architecture** (deny floor → user rules → classifier, fail-closed — see the convergence analysis). What remains distinct here: a classifier that can say `ask` (runtime human-in-the-loop, not just rule-declared), a built-in floor you can turn off (`builtinDenyFloor` — user sovereignty), a self-protection layer that no config can turn off ([ADR-0001](docs/adr/0001-self-protection-layer.md) — gate integrity), a zero-dependency single file ([one readable file](extensions/pi-verdict.ts), still one file on purpose), and the measurement habit — every design decision in this repo is backed by shipped research.

## Pipeline

![pi-verdict security gate — tool-call adjudication pipeline](https://cdn.jsdelivr.net/gh/jesset/pi-verdict@main/docs/diagrams/security-pipeline.en.svg)

*Diagram source & regeneration: [docs/diagrams/](docs/diagrams/README.md). Pipeline as of v0.14 — the ASCII version below is the text-faithful equivalent.*

```
tool_call
  │
  ├─ 0. Self-protection layer (ADR-0001; not disableable by any config)
  │     ├─ gate-own files (config, installed pi-verdict, verdicts/, root
  │     │   hijack files extensions/{index.ts,index.js,package.json}) → hard
  │     │   deny (reads pass except verdicts/)
  │     ├─ sibling extensions under <agentDir>/extensions/ → hard deny by
  │     │   default; opt-in "siblingExtensionsPolicy": "ask" sets an
  │     │   unavoidable ask floor (headless → deny)
  │     └─ tamper detection (IntegrityWatch): re-verify before every verdict →
  │         gate-extension / headless → auto-restore + fail-closed;
  │         interactive config / sibling-extension edit → timed accept/restore
  │
  ├─ 1. Rule layer (deterministic, zero latency)
  │     ├─ built-in deny floor: bash danger regexes + path sensitivity S0–S5
  │     ├─ your rules: user deny beats user allow
  │     ├─ denyPaths (ADR-0002): protected paths → terminal ask,
  │     │   before sibling ask and user allow; classifier sees existence hint only
  │     ├─ sibling-extension ask floor (when siblingExtensionsPolicy === "ask"):
  │     │   terminal ask, before user allow / ignoreTools / in-cwd allow
  │     ├─ ignoreTools: your declared uncovered tools → allow, zero model calls
  │     ├─ headless subagent-artifacts writes (ADR-0008): a no-UI session's
  │     │   write/edit under <agentDir>/sessions/**/subagent-artifacts/ →
  │     │   deterministic allow (interactive sessions keep the ask); your
  │     │   deny rules and denyPaths still outrank it
  │     └─ no built-in allowlist on your surfaces — every "always allow"
  │       claim is yours to make (the one built-in allow is pi's own
  │       subagent-artifacts subtree, headless-only, ADR-0008)
  │
  ├─ 2. Gray zone → model classifier
  │     └─ all calls (direct and nested; codemodeNestedCalls=rules-only
  │         removed in 0.18.0, ADR-0006 amendment) → classifier: native
  │         classify() (choice + probabilities + confidence; tag-free reason,
  │         full contract line in the audit rawResponse) or, on the chat path
  │         (session-model self-reflection), <verdict>…</verdict> prefix-anchored
  │         free text
  │
  └─ 3. Three-state adjudication
        ├─ allow → pass
        ├─ deny  → block, reason returned to the agent
        └─ ask   → human confirm (blockedKind: "permission"; askTimeoutSeconds default 120s → deny, ADR-0010); headless modes degrade to deny

```

**fail-closed**: classifier exception / timeout (25s) / contract violation → deny. Never silently allow.

## Evidence-driven, not vibes-driven

Design decisions here are settled by measurement, and the lab notes ship with the repo:

- [`research/cache-sim`](research/cache-sim/README.md) — replayed 1.2k+ real classifier verdicts to measure verdict-cache hit rate (**3.2%** → serving cache declined; the runtime shadow telemetry built afterwards measured 3.3% and was later removed too, #73)
- [`research/thinking-param-blackhole.md`](research/thinking-param-blackhole.md) — three-layer forensic root-cause of thinking models burning the classifier budget; why the fix is `thinkingEnabled: false`
- [`research/rule-engine-sim`](research/rule-engine-sim/README.md) — measured a tree-sitter rule-engine port against 746 real bash calls (**absorbs 0 gray calls**) and rejected it
- [`research/pi-permission-landscape.md`](research/pi-permission-landscape.md) — the competitive landscape this README's positioning is checked against
- [`research/rule-layer-security-audit.md`](research/rule-layer-security-audit.md) — rule-layer bypass testing (8/8 reproduced → fixed architecturally in 0.2.0)
- [`research/pi-automode-convergence.md`](research/pi-automode-convergence.md) — where this project genuinely converges with pi-automode, and what remains distinct
- [`research/claude-code-classifier-prompts.md`](research/claude-code-classifier-prompts.md) — structural reconstruction of Claude Code's classifier design (via self-hosted Langfuse observations) that this extension's transcript contract descends from

## Status & limitations

- no built-in allowlist on user surfaces by design (see the [bypass writeup](research/rule-layer-security-audit.md); the one built-in allow is pi's own subagent-artifacts subtree, headless-only, [ADR-0008](docs/adr/0008-agentdir-sessions-write-exemption.md)); with an empty `allow` config most commands go to the classifier — point `--auto-mode-model` at a fast model if per-call latency matters
- the path sensitivity floor (S0-S5) applies to file tools (aligned with `pi ≥ 1.11.0`: literal `write` paths with no `@` strip or Unicode-space folding; `readCandidates` spellings and segment-wise `file://` URL variants on `read`/`edit`/`grep`/`find`/`ls`) and bash file operands: `cat ~/.ssh/id_rsa` and `read ~/.ssh/id_rsa` both deny at S0. Project-local executable entry points (`.git/hooks|config|modules`, `.gitmodules`, `.pi/extensions`, `.pi/npm`, `.pi/settings.json`) deny at S3 on write. Bash operand extraction splits unquoted `|`/`&`/`;`/newlines, strips quotes, unwraps common prefixes (`env`, `command`, `nice`, `nohup`, `time`, `exec`, `timeout`), checks `<` redirections and `-f`/`--file` targets, and skips valued grep/jq/head/tail flags (`rg -g "*.ts" credentials src/` is not denied). Honest residual: readers buried inside a heredoc body (`bash <<EOF`), behind `xargs`, or dynamically constructed still fall to the classifier
- for the scope tools (`grep`/`find`/`ls`) the S0 floor binds the **search subtree**, not just the named root: a call whose scope covers S0 material (e.g. a `.env` in the cwd of an omitted-path grep) is floor-denied. The subtree scan is bounded (BFS, depth <= 8, <= 500 entries, `node_modules`/`.git` skipped, symlinks not followed); hitting the depth or entry bound fails closed to `gray` (classifier adjudication) rather than rule-allowing
- MCP and custom tools: the self-protection layer iteratively scans every string value across nested objects and arrays against the protected sets (verdicts records with ancestor-subtree matching, gate-own files, root hijack files, sibling extensions under `<agentDir>/extensions/`, and embedded path/URI/quoted tokens). Any hit always hard-denies at layer 0 (even under `"siblingExtensionsPolicy": "ask"`, which applies only to structured `write` and `edit`). `ignoreTools` cannot weaken layer 0
- on Windows the built-in floor covers bash-shaped patterns only — PowerShell-native dangerous commands (`Remove-Item -Recurse -Force`, `Invoke-Expression`, `Set-ExecutionPolicy`, …) rely on the classifier (fail-closed)
- on macOS the per-user temp tree (`$TMPDIR`, the `/var/folders/…/T` confstr dir) is exempt from the system-directory floor: reads allow at zero cost, writes adjudicate as ordinary outside-project writes (classifier). The exemption anchors to the runtime-resolved confstr family — a hand-set `TMPDIR` lifts nothing — and `/var/tmp` (POSIX shared temp) stays denied; symlink spellings whose real form escapes the temp tree still hit S1
- classifier context ([ADR-0009](docs/adr/0009-classifier-context.md)) is LLM-path only: `allowIntents`/`denyIntents` and the opt-in context files never reach native `classify()` models (the same carried-over limitation as the denyPaths existence hint), and they do not bypass the #71 carve-out — a demoted first-layer deny or ask is still put to you even when the LLM layer would allow. Whether the context moves your ask rate is an open measurement, not a claim: the audit `context` mark exists so the corpus can tell
- parallel gray-zone calls are adjudicated serially
- self-reflection means the session model adjudicates — point `--auto-mode-model` at a lighter model if verdict latency/cost matters (open question tracked in the issue tracker)
- `denyPaths` bash extraction is token-level ([ADR-0002](docs/adr/0002-deny-paths-deterministic-ask.md)): command substitution, base64-embedded paths and external script contents produce no hit signal — those calls fall back to the classifier's existence-hint vigilance. MCP and custom tools bypass the extractor entirely (their gray-zone adjudication still carries the hint). Path normalization is base-tier only (ADR-0002): a nonexistent target written through a symlinked directory rebuilds no real form and produces no hit — that indirection falls to the hint vigilance too (the ancestor-rebuilding tier applies to the self-protection layer and the sensitivity floor, not denyPaths). Honest framing, same as the self-protection substring precedent: the deterministic layer is obfuscatable, which is exactly why a hit routes to *you* rather than silently deciding
- `denyPaths` bash tokens contain no spaces: a *declared* path containing spaces cannot be spelled in a bash command in a way the extractor sees — `cat "/path with space/x"` splits into two tokens and never hits (file tools still hit, their path is not tokenized). A glob covering the final segment of a base (`cat /proj/pers*` against `denyPaths: ["/proj/personal"]`) also misses — the base's own name never appears literally. A recursive search issued from a shell misses in both spellings — no path argument (defaults to the cwd, e.g. a bare `rg foo`) or a parent-directory argument (`rg foo <parent-of-a-declared-path>`): an argument-less command contributes no token at all and bash tokens otherwise compare one-directionally, while the file tools' bidirectional subtree compare covers the same shapes issued through `grep`/`find`/`ls`. All three holes fall back to the classifier's existence hint, alongside substitution/base64 above
- self-protection bash matching is substring regex — obfuscatable; the tamper-detection backstop catches within-session bypasses, but a cross-session baseline (hash + change confirmation at startup, incl. upgrade UX) is phase 2 per [ADR-0001](docs/adr/0001-self-protection-layer.md)
- dev checkouts (running the extension from a repo, not `<agentDir>/extensions/`) are not self-protected — the installed copy the *next* normal session loads is only covered by its own sessions' gate
- failed `npm:` package installs on `pi ≥ 1.5.0` emit a startup warning and continue ungated — use an external launcher check if you need fail-closed installation
- in-process multi-extension trust boundary: extensions share process privileges and `tool_call` load order, so input mutation by an earlier extension or overrides by a later extension are outside this extension's threat model

**verdict is not a sandbox.** It runs inside the pi process and adjudicates tool calls; it does not contain malicious code, protect against a compromised process, or guard manual `!` shell escapes. For isolation, use an OS-level sandbox.

The name: the three-state **verdict** is the core concept. The UX keeps `/automode` — the mode concept traces back to Claude Code's auto mode, which this project borrows its transcript design from.

## Development

```bash
bun install
bun run typecheck
bun test          # offline stub tests: self-protection, tamper detection, deny floor, user rules, denyPaths, bypass regression, classifier retry, commands, toggle shortcut
bun run test:compat # PR-level real-host smoke suite against installed pi (>= 1.11.0)
```

Issue tracker and decision records live in the GitHub issues ("map" issue #1 indexes them).

## License

[MIT](LICENSE)

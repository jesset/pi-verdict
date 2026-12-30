# 0010 - Ask timeout policy: fail-closed escape hatch for unattended UI and RPC runs

---
status: accepted
date: 2026-12-30
---

## Context

In non-interactive sessions (`hasUI === false`: `pi -p`, `--mode json`, subagents), an `ask` verdict degrades immediately to `deny` (`degraded: true`). In UI-capable sessions (`hasUI === true`), however, interactive prompts have no timeout bound:

1. **Interactive TUI runs (`ctx.mode === "tui"`)**: when a user starts a long-running or unattended task and leaves the terminal, a single `ask` verdict (observed rate ~7–11% in production audits) stalls the session indefinitely.
2. **RPC orchestrations (`ctx.mode === "rpc"`)**: `pi --mode rpc` exposes `hasUI === true` and forwards dialogs as `extension_ui_request` frames. When an RPC client does not handle interactive UI requests — or waits on an absent operator — the session hangs forever.

Previously, the only ways to prevent hangs were either running in a non-interactive mode (sacrificing interactive TUI/RPC capability) or disabling the gate completely (`--no-auto-mode`, forfeiting self-protection, built-in deny floor, user deny rules, and classifier denies).

`pi ≥ 1.11.0` already supports `timeout` and `signal` in `ExtensionUIDialogOptions` across both TUI (with live countdown and clean dialog disposal) and RPC (forwarding `timeout` in `extension_ui_request` and cleaning up `pendingExtensionRequests`). However, `ctx.ui.confirm()` returns only a `boolean`, collapsing explicit `No`, `Esc`, session abort (`ctx.signal`), and dialog expiration into `false`. Relying on the host return value alone would conflate unattended timeouts with explicit user declines, corrupting audit ground truth (`userAnswer`) and agent-facing block attribution.

## Decision

1. **Fail-closed only (`deny` is the sole supported timeout action).** When an interactive `ask` times out without a human response, the gate blocks the call (`deny`). Automatic approval on timeout (`"allow"`) is **explicitly rejected**: silence must never become consent, and automatic timeout approval would allow adversarial or risky actions that triggered `ask` (including `denyPaths` and `#71` demoted-negative-verdict carve-outs) to execute simply because the operator stepped away.
2. **Orthogonal two-key config schema with fail-closed out-of-the-box default (120s):**
   - `askTimeoutSeconds: number | null` (default `120` = auto-deny after 2 minutes without a response). Accepts `null` or finite numbers in `[0, 86400]` (up to 24 hours).
     - `null` disables the timeout and waits indefinitely for human confirmation.
     - `0` skips the confirmation dialog entirely and auto-denies immediately — serving as an immediate non-interactive ask-to-deny switch for RPC clients without UI handlers.
     - `> 0` waits up to that duration before auto-denying.
     - Missing keys in existing configs inherit the `120` default; invalid values skip into the one-shot `session_start` warning channel and fall back safely to `120`.
   - `askTimeoutAction: "deny"` (default `"deny"`). Kept orthogonal to `askTimeoutSeconds` so the schema stays self-explanatory and cleanly extensible without conflating timeout duration/disablement (`null`) with timeout policy. Currently `"deny"` is the only valid value; any other value (including `"allow"`) skips into the one-shot `session_start` warning channel and converges safely to `"deny"`.
3. **Per-run automation entry point (CLI flag + env override):**
   - `--auto-mode-ask-timeout <seconds|off|null>` and `PI_AUTO_MODE_ASK_TIMEOUT` override `askTimeoutSeconds` for a single run without hand-editing the self-protected `pi-verdict.json`.
   - Precedence matches `--auto-mode-model`: CLI flag > env var > config `askTimeoutSeconds` > `120`.
   - `"off"`, `"null"`, or `"none"` (case-insensitive) explicitly sets the session to indefinite waiting (`null`), overriding the 120s default or any persistent config timeout.
   - Invalid override values emit a one-shot warning and fall through to the next precedence level.
4. **Race-free timeout attribution while keeping `confirm` RPC compatibility:**
   - The gate keeps `ctx.ui.confirm()` (preserving `method: "confirm"` for existing RPC clients) and drives expiration via an extension-owned `AbortController` linked to `ctx.signal`, passing `{ blockedKind: "permission", signal: ac.signal, timeout: timeoutMs }` to the host.
   - Because libuv timers fire in ascending expiration order, scheduling the extension's `AbortController` slightly ahead of the host timer (`Math.max(1, timeoutMs - Math.min(50, Math.floor(timeoutMs / 4)))`) lets the host render the exact configured countdown in TUI and emit the exact `timeout` field in RPC frames while guaranteeing `timedOut` is set before the dialog resolves on timeout — cleanly separating explicit user decline / `Esc` / session abort (`ctx.signal`) from unattended timeout.
   - When `askTimeoutSeconds === null`, `{ blockedKind: "permission" }` (plus `signal: ctx.signal` when present) is passed unchanged.
5. **Applies to all blocking permission/tamper dialogs (fail-closed):**
   - Classifier `ask` confirms, `denyPaths` (`protected-path`) confirms, and ADR-0001 `PROTECTED CONFIG CHANGED` `select` dialogs all honor the effective timeout and converge to their fail-closed path (`deny`, or config auto-restore + session fail-closed for tamper detection).
   - `protected-path` timeout notifications and agent-facing block reasons preserve ADR-0002's zero-plaintext-leakage guarantee (no matched path or action line leaves the local confirm dialog).
   - Confirmation dialog text states the timeout and auto-deny outcome explicitly; agent-facing block reasons use tag `ask-timeout` so the acting model can distinguish an unanswered confirmation from a hard rule/classifier denial.
6. **Audit ground-truth separation (#62):**
   - Timed-out interactive asks record `userAnswer: "timed-out"`, `timeoutAction: "deny"`, and `answeredAt` (preserving top-level `verdict: "ask"`, `degraded: false`). Explicit human answers remain `userAnswer: "allowed" | "declined"` with no `timeoutAction`, keeping human approval-rate metrics uncontaminated by unattended timeouts.
7. **Status visibility:**
   - `/automode` displays `ask timeout: <N>s → deny` (or `0s → deny (immediate)`) whenever a timeout is active.

## Considered alternatives

- **Supporting `askTimeoutAction: "allow"` (even with carve-outs for `denyPaths` and `#71`)**: rejected. Even scoped to ordinary gray-zone asks, turning operator absence into execution permission violates Principle 1 ("uncertainty → friction, never permission") and creates a prompt-injection window whenever the operator steps away. Predictable asks should be trimmed explicitly via user `allow` rules, `ignoreTools`, or `allowIntents` (ADR-0009), rather than auto-approved on silence.
- **Defaulting `askTimeoutSeconds` to `null` (indefinite wait by default)**: rejected. Leaving hangs as the default forces every unattended TUI or RPC automation setup to discover and configure an opt-in key before gaining anti-stall protection. A 120-second default gives interactive users two full minutes to notice and answer a prompt while guaranteeing fail-closed recovery on unattended runs; users who prefer indefinite waiting can set `askTimeoutSeconds: null` in config or pass `--auto-mode-ask-timeout off`.
- **Single key conflating timeout disablement and action (`askTimeoutPolicy: "deny" | null` + separate duration)**: rejected. Setting policy to `null` alongside a non-null duration creates a silently inert key combination, violating the "inert configuration must surface" discipline.
- **Switching `ask` dialogs from `ctx.ui.confirm` to `ctx.ui.select`**: unnecessary under fail-closed-only semantics and would break RPC clients expecting `method: "confirm"` frames.
- **Leaving the ADR-0001 `PROTECTED CONFIG CHANGED` dialog untimed**: rejected. An unattended automation run that configures an ask timeout should not hang indefinitely on a config-tamper prompt when the safe fail-closed disposal (restore + fail-closed) is already defined by ADR-0001.

## Consequences

- Unattended TUI sessions and non-interactive RPC clients gain fail-closed anti-stall protection out of the box (`120s → deny` by default), with `askTimeoutSeconds: null` or `--auto-mode-ask-timeout off` available whenever indefinite waiting is preferred, and `0` for immediate deny without opening dialogs.
- Existing interactive users who do not configure `askTimeoutSeconds` now see a 120-second countdown on ask and config-tamper dialogs; explicit human answers still resolve identically before expiration.
- `AuditRecord.userAnswer` expands from `"allowed" | "declined"` to `"allowed" | "declined" | "timed-out"`, with optional `timeoutAction?: "deny"` on timed-out records; analysis scripts filtering `userAnswer === "allowed"` or `"declined"` continue to measure genuine human decisions.
- Because `pi-verdict` guards its own config (ADR-0001), the CLI flag and environment variable let external launchers and automation scripts set per-run timeouts without touching `~/.pi/agent/config/pi-verdict.json`.

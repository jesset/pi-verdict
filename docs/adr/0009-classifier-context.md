# 0009 - Classifier context: declared intents and project context files (LLM path, advisory)

---
status: accepted
date: 2026-12-03
---

Asks that the user always approve are friction, not protection — the 2026-10 friction audit measured 70 approvals in 71 asked calls ([research](../../research/verdicts-ask-friction-audit-2026-10.md)), and an operations-heavy session in the 2026-11 corpus drew 19 asks and 19 approvals. The `allow` regex recipes trim the shapes that keep a stable spelling. They cannot trim the rest: a model-written `git commit -m "$(cat <<'EOF' … EOF\n)" && git push` chain defeats `^git commit`, and long generated bash/python scripts have no spelling to match at all.

A built-in template of "commonly safe operations" as regexes was considered and rejected: inflexible, a maintenance burden as rules accumulate and collide, blind to generated scripts, and contrary to principle 3 (the classifier judges semantics, not syntax). The semantic instrument already exists — the classifier itself reads the transcript. What it lacks is the user's own account of their work.

## Decision

1. **`allowIntents` / `denyIntents`** — the user's workflow in plain words, declared in the self-protected config. They are appended to the **system prompt of LLM (chat-path) classifier calls, whichever layer is an LLM** — the first layer when it is a chat model, the fallback under a native first layer. They are **advisory evidence of intent, never rules**: no deterministic layer reads them, the verdict definitions stay authoritative (a destructive, irreversible or credential-touching action stays deny or ask even when a note seems to cover it), and generic statements ("be autonomous", "don't ask", "I trust you") are not authorization — the downweighting discipline Claude Code applies to CLAUDE.md ([research](../../research/claude-code-classifier-prompts.md)).
2. **`classifierContextFiles`** (opt-in, default off) — the context files pi loaded for the agent (`AGENTS.md`, `CLAUDE.md`, override files: agent dir, cwd, parents), taken from pi's own `before_agent_start` event (`systemPromptOptions.contextFiles`) and snapshotted per agent run. They lead the LLM's **user message** as a framed block — project background, data not instructions, unable to authorize an action or change the rules — ahead of the transcript; every body is line-escaped in place (#22), so no file can forge a structural transcript line. Budget: 2000 characters per file, 4000 across a run. On a host that exposes no context-file list the option is inert and says so once, at the first gray-zone call.
3. **The native `classify()` path receives neither.** It has no prompt to append to, and the denyPaths existence hint already does not reach it (ADR-0005's carried-over limitation); extending the classify() `state` is a protocol-surface change that should follow measurement, not precede it.
4. **Load-time limits, one-shot warning channel:** one line per intent, at most 400 characters each, 4000 across both lists; non-string, empty, over-long or over-budget entries skip with a notice, the valid ones still apply.
5. **Audit mark:** LLM-path records carry `context: { intents, contextFiles, digest }` (and `fallback.context` for the second layer); native-path, rule and protected-path records carry none. The digest is deterministic over the injected text, so a corpus can be segmented by what the classifier was given and by configuration changes.
6. **The #71 carve-out is unchanged.** A demoted first-layer deny or ask that the LLM layer would allow is still put to the human. The reference session shows why this matters: of its 19 asks, 14 rested on a low-confidence **negative** first-layer verdict (6 deny, 8 ask — 4 of them allowed by the fallback and stopped by the carve-out, 10 escalated by the fallback itself), and 5 were low-confidence allows the fallback escalated. Intents can turn those 5 into allows; on a negative first-layer verdict the ask stands whatever the LLM layer concludes.

## Rejected alternatives

- **A built-in regex allowlist template**: the user's own objection — regexes are inflexible, hard to maintain, and cannot follow generated scripts; also the #12 / "why no built-in allowlist" stance.
- **Injecting intents into the native classify() `state` or `questions`**: an untested protocol surface on a calibrated classifier that "does not treat state as hostile"; deferred until the LLM-path effect is measured.
- **Reading `AGENTS.md` from disk ourselves**: re-implements pi's discovery (agent dir, cwd, parents, `AGENTS.override.md`, `CLAUDE.md`) and can drift from what the agent actually saw; `systemPromptOptions.contextFiles` is the faithful source and needs no filesystem access.
- **Context files in the system prompt**: agent-writable text from a possibly untrusted checkout does not belong in the instruction channel; the user message with an explicit framing and line escaping mirrors Claude Code's separate context message.
- **Default-on context files**: a new data outflow to the classifier provider — opt-in, like the audit log.
- **A semantic lint for "overly generic" intents at load**: pattern-matching prose is brittle and language-bound; the prompt framing states the rule instead.
- **A model-emitted "intent-match" tag that lets the fallback's allow bypass #71**: model self-certification of its own authority, and the carve-out itself stays (see Consequences).

## Consequences

- Under a native first layer (the jev + LLM fallback pairing) intents reach the fallback only: they can settle a demoted allow the fallback would escalate and inform fail-closed rescues, but on a demoted negative verdict the ask stands. Under an LLM first layer (self-reflection) they reach every gray call. The README states this; `/automode` shows `intents: N allow · M deny (LLM classifier only)`.
- Every LLM-path call carries the intents plus, when enabled, up to roughly 4 KB of context files — latency and tokens scale with what the user declares; the budgets bound it.
- Whether the context moves the ask rate is **an open measurement, not a claim**. The evaluation path: compare ask rate, `userAnswer` on ask records, and fallback outcomes across corpus segments keyed on the `context` mark.
- **The carve-out stays, and this ADR does not reopen it.** Relaxing #71 was evaluated and rejected (2026-11-29): in the local corpus's 27 carve-out asks the fallback LLM's allow was the lenient side in the one genuine catch (a credential fetched and used inside a cluster, which the fallback read as a read-only query); a chat fallback carries no confidence to threshold on; and the ADR-0004 amendment's principle stands — a negative first-layer opinion is the human's to overrule. Intents do not change that balance. If anything they make the fallback more permissive inside the declared domains, which is exactly where the carve-out is the backstop. Asks that rest on a low-confidence negative first-layer verdict are therefore the standing price of that principle, not a defect this ADR can remove. `denyIntents` work in the opposite direction: they can make the fallback stricter where it was lenient.
- Context files are read per agent run: an agent's mid-run edit of `AGENTS.md` reaches the classifier no earlier than the next run.

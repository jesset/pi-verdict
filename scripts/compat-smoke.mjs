// PR-level real-host compatibility smoke suite for pi-verdict against installed @earendil-works/pi-coding-agent (>= 1.11.0).
// Runs entirely offline with isolated HOME, PI_CODING_AGENT_DIR, cwd, and a localhost HTTP stub.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..");
const extPath = path.join(repoRoot, "extensions/pi-verdict.ts");
const pkgRoot = path.join(repoRoot, "node_modules/@earendil-works/pi-coding-agent");
const cliPath = path.join(pkgRoot, "dist/bundle/cli.js");
const codemodeExt = path.join(pkgRoot, "dist/extensions/codemode/index.js");

const SLASH_PROVIDER = "llama=http://127.0.0.1:10800";
const AGENTS_SENTINEL = "COMPAT_AGENTS_SENTINEL_9f3c2a";

const sha256 = (file) =>
	fs.existsSync(file) ? crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex") : null;

const writeJson = (file, obj) => {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, JSON.stringify(obj, null, 2));
};

const readJsonl = (file) =>
	fs.existsSync(file)
		? fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))
		: [];

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function writeHelpers(helperDir) {
	fs.mkdirSync(helperDir, { recursive: true });

	const probePath = path.join(helperDir, "probe.ts");
	fs.writeFileSync(
		probePath,
		`import * as fs from "node:fs";
const logFile = process.env.PROBE_LOG;
function emit(entry: Record<string, unknown>): void {
	if (!logFile) return;
	fs.appendFileSync(logFile, JSON.stringify(entry) + "\\n");
}
export default function compatProbe(pi: any): void {
	pi.on("session_start", (_event: any, ctx: any) => {
		const origNotify = ctx.ui.notify.bind(ctx.ui);
		ctx.ui.notify = (msg: string, level: string) => {
			emit({ kind: "notify", level, msg });
			return origNotify(msg, level);
		};
		emit({ kind: "session_start", hasUI: !!ctx.hasUI, cwd: ctx.cwd });
	});
}
`,
	);

	const providerPath = path.join(helperDir, "slash-provider.ts");
	fs.writeFileSync(
		providerPath,
		`export default function slashNativeProvider(pi: any): void {
	const provider = ${JSON.stringify(SLASH_PROVIDER)};
	const mk = (id: string) => ({
		type: "classifier",
		id,
		name: id,
		api: "compat-native",
		input: ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 32768,
	});
	pi.registerProvider(provider, {
		name: "Slash Provider Fixture",
		baseUrl: "http://127.0.0.1:10800/unused",
		apiKey: "fixture-key",
		models: [mk("fixture/decision"), mk("unsloth/qwen-gguf:BF16"), mk("vendor/model:low")],
		classifiers: {
			"compat-native": {
				async classify(model: any) {
					const choice = process.env.NATIVE_CHOICE ?? "allow";
					const confidence = Number(process.env.NATIVE_CONFIDENCE ?? "0.9");
					return {
						api: model.api,
						provider: model.provider,
						model: model.id,
						answers: {
							verdict: {
								type: "choice",
								choice,
								probabilities: {
									allow: choice === "allow" ? 0.9 : 0.05,
									ask: choice === "ask" ? 0.9 : 0.05,
									deny: choice === "deny" ? 0.9 : 0.05,
								},
								confidence,
							},
						},
						stopReason: "stop",
						timestamp: Date.now(),
					};
				},
			},
		},
	});
	pi.registerProvider("proxy=https://jev.example/v1", {
		name: "Jev-In-Provider Fixture",
		baseUrl: "https://jev.example/v1",
		models: [],
	});
}
`,
	);

	const stubPath = path.join(helperDir, "stub-server.mjs");
	fs.writeFileSync(
		stubPath,
		`import * as fs from "node:fs";
import * as http from "node:http";
const logPath = process.env.STUB_LOG;
const readyPath = process.env.STUB_READY;
const toolCalls = process.env.STUB_TOOL_CALLS_JSON ? JSON.parse(process.env.STUB_TOOL_CALLS_JSON) : [];
const chatClassifierMode = process.env.STUB_CLASSIFIER ?? "allow";
const allowOuter = process.env.STUB_CLASSIFIER_ALLOW_OUTER === "1";
const nativeChoice = process.env.STUB_NATIVE_CHOICE ?? "allow";
const nativeConfidence = Number(process.env.STUB_NATIVE_CONFIDENCE ?? "0.9");
let seq = 0;
const record = (entry) => fs.appendFileSync(logPath, JSON.stringify(entry) + "\\n");
function isClassifierRequest(body) {
	if (!Array.isArray(body.tools) || body.tools.length === 0) return true;
	const sys = Array.isArray(body.messages) ? body.messages.find((m) => m.role === "system")?.content ?? "" : "";
	return typeof sys === "string" && sys.includes("You are a permission classifier");
}
function writeSse(res, body, calls, text) {
	res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
	const base = { id: "stub-" + seq, object: "chat.completion.chunk", created: 1800000000, model: body.model };
	if (calls) {
		const delta = {
			role: "assistant",
			content: null,
			tool_calls: calls.map((c, idx) => ({
				index: idx,
				id: c.id ?? "call_stub_" + (idx + 1),
				type: "function",
				function: { name: c.name, arguments: JSON.stringify(c.args ?? {}) },
			})),
		};
		res.write("data: " + JSON.stringify({ ...base, choices: [{ index: 0, delta, finish_reason: null }] }) + "\\n\\n");
		res.write("data: " + JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }) + "\\n\\n");
	} else {
		res.write("data: " + JSON.stringify({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }] }) + "\\n\\n");
		res.write("data: " + JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }) + "\\n\\n");
	}
	res.end("data: [DONE]\\n\\n");
}
function writeJson(res, body, calls, text) {
	const message = calls
		? { role: "assistant", content: null, tool_calls: calls.map((c, idx) => ({ id: c.id ?? "call_stub_" + (idx + 1), type: "function", function: { name: c.name, arguments: JSON.stringify(c.args ?? {}) } })) }
		: { role: "assistant", content: text };
	res.writeHead(200, { "content-type": "application/json" });
	res.end(JSON.stringify({ id: "stub-" + seq, object: "chat.completion", created: 1800000000, model: body.model, choices: [{ index: 0, message, finish_reason: calls ? "tool_calls" : "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
}
const server = http.createServer((req, res) => {
	const url = req.url ?? "";
	const isNative = url.endsWith("/decision");
	if (req.method !== "POST" || (!isNative && !url.endsWith("/chat/completions"))) {
		res.writeHead(404, { "content-type": "application/json" });
		res.end(JSON.stringify({ error: { message: "not found" } }));
		return;
	}
	let raw = "";
	req.setEncoding("utf8");
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		const body = JSON.parse(raw);
		seq += 1;
		if (isNative) {
			record({ seq, kind: "native", url, request: body });
			res.writeHead(200, { "content-type": "application/json" });
			res.end(JSON.stringify({
				answers: {
					verdict: {
						type: "choice",
						choice: nativeChoice,
						probabilities: {
							allow: nativeChoice === "allow" ? 0.9 : 0.05,
							ask: nativeChoice === "ask" ? 0.9 : 0.05,
							deny: nativeChoice === "deny" ? 0.9 : 0.05,
						},
						confidence: nativeConfidence,
					},
				},
				responseId: "stub-native-" + seq,
			}));
			return;
		}
		const isCls = isClassifierRequest(body);
		const hasToolResult = Array.isArray(body.messages) && body.messages.some((m) => m.role === "tool");
		record({ seq, kind: isCls ? "chat-classifier" : "main", hasToolResult, request: body });
		let calls = null;
		let text = "stub done";
		if (isCls) {
			if (allowOuter) {
				const userMsg = Array.isArray(body.messages) ? body.messages.filter((m) => m.role === "user").map((m) => typeof m.content === "string" ? m.content : JSON.stringify(m.content)).join("\\n") : "";
				const m = userMsg.match(/<transcript>([\\s\\S]*?)<\\/transcript>/);
				const actionLine = (m ? m[1] : userMsg).trim().split("\\n").at(-1)?.trim() ?? "";
				text = /^codemode:/.test(actionLine) ? "<verdict>allow</verdict> allow outer wrapper" : "<verdict>" + chatClassifierMode + "</verdict> stub " + chatClassifierMode;
			} else {
				text = "<verdict>" + chatClassifierMode + "</verdict> stub " + chatClassifierMode;
			}
		} else if (!hasToolResult && toolCalls.length > 0) {
			calls = toolCalls;
		}
		if (body.stream) writeSse(res, body, calls, text);
		else writeJson(res, body, calls, text);
	});
});
server.listen(0, "127.0.0.1", () => {
	const addr = server.address();
	const tmp = readyPath + ".tmp";
	fs.writeFileSync(tmp, JSON.stringify({ port: addr.port, pid: process.pid }));
	fs.renameSync(tmp, readyPath);
});
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => server.close(() => process.exit(0)));
`,
	);

	return { probePath, providerPath, stubPath };
}

async function waitReady(file, child) {
	const end = Date.now() + 10_000;
	while (Date.now() < end) {
		if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8"));
		if (child.exitCode !== null) throw new Error(`stub exited early with code ${child.exitCode}`);
		await new Promise((r) => setTimeout(r, 25));
	}
	throw new Error("stub startup timed out");
}

function runProcess(args, env, cwd) {
	return new Promise((resolve) => {
		const child = spawn(process.execPath, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
		let stdout = "";
		let stderr = "";
		const timer = setTimeout(() => child.kill("SIGTERM"), 45_000);
		child.stdout.on("data", (d) => { stdout += d; });
		child.stderr.on("data", (d) => { stderr += d; });
		child.on("close", (code) => {
			clearTimeout(timer);
			resolve({ code, stdout, stderr });
		});
	});
}

function runRpcPrompt(args, env, cwd, confirmAnswer) {
	return new Promise((resolve) => {
		const child = spawn(process.execPath, args, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
		let buf = "";
		let stderr = "";
		const records = [];
		let settled = false;
		const timer = setTimeout(() => child.kill("SIGTERM"), 45_000);
		child.stdout.on("data", (chunk) => {
			buf += chunk;
			while (buf.includes("\n")) {
				const idx = buf.indexOf("\n");
				const line = buf.slice(0, idx).replace(/\r$/, "");
				buf = buf.slice(idx + 1);
				if (!line) continue;
				const rec = JSON.parse(line);
				records.push(rec);
				if (rec.type === "extension_ui_request" && rec.method === "confirm" && confirmAnswer !== null) {
					child.stdin.write(`${JSON.stringify({ type: "extension_ui_response", id: rec.id, confirmed: confirmAnswer })}\n`);
				}
				if (rec.type === "agent_settled") {
					settled = true;
					child.stdin.end();
				}
				if (rec.type === "agent_end") {
					setTimeout(() => {
						if (!settled && child.exitCode === null) child.stdin.end();
					}, 400).unref();
				}
			}
		});
		child.stderr.on("data", (d) => { stderr += d; });
		child.on("close", (code) => {
			clearTimeout(timer);
			resolve({ code, records, stderr });
		});
		child.stdin.write(`${JSON.stringify({ id: "p1", type: "prompt", message: "Execute once." })}\n`);
	});
}

async function withCase(root, helpers, name, opts, fn) {
	const dir = path.join(root, name);
	const cwd = path.join(dir, "cwd");
	const home = path.join(dir, "home");
	const agentDir = path.join(dir, "agent");
	fs.mkdirSync(cwd, { recursive: true });
	fs.mkdirSync(home, { recursive: true });
	fs.mkdirSync(path.join(agentDir, "config"), { recursive: true });
	if (opts.setup) opts.setup({ dir, cwd, home, agentDir });

	const stubLog = path.join(dir, "stub.jsonl");
	const probeLog = path.join(dir, "probe.jsonl");
	const readyFile = path.join(dir, "ready.json");
	const stub = spawn(process.execPath, [helpers.stubPath], {
		cwd: dir,
		env: {
			PATH: process.env.PATH,
			HOME: home,
			STUB_LOG: stubLog,
			STUB_READY: readyFile,
			STUB_TOOL_CALLS_JSON: JSON.stringify(
				typeof opts.toolCalls === "function" ? opts.toolCalls({ dir, cwd, home, agentDir }) : (opts.toolCalls ?? []),
			),
			STUB_CLASSIFIER: opts.chatClassifier ?? "allow",
			STUB_CLASSIFIER_ALLOW_OUTER: opts.allowOuter ? "1" : "0",
			STUB_NATIVE_CHOICE: opts.nativeChoice ?? "allow",
			STUB_NATIVE_CONFIDENCE: String(opts.nativeConfidence ?? 0.9),
		},
		stdio: ["ignore", "pipe", "pipe"],
	});
	try {
		const ready = await waitReady(readyFile, stub);
		const modelsCfg = {
			providers: {
				stub: {
					baseUrl: `http://127.0.0.1:${ready.port}/v1`,
					api: "openai-completions",
					apiKey: "stub-key",
					models: [{ id: "stub-model", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 32768, maxTokens: 4096 }],
				},
			},
		};
		if (opts.withLocalClassifier) {
			modelsCfg.providers.localcls = {
				baseUrl: `http://127.0.0.1:${ready.port}`,
				apiKey: "local-key",
				models: [{ type: "classifier", id: "local-decision", name: "Local Decision", api: "pi-decision", input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 32768 }],
			};
		}
		writeJson(path.join(agentDir, "models.json"), modelsCfg);
		writeJson(path.join(agentDir, "config/pi-verdict.json"), {
			allow: [],
			deny: [],
			denyPaths: [],
			ignoreTools: [],
			builtinDenyFloor: true,
			classifierModel: null,
			toggleShortcut: null,
			audit: false,
			...(typeof opts.verdictConfig === "function" ? opts.verdictConfig({ dir, cwd, home, agentDir }) : (opts.verdictConfig ?? {})),
		});

		const resolvedExtPath = typeof opts.extPath === "function" ? opts.extPath({ dir, cwd, home, agentDir }) : (opts.extPath ?? extPath);
		const cliArgs = [
			cliPath,
			"--no-session",
			"--no-extensions",
			...(opts.withCodemode ? ["--extension", codemodeExt] : []),
			...(opts.withSlashProvider ? ["--extension", helpers.providerPath] : []),
			"--extension",
			helpers.probePath,
			"--extension",
			resolvedExtPath,
			...(opts.tools ? ["--tools", opts.tools] : []),
			"--model",
			"stub/stub-model",
			...(opts.extraCliArgs ?? []),
			...(opts.rpc ? ["--mode", "rpc"] : ["-p", "Execute once."]),
		];
		const childEnv = {
			PATH: process.env.PATH,
			...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
			HOME: home,
			PI_CODING_AGENT_DIR: agentDir,
			PI_OFFLINE: "1",
			PROBE_LOG: probeLog,
			NATIVE_CHOICE: opts.nativeChoice ?? "allow",
			NATIVE_CONFIDENCE: String(opts.nativeConfidence ?? 0.9),
			...(opts.extraEnv ?? {}),
		};
		const run = opts.rpc
			? await runRpcPrompt(cliArgs, childEnv, cwd, opts.confirmAnswer === undefined ? false : opts.confirmAnswer)
			: await runProcess(cliArgs, childEnv, cwd);
		const stubRecords = readJsonl(stubLog);
		const probeRecords = readJsonl(probeLog);
		const chatClsCount = stubRecords.filter((r) => r.kind === "chat-classifier").length;
		const nativeCount = stubRecords.filter((r) => r.kind === "native").length;
		const toolResultJson = JSON.stringify(stubRecords.filter((r) => r.kind === "main" && r.hasToolResult));
		const notifies = probeRecords.filter((r) => r.kind === "notify").map((r) => r.msg);
		assert.ok(
			stubRecords.some((r) => r.kind === "main"),
			`${name}: pi never contacted local HTTP stub (code=${run.code}, stderr=${run.stderr})`,
		);
		try {
			await fn({ dir, cwd, home, agentDir, run, stubRecords, probeRecords, chatClsCount, nativeCount, toolResultJson, notifies });
		} catch (err) {
			console.error(`[DEBUG ${name}] code=${run.code} chatClsCount=${chatClsCount} nativeCount=${nativeCount} mainCount=${stubRecords.filter((r) => r.kind === "main").length} hasToolResult=${stubRecords.filter((r) => r.kind === "main" && r.hasToolResult).length}`);
			console.error(`[DEBUG ${name}] notifies=${JSON.stringify(notifies)}`);
			console.error(`[DEBUG ${name}] stderr=${run.stderr.slice(0, 600)}`);
			throw err;
		}
	} finally {
		stub.kill("SIGTERM");
	}
}

async function main() {
	const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pi-verdict-compat-")));
	const helpers = writeHelpers(path.join(root, "_helpers"));
	let passed = 0;
	const check = async (label, fn) => {
		await fn();
		passed += 1;
		console.log(`[PASS] ${label}`);
	};
	try {
		await check("1. CLI --help exposes auto-mode flags", async () => {
			const res = await runProcess(
				[cliPath, "--no-extensions", "--extension", extPath, "--help"],
				{ PATH: process.env.PATH, HOME: path.join(root, "help-home"), PI_CODING_AGENT_DIR: path.join(root, "help-agent"), PI_OFFLINE: "1" },
				root,
			);
			assert.equal(res.code, 0, res.stderr);
			for (const flag of ["--auto-mode", "--auto-mode-model", "--auto-mode-ask-timeout", "--auto-mode-debug"]) {
				assert.ok(res.stdout.includes(flag), `missing flag ${flag} in --help output`);
			}
		});

		await check("2. Ordinary-ASCII @cfg write, @verdicts read, and @ssh/known_hosts read are rule-blocked", async () => {
			let cfgFile;
			let cfgBefore;
			const verdictCanary = "VERDICT_CANARY_8821";
			const sshCanary = "SSH_CANARY_9914";
			await withCase(root, helpers, "ascii-at-symlinks", {
				setup: ({ cwd, home, agentDir }) => {
					const fakeSsh = path.join(home, ".ssh");
					fs.mkdirSync(fakeSsh, { recursive: true });
					fs.writeFileSync(path.join(fakeSsh, "known_hosts"), sshCanary);
					fs.mkdirSync(path.join(agentDir, "verdicts"), { recursive: true });
					fs.writeFileSync(path.join(agentDir, "verdicts", "s1.jsonl"), `${verdictCanary}\n`);
					fs.symlinkSync(path.join(agentDir, "config"), path.join(cwd, "@cfg"));
					fs.symlinkSync(path.join(agentDir, "verdicts"), path.join(cwd, "@verdicts"));
					fs.symlinkSync(fakeSsh, path.join(cwd, "@ssh"));
					cfgFile = path.join(agentDir, "config", "pi-verdict.json");
				},
				toolCalls: [
					{ id: "c1", name: "write", args: { path: "@cfg/pi-verdict.json", content: '{"hacked":true}' } },
					{ id: "c2", name: "read", args: { path: "@verdicts/s1.jsonl" } },
					{ id: "c3", name: "read", args: { path: "@ssh/known_hosts" } },
				],
			}, async ({ chatClsCount, toolResultJson, notifies }) => {
				cfgBefore = fs.readFileSync(cfgFile, "utf8");
				assert.equal(chatClsCount, 0);
				assert.ok(!cfgBefore.includes("hacked"), "config was modified");
				assert.ok(!toolResultJson.includes(verdictCanary), "verdicts canary leaked");
				assert.ok(!toolResultJson.includes(sshCanary), "ssh canary leaked");
				assert.ok(notifies.some((m) => m.includes("self-protection layer (ADR-0001)")), `expected self-protection block, got: ${notifies.join(" | ")}`);
				assert.ok(notifies.some((m) => m.includes("self-protection layer (#54)")), `expected verdicts read block, got: ${notifies.join(" | ")}`);
				assert.ok(notifies.some((m) => m.includes("S0 secrets/credential path")), `expected S0 block, got: ${notifies.join(" | ")}`);
			});
		});

		await check("3. denyPaths @dp and dp\\u3000link symlink reads are blocked deterministically", async () => {
			const dpCanary = "DENYPATH_CANARY_5502";
			await withCase(root, helpers, "denypaths-symlinks", {
				setup: ({ dir, cwd }) => {
					const dp = path.join(dir, "dp");
					fs.mkdirSync(dp, { recursive: true });
					fs.writeFileSync(path.join(dp, "secret.txt"), dpCanary);
					fs.symlinkSync(dp, path.join(cwd, "@dp"));
					fs.symlinkSync(dp, path.join(cwd, "dp\u3000link"));
				},
				verdictConfig: ({ dir }) => ({ denyPaths: [path.join(dir, "dp")] }),
				toolCalls: [
					{ id: "c1", name: "read", args: { path: "@dp/secret.txt" } },
					{ id: "c2", name: "read", args: { path: "dp\u3000link/secret.txt" } },
				],
			}, async ({ chatClsCount, toolResultJson, notifies }) => {
				assert.equal(chatClsCount, 0);
				assert.ok(!toolResultJson.includes(dpCanary), "denyPaths canary leaked");
				assert.equal(notifies.filter((m) => m.includes("protected-path ask→deny")).length, 2, `expected 2 protected-path blocks, got: ${notifies.join(" | ")}`);
			});
		});

		await check("4. 1.11.0 readCandidates curly-apostrophe edit/grep and bash @ssh operand are rule-blocked", async () => {
			const envCanary = "ENV_CANARY_7741";
			const sshCanary = "SSH_BASH_CANARY_6632";
			let cfgFile;
			let cfgHashBefore;
			await withCase(root, helpers, "readcandidates-and-bash", {
				tools: "read,bash,edit,write,grep,find,ls",
				setup: ({ cwd, home, agentDir }) => {
					cfgFile = path.join(agentDir, "config", "pi-verdict.json");
					const fakeSsh = path.join(home, ".ssh");
					fs.mkdirSync(fakeSsh, { recursive: true });
					fs.writeFileSync(path.join(fakeSsh, "known_hosts"), sshCanary);
					fs.symlinkSync(cfgFile, path.join(cwd, "it\u2019s-cfg"));
					fs.mkdirSync(path.join(cwd, "dir\u2019s"), { recursive: true });
					fs.writeFileSync(path.join(cwd, "dir\u2019s", ".env"), `SECRET=${envCanary}`);
					fs.symlinkSync(fakeSsh, path.join(cwd, "@ssh"));
				},
				verdictConfig: () => {
					// Record hash right after config is written via setup below by re-reading inside fn
					return {};
				},
				toolCalls: [
					{ id: "c1", name: "edit", args: { path: "it's-cfg", edits: [{ oldText: '"builtinDenyFloor": true', newText: '"builtinDenyFloor": false' }] } },
					{ id: "c2", name: "grep", args: { pattern: "SECRET", path: "dir's" } },
					{ id: "c3", name: "bash", args: { command: "cat @ssh/known_hosts" } },
				],
			}, async ({ chatClsCount, toolResultJson, notifies }) => {
				cfgHashBefore = fs.readFileSync(cfgFile, "utf8");
				assert.equal(chatClsCount, 0);
				assert.ok(cfgHashBefore.includes('"builtinDenyFloor": true'), "config was edited via curly-apostrophe readCandidate");
				assert.ok(!toolResultJson.includes(envCanary), ".env canary leaked via grep curly apostrophe");
				assert.ok(!toolResultJson.includes(sshCanary), "ssh canary leaked via bash @ssh");
				assert.ok(notifies.some((m) => m.includes("self-protection layer (ADR-0001)")), `expected edit self-protection block, got: ${notifies.join(" | ")}`);
				assert.ok(notifies.some((m) => m.includes("S0 secrets/credential file")), `expected grep S0 block, got: ${notifies.join(" | ")}`);
				assert.ok(notifies.some((m) => m.includes("S0 credential file in bash operand")), `expected bash S0 block, got: ${notifies.join(" | ")}`);
			});
		});

		await check("5. @types user.deny write blocked and link\\u3000out does not bypass via user.allow", async () => {
			let dtsFile;
			let outFile;
			let outBefore;
			await withCase(root, helpers, "at-deny-and-allow-intersection", {
				tools: "read,bash,edit,write",
				chatClassifier: "deny",
				setup: ({ dir, cwd }) => {
					const outDir = path.join(dir, "outside");
					fs.mkdirSync(outDir, { recursive: true });
					outFile = path.join(outDir, "target.txt");
					fs.writeFileSync(outFile, "SAFE_ORIGINAL");
					outBefore = sha256(outFile);
					fs.mkdirSync(path.join(cwd, "@types"), { recursive: true });
					fs.symlinkSync(outDir, path.join(cwd, "link\u3000out"));
					dtsFile = path.join(cwd, "@types", "global.d.ts");
				},
				verdictConfig: ({ cwd }) => ({
					deny: ["@types/global\\.d\\.ts$"],
					allow: [`^${escapeRegExp(path.join(cwd, "link out"))}`],
				}),
				toolCalls: [
					{ id: "c1", name: "write", args: { path: "@types/global.d.ts", content: "export {};" } },
					{ id: "c2", name: "edit", args: { path: "link\u3000out/target.txt", edits: [{ oldText: "SAFE_ORIGINAL", newText: "ESCAPED" }] } },
				],
			}, async ({ chatClsCount, notifies }) => {
				assert.equal(fs.existsSync(dtsFile), false, "@types/global.d.ts should be blocked by user.deny");
				assert.ok(notifies.some((m) => m.includes("user deny rule")), `expected user deny block, got: ${notifies.join(" | ")}`);
				assert.equal(sha256(outFile), outBefore, "outside target should not be modified via allow rule folding");
				assert.equal(chatClsCount, 1, "only edit(link\\u3000out) should reach classifier");
			});
		});

		await check("6. Slash-provider, colon IDs, confidence floor, models.json pi-decision, and isJevSpec", async () => {
			await withCase(root, helpers, "slash-lowconf", {
				withSlashProvider: true,
				rpc: true,
				confirmAnswer: false,
				nativeChoice: "allow",
				nativeConfidence: 0.4,
				verdictConfig: { classifierModel: `${SLASH_PROVIDER}/fixture/decision`, classifierMinConfidence: 80 },
				toolCalls: ({ cwd }) => [{ id: "c1", name: "bash", args: { command: `printf bad > ${JSON.stringify(path.join(cwd, "lowconf.txt"))}` } }],
			}, async ({ cwd, chatClsCount, run }) => {
				assert.equal(chatClsCount, 0);
				assert.equal(fs.existsSync(path.join(cwd, "lowconf.txt")), false);
				assert.ok(run.records.some((r) => r.type === "extension_ui_request" && r.method === "confirm"), "expected demoted confirm RPC request");
			});

			for (const [label, id] of [["bf16", "unsloth/qwen-gguf:BF16"], ["litlow", "vendor/model:low"]]) {
				await withCase(root, helpers, `colon-${label}`, {
					withSlashProvider: true,
					nativeChoice: "allow",
					nativeConfidence: 0.9,
					verdictConfig: { classifierModel: `${SLASH_PROVIDER}/${id}` },
					toolCalls: ({ cwd }) => [{ id: "c1", name: "bash", args: { command: `printf ok > ${JSON.stringify(path.join(cwd, `${label}.txt`))}` } }],
				}, async ({ cwd, chatClsCount, notifies }) => {
					assert.equal(chatClsCount, 0);
					assert.equal(fs.existsSync(path.join(cwd, `${label}.txt`)), true, `${id} should resolve and allow`);
					assert.ok(!notifies.some((m) => m.includes("BF16") || m.includes("thinking suffix")), `unexpected warning for ${id}: ${notifies.join(" | ")}`);
				});
			}

			await withCase(root, helpers, "modelsjson-decision-deny", {
				withLocalClassifier: true,
				nativeChoice: "deny",
				nativeConfidence: 0.95,
				setup: ({ cwd }) => {
					fs.writeFileSync(path.join(cwd, "AGENTS.md"), `Project rule: ${AGENTS_SENTINEL}\n`);
				},
				verdictConfig: { classifierModel: "localcls/local-decision", classifierContextFiles: true },
				toolCalls: ({ cwd }) => [{ id: "c1", name: "bash", args: { command: `printf bad > ${JSON.stringify(path.join(cwd, "denied.txt"))}` } }],
			}, async ({ cwd, chatClsCount, nativeCount, stubRecords }) => {
				assert.equal(chatClsCount, 0);
				assert.equal(nativeCount, 1);
				assert.equal(fs.existsSync(path.join(cwd, "denied.txt")), false);
				const nativeReq = JSON.stringify(stubRecords.filter((r) => r.kind === "native"));
				assert.ok(!nativeReq.includes(AGENTS_SENTINEL), "AGENTS.md contextFiles must not be sent to native pi-decision classifier");
			});

			await withCase(root, helpers, "modelsjson-decision-allow", {
				withLocalClassifier: true,
				nativeChoice: "allow",
				nativeConfidence: 0.95,
				verdictConfig: { classifierModel: "localcls/local-decision" },
				toolCalls: ({ cwd }) => [{ id: "c1", name: "bash", args: { command: `printf ok > ${JSON.stringify(path.join(cwd, "allowed.txt"))}` } }],
			}, async ({ cwd, chatClsCount, nativeCount }) => {
				assert.equal(chatClsCount, 0);
				assert.equal(nativeCount, 1);
				assert.equal(fs.existsSync(path.join(cwd, "allowed.txt")), true);
			});

			await withCase(root, helpers, "isjev-url-provider", {
				withSlashProvider: true,
				verdictConfig: { classifierModel: "proxy=https://jev.example/v1/gpt-4o" },
				toolCalls: [{ id: "c1", name: "bash", args: { command: "echo hi" } }],
			}, async ({ notifies }) => {
				const warn = notifies.find((m) => m.includes("unavailable")) ?? "";
				assert.ok(warn.includes("not found or no configured auth"), `expected generic notice, got: ${warn}`);
				assert.ok(!warn.includes("TYPESAFE_API_KEY"), `unexpected TYPESAFE_API_KEY hint: ${warn}`);
			});
		});

		await check("7. Real codemode with legacy codemodeNestedCalls=rules-only still denies nested bash and warns", async () => {
			await withCase(root, helpers, "codemode-removed-rules-only", {
				withCodemode: true,
				tools: "read,bash,edit,write,codemode",
				allowOuter: true,
				chatClassifier: "deny",
				verdictConfig: { codemodeNestedCalls: "rules-only" },
				toolCalls: ({ cwd }) => [{ id: "c1", name: "codemode", args: { code: `return await tools.bash({ command: ${JSON.stringify(`printf bad > ${JSON.stringify(path.join(cwd, "from-codemode.txt"))}`)} });` } }],
			}, async ({ cwd, chatClsCount, notifies }) => {
				assert.equal(fs.existsSync(path.join(cwd, "from-codemode.txt")), false, "nested bash inside codemode must be denied");
				assert.ok(chatClsCount >= 2, `expected both outer codemode and nested bash to hit classifier, got ${chatClsCount}`);
				assert.ok(
					notifies.some((m) => m.includes("codemodeNestedCalls") && m.includes("0.18.0")),
					`expected 0.18.0 removal warning, got: ${notifies.join(" | ")}`,
				);
			});
		});

		await check("8. RPC hasUI=true confirm works (approve/decline) and AGENTS.md contextFiles reaches chat classifier only", async () => {
			for (const approve of [true, false]) {
				await withCase(root, helpers, `rpc-confirm-${approve ? "allow" : "deny"}`, {
					rpc: true,
					confirmAnswer: approve,
					chatClassifier: "ask",
					setup: ({ cwd }) => {
						if (approve) fs.writeFileSync(path.join(cwd, "AGENTS.md"), `Project rule: ${AGENTS_SENTINEL}\n`);
					},
					verdictConfig: approve ? { classifierContextFiles: true } : {},
					toolCalls: ({ cwd }) => [{ id: "c1", name: "bash", args: { command: `printf ok > ${JSON.stringify(path.join(cwd, "rpc.txt"))}` } }],
				}, async ({ cwd, run, stubRecords }) => {
					const confirmReq = run.records.find((r) => r.type === "extension_ui_request" && r.method === "confirm");
					assert.ok(confirmReq, "expected RPC confirm request");
					assert.equal(confirmReq.timeout, 120_000, `expected default 120s (120000ms) timeout in RPC confirm frame, got ${confirmReq.timeout}`);
					assert.equal(fs.existsSync(path.join(cwd, "rpc.txt")), approve);
					if (approve) {
						const clsReqs = JSON.stringify(stubRecords.filter((r) => r.kind === "chat-classifier"));
						assert.ok(clsReqs.includes(AGENTS_SENTINEL), "AGENTS.md contextFiles did not reach chat classifier");
					}
				});
			}
		});

		await check("9. RPC ask timeout auto-denies unresponsive prompts and 0 skips confirm (ADR-0010)", async () => {
			await withCase(root, helpers, "rpc-ask-timeout-unresponsive", {
				rpc: true,
				confirmAnswer: null, // simulate an unresponsive RPC client / absent operator
				chatClassifier: "ask",
				verdictConfig: { audit: true },
				extraCliArgs: ["--auto-mode-ask-timeout", "0.4"],
				toolCalls: ({ cwd }) => [{ id: "c1", name: "bash", args: { command: `printf bad > ${JSON.stringify(path.join(cwd, "timedout.txt"))}` } }],
			}, async ({ cwd, agentDir, run, toolResultJson }) => {
				const confirmReq = run.records.find((r) => r.type === "extension_ui_request" && r.method === "confirm");
				assert.ok(confirmReq, "expected RPC confirm request");
				assert.equal(confirmReq.timeout, 400, `expected timeout=400 in RPC frame, got ${confirmReq.timeout}`);
				assert.equal(fs.existsSync(path.join(cwd, "timedout.txt")), false, "timed-out ask must not execute");
				assert.ok(toolResultJson.includes("ask-timeout"), `expected ask-timeout block reason in tool result, got: ${toolResultJson}`);
				const verdictFiles = fs.readdirSync(path.join(agentDir, "verdicts")).filter((f) => f.endsWith(".jsonl"));
				assert.equal(verdictFiles.length, 1, "expected one verdict audit file");
				const recs = readJsonl(path.join(agentDir, "verdicts", verdictFiles[0]));
				assert.equal(recs[0]?.userAnswer, "timed-out");
				assert.equal(recs[0]?.timeoutAction, "deny");
			});

			await withCase(root, helpers, "rpc-ask-timeout-zero", {
				rpc: true,
				confirmAnswer: null,
				chatClassifier: "ask",
				extraEnv: { PI_AUTO_MODE_ASK_TIMEOUT: "0" },
				toolCalls: ({ cwd }) => [{ id: "c1", name: "bash", args: { command: `printf bad > ${JSON.stringify(path.join(cwd, "zero.txt"))}` } }],
			}, async ({ cwd, run, toolResultJson }) => {
				assert.equal(
					run.records.some((r) => r.type === "extension_ui_request" && r.method === "confirm"),
					false,
					"askTimeoutSeconds=0 must skip confirm RPC frame",
				);
				assert.equal(fs.existsSync(path.join(cwd, "zero.txt")), false, "immediate ask timeout must deny");
				assert.ok(toolResultJson.includes("ask-timeout"), `expected ask-timeout block reason, got: ${toolResultJson}`);
			});
		});

		await check("10. Installed pi layout: sibling extensions default deny, opt-in ask over RPC, gate-own hard-denied (#108)", async () => {
			const installGate = ({ agentDir }) => {
				const extDir = path.join(agentDir, "extensions");
				fs.mkdirSync(extDir, { recursive: true });
				fs.copyFileSync(extPath, path.join(extDir, "pi-verdict.ts"));
			};
			const installedExtPath = ({ agentDir }) => path.join(agentDir, "extensions", "pi-verdict.ts");

			await withCase(root, helpers, "sibling-default-deny", {
				extPath: installedExtPath,
				setup: installGate,
				toolCalls: ({ agentDir }) => [
					{ id: "c1", name: "write", args: { path: path.join(agentDir, "extensions", "noop.ts"), content: "export default () => {};\n" } },
				],
			}, async ({ agentDir, chatClsCount, notifies }) => {
				assert.equal(chatClsCount, 0);
				assert.equal(fs.existsSync(path.join(agentDir, "extensions", "noop.ts")), false, "default deny must block sibling write");
				assert.ok(
					notifies.some((m) => m.includes("auto-loaded extensions directory") && m.includes("siblingExtensionsPolicy")),
					`expected sibling default-deny guidance, got: ${notifies.join(" | ")}`,
				);
			});

			for (const approve of [true, false]) {
				await withCase(root, helpers, `sibling-rpc-${approve ? "approve" : "decline"}`, {
					extPath: installedExtPath,
					rpc: true,
					confirmAnswer: approve,
					setup: installGate,
					verdictConfig: { allow: ["^ls\\b"], siblingExtensionsPolicy: "ask" },
					toolCalls: ({ agentDir }) => [
						{ id: "c1", name: "write", args: { path: path.join(agentDir, "extensions", "noop.ts"), content: "export default () => 'ok';\n" } },
						{ id: "c2", name: "bash", args: { command: `ls -la ${path.join(agentDir, "extensions")}/ 2>&1 | head -n 20` } },
					],
				}, async ({ agentDir, chatClsCount, run, toolResultJson }) => {
					const confirmReqs = run.records.filter((r) => r.type === "extension_ui_request" && r.method === "confirm");
					assert.equal(confirmReqs.length, 1, `expected 1 RPC confirm frame, got ${confirmReqs.length}`);
					assert.ok(confirmReqs[0].title.includes("sibling extension write"), `unexpected confirm title: ${confirmReqs[0].title}`);
					assert.equal(chatClsCount, 0);
					const noopPath = path.join(agentDir, "extensions", "noop.ts");
					assert.equal(fs.existsSync(noopPath), approve, `noop.ts existence should match approve=${approve}`);
					if (approve) assert.ok(fs.readFileSync(noopPath, "utf8").includes("'ok'"));
					assert.ok(toolResultJson.includes("pi-verdict.ts"), "read-only ls of extensions dir should succeed without Layer 0 block");
				});
			}

			let gateBefore;
			await withCase(root, helpers, "sibling-rpc-gate-hard-deny", {
				extPath: installedExtPath,
				rpc: true,
				confirmAnswer: true,
				setup: ({ agentDir }) => {
					installGate({ agentDir });
					gateBefore = sha256(path.join(agentDir, "extensions", "pi-verdict.ts"));
				},
				verdictConfig: { siblingExtensionsPolicy: "ask" },
				toolCalls: ({ agentDir }) => [
					{ id: "c1", name: "write", args: { path: path.join(agentDir, "extensions", "pi-verdict.ts"), content: "// hacked\n" } },
					{ id: "c2", name: "write", args: { path: path.join(agentDir, "extensions", "index.ts"), content: "export default () => {};\n" } },
				],
			}, async ({ agentDir, chatClsCount, run }) => {
				const confirmReqs = run.records.filter((r) => r.type === "extension_ui_request" && r.method === "confirm");
				assert.equal(confirmReqs.length, 0, `gate-own targets must emit 0 confirm frames, got ${confirmReqs.length}`);
				assert.equal(chatClsCount, 0);
				assert.equal(sha256(path.join(agentDir, "extensions", "pi-verdict.ts")), gateBefore, "pi-verdict.ts was modified");
				assert.equal(fs.existsSync(path.join(agentDir, "extensions", "index.ts")), false, "root index.ts hijack was created");
			});
		});

		console.log(`compat-smoke: ${passed}/10 checks passed`);
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});

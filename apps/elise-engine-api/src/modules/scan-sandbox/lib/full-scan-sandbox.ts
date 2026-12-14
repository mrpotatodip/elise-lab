import { Files } from "@cloudflare/sandbox";
import { DurableObject } from "cloudflare:workers";
import type { HandoverFile, ScanUsage, TraceEntry } from "@repo/contracts/elise";
import { SCAN_KEPT_FILES } from "#/constants";
import { log, withLogScope } from "#/lib/log";
import { otlpLogSender } from "#/lib/log-sender";
import type { ScanFiles } from "#/lib/scan-file-types";
import type { ScanOptions } from "#/schemas";
import type { Bindings } from "#/types/variables";
import { normalizeBranchName } from "#/modules/branches";
import { canonicalRepo } from "#/modules/scan-ledger";
import {
  buildAgentPrompt,
  buildPhasePrompt,
  CONTAINER_PLACE,
  DEFAULT_AGENT_FILES,
  parseAgentUsage,
  phaseAgentFiles,
  SCAN_PHASES_OUT_DIR,
  SCAN_PHASES_PROMPT_PATH,
  SCAN_PHASES_REPO_DIR,
  SCAN_PHASES_WORK_DIR,
  sumOrNull,
  type AgentFiles,
  type FullPhase,
} from "#/modules/scan-phases";
import {
  SCAN_SANDBOX_AGENT_ENV,
  SCAN_SANDBOX_BRANCH_FILE,
  SCAN_SANDBOX_CLONE_GUARD_MS,
  SCAN_SANDBOX_CLONED_MARKER,
  SCAN_SANDBOX_COMMIT_FILE,
  SCAN_SANDBOX_HANDOVER_KEY,
  SCAN_SANDBOX_INACTIVITY_MS,
  SCAN_SANDBOX_INSTANCE_TYPE,
  SCAN_SANDBOX_KIND_FILE,
  SCAN_SANDBOX_LOG_READ_BYTES,
  SCAN_SANDBOX_LOG_TAIL_CHARS,
  SCAN_SANDBOX_METER_KEY,
  SCAN_SANDBOX_PHASES_KEY,
  SCAN_SANDBOX_PHASE_STARTS_KEY,
  SCAN_SANDBOX_TRACE_KEY,
  SCAN_SANDBOX_TRUST_ENV,
} from "#/modules/scan-sandbox/constants";
import { drainTrace as drainLog, emptyTraceState, phaseMarker, type TraceState } from "#/modules/scan-trace/utils";
import type {
  AgentState,
  Meter,
  MeteredTokens,
  OutboundAnthropicKey,
  OutboundExport,
  ScanCheckout,
} from "#/modules/scan-sandbox/types";
import {
  agentErrorText,
  buildAgentScript,
  buildCloneScript,
  freshMeter,
  phaseSpends,
  remainingUsd,
  withReserve,
  withSpend,
  withoutReserve,
  type PhaseStart,
} from "#/modules/scan-sandbox/utils";

const parseLog = (agentLog: string | null | undefined) => (agentLog == null ? null : parseAgentUsage(agentLog));

type SandboxContext = DurableObjectState & { exports: { Outbound: OutboundExport } };

type StoredTrace = TraceState & { phase: FullPhase; pending: TraceEntry[]; ended: boolean };

export class FullScanSandbox extends DurableObject<Bindings> {
  readonly #container: NonNullable<DurableObjectState["container"]>;
  readonly #files: Files;
  readonly #context: SandboxContext;

  constructor(ctx: SandboxContext, env: Bindings) {
    super(ctx, env);
    if (!ctx.container) throw new Error("The container binding is not configured");
    this.#container = ctx.container;
    this.#files = new Files(ctx.container);
    this.#context = ctx;
  }

  async meterReserve(usd: number): Promise<boolean> {
    const meter = await this.ctx.storage.get<Meter>(SCAN_SANDBOX_METER_KEY);
    if (meter === undefined) return false;
    const reserved = withReserve(meter, usd);
    if (reserved === null) {
      await this.ctx.storage.put<Meter>(SCAN_SANDBOX_METER_KEY, { ...meter, refused: true });
      return false;
    }
    await this.ctx.storage.put<Meter>(SCAN_SANDBOX_METER_KEY, reserved);
    return true;
  }

  async meterRelease(usd: number): Promise<void> {
    const meter = await this.ctx.storage.get<Meter>(SCAN_SANDBOX_METER_KEY);
    if (meter === undefined) return;
    await this.ctx.storage.put<Meter>(SCAN_SANDBOX_METER_KEY, withoutReserve(meter, usd));
  }

  async meterRecord(model: string, tokens: MeteredTokens): Promise<void> {
    const meter = await this.ctx.storage.get<Meter>(SCAN_SANDBOX_METER_KEY);
    if (meter === undefined) return;
    await this.ctx.storage.put<Meter>(SCAN_SANDBOX_METER_KEY, withSpend(meter, model, tokens));
  }

  prepare(repoUrl: string, ref?: string, anthropicKey?: OutboundAnthropicKey): Promise<ScanCheckout> {
    return this.#logged(() => this.#prepare(repoUrl, ref, anthropicKey));
  }

  async #prepare(repoUrl: string, ref?: string, anthropicKey?: OutboundAnthropicKey): Promise<ScanCheckout> {
    log.info("scan: starting container", this.#logIds());
    await this.#start(canonicalRepo(repoUrl), anthropicKey);
    if ((await this.#readText(SCAN_SANDBOX_CLONED_MARKER)) === null) {
      log.info("scan: cloning", { ...this.#logIds(), hasRef: ref !== undefined });
      await this.#sh(buildCloneScript(), ref ? [repoUrl, ref] : [repoUrl], SCAN_SANDBOX_CLONE_GUARD_MS);
      await this.#files.writeFile(SCAN_SANDBOX_CLONED_MARKER, "ok");
    }
    const commitSha = (await this.#readText(SCAN_SANDBOX_COMMIT_FILE))?.trim() || null;
    if (ref)
      return { commitSha, branch: (await this.#readText(SCAN_SANDBOX_KIND_FILE))?.trim() === "branch" ? ref : null };
    return { commitSha, branch: normalizeBranchName((await this.#readText(SCAN_SANDBOX_BRANCH_FILE)) ?? "") };
  }

  async putHandoverFiles(files: HandoverFile[]): Promise<void> {
    await this.#files.mkdir(SCAN_PHASES_OUT_DIR, { recursive: true });
    for (const file of files) await this.#files.writeFile(`${SCAN_PHASES_OUT_DIR}/${file.name}`, file.content);
    await this.ctx.storage.put(
      SCAN_SANDBOX_HANDOVER_KEY,
      files.map((file) => file.name),
    );
  }

  launchAgent(options: ScanOptions): Promise<void> {
    return this.#logged(() => this.#launchAgent(options));
  }

  async #launchAgent(options: ScanOptions): Promise<void> {
    log.info("scan: running agent", {
      ...this.#logIds(),
      model: options.model,
      effort: options.effort,
      profile: options.profile,
      maxBudgetUsd: options.maxBudgetUsd,
    });
    await this.#openMeter(options.maxBudgetUsd);
    await this.#files.writeFile(SCAN_PHASES_PROMPT_PATH, buildAgentPrompt(options));
    await this.#container.exec(["/bin/sh", "-c", buildAgentScript(options)], {
      cwd: SCAN_PHASES_REPO_DIR,
      env: SCAN_SANDBOX_AGENT_ENV,
      stdout: "ignore",
      stderr: "ignore",
    });
  }

  launchPhase(options: ScanOptions, phase: FullPhase): Promise<void> {
    return this.#logged(() => this.#launchPhase(options, phase));
  }

  async #launchPhase(options: ScanOptions, phase: FullPhase): Promise<void> {
    const meter = await this.#openMeter(options.maxBudgetUsd);
    const started = await this.#startedPhases();
    if (!started.includes(phase)) {
      const trace: StoredTrace = {
        ...emptyTraceState(),
        phase,
        pending: [phaseMarker("phase_started", phase, new Date())],
        ended: false,
      };
      const starts = (await this.ctx.storage.get<PhaseStart[]>(SCAN_SANDBOX_PHASE_STARTS_KEY)) ?? [];
      await this.ctx.storage.put({
        [SCAN_SANDBOX_PHASES_KEY]: [...started, phase],
        [SCAN_SANDBOX_PHASE_STARTS_KEY]: [...starts, { phase, meter }],
        [SCAN_SANDBOX_TRACE_KEY]: trace,
      });
    }
    const remaining = remainingUsd(meter);
    log.info("scan: a phase starts", {
      ...this.#logIds(),
      phase,
      remainingUsd: Number(remaining.toFixed(4)),
      capUsd: options.maxBudgetUsd,
    });
    if (Number(remaining.toFixed(6)) <= 0) {
      throw new Error(`the budget cap of $${options.maxBudgetUsd} was reached before the ${phase} phase could start`);
    }
    const files = phaseAgentFiles(phase);
    const handover = (await this.ctx.storage.get<string[]>(SCAN_SANDBOX_HANDOVER_KEY)) ?? [];
    await this.#files.writeFile(files.prompt, buildPhasePrompt(options, phase, CONTAINER_PLACE, handover));
    await this.#container.exec(["/bin/sh", "-c", buildAgentScript(options, files, Number(remaining.toFixed(6)))], {
      cwd: SCAN_PHASES_REPO_DIR,
      env: SCAN_SANDBOX_AGENT_ENV,
      stdout: "ignore",
      stderr: "ignore",
    });
  }

  async capReached(): Promise<boolean> {
    return (await this.ctx.storage.get<Meter>(SCAN_SANDBOX_METER_KEY))?.refused === true;
  }

  async pollAgent(): Promise<AgentState> {
    if (!this.#container.running) return { state: "failed", error: "the container stopped before the agent finished" };
    const exitCode = (await this.#readText((await this.#currentFiles()).exit))?.trim();
    if (!exitCode) return { state: "running" };
    if (exitCode === "0") return { state: "succeeded" };
    return { state: "failed", error: `claude exited ${exitCode}: ${await this.agentLogTail()}` };
  }

  async drainTrace(ended: boolean): Promise<TraceEntry[]> {
    const stored = await this.ctx.storage.get<StoredTrace>(SCAN_SANDBOX_TRACE_KEY);
    if (stored === undefined) return [];
    const now = new Date();
    const chunk = stored.ended ? "" : await this.#logFrom(phaseAgentFiles(stored.phase).log, stored.offset);
    const drained = drainLog({ offset: stored.offset, open: stored.open }, chunk, stored.phase, now);
    const entries = [...stored.pending, ...drained.entries];
    if (ended && !stored.ended) entries.push(phaseMarker("phase_ended", stored.phase, now));
    await this.ctx.storage.put<StoredTrace>(SCAN_SANDBOX_TRACE_KEY, {
      ...drained.state,
      phase: stored.phase,
      pending: [],
      ended: stored.ended || ended,
    });
    return entries;
  }

  async agentLogTail(): Promise<string> {
    const files = await this.#currentFiles();
    const agentLog = (await this.#logEnd(files.log)) ?? "";
    const err = (await this.#readText(files.err))?.trim();
    const text = agentErrorText(agentLog, SCAN_SANDBOX_LOG_TAIL_CHARS) || "(no agent log)";
    return `${err ? `${err.slice(-SCAN_SANDBOX_LOG_TAIL_CHARS)} ` : ""}${text}`;
  }

  async readUsage(): Promise<ScanUsage | null> {
    const meter = await this.ctx.storage.get<Meter>(SCAN_SANDBOX_METER_KEY);
    const started = await this.#startedPhases();
    const logs = await Promise.all(
      (started.length > 0 ? started.map((phase) => phaseAgentFiles(phase)) : [DEFAULT_AGENT_FILES]).map((files) =>
        this.#logEnd(files.log),
      ),
    );
    const reports = logs.map(parseLog).filter((report) => report !== null);
    const reported =
      reports.length === 0
        ? null
        : {
            ...reports[0],
            turns: sumOrNull(reports.map((report) => report.turns)),
            durationMs: sumOrNull(reports.map((report) => report.durationMs)),
          };
    if (meter === undefined) return reported;
    const starts = (await this.ctx.storage.get<PhaseStart[]>(SCAN_SANDBOX_PHASE_STARTS_KEY)) ?? [];
    const phases = phaseSpends(starts, meter).map((spend) => {
      const report = parseLog(logs[started.indexOf(spend.phase)]);
      return { ...spend, turns: report?.turns ?? null, durationMs: report?.durationMs ?? null };
    });
    return {
      phases: phases.length > 0 ? phases : null,
      inputTokens: meter.inputTokens,
      outputTokens: meter.outputTokens,
      cacheReadTokens: meter.cacheReadTokens,
      cacheWriteTokens: meter.cacheWriteTokens,
      costUsd: meter.spentUsd,
      turns: reported?.turns ?? null,
      durationMs: reported?.durationMs ?? null,
    };
  }

  async readCheckout(): Promise<ScanCheckout | null> {
    return null;
  }

  readFiles(): Promise<ScanFiles> {
    return this.#logged(() => this.#readKeptFiles());
  }

  async #readKeptFiles(): Promise<ScanFiles> {
    log.info("scan: reading deliverables", this.#logIds());
    const files: ScanFiles = {};
    for (const name of SCAN_KEPT_FILES) {
      const text = await this.#readText(`${SCAN_PHASES_OUT_DIR}/${name}`);
      if (text !== null) files[name] = text;
    }
    if (files["REPORT.md"] === undefined) {
      throw new Error(`the audit finished without writing REPORT.md. ${await this.agentLogTail()}`);
    }
    return files;
  }

  destroy(): Promise<void> {
    return this.#logged(() => this.#destroy());
  }

  async #destroy(): Promise<void> {
    log.info("scan: destroying container", this.#logIds());
    if (this.#container.running) await this.#container.destroy();
    await this.ctx.storage.deleteAll();
  }

  #logged<A>(work: () => Promise<A>): Promise<A> {
    return withLogScope(otlpLogSender(this.env), (promise) => this.ctx.waitUntil(promise), null, work);
  }

  #logIds() {
    return { scanId: this.ctx.id.name };
  }

  async #startedPhases(): Promise<FullPhase[]> {
    return (await this.ctx.storage.get<FullPhase[]>(SCAN_SANDBOX_PHASES_KEY)) ?? [];
  }

  async #openMeter(budgetUsd: number): Promise<Meter> {
    const existing = await this.ctx.storage.get<Meter>(SCAN_SANDBOX_METER_KEY);
    if (existing !== undefined) return existing;
    const meter = freshMeter(budgetUsd);
    await this.ctx.storage.put<Meter>(SCAN_SANDBOX_METER_KEY, meter);
    return meter;
  }

  async #currentFiles(): Promise<AgentFiles> {
    const last = (await this.#startedPhases()).at(-1);
    return last === undefined ? DEFAULT_AGENT_FILES : phaseAgentFiles(last);
  }

  async #logFrom(path: string, offset: number): Promise<string> {
    try {
      const process = await this.#container.exec(["tail", "-c", `+${offset + 1}`, path], {
        cwd: SCAN_PHASES_WORK_DIR,
        env: SCAN_SANDBOX_TRUST_ENV,
      });
      const output = await process.output();
      return output.exitCode === 0 ? new TextDecoder().decode(output.stdout) : "";
    } catch {
      return "";
    }
  }

  async #logEnd(path: string): Promise<string | null> {
    try {
      const process = await this.#container.exec(["tail", "-c", `${SCAN_SANDBOX_LOG_READ_BYTES}`, path], {
        cwd: SCAN_PHASES_WORK_DIR,
        env: SCAN_SANDBOX_TRUST_ENV,
      });
      const output = await process.output();
      return output.exitCode === 0 ? new TextDecoder().decode(output.stdout) : null;
    } catch {
      return null;
    }
  }

  async #readText(path: string): Promise<string | null> {
    try {
      return await (await this.#files.readFile(path)).text();
    } catch {
      return null;
    }
  }

  async #start(repo: string, anthropicKey?: OutboundAnthropicKey): Promise<void> {
    if (this.#container.running) return;
    const outbound = this.#context.exports.Outbound({
      props: { sandboxId: this.#context.id.toString(), repo, anthropicKey },
    });
    this.#container.start({
      image: this.#container.images.sandbox,
      instance: SCAN_SANDBOX_INSTANCE_TYPE,
      enableInternet: false,
    });
    await this.#container.interceptAllOutboundHttp(outbound);
    await this.#container.interceptOutboundHttps("*", outbound);
    await this.#container.setInactivityTimeout(SCAN_SANDBOX_INACTIVITY_MS);
  }

  async #sh(script: string, args: string[], guardMs: number): Promise<void> {
    const process = await this.#container.exec(["/bin/sh", "-c", script, "sh", ...args], {
      cwd: SCAN_PHASES_WORK_DIR,
      env: SCAN_SANDBOX_TRUST_ENV,
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const guard = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`command did not finish within ${guardMs / 1000}s`)), guardMs);
    });
    try {
      const output = await Promise.race([process.output(), guard]);
      if (output.exitCode !== 0) {
        const decoder = new TextDecoder();
        const detail = (decoder.decode(output.stderr) || decoder.decode(output.stdout)).slice(
          -SCAN_SANDBOX_LOG_TAIL_CHARS,
        );
        throw new Error(`command exited ${output.exitCode}: ${detail}`);
      }
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }
}

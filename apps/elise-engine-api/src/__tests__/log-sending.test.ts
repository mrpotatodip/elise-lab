import type { WorkflowStep, WorkflowStepConfig } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { buildApp } from "#/index";
import { otlpLogSender } from "#/lib/log-sender";
import { log, openLogScope, type LogRecord } from "#/lib/log";
import { FullScanSandbox } from "#/modules/scan-sandbox";
import { loggedSteps } from "#/modules/scan-workflow/lib";
import type { Bindings } from "#/types/variables";
import { fakeBindings, testExecutionContext } from "./fake-bindings";
import { testDeps } from "./test-deps";

const SCAN = "mq3k9x2ab-11111111-2222-4333-8444-555555555555";
const AXIOM = {
  AXIOM_TOKEN: "ingest-only",
  AXIOM_LOGS_URL: "https://axiom.test/v1/logs",
  AXIOM_LOGS_DATASET: "elise-test-logs",
};

type Posted = { url: string; headers: Headers; body: string };

let posted: Posted[] = [];
let consoleLines: string[] = [];
let answer = 200;

beforeEach(() => {
  posted = [];
  consoleLines = [];
  answer = 200;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    posted.push({ url: request.url, headers: request.headers, body: await request.text() });
    return new Response("{}", { status: answer });
  });
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: string[]) => void consoleLines.push(args.join(" ")));
  }
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const sentText = () => posted.map((request) => request.body).join("\n");

const collectingContext = () => {
  const pending: Promise<unknown>[] = [];
  const context: ExecutionContext = { ...testExecutionContext, waitUntil: (promise) => void pending.push(promise) };
  return { context, settled: () => Promise.all(pending) };
};

const record: LogRecord = {
  time: new Date("2026-12-14T10:00:00.000Z"),
  level: "warn",
  message: "scan ledger: a write changed nothing",
  fields: { scanId: SCAN },
};

describe("sending a batch over OTLP", () => {
  it("posts each line with its own time, level and fields", async () => {
    await otlpLogSender(AXIOM)?.([record]);

    expect(posted).toHaveLength(1);
    expect(posted[0]?.url).toBe(AXIOM.AXIOM_LOGS_URL);
    expect(posted[0]?.headers.get("authorization")).toBe("Bearer ingest-only");
    expect(posted[0]?.headers.get("x-axiom-dataset")).toBe("elise-test-logs");
    expect(posted[0]?.body).toContain('"severityNumber":13,"severityText":"Warn"');
    expect(posted[0]?.body).toContain(`"timeUnixNano":"${record.time.getTime()}000000"`);
    expect(posted[0]?.body).toContain(`"key":"scanId","value":{"stringValue":"${SCAN}"}`);
  });

  it("rejects when the backend refuses the batch", async () => {
    answer = 404;

    await expect(otlpLogSender(AXIOM)?.([record])).rejects.toThrow("404");
  });

  it("makes no network call without a token", async () => {
    const context = collectingContext();
    const { app } = buildApp(testDeps({ logSender: otlpLogSender }));

    await app.fetch(new Request("http://localhost/nothing"), fakeBindings().env, context.context);
    await context.settled();

    expect([otlpLogSender(fakeBindings().env), posted]).toEqual([null, []]);
  });

  it("sends a line logged after its batch closed", async () => {
    const scope = openLogScope(otlpLogSender(AXIOM), null);
    await scope.close();
    scope.run(() => log.error("meter update failed"));

    await vi.waitFor(() => expect(sentText()).toContain("meter update failed"));
  });
});

const env = (): Bindings => fakeBindings(AXIOM).env;

const runOnce = async (_name: string, _config: WorkflowStepConfig, callback: () => Promise<boolean>) => callback();
Object.assign(runOnce, {
  bind: () => {
    throw new Error("a Workflow step is an RPC stub: it has no bind");
  },
});

// SAFETY: only do is used here; it runs the callback once, as a first attempt does.
const oneAttempt: WorkflowStep = { do: runOnce, sleep: async () => undefined } as never;

describe("work without a request sends its own lines", () => {
  it("sends a Workflow step's lines before the step ends, even when it throws", async () => {
    const steps = loggedSteps(oneAttempt, otlpLogSender(AXIOM));

    await expect(
      steps.do("prepare", {}, async () => {
        log.info("scan: preparing", { scanId: SCAN });
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");

    expect(sentText()).toContain("scan: preparing");
  });

  it("sends the Sandbox Durable Object's lines", async () => {
    const pending: Promise<unknown>[] = [];
    const state = {
      container: { running: false },
      id: { name: SCAN },
      storage: { deleteAll: async () => undefined },
      waitUntil: (promise: Promise<unknown>) => void pending.push(promise),
    };
    // SAFETY: destroy reads only the container, the id, the storage and waitUntil.
    const sandbox = new FullScanSandbox(state as never, env());

    await sandbox.destroy();
    await Promise.all(pending);

    expect(sentText()).toContain("scan: destroying container");
    expect(sentText()).toContain(SCAN);
  });

  it("sends the queue consumer's lines", async () => {
    const context = collectingContext();
    const batch = {
      queue: "elise-invite-emails-dlq",
      messages: [{ body: { kind: "password-reset-done", to: "ana@example.com" }, ack: () => undefined }],
    };

    // SAFETY: the dead-letter consumer reads only the queue name, each body and ack.
    await worker.queue(batch as never, env(), context.context);
    await context.settled();

    expect(sentText()).toContain("Email dead-lettered");
    expect(sentText()).not.toContain("ana@example.com");
  });

  it("sends a failed cron job's line", async () => {
    const context = collectingContext();

    // SAFETY: the handler never reads the controller.
    worker.scheduled({} as never, env(), context.context);
    await context.settled().catch(() => undefined);

    await vi.waitFor(() => expect(sentText()).toContain("upload retention failed"), { timeout: 10_000 });
    expect(consoleLines.join("\n")).not.toContain("ingest-only");
  });
});

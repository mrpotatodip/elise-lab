import { CHEF_PROTOCOL_OLDEST } from "@repo/contracts/chef";
import { parties, partyMasterTypes } from "@repo/db-elise/schema";
import { createTestDb } from "@repo/db-elise/test-db";
import { eq } from "drizzle-orm";
import { createChefApp } from "#/app";
import helloFixture from "../../../../packages/contracts/fixtures/chef-helper/hello.json";
import type { HelperLines } from "#/deps";
import { createChangeSignal } from "#/line/change-signal";
import type { HelperImport, HelperJob } from "#/modules/helper/helper-messages";

const memoryLines = () => {
  const signals = new Map<string, ReturnType<typeof createChangeSignal>>();
  const signalOf = (sessionId: string) => {
    const known = signals.get(sessionId) ?? createChangeSignal();
    signals.set(sessionId, known);
    return known;
  };
  return {
    next: (sessionId: string, timeoutMs: number) => signalOf(sessionId).next(timeoutMs),
    changed: async (sessionId: string) => signalOf(sessionId).fire(),
  };
};

const memoryHelpers = () => {
  const online = new Set<string>();
  const protocols = new Map<string, number>();
  const jobs: HelperJob[] = [];
  const imports: HelperImport[] = [];
  const faults = { loseNextSend: false };
  const lines: HelperLines = {
    accept: async (_request, { helperId }) => {
      online.add(helperId);
      return new Response(null);
    },
    connected: async (helperId) => online.has(helperId),
    protocol: async (helperId) => protocols.get(helperId) ?? CHEF_PROTOCOL_OLDEST,
    send: async (helperId, job) => {
      if (faults.loseNextSend) {
        faults.loseNextSend = false;
        return false;
      }
      if (!online.has(helperId)) return false;
      if (job.type === "job") jobs.push(job);
      else imports.push(job);
      return true;
    },
    drop: async (helperId) => {
      online.delete(helperId);
    },
  };
  return { online, protocols, jobs, imports, faults, lines };
};

export const HELPER_ID = "0198f0a2-0000-4000-8000-000000000001";
export const CHECKOUT = { remote: "git@github.com:owner/thing.git", path: "/work/thing" };

export async function openChef({ waitMs = 20_000, pickupMs = 20_000 } = {}) {
  const { db, close } = await createTestDb(MIGRATIONS_DIR);
  const [type] = await db.select().from(partyMasterTypes).where(eq(partyMasterTypes.key, "person"));
  const [owner] = await db.insert(parties).values({ masterTypeId: type.id }).returning();
  const helpers = memoryHelpers();
  let agentToken: string | undefined;
  const app = createChefApp({
    // SAFETY: Chef's queries use select, insert, update and batch, which this PGlite db supports like Neon's HTTP driver.
    db: db as never,
    ownerPartyId: owner.id,
    webUrl: "http://chef.test",
    lines: memoryLines(),
    helpers: helpers.lines,
    waitMs,
    pickupMs,
  });

  const tool = async (name: string, args: object) => {
    agentToken ??= (await makeToken("agent")).token;
    const response = await app.mcp(
      new Request("http://chef.test/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${agentToken}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      }),
    );
    const { result } = (await response.json()) as {
      result: { isError: boolean; content: { text: string }[] };
    };
    return { isError: result.isError, value: JSON.parse(result.content[0].text) };
  };

  const readSession = async (sessionId: string) => {
    const response = await app.page(new Request(`http://chef.test/sessions/${sessionId}`));
    const body = (await response.json()) as {
      data: {
        rounds: { number: number; answers: unknown }[];
        decisions: { id: string; state: string; answer: unknown; reopenReason: string | null }[];
        agentError: string | null;
        agent: string;
        understood: boolean;
        answersUnconfirmed: boolean;
        docs: { imported: boolean; terms: unknown[]; adrs: unknown[] };
        tickets: { number: number; byHand: boolean }[];
      };
    };
    return body.data;
  };

  const reopen = (sessionId: string, id: string) =>
    app.page(
      new Request(`http://chef.test/sessions/${sessionId}/decisions/reopen`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id }),
      }),
    );

  const submit = (sessionId: string, round: number, body: object) =>
    app.page(
      new Request(`http://chef.test/sessions/${sessionId}/rounds/${round}/submit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );

  const startSession = async () => {
    const { value } = await tool("start_session", {
      remote: "git@github.com:owner/thing.git",
      path: "/work/thing",
      topic: "Add a thing",
    });
    return value.sessionId as string;
  };

  const waitForRound = async (sessionId: string, number: number) => {
    await expect.poll(async () => (await readSession(sessionId)).rounds.length).toBe(number);
  };

  const listSessions = async () => {
    const response = await app.page(new Request("http://chef.test/sessions"));
    return (
      (await response.json()) as {
        data: { remote: string; sessions: { topic: string; openRound: number | null }[] }[];
      }
    ).data;
  };

  const mcpStatus = async (headers: Record<string, string>) => {
    const response = await app.mcp(
      new Request("http://chef.test/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      }),
    );
    return response.status;
  };

  const postPage = (path: string, body: object = {}) =>
    app.page(
      new Request(`http://chef.test${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );

  const makeToken = async (name: string, scope: "mcp" | "helper" = "mcp") => {
    const response = await postPage("/tokens", { name, scope });
    return ((await response.json()) as { data: { id: string; token: string } }).data;
  };

  const revokeToken = (id: string) => postPage(`/tokens/${id}/revoke`);

  const openHelperLine = (token?: string) =>
    app.helperLine(
      new Request(`http://chef.test/helper/line?helper=${HELPER_ID}&name=mac`, {
        headers: token ? { authorization: `Bearer ${token}` } : {},
      }),
    );

  const connectHelper = async ({ protocol = helloFixture.protocol }: { protocol?: number | null } = {}) => {
    const made = await makeToken("mac", "helper");
    await openHelperLine(made.token);
    if (protocol !== null) helpers.protocols.set(HELPER_ID, protocol);
    const line = { helperId: HELPER_ID, ownerPartyId: owner.id };
    await app.helperMessage(line, JSON.stringify({ type: "checkouts", checkouts: [CHECKOUT] }));
    const failJob = (sessionId: string, message: string) =>
      app.helperMessage(line, JSON.stringify({ type: "job_failed", sessionId, message }));
    const finishJob = (sessionId: string) => app.helperMessage(line, JSON.stringify({ type: "job_done", sessionId }));
    const report = (message: object) => app.helperMessage(line, JSON.stringify(message));
    return { tokenId: made.id, failJob, finishJob, report };
  };

  const act = (sessionId: string, body: object) => postPage(`/sessions/${sessionId}/actions`, body);

  const startFromPage = (body: object) => postPage("/sessions", body);

  const listHelpers = async () => {
    const response = await app.page(new Request("http://chef.test/helpers"));
    return ((await response.json()) as { data: unknown[] }).data;
  };

  const confirmNoDocs = (sessionId: string) => postPage(`/sessions/${sessionId}/docs/none`);

  const readInstructions = async () => {
    const response = await app.page(new Request("http://chef.test/instructions"));
    return ((await response.json()) as { data: { kind: string; body: string; isDefault: boolean }[] }).data;
  };

  const importRequest = (path: string, authorization: string | undefined, body: BodyInit) =>
    app.importDocs(
      new Request(`http://chef.test${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", ...(authorization ? { authorization } : {}) },
        body,
      }),
    );

  const importDocs = async (files: { path: string; content: string }[]) => {
    const { token } = await makeToken("importer");
    const response = await importRequest("/import", `Bearer ${token}`, JSON.stringify({ ...CHECKOUT, files }));
    const body = (await response.json()) as {
      data: { imported: boolean } | null;
      error: { message: string } | null;
    };
    return { isError: !response.ok, value: { ...body.data, ...body.error } };
  };

  const listTools = async () => {
    const { token } = await makeToken("lister");
    const response = await app.mcp(
      new Request("http://chef.test/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      }),
    );
    const { result } = (await response.json()) as { result: { tools: { name: string }[] } };
    return result.tools.map(({ name }) => name);
  };

  return {
    importRequest,
    importDocs,
    listTools,
    readInstructions,
    postPage,
    db,
    faults: helpers.faults,
    confirmNoDocs,
    tool,
    readSession,
    listSessions,
    reopen,
    submit,
    startSession,
    waitForRound,
    mcpStatus,
    makeToken,
    revokeToken,
    openHelperLine,
    connectHelper,
    act,
    startFromPage,
    listHelpers,
    jobs: helpers.jobs,
    imports: helpers.imports,
    online: helpers.online,
    close,
  };
}

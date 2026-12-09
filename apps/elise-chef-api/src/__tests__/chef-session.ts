import { parties, partyMasterTypes } from "@repo/db-elise/schema";
import { createTestDb } from "@repo/db-elise/test-db";
import { eq } from "drizzle-orm";
import { createChefApp } from "#/app";
import { createChangeSignal } from "#/line/change-signal";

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

export async function openChef({ waitMs = 20_000 } = {}) {
  const { db, close } = await createTestDb(MIGRATIONS_DIR);
  const [type] = await db.select().from(partyMasterTypes).where(eq(partyMasterTypes.key, "person"));
  const [owner] = await db.insert(parties).values({ masterTypeId: type.id }).returning();
  const app = createChefApp({
    // SAFETY: Chef's queries use select, insert, update and batch, which this PGlite db supports like Neon's HTTP driver.
    db: db as never,
    ownerPartyId: owner.id,
    webUrl: "http://chef.test",
    lines: memoryLines(),
    waitMs,
  });

  const tool = async (name: string, args: object) => {
    const response = await app.mcp(
      new Request("http://chef.test/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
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
        docs: { terms: unknown[]; adrs: unknown[] };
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

  return { tool, readSession, listSessions, submit, reopen, startSession, waitForRound, close };
}

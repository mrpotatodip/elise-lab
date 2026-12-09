import helloFixture from "../../../../packages/contracts/fixtures/chef-helper/hello.json";
import jobFixture from "../../../../packages/contracts/fixtures/chef-helper/job.json";
import { CHECKOUT, HELPER_ID, openChef } from "./chef-session";

const QUESTIONS = [{ id: "Q1", title: "Where does it live?", recommendation: "In the api." }];
const ACCEPT = { answers: [{ id: "Q1", kind: "accept" }], comment: "go on" };
const NEW_SESSION = { helperId: HELPER_ID, path: CHECKOUT.path, topic: "Add a thing" };

const startedByHelper = async (chef: Awaited<ReturnType<typeof openChef>>) => {
  const helper = await chef.connectHelper();
  const response = await chef.startFromPage(NEW_SESSION);
  const { data } = (await response.json()) as { data: { sessionId: string } };
  return { ...helper, sessionId: data.sessionId };
};

describe("a Session started from the page", () => {
  it("sends the helper a job with the instructions, and one more for each submitted Round", async () => {
    const chef = await openChef();
    const { sessionId } = await startedByHelper(chef);

    expect(chef.jobs).toHaveLength(1);
    expect(Object.keys(chef.jobs[0]).toSorted()).toEqual(Object.keys(jobFixture).toSorted());
    expect(chef.jobs[0]).toMatchObject({ type: "job", sessionId, resume: false, path: CHECKOUT.path });
    expect(chef.jobs[0].instructions).toContain("ask_round");
    expect(chef.jobs[0].message).toContain("Topic: Add a thing");

    expect(await chef.tool("ask_round", { sessionId, questions: QUESTIONS })).toEqual({
      isError: false,
      value: { status: "asked", round: 1 },
    });
    expect((await chef.submit(sessionId, 1, ACCEPT)).status).toBe(200);

    expect(chef.jobs).toHaveLength(2);
    expect(chef.jobs[1]).toMatchObject({ sessionId, resume: true, path: CHECKOUT.path });
    expect(chef.jobs[1].message).toContain(JSON.stringify(ACCEPT));
    await chef.close();
  });

  it.each([
    ["no agent is connected", {}, true, 409],
    ["the helper did not report the folder", { path: "/etc" }, false, 400],
    ["the helper is unknown", { helperId: "0198f0a2-0000-4000-8000-000000000002" }, false, 404],
  ])("is refused when %s", async (_why, change, offline, status) => {
    const chef = await openChef();
    await chef.connectHelper();
    if (offline) chef.online.clear();

    const response = await chef.startFromPage({ ...NEW_SESSION, ...change });

    expect(response.status).toBe(status);
    expect(chef.jobs).toEqual([]);
    await chef.close();
  });

  it("keeps the Round open when it is submitted with no agent connected", async () => {
    const chef = await openChef();
    const { sessionId } = await startedByHelper(chef);
    await chef.tool("ask_round", { sessionId, questions: QUESTIONS });
    chef.online.clear();

    expect((await chef.submit(sessionId, 1, ACCEPT)).status).toBe(409);
    expect((await chef.readSession(sessionId)).rounds[0].answers).toBeNull();
    expect(chef.jobs).toHaveLength(1);
    await chef.close();
  });

  it("shows why the helper could not run a job", async () => {
    const chef = await openChef();
    const { sessionId, failJob } = await startedByHelper(chef);

    await failJob(sessionId, "claude is not installed");

    expect((await chef.readSession(sessionId)).agentError).toBe("claude is not installed");
    await chef.close();
  });
});

const settledByHelper = async (chef: Awaited<ReturnType<typeof openChef>>) => {
  const helper = await startedByHelper(chef);
  await chef.tool("ask_round", { sessionId: helper.sessionId, questions: QUESTIONS });
  await chef.submit(helper.sessionId, 1, ACCEPT);
  return helper;
};

describe("an Action on a Session the helper runs", () => {
  it("is refused while the agent is still working, and starts it again once it has finished", async () => {
    const chef = await openChef();
    const { sessionId, finishJob } = await settledByHelper(chef);
    await finishJob(sessionId);
    expect((await chef.readSession(sessionId)).agent).toBe("working");

    expect((await chef.act(sessionId, { action: "make_spec" })).status).toBe(409);
    expect(chef.jobs).toHaveLength(2);

    await finishJob(sessionId);
    expect((await chef.readSession(sessionId)).agent).toBe("waiting");
    expect((await chef.act(sessionId, { action: "make_spec" })).status).toBe(200);

    expect(chef.jobs).toHaveLength(3);
    expect(chef.jobs[2]).toMatchObject({ sessionId, resume: true });
    expect(chef.jobs[2].instructions).toContain("write_spec");
    await chef.close();
  });

  it("starts the agent again when the user reopens a Decision", async () => {
    const chef = await openChef();
    const { sessionId, finishJob } = await settledByHelper(chef);
    await finishJob(sessionId);
    await finishJob(sessionId);

    expect((await chef.reopen(sessionId, "Q1")).status).toBe(200);

    expect(chef.jobs).toHaveLength(3);
    expect(chef.jobs[2]).toMatchObject({ sessionId, resume: true });
    expect(chef.jobs[2].message).toContain("reopened Decision Q1");
    await chef.close();
  });

  it("reopens with the Mac off, sends nothing, and the next button press carries it", async () => {
    const chef = await openChef();
    const { sessionId, finishJob } = await settledByHelper(chef);
    await finishJob(sessionId);
    await finishJob(sessionId);
    chef.online.clear();

    expect((await chef.reopen(sessionId, "Q1")).status).toBe(200);

    const reopened = await chef.readSession(sessionId);
    expect(reopened.decisions[0].state).toBe("open");
    expect(reopened.agent).toBe("disconnected");
    chef.online.add(HELPER_ID);
    expect(chef.jobs).toHaveLength(2);

    expect((await chef.act(sessionId, { action: "keep_going" })).status).toBe(200);

    expect(chef.jobs).toHaveLength(3);
    expect(chef.jobs[2].message).toContain("reopened Decision Q1");
    await chef.close();
  });
});

describe("a job", () => {
  it("runs in the Session's own checkout, even after another Session started elsewhere in the Codebase", async () => {
    const chef = await openChef();
    const { sessionId } = await startedByHelper(chef);
    await chef.tool("start_session", { remote: CHECKOUT.remote, path: "/work/other", topic: "Elsewhere" });
    await chef.tool("ask_round", { sessionId, questions: QUESTIONS });

    await chef.submit(sessionId, 1, ACCEPT);

    expect(chef.jobs[1]).toMatchObject({ sessionId, path: CHECKOUT.path });
    await chef.close();
  });

  it("is not sent, and the Round stays open, once the Mac no longer reports that checkout", async () => {
    const chef = await openChef();
    const { sessionId, report } = await startedByHelper(chef);
    await chef.tool("ask_round", { sessionId, questions: QUESTIONS });
    await report({ type: "checkouts", checkouts: [{ ...CHECKOUT, path: "/work/moved" }] });

    expect((await chef.submit(sessionId, 1, ACCEPT)).status).toBe(409);

    expect(chef.jobs).toHaveLength(1);
    expect((await chef.readSession(sessionId)).rounds[0].answers).toBeNull();
    await chef.close();
  });

  it("is started once for a button pressed twice", async () => {
    const chef = await openChef();
    const { sessionId, finishJob } = await settledByHelper(chef);
    await finishJob(sessionId);
    await finishJob(sessionId);

    const pressed = await Promise.all([1, 2].map(() => chef.act(sessionId, { action: "make_spec" })));

    expect(pressed.map((response) => response.status).toSorted()).toEqual([200, 409]);
    expect(chef.jobs).toHaveLength(3);
    expect((await chef.readSession(sessionId)).understood).toBe(true);
    await chef.close();
  });

  it.each([
    ["the line drops before the job is sent", true],
    ["the job is lost on the way and the Mac reconnects", false],
  ])("carries the Answers again when %s", async (_why, notSent) => {
    const chef = await openChef();
    const { sessionId, finishJob, report } = await startedByHelper(chef);
    await finishJob(sessionId);
    await chef.tool("ask_round", { sessionId, questions: QUESTIONS });
    chef.faults.loseNextSend = notSent;
    expect((await chef.submit(sessionId, 1, ACCEPT)).status).toBe(200);
    await report({ type: "checkouts", checkouts: [CHECKOUT], running: [] });
    expect((await chef.readSession(sessionId)).answersUnconfirmed).toBe(true);

    expect((await chef.act(sessionId, { action: "keep_going" })).status).toBe(200);

    expect(chef.jobs.at(-1)?.message).toContain(JSON.stringify(ACCEPT));
    await finishJob(sessionId);
    expect((await chef.readSession(sessionId)).answersUnconfirmed).toBe(false);
    await chef.close();
  });

  it("names the glossaries of the Codebase, which are all Claude may write besides ADRs and the map", async () => {
    const chef = await openChef();
    const { sessionId, finishJob } = await startedByHelper(chef);
    await chef.confirmNoDocs(sessionId);
    await chef.tool("add_glossary_term", {
      sessionId,
      context: "Billing",
      contextPath: "apps/billing/GLOSSARY.md",
      term: "Invoice",
      definition: "A request for payment.",
    });
    await finishJob(sessionId);
    await chef.tool("ask_round", { sessionId, questions: QUESTIONS });

    await chef.submit(sessionId, 1, ACCEPT);

    expect(chef.jobs[1].glossaries).toEqual(["apps/billing/GLOSSARY.md"]);
    await chef.close();
  });
});

describe("a helper's line", () => {
  it("is refused without a live Chef token, and is dropped when its token is revoked", async () => {
    const chef = await openChef();
    expect((await chef.openHelperLine()).status).toBe(401);
    expect((await chef.openHelperLine("chef_00")).status).toBe(401);
    expect(await chef.listHelpers()).toEqual([]);

    const { tokenId } = await chef.connectHelper();
    expect(await chef.listHelpers()).toEqual([
      { id: HELPER_ID, name: "mac", connected: true, protocol: helloFixture.protocol, checkouts: [CHECKOUT] },
    ]);

    await chef.revokeToken(tokenId);

    expect(await chef.listHelpers()).toMatchObject([{ connected: false }]);
    await chef.close();
  });
});

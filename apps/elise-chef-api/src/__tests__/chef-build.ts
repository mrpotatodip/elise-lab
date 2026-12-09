import type { openChef } from "./chef-session";

export type Chef = Awaited<ReturnType<typeof openChef>>;

export const QUESTIONS = [
  { id: "Q1", title: "Where does it live?", recommendation: "In the api." },
  { id: "Q2", title: "Who may read it?", recommendation: "Only the owner." },
];

export const ANSWERS = {
  answers: [
    { id: "Q1", kind: "accept", note: "keep it small" },
    { id: "Q2", kind: "own", text: "The owner and the agent." },
  ],
  comment: "ship it this week",
};

export const askAndSubmit = async (
  chef: Chef,
  sessionId: string,
  number: number,
  questions: object[],
  body: object,
) => {
  const asked = chef.tool("ask_round", { sessionId, questions });
  await chef.waitForRound(sessionId, number);
  await chef.submit(sessionId, number, body);
  await asked;
};

export const settledSession = async (chef: Chef) => {
  const sessionId = await chef.startSession();
  await askAndSubmit(chef, sessionId, 1, QUESTIONS, ANSWERS);
  return sessionId;
};

// The agent waits, and the user presses the button.
export const press = async (chef: Chef, sessionId: string, action: string) => {
  const waiting = chef.tool("wait_for_action", { sessionId });
  await expect.poll(async () => (await chef.readSession(sessionId)).agent).toBe("waiting");
  expect((await chef.act(sessionId, { action })).status).toBe(200);
  await waiting;
};

export const makeSpec = async (chef: Chef, sessionId: string) => {
  await press(chef, sessionId, "make_spec");
  return chef.tool("write_spec", { sessionId, title: "A thing", body: "## Problem\n\nThere is no thing." });
};

export const ticket = (number: number, blockedBy: number[] = [], decisions: string[] = ["Q1"]) => ({
  number,
  title: `Ticket ${number}`,
  description: `Build part ${number}.`,
  criteria: ["It works", "It is tested"],
  blockedBy,
  decisions,
});

export const makeTickets = async (chef: Chef, sessionId: string, tickets: object[]) => {
  await press(chef, sessionId, "make_tickets");
  return chef.tool("write_tickets", { sessionId, tickets });
};

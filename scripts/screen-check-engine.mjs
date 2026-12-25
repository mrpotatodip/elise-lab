// The stand-in engine behind `pnpm screen:check`. It answers `/me` as an Account admin with every
// Power, passes a GET to the real local engine, and refuses every write that no stub answers, so a
// screen can be driven through any state without changing data. A read that only a signed-in person
// may make gets a made-up answer.
import fs from "node:fs";
import http from "node:http";
import { pathToFileURL } from "node:url";
import { PERSON_ID, personAnswer } from "./screen-check-people.mjs";

const SLOW_MS = 1500;
export const MODES = ["full", "slow", "down"];

export const meAnswer = (accountId, powers) => ({
  user: { id: "check", partyId: PERSON_ID, name: "Screen Check", email: "check@example.test" },
  partyType: "person",
  isSuperuser: false,
  twoFactorEnabled: true,
  twoFactorSetupRequired: false,
  accounts: [
    { id: accountId, name: "Check account", slug: "check", role: "tenant_admin", roleLabel: "Account admin", powers },
  ],
});

const send = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
const refuse = (res, status, code, message) => send(res, status, { data: null, error: { code, message } });

// Reads the stub file again after each save, so a new state needs no restart.
const stubLoader = (file) => {
  let loaded = { mtime: 0, answer: undefined };
  return async () => {
    if (!file) return undefined;
    const mtime = fs.statSync(file).mtimeMs;
    if (mtime !== loaded.mtime) {
      loaded = { mtime, answer: (await import(`${pathToFileURL(file).href}?v=${mtime}`)).default };
    }
    return loaded.answer;
  };
};

const signIn = (res, dashboardUrl, cookie) => {
  res.writeHead(302, {
    location: dashboardUrl,
    "set-cookie": `elise_session=${cookie}; Path=/; HttpOnly; SameSite=Lax`,
  });
  res.end();
};

export function screenCheckEngine({ engineUrl, dashboardUrl, token, accountId, powers, stubs }) {
  const loadStub = stubLoader(stubs);
  const log = [];
  let mode = "full";

  const control = (url, res) => {
    if (url.pathname === "/__in") return signIn(res, dashboardUrl, "check");
    if (url.pathname === "/__out") return signIn(res, dashboardUrl, "; Max-Age=0");
    if (url.pathname === "/__log") return send(res, 200, log);
    const asked = url.pathname.replace("/__mode/", "");
    if (!MODES.includes(asked)) return refuse(res, 404, "NOT_FOUND", `Modes: ${MODES.join(", ")}`);
    mode = asked;
    return send(res, 200, { mode });
  };

  return http.createServer(async (req, res) => {
    const url = new URL(req.url, engineUrl);
    if (url.pathname.startsWith("/__")) return control(url, res);
    let text = "";
    for await (const chunk of req) text += chunk;
    log.push({ method: req.method, path: req.url, body: text.slice(0, 200) });

    const readEngine = () =>
      fetch(engineUrl + req.url, { headers: { authorization: `Bearer ${token}`, "x-account-id": accountId } });
    try {
      if (mode === "slow") await new Promise((done) => setTimeout(done, SLOW_MS));
      if (mode === "down" && url.pathname !== "/me")
        return refuse(res, 502, "BAD_GATEWAY", "The engine did not answer");

      const stub = await loadStub();
      const stubbed = await stub?.({
        method: req.method,
        path: url.pathname,
        query: url.searchParams,
        body: text ? JSON.parse(text) : undefined,
        read: async () => {
          const answer = await readEngine();
          return answer.status === 401 ? personAnswer(url.pathname) : (await answer.json()).data;
        },
      });
      if (stubbed?.error) return refuse(res, stubbed.status ?? 409, stubbed.code ?? "CONFLICT", stubbed.error);
      if (stubbed) return send(res, 200, { data: stubbed.data, error: null });

      if (url.pathname === "/me") return send(res, 200, { data: meAnswer(accountId, powers), error: null });
      if (req.method !== "GET") return refuse(res, 405, "READ_ONLY", "screen:check saves nothing: add a stub");
      const answer = await readEngine();
      const madeUp = answer.status === 401 ? personAnswer(url.pathname) : undefined;
      if (madeUp) return send(res, 200, { data: madeUp, error: null });
      res.writeHead(answer.status, { "content-type": answer.headers.get("content-type") ?? "application/json" });
      return res.end(Buffer.from(await answer.arrayBuffer()));
    } catch (error) {
      console.error(`screen:check: ${req.method} ${req.url}: ${error.message}`);
      return refuse(res, 500, "SCREEN_CHECK", error.message);
    }
  });
}

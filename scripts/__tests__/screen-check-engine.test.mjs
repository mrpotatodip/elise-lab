import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { screenCheckEngine } from "../screen-check-engine.mjs";

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "screen-check-"));
const stubs = path.join(folder, "stubs.mjs");
const reached = [];
const listen = (server) =>
  new Promise((done) => server.listen(0, () => done(`http://localhost:${server.address().port}`)));
const engine = http.createServer((req, res) => {
  reached.push(`${req.method} ${req.url} ${req.headers["x-account-id"]}`);
  res.setHeader("content-type", "application/json");
  if (["/runners", "/new-person-route"].includes(req.url)) {
    res.statusCode = 401;
    return res.end(JSON.stringify({ data: null, error: { code: "UNAUTHORIZED", message: "Unauthorized" } }));
  }
  res.end(JSON.stringify({ data: { from: "engine" }, error: null }));
});
let standIn;
let url;
const call = async (route, init) => {
  const res = await fetch(url + route, init);
  return { status: res.status, body: await res.json() };
};

before(async () => {
  fs.writeFileSync(stubs, "export default () => undefined;\n");
  standIn = screenCheckEngine({
    engineUrl: await listen(engine),
    dashboardUrl: "http://[::1]:1/",
    token: "t",
    accountId: "acct",
    powers: ["company:repos:delete"],
    stubs,
  });
  url = await listen(standIn);
});
after(() => {
  standIn.close();
  engine.close();
  fs.rmSync(folder, { recursive: true, force: true });
});

describe("screen:check stand-in engine", () => {
  it("passes a read to the engine as the account", async () => {
    assert.deepEqual((await call("/repos?a=1")).body.data, { from: "engine" });
    assert.equal(reached.at(-1), "GET /repos?a=1 acct");
  });

  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    it(`refuses a ${method} with no stub and never sends it on`, async () => {
      const before = reached.length;
      const { status, body } = await call("/findings/triage", { method });
      assert.equal(status, 405);
      assert.equal(body.error.code, "READ_ONLY");
      assert.equal(reached.length, before);
    });
  }

  it("makes up a read that only a person may make, and shows the 401 of one it does not know", async () => {
    assert.equal((await call("/runners")).body.data[0].state, "connected");
    assert.equal((await call("/new-person-route")).status, 401);
  });

  it("answers /me itself with the powers it was given", async () => {
    const { body } = await call("/me");
    assert.deepEqual(body.data.accounts[0].powers, ["company:repos:delete"]);
  });

  it("reads a changed stub file without a restart, and lets a stub edit a real answer", async () => {
    fs.writeFileSync(
      stubs,
      `export default async ({ method, path, body, read }) => {
        if (method === "POST") return body.ok ? { data: body } : { error: "Refused", status: 409 };
        if (path === "/repos") return { data: { ...(await read()), extra: true } };
      };\n`,
    );
    fs.utimesSync(stubs, new Date(), new Date(Date.now() + 5000));
    assert.deepEqual((await call("/repos")).body.data, { from: "engine", extra: true });
    assert.deepEqual((await call("/x", { method: "POST", body: '{"ok":true}' })).body.data, { ok: true });
    assert.equal((await call("/x", { method: "POST", body: "{}" })).status, 409);
  });

  it("fails every call but /me in mode down", async () => {
    await call("/__mode/down");
    assert.equal((await call("/repos")).status, 502);
    assert.equal((await call("/me")).status, 200);
    await call("/__mode/full");
  });
});

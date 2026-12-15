import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "#/index";
import { buildAuth } from "#/lib/auth";
import type { PoolDbType } from "#/lib/db-connection";
import { testDeps } from "./test-deps";

const EMAIL = "ada@example.com";
const TOKEN = ["made", "up", "reset", "value"].join("-");
const LINK = `https://evil.example/x?who=${EMAIL}&token=${TOKEN}`;
const PRIVATE = [EMAIL, TOKEN, "evil.example"];

const LEVELS = ["error", "warn", "info", "log"] as const;

const captureConsole = () => {
  const spies = LEVELS.map((level) => vi.spyOn(console, level).mockImplementation(() => undefined));
  return () => spies.flatMap((spy) => spy.mock.calls.map((call) => call.map(String).join(" ")));
};

afterEach(() => vi.restoreAllMocks());

describe("the sign-in library's log lines", () => {
  it.each(["error", "warn"] as const)(
    "writes a %s line as one redacted JSON line, message and arguments",
    async (level) => {
      const lines = captureConsole();
      const auth = buildAuth({
        // SAFETY: only the library's logger is used, which never touches the database.
        db: {} as PoolDbType,
        secret: "auth-log-test-secret-0123456789abcdef",
        baseUrl: "http://localhost:8787",
        trustedOrigins: ["http://localhost:3100"],
        dashboardUrl: "http://localhost:3100",
        enqueueEmail: async () => undefined,
      });

      (await auth.$context).logger[level](`Invalid redirectURL: ${LINK}`, { email: EMAIL }, new Error(`for ${EMAIL}`));

      expect(lines().map((line) => JSON.parse(line))).toEqual([
        {
          level,
          message: "sign-in library",
          detail: "Invalid redirectURL: <url>",
          args: [{ email: "<redacted>" }, "Error: for <email>"],
        },
      ]);
    },
  );

  it("logs a failed database call under /auth once, with no email or token", async () => {
    const lines = captureConsole();
    const { app } = buildApp(testDeps());

    const res = await app.request(
      "/auth/request-password-reset",
      {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://localhost:3100" },
        body: JSON.stringify({ email: EMAIL, redirectTo: "/reset-password" }),
      },
      {
        DATABASE_URL: "postgres://user:password@127.0.0.1:1/none",
        AUTH_SECRET: "auth-log-test-secret-0123456789abcdef",
        AUTH_BASE_URL: "http://localhost:8787",
        AUTH_TRUSTED_ORIGINS: "http://localhost:3100",
        DASHBOARD_URL: "http://localhost:3100",
      },
      { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} },
    );

    expect(res.status).toBe(500);
    const written = lines();
    expect(written.map((line) => JSON.parse(line).message)).toEqual([
      "Unclassified error reached app.onError",
      "request done",
    ]);
    expect(PRIVATE.filter((value) => written.join("\n").includes(value))).toEqual([]);
  });
});

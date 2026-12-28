import { describe, expect, it } from "vitest";
import { runEngine } from "#/lib/run-engine";
import { AUTH_COPY } from "#/modules/auth/constants";
import {
  resendVerificationEffect,
  resetPasswordEffect,
  signInEffect,
  signOutEffect,
  verifyEmailEffect,
} from "#/modules/auth/server/sign-in";
import {
  confirmTwoFactorEffect,
  disableTwoFactorEffect,
  regenerateBackupCodesEffect,
  startTwoFactorEffect,
  verifySecondStepEffect,
} from "#/modules/auth/server/two-factor";
import { fakeEngine } from "./fake-engine";

const ME = {
  data: {
    user: { id: "u", name: "N", email: "n@example.com" },
    partyType: "person",
    isSuperuser: false,
    accounts: [
      { id: "6f1c1a58-4f0e-4a43-8d7e-0c9d3a5b2e11", name: "A", slug: "a", role: "member", roleLabel: "Member" },
    ],
    twoFactorSetupRequired: true,
  },
  error: null,
};

const ignoreToken = (): void => undefined;

const failure = (effect: Parameters<typeof runEngine>[0], layer: Parameters<typeof runEngine>[1]) =>
  runEngine(effect, layer).catch((error: Error) => error);

describe("sign-in", () => {
  const credentials = { email: "n@example.com", password: "pw" };

  it("an unverified email asks for the email step", async () => {
    const { layer } = fakeEngine({ "/auth/sign-in/email": { status: 403, code: "EMAIL_NOT_VERIFIED" } });
    await expect(runEngine(signInEffect(credentials, ignoreToken), layer)).resolves.toEqual({
      outcome: "unverified",
    });
  });

  it("any other refusal reaches the browser with its status and code", async () => {
    const { layer } = fakeEngine({ "/auth/sign-in/email": { status: 401, code: "INVALID_EMAIL_OR_PASSWORD" } });
    expect(await failure(signInEffect(credentials, ignoreToken), layer)).toMatchObject({
      kind: "EngineRefused",
      status: 401,
      code: "INVALID_EMAIL_OR_PASSWORD",
    });
  });

  it("a Two-factor redirect hands back the engine's cookies and no token", async () => {
    const { layer } = fakeEngine({
      "/auth/sign-in/email": { body: { twoFactorRedirect: true }, setCookies: ["better-auth.two_factor=abc; Path=/"] },
    });
    await expect(runEngine(signInEffect(credentials, ignoreToken), layer)).resolves.toEqual({
      outcome: "challenge",
      challengeCookies: ["better-auth.two_factor=abc; Path=/"],
    });
  });

  it("a token says if Two-factor setup is required, asking /me with that token", async () => {
    const { layer, asked } = fakeEngine({ "/auth/sign-in/email": { body: { token: "tok" } }, "/me": { body: ME } });
    await expect(runEngine(signInEffect(credentials, ignoreToken), layer)).resolves.toEqual({
      outcome: "session",
      token: "tok",
      setupRequired: true,
    });
    expect(asked.find(({ path }) => path === "/me")?.token).toBe("tok");
  });

  it("the token is handed over as soon as the session exists, before /me is asked", async () => {
    const { layer, asked } = fakeEngine({ "/auth/sign-in/email": { body: { token: "tok" } }, "/me": { status: 500 } });
    const askedWhenSaved: string[][] = [];
    const save = (token: string) => {
      askedWhenSaved.push([token, ...asked.map(({ path }) => path)]);
    };
    await failure(signInEffect(credentials, save), layer);
    expect(askedWhenSaved).toEqual([["tok", "/auth/sign-in/email"]]);
  });

  it("an answer of the wrong shape is a broken contract, not a bug", async () => {
    const { layer } = fakeEngine({ "/auth/sign-in/email": { body: { nothing: 1 } } });
    expect(await failure(signInEffect(credentials, ignoreToken), layer)).toMatchObject({ kind: "ContractBroken" });
  });
});

describe("email links", () => {
  it.each([
    { status: 429, message: AUTH_COPY.verify.wait },
    { status: 500, message: "engine said no" },
  ])("resending answered $status shows: $message", async ({ status, message }) => {
    const { layer } = fakeEngine({ "/sign-up/resend-verification": { status } });
    const caught = await failure(resendVerificationEffect({ email: "n@example.com" }), layer);
    expect(caught).toMatchObject({ message, status });
  });

  it.each([400, 404])("a verify link the engine refuses with %i is not verified", async (status) => {
    const { layer } = fakeEngine({ "/auth/verify-email": { status } });
    await expect(runEngine(verifyEmailEffect({ token: "t" }), layer)).resolves.toEqual({ verified: false });
  });

  it("a verify link that fails on the engine's side is an error, not 'not verified'", async () => {
    const { layer } = fakeEngine({ "/auth/verify-email": { status: 500 } });
    expect(await failure(verifyEmailEffect({ token: "t" }), layer)).toMatchObject({ status: 500 });
  });

  it("a verified link hands back the token the engine sent", async () => {
    const { layer } = fakeEngine({ "/auth/verify-email": { headers: { "set-auth-token": "fresh" } } });
    await expect(runEngine(verifyEmailEffect({ token: "t" }), layer)).resolves.toEqual({
      verified: true,
      token: "fresh",
    });
  });

  it("a verify answer with no token is not verified", async () => {
    const { layer } = fakeEngine({ "/auth/verify-email": {} });
    await expect(runEngine(verifyEmailEffect({ token: "t" }), layer)).resolves.toEqual({ verified: false });
  });

  it.each([
    { status: 400, message: AUTH_COPY.reset.expired },
    { status: 500, message: "engine said no" },
  ])("resetting with a link the engine answers $status with shows: $message", async ({ status, message }) => {
    const { layer } = fakeEngine({ "/auth/reset-password": { status } });
    const caught = await failure(resetPasswordEffect({ token: "t", password: "long enough pw" }), layer);
    expect(caught).toMatchObject({ message });
  });
});

describe("sign-out", () => {
  it("sends the session token and a JSON body", async () => {
    const { layer, asked } = fakeEngine({ "/auth/sign-out": {} });
    await runEngine(signOutEffect("tok"), layer);
    expect(asked).toMatchObject([
      { path: "/auth/sign-out", token: "tok", init: { headers: { "Content-Type": "application/json" }, body: "{}" } },
    ]);
  });
});

describe("the second step of sign-in", () => {
  const step = { code: "123456", challenge: "c=1", origin: "https://dash.example.com" };

  it("without a challenge cookie the sign-in has expired and the engine is not asked", async () => {
    const { layer, asked } = fakeEngine({});
    await expect(runEngine(verifySecondStepEffect({ ...step, challenge: undefined }), layer)).resolves.toEqual({
      ok: false,
      failure: "expired",
    });
    expect(asked).toEqual([]);
  });

  it.each([
    { status: 429, code: "ACCOUNT_TEMPORARILY_LOCKED", expected: "locked" },
    { status: 401, code: "INVALID_TWO_FACTOR_COOKIE", expected: "expired" },
    { status: 401, code: "INVALID_CODE", expected: "wrong" },
    { status: 500, code: undefined, expected: "other" },
  ])("a refusal of $status $code is $expected", async ({ status, code, expected }) => {
    const { layer } = fakeEngine({ "/auth/two-factor/verify-totp": { status, code } });
    await expect(runEngine(verifySecondStepEffect(step), layer)).resolves.toEqual({ ok: false, failure: expected });
  });

  it("a six-digit code goes to the authenticator route and a backup code to its own", async () => {
    const { layer, asked } = fakeEngine({
      "/auth/two-factor/verify-totp": { headers: { "set-auth-token": "t1" } },
      "/auth/two-factor/verify-backup-code": { headers: { "set-auth-token": "t2" } },
    });
    await runEngine(verifySecondStepEffect({ ...step, code: "123 456" }), layer);
    await runEngine(verifySecondStepEffect({ ...step, code: "abcde-12345" }), layer);
    expect(asked.map(({ path }) => path)).toEqual([
      "/auth/two-factor/verify-totp",
      "/auth/two-factor/verify-backup-code",
    ]);
  });

  it("a good code hands back the new session token", async () => {
    const { layer } = fakeEngine({ "/auth/two-factor/verify-totp": { headers: { "set-auth-token": "t1" } } });
    await expect(runEngine(verifySecondStepEffect(step), layer)).resolves.toEqual({ ok: true, token: "t1" });
  });

  it("an engine that answers without a token is an 'other' failure", async () => {
    const { layer } = fakeEngine({ "/auth/two-factor/verify-totp": {} });
    await expect(runEngine(verifySecondStepEffect(step), layer)).resolves.toEqual({ ok: false, failure: "other" });
  });

  it("an engine that cannot be understood is not a timeout, so it is an 'other' failure too", async () => {
    const { layer } = fakeEngine({ "/auth/two-factor/verify-totp": { status: 502 } });
    await expect(runEngine(verifySecondStepEffect(step), layer)).resolves.toEqual({ ok: false, failure: "other" });
  });
});

describe("turning Two-factor on and off", () => {
  it.each([
    { code: "INVALID_PASSWORD", message: AUTH_COPY.twoFactor.wrongPassword },
    { code: "INVALID_CODE", message: AUTH_COPY.twoFactor.wrong },
    { code: "ACCOUNT_TEMPORARILY_LOCKED", message: AUTH_COPY.twoFactor.lockedSignedIn },
    { code: "SOMETHING_ELSE", message: "engine said no" },
  ])("a $code refusal shows: $message and keeps its code and status", async ({ code, message }) => {
    const { layer } = fakeEngine({ "/auth/two-factor/enable": { status: 400, code } });
    expect(await failure(startTwoFactorEffect("tok", { password: "pw" }), layer)).toMatchObject({
      message,
      code,
      status: 400,
    });
  });

  it("new Backup codes are asked for with the password and the tidied code", async () => {
    const path = "/auth/two-factor/generate-backup-codes";
    const { layer, asked } = fakeEngine({ [path]: { body: { backupCodes: ["a"] } } });
    await runEngine(regenerateBackupCodesEffect("tok", { password: "pw", code: "123 456" }), layer);
    expect(asked).toMatchObject([{ path, init: { body: JSON.stringify({ password: "pw", code: "123456" }) } }]);
  });

  it("an Account that requires Two-factor says so instead of failing", async () => {
    const { layer } = fakeEngine({ "/auth/two-factor/disable": { status: 403, code: "TWO_FACTOR_REQUIRED" } });
    await expect(runEngine(disableTwoFactorEffect("tok", { password: "pw", code: "123456" }), layer)).resolves.toEqual({
      accountRequires: true,
    });
  });

  it("a wrong code while confirming is a failed step, not an error", async () => {
    const { layer } = fakeEngine({ "/auth/two-factor/verify-totp": { status: 401, code: "INVALID_CODE" } });
    await expect(runEngine(confirmTwoFactorEffect("tok", { code: "123456" }), layer)).resolves.toEqual({
      ok: false,
      failure: "wrong",
    });
  });
});

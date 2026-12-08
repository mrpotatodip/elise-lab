import { isNotFound, isRedirect, notFound, redirect } from "@tanstack/react-router";
import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { engineJsonEffect } from "#/lib/engine-effect";
import { engineFetch, runLegacy } from "#/lib/engine-client";
import { BUG_MESSAGE, runEngine } from "#/lib/run-engine";
import { z } from "zod";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("runEngine", () => {
  it("returns the value of a call that worked", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ data: [], error: null }))),
    );
    await expect(runEngine(engineJsonEffect(z.array(z.string()), "/scans"))).resolves.toEqual([]);
  });

  it("tells the person a bug is a bug and logs it without tokens or emails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const bug = new Error(
      "failed for jay@example.com with Bearer abc123.def456 and opaque_0123456789abcdef0123456789abcdef01",
    );
    const caught = await runEngine(Effect.die(bug)).catch((error: Error) => error);
    expect(caught).toMatchObject({ message: BUG_MESSAGE });
    const logged = String(log.mock.calls[0]?.[0]);
    expect(logged).toContain("failed for");
    expect(logged).not.toMatch(/jay@example\.com|abc123|opaque_0123/);
  });

  it("passes a redirect through unchanged", async () => {
    const sent = redirect({ to: "/device" });
    const caught = await runEngine(Effect.die(sent)).catch((error: Error) => error);
    expect(isRedirect(caught)).toBe(true);
    expect(caught).toBe(sent);
  });

  it("passes a not-found through unchanged", async () => {
    const sent = notFound();
    const caught = await runEngine(Effect.die(sent)).catch((error: Error) => error);
    expect(isNotFound(caught)).toBe(true);
    expect(caught).toBe(sent);
  });
});

describe("the Promise wrappers old callers use", () => {
  it("throw an EngineFailure that carries a kind, status and code", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: { code: "NOPE", message: "No" } }), { status: 409 })),
    );
    const caught = await engineFetch("/scans").catch((error: Error) => error);
    expect(caught).toMatchObject({ kind: "EngineRefused", status: 409, code: "NOPE" });
  });

  it("treat a bug like runEngine does: a plain message for the browser, a redacted log", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const caught = await runLegacy(Effect.die(new Error("failed for jay@example.com"))).catch((error: Error) => error);
    expect(caught).toMatchObject({ message: BUG_MESSAGE });
    const logged = String(log.mock.calls[0]?.[0]);
    expect(logged).toContain("failed for");
    expect(logged).not.toContain("jay@example.com");
  });
});

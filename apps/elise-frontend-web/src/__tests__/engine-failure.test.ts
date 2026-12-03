import { createDefaultSerovalPlugins, makeSerovalPlugin } from "@tanstack/router-core/ssr/client";
import { fromCrossJSON, toCrossJSONAsync } from "seroval";
import { describe, expect, it } from "vitest";
import { EngineFailure, engineFailureAdapter, isForbidden, UNREADABLE_MESSAGE } from "#/lib/engine-failure";

// -----
// The same plugin list Start builds: its serializationAdapters first, then the router's own.
// Start's server function handler writes `{ error }` with toCrossJSONAsync, and the client
// reads it with fromCrossJSON.
// -----
const plugins = [makeSerovalPlugin(engineFailureAdapter), ...createDefaultSerovalPlugins()];

const trip = async (error: Error): Promise<Error> => {
  const wire = JSON.parse(JSON.stringify(await toCrossJSONAsync({ error }, { refs: new Map(), plugins })));
  const received: { error: Error } = fromCrossJSON(wire, { plugins });
  return received.error;
};

describe("isForbidden", () => {
  it.each([
    ["a 403 refusal, whatever it says", new EngineFailure("EngineRefused", "Reworded", { status: 403 }), true],
    ["a 404 refusal that says Forbidden", new EngineFailure("EngineRefused", "Forbidden", { status: 404 }), false],
    ["an old error with the message", new Error("Forbidden"), true],
    ["an old error with another message", new Error("Nope"), false],
  ])("for %s: %s", (_name, error, forbidden) => {
    expect(isForbidden(error)).toBe(forbidden);
  });
});

describe("an engine failure on its way to the browser", () => {
  it("keeps its kind, message, status and code", async () => {
    const sent = new EngineFailure("EngineRefused", "Forbidden", { status: 403, code: "FORBIDDEN" });
    const received = await trip(sent);
    expect(received).toBeInstanceOf(EngineFailure);
    expect(received).toMatchObject({ kind: "EngineRefused", message: "Forbidden", status: 403, code: "FORBIDDEN" });
  });

  it("keeps a failure that has no status or code", async () => {
    const received = await trip(new EngineFailure("EngineTimeout", "Elise did not answer in time. Try again."));
    expect(received).toMatchObject({ kind: "EngineTimeout", status: undefined, code: undefined });
  });

  it("turns an unknown kind into one that asks for a reload", async () => {
    // SAFETY: stands in for a kind a newer server sends.
    const newer = new EngineFailure("Teapot" as "EngineTimeout", "I am a teapot", { status: 418 });
    const received = await trip(newer);
    expect(received).toMatchObject({ kind: "Unreadable", message: UNREADABLE_MESSAGE });
  });

  it("leaves an ordinary Error as it is today", async () => {
    const received = await trip(new Error("Engine error 500"));
    expect(received).not.toBeInstanceOf(EngineFailure);
    expect(received.message).toBe("Engine error 500");
  });
});

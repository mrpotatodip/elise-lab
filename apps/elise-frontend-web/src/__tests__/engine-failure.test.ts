import { createDefaultSerovalPlugins, makeSerovalPlugin } from "@tanstack/router-core/ssr/client";
import { fromCrossJSON, toCrossJSONAsync } from "seroval";
import { describe, expect, it } from "vitest";
import {
  EngineFailure,
  engineFailureAdapter,
  isForbidden,
  refreshProblem,
  UNREADABLE_MESSAGE,
} from "#/lib/engine-failure";
import { asReadable } from "#/lib/unreadable-response";

const routerPlugins = createDefaultSerovalPlugins();
const startPlugins = [makeSerovalPlugin(engineFailureAdapter), ...routerPlugins];

const trip = async (error: Error, browserPlugins = startPlugins): Promise<Error> => {
  const sent = await toCrossJSONAsync({ error }, { refs: new Map(), plugins: startPlugins });
  const received: { error: Error } = fromCrossJSON(JSON.parse(JSON.stringify(sent)), { plugins: browserPlugins });
  return received.error;
};

describe("isForbidden", () => {
  it.each([
    ["a 403 refusal, whatever it says", new EngineFailure("EngineRefused", "Reworded", { status: 403 }), true],
    ["a 404 refusal that says Forbidden", new EngineFailure("EngineRefused", "Forbidden", { status: 404 }), false],
    ["an old error with the message", new Error("Forbidden"), true],
    ["an old error with another message", new Error("Nope"), false],
  ])("decides on %s", (_name, error, forbidden) => {
    expect(isForbidden(error)).toBe(forbidden);
  });
});

describe("refreshProblem", () => {
  it.each([
    ["an ordinary failure", new Error("Engine error 500"), "Engine error 500. Refresh to try again."],
    ["an unreadable failure", new EngineFailure("Unreadable", UNREADABLE_MESSAGE), UNREADABLE_MESSAGE],
  ])("gives one instruction for %s", (_name, error, shown) => {
    expect(refreshProblem(error)).toBe(shown);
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

  it("asks for a reload when the browser has no adapter for what was sent", async () => {
    const received = await trip(new EngineFailure("NotSignedIn", "Not signed in"), routerPlugins).catch(asReadable);
    expect(received).toMatchObject({ kind: "Unreadable", message: UNREADABLE_MESSAGE });
  });

  it("leaves an ordinary rejection as it is", () => {
    const error = new Error("Failed to fetch");
    expect(asReadable(error)).toBe(error);
  });

  it("leaves an ordinary Error as it is today", async () => {
    const received = await trip(new Error("Engine error 500"));
    expect(received).not.toBeInstanceOf(EngineFailure);
    expect(received.message).toBe("Engine error 500");
  });
});

import { Context, Effect, Option } from "effect";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { AppError } from "#/lib/errors";
import { requestContext } from "#/lib/request-context";
import { recordingTracer } from "./recording-tracer";
import {
  Conflict,
  ExternalError,
  Forbidden,
  Invalid,
  NotFound,
  ParseError,
  RateLimited,
  runEffect,
  toAppError,
} from "#/lib/effect-query";

describe("toAppError", () => {
  it.each([
    [new NotFound({ message: "gone" }), 404, "NOT_FOUND"],
    [new Conflict({ message: "twice" }), 409, "CONFLICT"],
    [new Forbidden({ message: "no" }), 403, "FORBIDDEN"],
    [new Invalid({ message: "bad" }), 400, "VALIDATION_ERROR"],
    [new RateLimited({ code: "TOO_MANY_ACTIVE_SCANS", message: "slow down" }), 429, "TOO_MANY_ACTIVE_SCANS"],
    [new ExternalError({ cause: new Error("r2 down") }), 502, "EXTERNAL_SERVICE_ERROR"],
    [new ParseError({ cause: new Error("bad json") }), 502, "EXTERNAL_SERVICE_ERROR"],
  ])("maps %o to status %i and code %s", (failure, status, code) => {
    const error = toAppError(failure);

    expect(error).toBeInstanceOf(AppError);
    expect(error.statusCode).toBe(status);
    expect(error.code).toBe(code);
  });

  it("keeps the user message of a domain tag", () => {
    expect(toAppError(new NotFound({ message: "Scan not found" })).message).toBe("Scan not found");
  });

  it("keeps the cause of an infrastructure tag and hides it from the message", () => {
    const error = toAppError(new ExternalError({ cause: new Error("secret detail") }));

    expect(error.message).toBe("External service failed");
    expect(error.cause).toBeDefined();
  });
});

describe("runEffect", () => {
  it("returns the value of a success", async () => {
    expect(await runEffect(Effect.succeed(7))).toBe(7);
  });

  it("throws the AppError of a typed failure", async () => {
    const error = await runEffect(Effect.fail(new NotFound({ message: "Scan not found" }))).catch((cause) => cause);

    expect(error).toBeInstanceOf(AppError);
    expect(error.statusCode).toBe(404);
  });

  it("turns a defect into an internal error with a fixed message", async () => {
    const error = await runEffect(Effect.die(new Error("bug with details"))).catch((cause) => cause);

    expect(error.statusCode).toBe(500);
    expect(error.message).toBe("Unexpected failure");
  });

  it("runs with the request's tracer, under its root span", async () => {
    const recording = recordingTracer();
    const rootSpan = recording.tracer.span({
      name: "GET /x",
      parent: Option.none(),
      annotations: Context.empty(),
      links: [],
      startTime: 0n,
      kind: "server",
      root: false,
      sampled: true,
    });

    await requestContext.run({ tracer: recording.tracer, rootSpan, accountIdOnSpans: false }, () =>
      runEffect(Effect.void.pipe(Effect.withSpan("child"))),
    );

    expect(
      recording.spans.map((span) => [span.name, Option.isSome(span.parent) ? span.parent.value.spanId : null]),
    ).toEqual([
      ["GET /x", null],
      ["child", rootSpan.spanId],
    ]);
  });

  it("logs a defect with its whole stack, redacted, instead of cutting it at 500 characters", async () => {
    const out = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await runEffect(Effect.die(new Error(`${"word ".repeat(300)}for ana@example.com`))).catch(() => undefined);
    const [[line]] = out.mock.calls;
    const { cause } = z.object({ cause: z.string() }).parse(JSON.parse(String(line)));
    out.mockRestore();
    expect([cause.length > 1500, cause.includes("ana@example.com"), cause.endsWith("...")]).toEqual([
      true,
      false,
      false,
    ]);
  });
});

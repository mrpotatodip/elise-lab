import { afterEach, describe, expect, it, vi } from "vitest";
import { checkAnthropicKey } from "#/modules/anthropic-key/utils";

describe("checkAnthropicKey time limit", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("gives the check 10 s, then throws instead of calling the key refused", async () => {
    const limit = vi
      .spyOn(AbortSignal, "timeout")
      .mockImplementation(() => AbortSignal.abort(new DOMException("timed out", "TimeoutError")));
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      init.signal?.throwIfAborted();
      return new Response(null, { status: 401 });
    });

    await expect(checkAnthropicKey("sk-ant-secret")).rejects.toThrow(
      new Error("Anthropic key check (GET /v1/models) timed out after 10000 ms"),
    );
    expect(limit).toHaveBeenCalledWith(10_000);
  });
});

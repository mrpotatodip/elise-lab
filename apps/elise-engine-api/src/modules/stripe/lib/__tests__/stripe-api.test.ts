import { afterEach, describe, expect, it, vi } from "vitest";
import { stripeGateway } from "#/modules/stripe/lib";
import type { StripeGateway } from "#/modules/stripe/types";

const timedOut = () => new DOMException("The operation was aborted due to timeout", "TimeoutError");
const expireEveryLimit = () => vi.spyOn(AbortSignal, "timeout").mockImplementation(() => AbortSignal.abort(timedOut()));

const failWithSignalReason = async (_url: string, init: RequestInit) => {
  init.signal?.throwIfAborted();
  return Response.json({});
};

describe("Stripe time limit", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([
    ["GET /customers/search", (stripe: StripeGateway) => stripe.findCustomer({ accountId: "acc_1" })],
    [
      "POST /billing_portal/sessions",
      (stripe: StripeGateway) =>
        stripe.createPortalSession({ customerId: "cus_1", returnUrl: "https://app.test/plan" }),
    ],
  ])("gives %s 10 s, then fails naming the call and not the secret key", async (name, call) => {
    const limit = expireEveryLimit();
    vi.stubGlobal("fetch", failWithSignalReason);

    await expect(call(stripeGateway("sk_test_secret"))).rejects.toThrow(
      new Error(`Stripe ${name} timed out after 10000 ms`),
    );
    expect(limit).toHaveBeenCalledWith(10_000);
  });
});

import { Data } from "effect";

export class StripeTimeout extends Data.TaggedError("StripeTimeout")<{
  call: string;
  limitMs: number;
  cause: unknown;
}> {
  override get message() {
    return `${this.call} timed out after ${this.limitMs} ms`;
  }
}

export class StripeUnreachable extends Data.TaggedError("StripeUnreachable")<{
  call: string;
  cause: unknown;
}> {
  override get message() {
    return `${this.call} could not reach Stripe`;
  }
}

export class StripeRefused extends Data.TaggedError("StripeRefused")<{
  call: string;
  status: number;
}> {
  override get message() {
    return `${this.call} answered ${this.status}`;
  }
}

export class StripeBadResponse extends Data.TaggedError("StripeBadResponse")<{
  call: string;
  cause: unknown;
}> {
  override get message() {
    return `${this.call} sent an answer we cannot use`;
  }
}

export type StripeFailure = StripeTimeout | StripeUnreachable | StripeRefused | StripeBadResponse;

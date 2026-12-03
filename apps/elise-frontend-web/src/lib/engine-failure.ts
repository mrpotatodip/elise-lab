import { createSerializationAdapter } from "@tanstack/react-router";
import { z } from "zod";

export const ENGINE_FAILURE_KINDS = [
  "EngineTimeout",
  "EngineUnreachable",
  "EngineRefused",
  "ContractBroken",
  "NotSignedIn",
] as const;

export type EngineFailureKind = (typeof ENGINE_FAILURE_KINDS)[number] | "Unreadable";

export const UNREADABLE_MESSAGE = "Elise sent something this page can't read. Reload the page.";

export class EngineFailure extends Error {
  readonly kind: EngineFailureKind;
  readonly status: number | undefined;
  readonly code: string | undefined;

  constructor(kind: EngineFailureKind, message: string, detail: { status?: number; code?: string } = {}) {
    super(message);
    this.name = "EngineFailure";
    this.kind = kind;
    this.status = detail.status;
    this.code = detail.code;
  }
}

const WireSchema = z.object({
  kind: z.enum(ENGINE_FAILURE_KINDS),
  message: z.string(),
  status: z.number().optional(),
  code: z.string().optional(),
});

export const engineFailureAdapter = createSerializationAdapter({
  key: "EngineFailure",
  test: (value): value is EngineFailure => value instanceof EngineFailure,
  toSerializable: (failure) => ({
    kind: failure.kind,
    message: failure.message,
    status: failure.status,
    code: failure.code,
  }),
  fromSerializable: (wire) => {
    const read = WireSchema.safeParse(wire);
    if (!read.success) return new EngineFailure("Unreadable", UNREADABLE_MESSAGE);
    return new EngineFailure(read.data.kind, read.data.message, { status: read.data.status, code: read.data.code });
  },
});

export const failureKind = (error: Error): EngineFailureKind | undefined =>
  error instanceof EngineFailure ? error.kind : undefined;

export const isRefusal = (error: Error, status: number): boolean =>
  error instanceof EngineFailure && error.kind === "EngineRefused" && error.status === status;

export const isForbidden = (error: Error): boolean =>
  error instanceof EngineFailure ? isRefusal(error, 403) : error.message === "Forbidden";

export const canRetryFailure = (error: EngineFailure): boolean =>
  error.kind === "EngineUnreachable" || (error.kind === "EngineRefused" && (error.status ?? 0) >= 500);

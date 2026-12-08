import { createSerializationAdapter } from "@tanstack/react-router";
import { FREE_LIMIT_CODES } from "@repo/contracts/elise";
import { z } from "zod";

const WireSchema = z.object({
  kind: z.enum(["EngineTimeout", "EngineUnreachable", "EngineRefused", "ContractBroken", "NotSignedIn"]),
  message: z.string(),
  status: z.number().optional(),
  code: z.string().optional(),
});

type Wire = z.infer<typeof WireSchema>;
export type EngineFailureKind = Wire["kind"] | "Unreadable";
type EngineFailureDetail = Pick<Wire, "status" | "code"> & ErrorOptions;

export const UNREADABLE_MESSAGE = "Elise sent something this page can't read. Reload the page.";

export class EngineFailure extends Error {
  readonly kind: EngineFailureKind;
  readonly status: number | undefined;
  readonly code: string | undefined;

  constructor(kind: EngineFailureKind, message: string, { status, code, cause }: EngineFailureDetail = {}) {
    super(message, { cause });
    this.name = "EngineFailure";
    this.kind = kind;
    this.status = status;
    this.code = code;
  }
}

export const engineFailureAdapter = createSerializationAdapter({
  key: "EngineFailure",
  test: (value): value is EngineFailure => value instanceof EngineFailure,
  toSerializable: ({ kind, message, status, code }) => ({ kind, message, status, code }),
  fromSerializable: (wire) => {
    const read = WireSchema.safeParse(wire);
    if (!read.success) return new EngineFailure("Unreadable", UNREADABLE_MESSAGE);
    const { kind, message, ...detail } = read.data;
    return new EngineFailure(kind, message, detail);
  },
});

const FREE_LIMITS: ReadonlySet<string> = new Set(Object.values(FREE_LIMIT_CODES));

export const isFreeLimitCode = (code: string | undefined): boolean => code !== undefined && FREE_LIMITS.has(code);

export const freeLimitOf = (error: Error | null): string | null =>
  error instanceof EngineFailure && isFreeLimitCode(error.code) ? error.message : null;

export const isUnreadable = (error: Error): boolean => error instanceof EngineFailure && error.kind === "Unreadable";

export const isRefusedWith = (error: EngineFailure, status: number): boolean =>
  error.kind === "EngineRefused" && error.status === status;

export const isForbidden = (error: Error): boolean => error instanceof EngineFailure && isRefusedWith(error, 403);

export const isRefusedWithCode = (error: Error, code: string): boolean =>
  error instanceof EngineFailure && error.kind === "EngineRefused" && error.code === code;

export const canRetryFailure = (error: EngineFailure): boolean =>
  error.kind === "EngineUnreachable" || (error.kind === "EngineRefused" && (error.status ?? 0) >= 500);

export const refreshProblem = (error: Error): string =>
  isUnreadable(error) ? error.message : `${error.message}. Refresh to try again.`;

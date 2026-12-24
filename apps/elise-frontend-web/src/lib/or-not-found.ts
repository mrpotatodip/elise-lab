import { notFound } from "@tanstack/react-router";
import { EngineFailure, isRefusedWith } from "./engine-failure";

export function orNotFound(cause: unknown): never {
  if (cause instanceof EngineFailure && isRefusedWith(cause, 404)) throw notFound();
  throw cause;
}

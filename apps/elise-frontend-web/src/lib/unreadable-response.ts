import { createMiddleware } from "@tanstack/react-start";
import { SerovalDeserializationError } from "seroval";
import { EngineFailure, UNREADABLE_MESSAGE } from "#/lib/engine-failure";

export const asReadable = (error: Error): Error =>
  error instanceof SerovalDeserializationError
    ? new EngineFailure("Unreadable", UNREADABLE_MESSAGE, { cause: error })
    : error;

export const unreadableResponse = createMiddleware({ type: "function" }).client(async ({ next }) => {
  try {
    return await next();
  } catch (error) {
    throw error instanceof Error ? asReadable(error) : error;
  }
});

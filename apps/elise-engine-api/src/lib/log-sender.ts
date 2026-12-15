import * as OtlpLogger from "@effect/opentelemetry/OtlpLogger";
import * as OtlpSerialization from "@effect/opentelemetry/OtlpSerialization";
import * as FetchHttpClient from "@effect/platform/FetchHttpClient";
import { Effect, HashMap, Layer, Logger, LogLevel } from "effect";
import { runEffect } from "#/lib/effect-query";
import type { LogRecord, LogSender } from "#/lib/log";
import type { Bindings } from "#/types/variables";

const SERVICE_NAME = "elise-engine-api";

const LEVELS = { error: LogLevel.Error, warn: LogLevel.Warning, info: LogLevel.Info } as const;

const replayInto = (otlp: Logger.Logger<unknown, void>) =>
  Logger.make<unknown, void>((options) => {
    // SAFETY: the only log call under this logger passes one LogRecord.
    const [record] = options.message as [LogRecord];
    otlp.log({
      ...options,
      date: record.time,
      logLevel: LEVELS[record.level],
      message: record.message,
      annotations: HashMap.fromIterable(Object.entries(record.fields)),
    });
  });

export const otlpLogSender = (
  env: Pick<Bindings, "AXIOM_TOKEN" | "AXIOM_LOGS_URL" | "AXIOM_LOGS_DATASET">,
): LogSender | null => {
  const { AXIOM_TOKEN: token, AXIOM_LOGS_URL: url, AXIOM_LOGS_DATASET: dataset } = env;
  if (!token || !url || !dataset) return null;

  return async (records) => {
    let failure: string | undefined;
    const watchedFetch: typeof fetch = async (input, init) => {
      try {
        const response = await fetch(input, init);
        failure = response.ok ? undefined : `the log backend answered ${response.status}`;
        return response;
      } catch (cause) {
        failure = "the log backend was not reached";
        throw cause;
      }
    };
    const logger = OtlpLogger.make({
      url,
      headers: { authorization: `Bearer ${token}`, "x-axiom-dataset": dataset },
      resource: { serviceName: SERVICE_NAME },
    }).pipe(Effect.map(replayInto));

    await runEffect(
      Effect.forEach(records, (record) => Effect.log(record), { discard: true }).pipe(
        Effect.provide(
          Logger.replaceScoped(Logger.defaultLogger, logger).pipe(
            Layer.provide(Layer.merge(FetchHttpClient.layer, OtlpSerialization.layerJson)),
          ),
        ),
        Effect.provideService(FetchHttpClient.Fetch, watchedFetch),
      ),
    );
    if (failure !== undefined) throw new Error(failure);
  };
};

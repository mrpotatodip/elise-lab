import { Effect, Layer, Logger, type LogLevel } from "effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as OtlpExporter from "effect/observability/OtlpExporter";
import * as OtlpLogger from "effect/observability/OtlpLogger";
import * as OtlpSerialization from "effect/observability/OtlpSerialization";
import { runEffect } from "#/lib/effect-query";
import type { LogRecord, LogSender } from "#/lib/log";
import type { Bindings } from "#/types/variables";

const SERVICE_NAME = "elise-engine-api";

const LEVELS = { error: "Error", warn: "Warn", info: "Info" } as const satisfies Record<
  LogRecord["level"],
  LogLevel.LogLevel
>;

const replayInto = (otlp: Logger.Logger<unknown, void>) =>
  Logger.make<unknown, void>((options) => {
    // SAFETY: the only log call under this logger passes one LogRecord.
    const [record] = options.message as [LogRecord];
    otlp.log({ ...options, date: record.time, logLevel: LEVELS[record.level], message: record.message });
  });

const logWithFields = (record: LogRecord) => Effect.log(record).pipe(Effect.annotateLogs(record.fields));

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
      Effect.forEach(records, logWithFields, { discard: true }).pipe(
        Effect.provide(
          Logger.layer([logger], { mergeWithExisting: false }).pipe(
            Layer.provide(
              Layer.mergeAll(FetchHttpClient.layer, OtlpSerialization.layerJson, OtlpExporter.layerFlusher),
            ),
          ),
        ),
        Effect.provideService(FetchHttpClient.Fetch, watchedFetch),
      ),
    );
    if (failure !== undefined) throw new Error(failure);
  };
};

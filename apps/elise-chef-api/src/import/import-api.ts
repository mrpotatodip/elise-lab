import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiGroup, HttpServer } from "@effect/platform";
import { ChefCodebaseSchema } from "@repo/contracts/chef";
import { Layer, Schema } from "effect";
import type { ChefDeps } from "#/deps";
import { importDocsSvc } from "#/modules/doc/doc-services";
import { DocFilesSchema } from "#/modules/doc/utils/doc-files-schema";
import { failureOf, forPage } from "#/page/page-api";

const ImportedSchema = Schema.Struct({
  data: Schema.Struct({
    imported: Schema.Boolean,
    adrs: Schema.Int,
    contexts: Schema.Int,
    terms: Schema.Int,
  }),
  error: Schema.Null,
});

const docs = HttpApiGroup.make("docs").add(
  HttpApiEndpoint.post("import", "/import")
    .setPayload(Schema.Struct({ ...ChefCodebaseSchema.fields, files: DocFilesSchema }))
    .addSuccess(ImportedSchema),
);

const importApi = HttpApi.make("chef-import")
  .add(docs)
  .addError(failureOf("NOT_FOUND"), { status: 404 })
  .addError(failureOf("CONFLICT"), { status: 409 })
  .addError(failureOf("INVALID"), { status: 400 });

export const importWebHandler = (deps: ChefDeps) =>
  HttpApiBuilder.toWebHandler(
    Layer.mergeAll(
      HttpApiBuilder.api(importApi).pipe(
        Layer.provide(
          HttpApiBuilder.group(importApi, "docs", (handlers) =>
            handlers.handle("import", ({ payload }) => forPage(importDocsSvc(deps, payload))),
          ),
        ),
      ),
      HttpServer.layerContext,
    ),
  );

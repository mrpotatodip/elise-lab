import { ChefCodebaseSchema, ChefHelperHelloSchema } from "@repo/contracts/chef";
import { Option, Schema } from "effect";
import { DocFilesSchema } from "#/modules/doc/utils/doc-files-schema";

export const HelperJobSchema = Schema.Struct({
  type: Schema.Literal("job"),
  sessionId: Schema.String,
  resume: Schema.Boolean,
  path: Schema.String,
  glossaries: Schema.Array(Schema.String),
  instructions: Schema.String,
  message: Schema.String,
});

export const HelperImportSchema = Schema.Struct({
  type: Schema.Literal("import"),
  sessionId: Schema.String,
  path: Schema.String,
});

export const HELPER_CHECKOUTS_MAX = 1000;

export const HelperMessageSchema = Schema.parseJson(
  Schema.Union(
    Schema.Struct({
      type: Schema.Literal("checkouts"),
      checkouts: Schema.Array(ChefCodebaseSchema).pipe(Schema.maxItems(HELPER_CHECKOUTS_MAX)),
      running: Schema.optional(Schema.Array(Schema.UUID).pipe(Schema.maxItems(HELPER_CHECKOUTS_MAX))),
    }),
    Schema.Struct({ type: Schema.Literal("job_done"), sessionId: Schema.UUID }),
    Schema.Struct({
      type: Schema.Literal("job_failed"),
      sessionId: Schema.UUID,
      message: Schema.String,
    }),
    Schema.Struct({ type: Schema.Literal("import_files"), sessionId: Schema.UUID, files: DocFilesSchema }),
    Schema.Struct({ type: Schema.Literal("import_failed"), sessionId: Schema.UUID, message: Schema.String }),
  ),
);

const readHello = Schema.decodeUnknownOption(Schema.parseJson(ChefHelperHelloSchema));

export const readHelperHello = (text: string): number | undefined => Option.getOrUndefined(readHello(text))?.protocol;

export type HelperJob = Schema.Schema.Type<typeof HelperJobSchema>;
export type HelperImport = Schema.Schema.Type<typeof HelperImportSchema>;
export type HelperRequest = HelperJob | HelperImport;

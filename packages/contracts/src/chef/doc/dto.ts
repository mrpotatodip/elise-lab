import { Schema } from "effect";

export const ChefGlossaryTermSchema = Schema.Struct({
  context: Schema.String,
  term: Schema.String,
  definition: Schema.String,
  avoid: Schema.NullOr(Schema.String),
});

export const ChefAdrSchema = Schema.Struct({
  number: Schema.Int,
  title: Schema.String,
  status: Schema.NullOr(Schema.String),
  body: Schema.String,
  path: Schema.String,
});

export const ChefDocsSchema = Schema.Struct({
  imported: Schema.Boolean,
  terms: Schema.Array(ChefGlossaryTermSchema),
  adrs: Schema.Array(ChefAdrSchema),
});

export type ChefGlossaryTerm = Schema.Schema.Type<typeof ChefGlossaryTermSchema>;
export type ChefAdr = Schema.Schema.Type<typeof ChefAdrSchema>;
export type ChefDocs = Schema.Schema.Type<typeof ChefDocsSchema>;

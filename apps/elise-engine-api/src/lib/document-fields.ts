import { z } from "zod";

export type FieldDocs = Partial<Record<string, z.core.GlobalMeta>>;

export function documentFields<Schema extends z.ZodObject>(schema: Schema, docs: FieldDocs): Schema {
  for (const [name, meta] of Object.entries(docs)) {
    const field = schema.shape[name];
    if (!field || !meta) throw new Error(`documentFields: ${name} is not a field of the schema`);
    z.globalRegistry.add(field, meta);
  }
  return schema;
}

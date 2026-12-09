import { Schema } from "effect";

const FILES_MAX = 500;
const BYTES_MAX = 768 * 1024;

export const DocFileSchema = Schema.Struct({ path: Schema.String, content: Schema.String });

const bytesOf = (files: readonly { content: string }[]) =>
  files.reduce((bytes, { content }) => bytes + new TextEncoder().encode(content).byteLength, 0);

export const DocFilesSchema = Schema.Array(DocFileSchema).pipe(
  Schema.maxItems(FILES_MAX),
  Schema.filter((files) => bytesOf(files) <= BYTES_MAX, { message: () => "The docs are larger than 768 KB" }),
);

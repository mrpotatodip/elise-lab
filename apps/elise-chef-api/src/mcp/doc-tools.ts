import { Tool } from "@effect/ai";
import { CHEF_QUESTION_TITLE_MAX, CHEF_TEXT_MAX, ChefCodebaseSchema, ChefQuestionSchema } from "@repo/contracts/chef";
import { Schema } from "effect";
import { ToolFailureSchema } from "./tool-failure";

const OneLine = Schema.NonEmptyTrimmedString.pipe(Schema.pattern(/^[^\r\n]*$/));
const Line = OneLine.pipe(Schema.maxLength(CHEF_QUESTION_TITLE_MAX));
const Sentences = OneLine.pipe(Schema.maxLength(CHEF_TEXT_MAX));

export const AddGlossaryTerm = Tool.make("add_glossary_term", {
  description: [
    "Add a term to the glossary of one Context of the Codebase, or redefine it.",
    "A Context is a part of the Codebase with its own glossary; a Codebase with one glossary has one Context.",
    "The first term of a new Context creates it: give `contextDescription` (one sentence) and, unless its glossary is the root GLOSSARY.md, `contextPath`.",
    "`definition` is one or two sentences on one line; `avoid` lists the words not to use, separated by commas;",
    "`heading` groups the term under a `##` heading of the file.",
  ].join(" "),
  parameters: {
    sessionId: Schema.UUID,
    context: Line.annotations({ description: "The Context's name, such as Ordering" }),
    term: Line,
    definition: Sentences,
    avoid: Schema.optional(Sentences),
    heading: Schema.optional(Line),
    contextPath: Schema.optional(Line.annotations({ description: "Such as apps/billing/GLOSSARY.md" })),
    contextDescription: Schema.optional(Sentences),
  },
  success: Schema.Struct({ path: Schema.String }),
  failure: ToolFailureSchema,
});

export const WriteAdr = Tool.make("write_adr", {
  description: [
    "Promote a settled Decision of this Session to an ADR. Only when all three hold:",
    "it is hard to reverse, surprising without context, and the result of a real trade-off.",
    "Chef numbers it, once per Codebase. Writing again for the same Decision rewrites that ADR and keeps its number.",
    "`body` is markdown without the title heading: 1 to 3 sentences on the context, the choice and why.",
    "`context` names an existing Context when the ADR is about one.",
  ].join(" "),
  parameters: {
    sessionId: Schema.UUID,
    decisionId: ChefQuestionSchema.fields.id,
    title: Line,
    body: Schema.NonEmptyTrimmedString.pipe(Schema.maxLength(CHEF_TEXT_MAX)),
    status: Schema.optional(Line.annotations({ description: "Such as accepted" })),
    context: Schema.optional(Line),
  },
  success: Schema.Struct({ number: Schema.Int, path: Schema.String }),
  failure: ToolFailureSchema,
});

const DocFileSchema = Schema.Struct({ path: Schema.String, content: Schema.String });

export const ImportDocs = Tool.make("import_docs", {
  description: [
    "Import: read a Codebase's existing docs into Chef, once. Give every docs/adr/NNNN-*.md file, GLOSSARY-MAP.md",
    "and each GLOSSARY.md the map lists (or the root GLOSSARY.md), each with its path from the checkout's root",
    "and its content copied byte for byte. An empty list is refused: when the checkout has none of these,",
    "the user says so with the button in the Docs tab of the Session's page.",
    "Refused when Chef could not Export one of the files back unchanged. A second Import changes nothing.",
  ].join(" "),
  parameters: { ...ChefCodebaseSchema.fields, files: Schema.Array(DocFileSchema) },
  success: Schema.Struct({ imported: Schema.Boolean, adrs: Schema.Int, contexts: Schema.Int, terms: Schema.Int }),
  failure: ToolFailureSchema,
});

export const ExportDocs = Tool.make("export_docs", {
  description: [
    "The Export of the Codebase: every ADR and glossary file Chef holds, each with its path from the checkout's root.",
    "Write each file's content there exactly; edits made in those files are overwritten by the next Export.",
    "Refused until the Codebase is Imported (import_docs).",
    "If a file in the checkout holds ADRs or terms the Export lacks, it changed after the Import: do not overwrite it, tell the user.",
  ].join(" "),
  parameters: { sessionId: Schema.UUID },
  success: Schema.Struct({ files: Schema.Array(DocFileSchema) }),
  failure: ToolFailureSchema,
});

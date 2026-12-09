import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { parties } from "./party";

// -----
// Chef, the owner's planning tool (ADR 0033). These rows belong to
// an owner Party and carry no tenant_id, so row-level security does
// not apply to them.
// -----
//
// docs_imported_at is set by Import; until then Chef writes no doc
// for the Codebase, so an Export cannot replace files it never read.
// glossary_map_notes is what GLOSSARY-MAP.md holds under its list.
// -----
export const chefCodebases = pgTable(
  "chef_codebases",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerPartyId: uuid("owner_party_id")
      .notNull()
      .references(() => parties.id, { onDelete: "cascade" }),
    remote: text("remote").notNull(),
    path: text("path").notNull(),
    docsImportedAt: timestamp("docs_imported_at", { withTimezone: true }),
    glossaryMapNotes: text("glossary_map_notes").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    uqOwnerRemote: uniqueIndex("uq_chef_codebases_owner_remote").on(t.ownerPartyId, t.remote),
  }),
);

// -----
// What /mcp and a helper's line sign in with. Only the SHA-256
// hash is kept: the token is shown once, when it is made.
// -----
export const chefTokens = pgTable(
  "chef_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerPartyId: uuid("owner_party_id")
      .notNull()
      .references(() => parties.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => ({
    uqHash: uniqueIndex("uq_chef_tokens_hash").on(t.tokenHash),
  }),
);

// -----
// One Mac that runs `elise chef run`. It chooses its own id, and
// reports the git checkouts a Session can be started in.
// -----
export const chefHelpers = pgTable("chef_helpers", {
  id: uuid("id").primaryKey(),
  ownerPartyId: uuid("owner_party_id")
    .notNull()
    .references(() => parties.id, { onDelete: "cascade" }),
  tokenId: uuid("token_id")
    .notNull()
    .references(() => chefTokens.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  checkouts: jsonb("checkouts").$type<{ remote: string; path: string }[]>().notNull().default([]),
  seenAt: timestamp("seen_at", { withTimezone: true }).defaultNow().notNull(),
});

// -----
// The owner's own wording of the instructions sent with a job.
// With no row, the api's built-in text is used.
// -----
export const chefInstructions = pgTable(
  "chef_instructions",
  {
    ownerPartyId: uuid("owner_party_id")
      .notNull()
      .references(() => parties.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["grill", "spec", "tickets"] }).notNull(),
    body: text("body").notNull(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.ownerPartyId, t.kind] }),
    chkKind: check("chef_instructions_kind", sql`${t.kind} in ('grill', 'spec', 'tickets')`),
  }),
);

export const chefSessions = pgTable(
  "chef_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerPartyId: uuid("owner_party_id")
      .notNull()
      .references(() => parties.id, { onDelete: "cascade" }),
    codebaseId: uuid("codebase_id")
      .notNull()
      .references(() => chefCodebases.id, { onDelete: "cascade" }),
    topic: text("topic").notNull(),
    // Set when the page started the Session: this helper runs the agent.
    helperId: uuid("helper_id").references(() => chefHelpers.id, { onDelete: "set null" }),
    agentError: text("agent_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    idxCodebase: index("idx_chef_sessions_codebase").on(t.codebaseId, t.createdAt),
  }),
);

// -----
// A Round is open until submitted_at is set. A Session
// has at most one open Round.
// -----
export const chefRounds = pgTable(
  "chef_rounds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => chefSessions.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    comment: text("comment").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
  },
  (t) => ({
    uqSessionNumber: uniqueIndex("uq_chef_rounds_session_number").on(t.sessionId, t.number),
    uqOpen: uniqueIndex("uq_chef_rounds_session_open")
      .on(t.sessionId)
      .where(sql`${t.submittedAt} is null`),
  }),
);

export const chefQuestions = pgTable(
  "chef_questions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    roundId: uuid("round_id")
      .notNull()
      .references(() => chefRounds.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    position: integer("position").notNull(),
    title: text("title").notNull(),
    body: text("body"),
    recommendation: text("recommendation").notNull(),
  },
  (t) => ({
    uqRoundKey: uniqueIndex("uq_chef_questions_round_key").on(t.roundId, t.key),
  }),
);

export const chefAnswers = pgTable(
  "chef_answers",
  {
    questionId: uuid("question_id")
      .primaryKey()
      .references(() => chefQuestions.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["accept", "own", "defer"] }).notNull(),
    text: text("text"),
    note: text("note"),
  },
  (t) => ({
    chkKind: check("chef_answers_kind", sql`${t.kind} in ('accept', 'own', 'defer')`),
  }),
);

// -----
// A Decision's key is the id of the Question that asks it.
// answer_question_id is the Question whose Answer settled it.
// -----
export const chefDecisions = pgTable(
  "chef_decisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => chefSessions.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    title: text("title").notNull(),
    state: text("state", { enum: ["open", "deferred", "settled", "to_check"] })
      .notNull()
      .default("open"),
    answerQuestionId: uuid("answer_question_id").references(() => chefQuestions.id, { onDelete: "set null" }),
    reopenReason: text("reopen_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    uqSessionKey: uniqueIndex("uq_chef_decisions_session_key").on(t.sessionId, t.key),
    chkState: check("chef_decisions_state", sql`${t.state} in ('open', 'deferred', 'settled', 'to_check')`),
  }),
);

// -----
// A Codebase's glossary and ADRs (Chef's record; repo files are
// Exports). path is where the Context's glossary file is written.
// session_id is the Session that wrote the row last; an Imported
// row has none. A term's preface and a Context's notes keep the
// prose of an Imported file: before that term, and at the end.
// -----
export const chefContexts = pgTable(
  "chef_contexts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    codebaseId: uuid("codebase_id")
      .notNull()
      .references(() => chefCodebases.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    path: text("path").notNull(),
    title: text("title").notNull(),
    intro: text("intro").notNull().default(""),
    summary: text("summary").notNull().default(""),
    notes: text("notes").notNull().default(""),
    position: integer("position").notNull(),
  },
  (t) => ({
    uqCodebaseName: uniqueIndex("uq_chef_contexts_codebase_name").on(t.codebaseId, t.name),
    uqCodebasePath: uniqueIndex("uq_chef_contexts_codebase_path").on(t.codebaseId, t.path),
  }),
);

export const chefGlossaryTerms = pgTable(
  "chef_glossary_terms",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    contextId: uuid("context_id")
      .notNull()
      .references(() => chefContexts.id, { onDelete: "cascade" }),
    sessionId: uuid("session_id").references(() => chefSessions.id, { onDelete: "set null" }),
    term: text("term").notNull(),
    definition: text("definition").notNull(),
    avoid: text("avoid"),
    heading: text("heading").notNull(),
    preface: text("preface").notNull().default(""),
    position: integer("position").notNull(),
  },
  (t) => ({
    uqContextTerm: uniqueIndex("uq_chef_glossary_terms_context_term").on(t.contextId, t.term),
    idxSession: index("idx_chef_glossary_terms_session").on(t.sessionId),
  }),
);

export const chefAdrs = pgTable(
  "chef_adrs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    codebaseId: uuid("codebase_id")
      .notNull()
      .references(() => chefCodebases.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    status: text("status"),
    body: text("body").notNull(),
    contextId: uuid("context_id").references(() => chefContexts.id, { onDelete: "set null" }),
    decisionId: uuid("decision_id").references(() => chefDecisions.id, { onDelete: "set null" }),
    sessionId: uuid("session_id").references(() => chefSessions.id, { onDelete: "set null" }),
  },
  (t) => ({
    uqCodebaseNumber: uniqueIndex("uq_chef_adrs_codebase_number").on(t.codebaseId, t.number),
    uqDecision: uniqueIndex("uq_chef_adrs_decision").on(t.decisionId),
    idxSession: index("idx_chef_adrs_session").on(t.sessionId),
  }),
);

export const chefDecisionDependencies = pgTable(
  "chef_decision_dependencies",
  {
    decisionId: uuid("decision_id")
      .notNull()
      .references(() => chefDecisions.id, { onDelete: "cascade" }),
    dependsOnId: uuid("depends_on_id")
      .notNull()
      .references(() => chefDecisions.id, { onDelete: "cascade" }),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.decisionId, t.dependsOnId] }),
  }),
);

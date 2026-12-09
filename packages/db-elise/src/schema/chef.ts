import { sql } from "drizzle-orm";
import {
  boolean,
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
    // When the owner confirmed Shared understanding; a new Round or a reopened Decision clears it.
    understoodAt: timestamp("understood_at", { withTimezone: true }),
    // Jobs the helper has been given and has not reported as ended.
    jobsRunning: integer("jobs_running").notNull().default(0),
    // Until then, an agent started by hand is taken to be inside wait_for_action.
    listeningUntil: timestamp("listening_until", { withTimezone: true }),
    // An Action on its way to that agent. It is withdrawn when nobody takes it.
    actionId: uuid("action_id"),
    actionKind: text("action_kind", { enum: ["make_spec", "make_tickets", "keep_going"] }),
    actionNote: text("action_note"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    idxCodebase: index("idx_chef_sessions_codebase").on(t.codebaseId, t.createdAt),
  }),
);

// -----
// A revision keeps the Decisions as they were when it was written,
// so old revisions stay readable and a change can be seen.
// -----
export const chefSpecRevisions = pgTable(
  "chef_spec_revisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => chefSessions.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    decisions: jsonb("decisions")
      .$type<
        {
          id: string;
          title: string;
          answer: { kind: "accept" | "own"; text: string; note?: string };
          comment: string;
        }[]
      >()
      .notNull(),
    writtenAt: timestamp("written_at", { withTimezone: true }).notNull(),
    ticketsWritten: boolean("tickets_written").notNull().default(false),
  },
  (t) => ({
    uqSessionNumber: uniqueIndex("uq_chef_spec_revisions_session_number").on(t.sessionId, t.number),
  }),
);

// -----
// revision is the Spec revision the Ticket's text was written for.
// -----
export const chefTickets = pgTable(
  "chef_tickets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => chefSessions.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    revision: integer("revision").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull(),
    status: text("status", { enum: ["open", "in_progress", "in_review", "done"] })
      .notNull()
      .default("open"),
    branch: text("branch"),
    pullRequest: text("pull_request"),
  },
  (t) => ({
    uqSessionNumber: uniqueIndex("uq_chef_tickets_session_number").on(t.sessionId, t.number),
    chkStatus: check("chef_tickets_status", sql`${t.status} in ('open', 'in_progress', 'in_review', 'done')`),
  }),
);

export const chefTicketDependencies = pgTable(
  "chef_ticket_dependencies",
  {
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => chefTickets.id, { onDelete: "cascade" }),
    dependsOnId: uuid("depends_on_id")
      .notNull()
      .references(() => chefTickets.id, { onDelete: "cascade" }),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.ticketId, t.dependsOnId] }),
  }),
);

export const chefTicketCriteria = pgTable(
  "chef_ticket_criteria",
  {
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => chefTickets.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    text: text("text").notNull(),
    met: boolean("met"),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.ticketId, t.number] }),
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

export const chefTicketDecisions = pgTable(
  "chef_ticket_decisions",
  {
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => chefTickets.id, { onDelete: "cascade" }),
    decisionId: uuid("decision_id")
      .notNull()
      .references(() => chefDecisions.id, { onDelete: "cascade" }),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.ticketId, t.decisionId] }),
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

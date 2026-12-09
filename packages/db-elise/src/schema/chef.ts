import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { parties } from "./party";

// -----
// Chef, the owner's planning tool (ADR 0033). These rows belong to
// an owner Party and carry no tenant_id, so row-level security does
// not apply to them.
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
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    uqOwnerRemote: uniqueIndex("uq_chef_codebases_owner_remote").on(t.ownerPartyId, t.remote),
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

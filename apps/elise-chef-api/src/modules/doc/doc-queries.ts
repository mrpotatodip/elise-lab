import { chefAdrs, chefCodebases, chefContexts, chefGlossaryTerms, chefSessions } from "@repo/db-elise/schema";
import { and, asc, eq, sql } from "drizzle-orm";
import { Effect } from "effect";
import type { ChefDb } from "#/deps";
import { Conflict, type DbError, NotFound, pgCode, toDbError } from "#/errors";
import type { DocContext, DocTerm } from "./utils/doc-files";
import type { ParsedDocs } from "./utils/doc-parse";

const takenAtOnce = (cause: unknown) =>
  pgCode(cause) === "23505"
    ? new Conflict({ message: "Something else wrote the same entry at the same time. Call again." })
    : toDbError(cause);

export type StoredCodebase = { id: string; docsImportedAt: Date | null; glossaryMapNotes: string };

export const findCodebaseEffect = (
  db: ChefDb,
  ownerPartyId: string,
  sessionId: string,
): Effect.Effect<StoredCodebase, NotFound | DbError> =>
  Effect.gen(function* () {
    const [row] = yield* Effect.tryPromise({
      try: () =>
        db
          .select({
            id: chefCodebases.id,
            docsImportedAt: chefCodebases.docsImportedAt,
            glossaryMapNotes: chefCodebases.glossaryMapNotes,
          })
          .from(chefSessions)
          .innerJoin(chefCodebases, eq(chefCodebases.id, chefSessions.codebaseId))
          .where(and(eq(chefSessions.id, sessionId), eq(chefSessions.ownerPartyId, ownerPartyId))),
      catch: toDbError,
    });
    if (!row) return yield* new NotFound({ message: "No such Session" });
    return row;
  });

export const listContextsEffect = (db: ChefDb, codebaseId: string): Effect.Effect<DocContext[], DbError> =>
  Effect.tryPromise({
    try: () =>
      db.select().from(chefContexts).where(eq(chefContexts.codebaseId, codebaseId)).orderBy(asc(chefContexts.position)),
    catch: toDbError,
  });

export const insertImportEffect = (
  db: ChefDb,
  codebaseId: string,
  { adrs, contexts, terms, mapNotes }: Omit<ParsedDocs, "lost">,
): Effect.Effect<void, Conflict | DbError> =>
  Effect.tryPromise({
    try: async () => {
      await db.batch([
        db
          .update(chefCodebases)
          .set({ docsImportedAt: new Date(), glossaryMapNotes: mapNotes })
          .where(eq(chefCodebases.id, codebaseId)),
        ...contexts.map((context, position) => db.insert(chefContexts).values({ ...context, codebaseId, position })),
        ...terms.map((term, position) => db.insert(chefGlossaryTerms).values({ ...term, position })),
        ...adrs.map((adr) => db.insert(chefAdrs).values({ ...adr, codebaseId })),
      ]);
    },
    catch: takenAtOnce,
  });

export const insertContextEffect = (
  db: ChefDb,
  codebaseId: string,
  context: { name: string; path: string; description: string },
): Effect.Effect<string, Conflict | DbError> =>
  Effect.gen(function* () {
    const [{ id }] = yield* Effect.tryPromise({
      try: () =>
        db
          .insert(chefContexts)
          .values({
            codebaseId,
            name: context.name,
            path: context.path,
            title: context.name,
            intro: context.description,
            summary: context.description,
            position: sql`(select coalesce(max(${chefContexts.position}), 0) + 1 from ${chefContexts} where ${chefContexts.codebaseId} = ${codebaseId})`,
          })
          .returning({ id: chefContexts.id }),
      catch: takenAtOnce,
    });
    return id;
  });

export type TermWrite = {
  contextId: string;
  sessionId: string;
  term: string;
  definition: string;
  avoid?: string;
  heading?: string;
};

export const saveTermEffect = (db: ChefDb, write: TermWrite): Effect.Effect<void, DbError> =>
  Effect.tryPromise({
    try: async () => {
      const { sessionId, definition, avoid, heading } = write;
      await db
        .insert(chefGlossaryTerms)
        .values({
          ...write,
          heading: heading ?? "Language",
          position: sql`(select coalesce(max(${chefGlossaryTerms.position}), 0) + 1 from ${chefGlossaryTerms} where ${chefGlossaryTerms.contextId} = ${write.contextId})`,
        })
        .onConflictDoUpdate({
          target: [chefGlossaryTerms.contextId, chefGlossaryTerms.term],
          set: { sessionId, definition, avoid, heading },
        });
    },
    catch: toDbError,
  });

export type StoredTerm = DocTerm & { context: string; sessionId: string | null };

export const listTermsEffect = (db: ChefDb, codebaseId: string): Effect.Effect<StoredTerm[], DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .select({
          contextId: chefGlossaryTerms.contextId,
          context: chefContexts.name,
          sessionId: chefGlossaryTerms.sessionId,
          term: chefGlossaryTerms.term,
          definition: chefGlossaryTerms.definition,
          avoid: chefGlossaryTerms.avoid,
          heading: chefGlossaryTerms.heading,
          preface: chefGlossaryTerms.preface,
        })
        .from(chefGlossaryTerms)
        .innerJoin(chefContexts, eq(chefContexts.id, chefGlossaryTerms.contextId))
        .where(eq(chefContexts.codebaseId, codebaseId))
        .orderBy(asc(chefContexts.position), asc(chefGlossaryTerms.position)),
    catch: toDbError,
  });

export type StoredAdr = typeof chefAdrs.$inferSelect;

export const listAdrsEffect = (db: ChefDb, codebaseId: string): Effect.Effect<StoredAdr[], DbError> =>
  Effect.tryPromise({
    try: () => db.select().from(chefAdrs).where(eq(chefAdrs.codebaseId, codebaseId)).orderBy(asc(chefAdrs.number)),
    catch: toDbError,
  });

export type AdrWrite = {
  codebaseId: string;
  decisionId: string;
  sessionId: string;
  slug: string;
  title: string;
  body: string;
  status?: string;
  contextId?: string;
};

export const saveAdrEffect = (db: ChefDb, write: AdrWrite): Effect.Effect<StoredAdr, Conflict | DbError> =>
  Effect.gen(function* () {
    const { sessionId, slug, title, body, status, contextId } = write;
    const unexportedSlug = sql`case when ${chefAdrs.exportedAt} is null then ${slug} else ${chefAdrs.slug} end`;
    const [saved] = yield* Effect.tryPromise({
      try: () =>
        db
          .insert(chefAdrs)
          .values({
            ...write,
            number: sql`(select coalesce(max(${chefAdrs.number}), 0) + 1 from ${chefAdrs} where ${chefAdrs.codebaseId} = ${write.codebaseId})`,
          })
          .onConflictDoUpdate({
            target: chefAdrs.decisionId,
            set: { sessionId, slug: unexportedSlug, title, body, status, contextId },
          })
          .returning(),
      catch: takenAtOnce,
    });
    return saved;
  });

export const supersedeAdrEffect = (
  db: ChefDb,
  oldId: string,
  next: AdrWrite & { number: number },
): Effect.Effect<void, Conflict | DbError> =>
  Effect.tryPromise({
    try: async () => {
      const status = `superseded by ADR-${String(next.number).padStart(4, "0")}`;
      await db.batch([
        db.update(chefAdrs).set({ status, decisionId: null }).where(eq(chefAdrs.id, oldId)),
        db.insert(chefAdrs).values(next),
      ]);
    },
    catch: takenAtOnce,
  });

export const exportAdrsEffect = (db: ChefDb, codebaseId: string): Effect.Effect<StoredAdr[], DbError> =>
  Effect.tryPromise({
    try: () =>
      db
        .update(chefAdrs)
        .set({ exportedAt: sql`coalesce(${chefAdrs.exportedAt}, now())` })
        .where(eq(chefAdrs.codebaseId, codebaseId))
        .returning(),
    catch: toDbError,
  }).pipe(Effect.map((adrs) => adrs.toSorted((a, b) => a.number - b.number)));

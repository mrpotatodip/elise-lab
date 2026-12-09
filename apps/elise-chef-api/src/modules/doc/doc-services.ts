import type { ChefCodebase, ChefDocs } from "@repo/contracts/chef";
import { Effect } from "effect";
import type { ChefDeps } from "#/deps";
import { Conflict, type DbError, Invalid, NotFound } from "#/errors";
import { listDecisionsEffect } from "#/modules/decision/decision-queries";
import { isSettled } from "#/modules/decision/decision-services";
import { upsertCodebaseEffect } from "#/modules/session/session-queries";
import {
  findCodebaseEffect,
  insertContextEffect,
  insertImportEffect,
  listAdrsEffect,
  listContextsEffect,
  listTermsEffect,
  saveAdrEffect,
  saveTermEffect,
} from "./doc-queries";
import { adrPath, adrSlug, type DocFile, docFiles, isGlossaryPath } from "./utils/doc-files";
import { parseDocFiles } from "./utils/doc-parse";

const NEVER_IMPORTED = [
  "This Codebase's docs were never Imported, so an Export could overwrite files Chef has not read.",
  "Call import_docs first, with an empty list if the checkout has no docs/adr files and no glossary.",
].join(" ");

const findImportedCodebase = (deps: ChefDeps, sessionId: string) =>
  findCodebaseEffect(deps.db, deps.ownerPartyId, sessionId).pipe(
    Effect.filterOrFail(
      (codebase) => codebase.docsImportedAt !== null,
      () => new Conflict({ message: NEVER_IMPORTED }),
    ),
  );

export type AddGlossaryTermRequest = {
  sessionId: string;
  context: string;
  term: string;
  definition: string;
  avoid?: string;
  heading?: string;
  contextPath?: string;
  contextDescription?: string;
};

export const addGlossaryTermSvc = (
  deps: ChefDeps,
  { sessionId, context, term, definition, avoid, heading, contextPath, contextDescription }: AddGlossaryTermRequest,
): Effect.Effect<{ path: string }, NotFound | Conflict | Invalid | DbError> =>
  Effect.gen(function* () {
    const { id: codebaseId } = yield* findImportedCodebase(deps, sessionId);
    const contexts = yield* listContextsEffect(deps.db, codebaseId);
    const known = contexts.find((candidate) => candidate.name === context);
    const path = known?.path ?? contextPath ?? "GLOSSARY.md";
    if (!known && !isGlossaryPath(path)) {
      const message = "contextPath must be a GLOSSARY.md inside the checkout, such as apps/billing/GLOSSARY.md.";
      return yield* new Invalid({ message });
    }
    const taken = known ? undefined : contexts.find((other) => other.path === path);
    if (taken) {
      const message = `The Context ${taken.name} already writes ${path}: give another contextPath.`;
      return yield* new Invalid({ message });
    }
    const contextId =
      known?.id ??
      (yield* insertContextEffect(deps.db, codebaseId, {
        name: context,
        path,
        description: contextDescription ?? "",
      }));
    yield* saveTermEffect(deps.db, { contextId, sessionId, term, definition, avoid, heading });
    yield* Effect.promise(() => deps.lines.changed(sessionId));
    return { path };
  });

export type WriteAdrRequest = {
  sessionId: string;
  decisionId: string;
  title: string;
  body: string;
  status?: string;
  context?: string;
};

export const writeAdrSvc = (
  deps: ChefDeps,
  { sessionId, decisionId, title, body, status, context }: WriteAdrRequest,
): Effect.Effect<{ number: number; path: string }, NotFound | Conflict | Invalid | DbError> =>
  Effect.gen(function* () {
    const { id: codebaseId } = yield* findImportedCodebase(deps, sessionId);
    const decisions = yield* listDecisionsEffect(deps.db, sessionId);
    const decision = decisions.find((candidate) => candidate.id === decisionId);
    if (!decision) return yield* new NotFound({ message: `The Session has no Decision ${decisionId}` });
    if (!isSettled(decision)) {
      return yield* new Conflict({ message: `${decisionId} is not settled, so it cannot be an ADR yet.` });
    }
    const contexts = yield* listContextsEffect(deps.db, codebaseId);
    const contextId = contexts.find((candidate) => candidate.name === context)?.id;
    if (context && !contextId) {
      const message = `The Codebase has no Context ${context}. Add one of its terms first.`;
      return yield* new Invalid({ message });
    }
    const saved = yield* saveAdrEffect(deps.db, {
      codebaseId,
      decisionId: decision.rowId,
      sessionId,
      slug: adrSlug(title),
      title,
      body: body.trim(),
      status,
      contextId,
    });
    yield* Effect.promise(() => deps.lines.changed(sessionId));
    return { number: saved.number, path: adrPath(saved) };
  });

export type ImportDocsRequest = ChefCodebase & { files: readonly DocFile[] };

export type Imported = { imported: boolean; adrs: number; contexts: number; terms: number };

export const importDocsSvc = (
  deps: ChefDeps,
  { files, ...codebase }: ImportDocsRequest,
): Effect.Effect<Imported, Conflict | Invalid | DbError> =>
  Effect.gen(function* () {
    const { lost, ...docs } = parseDocFiles(files, () => crypto.randomUUID());
    if (lost.length > 0) {
      const message = `Nothing was Imported: Chef could not Export these back unchanged: ${lost.join(", ")}.`;
      return yield* new Invalid({ message });
    }
    const saved = yield* upsertCodebaseEffect(deps.db, deps.ownerPartyId, codebase);
    if (saved.docsImportedAt) return { imported: false, adrs: 0, contexts: 0, terms: 0 };
    yield* insertImportEffect(deps.db, saved.id, docs);
    return { imported: true, adrs: docs.adrs.length, contexts: docs.contexts.length, terms: docs.terms.length };
  });

export const readSessionDocsSvc = (deps: ChefDeps, sessionId: string): Effect.Effect<ChefDocs, NotFound | DbError> =>
  Effect.gen(function* () {
    const { id: codebaseId } = yield* findCodebaseEffect(deps.db, deps.ownerPartyId, sessionId);
    const terms = yield* listTermsEffect(deps.db, codebaseId);
    const adrs = yield* listAdrsEffect(deps.db, codebaseId);
    return {
      terms: terms
        .filter((term) => term.sessionId === sessionId)
        .map(({ context, term, definition, avoid }) => ({ context, term, definition, avoid })),
      adrs: adrs
        .filter((adr) => adr.sessionId === sessionId)
        .map((adr) => ({
          number: adr.number,
          title: adr.title,
          status: adr.status,
          body: adr.body,
          path: adrPath(adr),
        })),
    };
  });

export const exportDocsSvc = (
  deps: ChefDeps,
  sessionId: string,
): Effect.Effect<{ files: DocFile[] }, NotFound | Conflict | DbError> =>
  Effect.gen(function* () {
    const { id: codebaseId, glossaryMapNotes } = yield* findImportedCodebase(deps, sessionId);
    const adrs = yield* listAdrsEffect(deps.db, codebaseId);
    const contexts = yield* listContextsEffect(deps.db, codebaseId);
    const terms = yield* listTermsEffect(deps.db, codebaseId);
    return { files: docFiles(adrs, contexts, terms, glossaryMapNotes) };
  });

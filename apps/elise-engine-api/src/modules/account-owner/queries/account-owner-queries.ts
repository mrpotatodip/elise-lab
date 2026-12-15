import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { ACCOUNT_OWNER_ONLY_CODE, type AccountOwner } from "@repo/contracts/elise";
import { authUser, tenants } from "@repo/db-elise/schema";
import type { AppDbType } from "#/lib/db-connection";
import { Forbidden, toDbError, type DbError } from "#/lib/effect-query";
import { ACCOUNT_OWNER_ONLY_MESSAGE } from "#/modules/account-owner/constants";

export const accountOwnerEffect = (
  db: AppDbType,
  tenantId: string,
  callerUserId: string | undefined,
): Effect.Effect<AccountOwner | undefined, DbError> =>
  Effect.tryPromise({
    try: async () => {
      const [account] = await db
        .select({ ownerPartyId: tenants.ownerPartyId })
        .from(tenants)
        .where(eq(tenants.id, tenantId));
      if (!account?.ownerPartyId) return undefined;
      const [owner] = await db
        .select({ id: authUser.id, name: authUser.name })
        .from(authUser)
        .where(eq(authUser.partyId, account.ownerPartyId));
      if (!owner) return undefined;
      return { partyId: account.ownerPartyId, name: owner.name, isCaller: owner.id === callerUserId };
    },
    catch: toDbError,
  });

export const requireAccountOwnerEffect = (
  db: AppDbType,
  tenantId: string,
  userId: string,
): Effect.Effect<void, DbError | Forbidden> =>
  Effect.gen(function* () {
    const owner = yield* accountOwnerEffect(db, tenantId, userId);
    if (!owner?.isCaller) {
      return yield* Effect.fail(new Forbidden({ message: ACCOUNT_OWNER_ONLY_MESSAGE, code: ACCOUNT_OWNER_ONLY_CODE }));
    }
  });

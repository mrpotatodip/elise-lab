import { describe, expect, it } from "vitest";
import { TicketAddSchema, type TicketAddValues } from "#/modules/ticket/schemas/ticket-schemas";

const valid = { title: "Rename the thing", description: "", criteria: ["It is renamed"], blockedBy: [], decisions: [] };

const errorsOf = async (overrides: Partial<TicketAddValues>) => {
  const result = await TicketAddSchema["~standard"].validate({ ...valid, ...overrides });
  return (result.issues ?? []).map(({ path, message }) => [path?.join("."), message]);
};

describe("the form of a Ticket added by hand", () => {
  it.each([
    ["a Ticket with a title and a criterion", {}, []],
    ["an empty title", { title: "  " }, [["title", "Give the Ticket a title."]]],
    ["no criteria", { criteria: [] }, [["criteria", "Add at least one acceptance criterion."]]],
    ["an empty criterion", { criteria: ["ok", " "] }, [["criteria.1", "Write the criterion, or remove it."]]],
  ])("names the field to fix for %s", async (_what, overrides, errors) => {
    expect(await errorsOf(overrides)).toEqual(errors);
  });
});

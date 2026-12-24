import { expect, it } from "vitest";
import { restoredDraft } from "#/modules/finding-comment/utils/finding-comment-draft";

it.each([
  ["nothing typed since", "", "first"],
  ["only spaces typed since", "  ", "first"],
  ["a second note typed since", "second", "first\n\nsecond"],
])("puts a failed comment back with %s", (_case, typedSince, expected) => {
  expect(restoredDraft("first", typedSince)).toBe(expected);
});

import { describe, expect, it } from "vitest";
import { safeHref } from "#/lib/safe-href";

describe("a link in text an agent wrote", () => {
  it.each(["https://example.com/a", "http://example.com", "mailto:someone@example.com"])("opens %s", (href) => {
    expect(safeHref(href)).toBe(href);
  });

  it.each([
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:x",
    "file:///etc/passwd",
    "tel:123",
    "//example.com/protocol-relative",
    "/tokens",
    "docs/notes.md",
    "",
  ])("is not a link for %j", (href) => {
    expect(safeHref(href)).toBeUndefined();
  });
});

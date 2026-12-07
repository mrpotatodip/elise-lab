import { describe, expect, it } from "vitest";
import { fileAgentAllows } from "#/modules/file";

const tabsStep = {
  ref: "c1",
  component: "tabs",
  label: "Filter files by type",
  action: "setValue",
  args: ["REPORT.md"],
};

describe("fileAgentAllows", () => {
  it("lets an agent switch the file type tabs", () => {
    expect(fileAgentAllows(tabsStep)).toBe(true);
  });

  it.each([
    ["a download button", { ...tabsStep, component: "button", label: "Download", action: "press" }],
    ["a select", { ...tabsStep, component: "select", label: "Repository" }],
    ["a field", { ...tabsStep, component: "input", label: "Search files by repository" }],
    ["tabs with another name", { ...tabsStep, label: "Filter scans by status" }],
    ["tabs with no name", { ...tabsStep, label: undefined }],
    ["another action on the file type tabs", { ...tabsStep, action: "press" }],
    ["a step marked for a person", { ...tabsStep, confirm: "Ask them first" }],
  ])("refuses %s", (_name, step) => {
    expect(fileAgentAllows(step)).toBe(false);
  });
});

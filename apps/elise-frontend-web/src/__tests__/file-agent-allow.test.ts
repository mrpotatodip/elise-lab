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
  const fromStep = { ...tabsStep, component: "input", label: "From (UTC)", args: ["2026-11-02"] };
  const clearStep = { ...tabsStep, component: "button", label: "Clear filters", action: "press", args: [] };

  it.each([
    ["switch the file type tabs", tabsStep],
    ["pick in the Repository select", { ...tabsStep, component: "select", label: "Repository" }],
    ["pick in the Branch select", { ...tabsStep, component: "select", label: "Branch" }],
    ["set the from date", fromStep],
    ["set the to date", { ...fromStep, label: "To (UTC)" }],
    ["empty a date", { ...fromStep, args: [""] }],
    ["type in the repository search", { ...fromStep, label: "Search files by repository", args: ["elise"] }],
    ["clear the filters", clearStep],
  ])("lets an agent %s", (_name, step) => {
    expect(fileAgentAllows(step)).toBe(true);
  });

  it.each(["8 December", "2026-13-01", "02/11/2026"])("refuses the date %s, which would drop every filter", (date) => {
    expect(fileAgentAllows({ ...fromStep, args: [date] })).toBe(false);
  });

  it.each([
    ["Load more files", { ...clearStep, label: "Load more files" }],
    ["another action on Clear filters", { ...clearStep, action: "setValue" }],
    ["a download button", { ...tabsStep, component: "button", label: "Download", action: "press" }],
    ["a select that is not a filter", { ...tabsStep, component: "select", label: "Team" }],
    ["a field that is not a filter", { ...tabsStep, component: "input", label: "Project name" }],
    ["tabs with another name", { ...tabsStep, label: "Filter scans by status" }],
    ["tabs with no name", { ...tabsStep, label: undefined }],
    ["another action on the file type tabs", { ...tabsStep, action: "press" }],
    ["a step marked for a person", { ...tabsStep, confirm: "Ask them first" }],
  ])("refuses %s", (_name, step) => {
    expect(fileAgentAllows(step)).toBe(false);
  });
});

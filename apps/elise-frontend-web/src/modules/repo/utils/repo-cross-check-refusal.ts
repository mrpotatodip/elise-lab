const REFUSALS = [
  ["at least two Repos", "Add a second repository to this project first."],
  ["not connected", "That computer is not connected. Open Elise on it and try again."],
  ["too old", "Elise on that computer is too old for a cross-check. Update it and try again."],
  ["Project not found", "This project no longer exists. Reload the page."],
  ["Forbidden", "Your role can't start scans, so it can't start a cross-check."],
] as const;

export const crossCheckRefusal = (message: string): string =>
  REFUSALS.find(([part]) => message.includes(part))?.[1] ?? message;

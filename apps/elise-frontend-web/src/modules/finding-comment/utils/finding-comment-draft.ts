export const restoredDraft = (failedBody: string, typedSince: string): string =>
  typedSince.trim() === "" ? failedBody : `${failedBody}\n\n${typedSince}`;

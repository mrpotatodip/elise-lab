export const normalizeBranchName = (input: string): string | null => {
  const name = input.trim().replace(/^refs\/heads\//, "");
  return name === "" || name === "HEAD" ? null : name;
};

export const isCommitId = (name: string): boolean => /^[0-9a-fA-F]{40}$/.test(name);

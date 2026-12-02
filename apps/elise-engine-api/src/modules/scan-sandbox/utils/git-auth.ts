export const repoOfGitPath = (pathname: string): string => {
  const [owner = "", name = ""] = pathname.split("/").filter((part) => part !== "");
  return `${owner}/${name.replace(/\.git$/, "")}`.toLowerCase();
};

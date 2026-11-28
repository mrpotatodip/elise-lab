import type { Repo } from "@repo/contracts/elise";

export const realRepos = <Row extends Pick<Repo, "isDemo">>(repos: readonly Row[]): Row[] =>
  repos.filter((repo) => repo.isDemo !== true);

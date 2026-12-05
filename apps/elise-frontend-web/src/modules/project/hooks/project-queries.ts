import { queryOptions } from "@tanstack/react-query";
import { PROJECT_QUERY_ROOT } from "#/lib/query-roots";
import { fetchProjects } from "../api";

export const projectKeys = {
  all: PROJECT_QUERY_ROOT,
  list: () => [...projectKeys.all, "list"] as const,
};

export const projectsQuery = () => queryOptions({ queryKey: projectKeys.list(), queryFn: () => fetchProjects() });

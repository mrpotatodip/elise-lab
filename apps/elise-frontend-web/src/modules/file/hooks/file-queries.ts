import { queryOptions } from "@tanstack/react-query";
import { FILE_QUERY_ROOT } from "#/lib/query-roots";
import { fetchFiles } from "../api";
import type { FilesSearch } from "../schemas";

export const fileKeys = {
  all: FILE_QUERY_ROOT,
  list: (filters: FilesSearch) => [...fileKeys.all, "list", filters] as const,
};

export const filesQuery = (filters: FilesSearch) =>
  queryOptions({
    queryKey: fileKeys.list(filters),
    queryFn: () => fetchFiles({ data: { filters } }),
  });

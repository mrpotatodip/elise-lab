import { infiniteQueryOptions } from "@tanstack/react-query";
import { FILE_QUERY_ROOT } from "#/lib/query-roots";
import { fetchFiles } from "../api";
import type { FilesSearch } from "../schemas";

export const fileKeys = {
  all: FILE_QUERY_ROOT,
  list: (filters: FilesSearch) => [...fileKeys.all, "list", filters] as const,
};

export const filesQuery = (filters: FilesSearch) =>
  infiniteQueryOptions({
    queryKey: fileKeys.list(filters),
    queryFn: ({ pageParam }) => fetchFiles({ data: { filters, cursor: pageParam === "" ? undefined : pageParam } }),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

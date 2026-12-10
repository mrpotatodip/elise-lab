import type { FilesSearch } from "../schemas";

export const hasFilters = (search: FilesSearch) => Object.values(search).some((value) => value !== undefined);

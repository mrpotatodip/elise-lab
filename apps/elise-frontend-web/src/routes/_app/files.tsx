import { noop } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { FileList, FilesSearchSchema, filesQuery } from "#/modules/file";
import { ShellPageHeader } from "#/modules/shell";

export const Route = createFileRoute("/_app/files")({
  head: () => ({ meta: [{ title: "Files · Elise" }] }),
  validateSearch: FilesSearchSchema,
  loaderDeps: ({ search }) => ({ filters: search }),
  loader: ({ context, deps }) => {
    const read = context.queryClient.infiniteQuery({ ...filesQuery(deps.filters), staleTime: "static" });
    if (import.meta.env.SSR) return read;
    read.catch(noop);
  },
  component: FilesPage,
});

function FilesPage() {
  return (
    <>
      <ShellPageHeader
        title="Files"
        description="The reports your scans wrote, newest first. Download a file, or open its scan to read the findings."
      />
      <FileList />
    </>
  );
}

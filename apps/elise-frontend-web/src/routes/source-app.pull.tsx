import { createFileRoute, redirect } from "@tanstack/react-router";
import { SourcePullPage, SourcePullSearchSchema, sourcePullQuery } from "#/modules/source-app";

export const Route = createFileRoute("/source-app/pull")({
  head: () => ({ meta: [{ title: "Pull request check · Elise" }] }),
  validateSearch: SourcePullSearchSchema,
  beforeLoad: ({ context, search }) => {
    if (context.user?.twoFactorSetupRequired) throw redirect({ to: "/two-factor-setup" });
    if (!context.user) {
      const query = new URLSearchParams({ install: search.install, repo: search.repo, pr: String(search.pr) });
      throw redirect({ to: "/signin", search: { redirect: `/source-app/pull?${query.toString()}` } });
    }
  },
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps }) => context.queryClient.query(sourcePullQuery(deps)),
  component: PullPage,
});

function PullPage() {
  const search = Route.useSearch();
  return <SourcePullPage search={search} />;
}

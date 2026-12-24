import { Link, useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { SearchX, TriangleAlert } from "lucide-react";
import { Alert, AlertDescription } from "#/components/ui/alert";
import { Button, buttonVariants } from "#/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia } from "#/components/ui/empty";
import { SkeletonCard, SkeletonStatStrip } from "#/components/ui/skeleton";
import { EngineFailure, isUnreadable } from "#/lib/engine-failure";
import { ShellPageHeaderSkeleton } from "./shell-page-header-skeleton";
import { ShellPublicBrand } from "./shell-public-brand";
import { ShellPublicThemeSwitch } from "./shell-public-theme-switch";

// -----
// Router-wide defaults. A route that loads data shows its shape the moment a
// navigation takes longer than the router's pending delay, instead of freezing
// on the old page.
// -----
export function ShellRoutePending() {
  return (
    <>
      <ShellPageHeaderSkeleton />
      <output className="contents" aria-label="Loading">
        <SkeletonStatStrip />
        <SkeletonCard rows={4} />
      </output>
    </>
  );
}

export function ShellRouteError({ error }: ErrorComponentProps) {
  const router = useRouter();
  const reload = error instanceof Error && isUnreadable(error);
  return (
    <Alert variant="destructive" className="mx-auto mt-8 max-w-xl">
      <TriangleAlert />
      <div className="grid gap-3">
        <AlertDescription className="font-medium">This page could not load.</AlertDescription>
        <AlertDescription>
          {error instanceof EngineFailure ? error.message : "Something went wrong. Try again in a moment."}
        </AlertDescription>
        <Button
          variant="outline"
          size="sm"
          className="w-fit"
          onClick={() => (reload ? window.location.reload() : void router.invalidate())}
        >
          {reload ? "Reload the page" : "Try again"}
        </Button>
      </div>
    </Alert>
  );
}

const titleNotFound = (node: HTMLElement | null) => {
  if (node) document.title = "Page not found · Elise";
};

export function ShellRouteNotFound() {
  return (
    <Empty>
      <EmptyHeader className="gap-1.5">
        <EmptyMedia variant="icon">
          <SearchX />
        </EmptyMedia>
        <h1 ref={titleNotFound} className="text-xl font-semibold leading-none tracking-tight">
          Page not found
        </h1>
        <EmptyDescription>It may have been removed, or the link is wrong.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Link to="/overview" className={buttonVariants({ variant: "outline" })}>
          Back to overview
        </Link>
      </EmptyContent>
    </Empty>
  );
}

export function ShellPublicNotFound() {
  return (
    <main id="main" className="mx-auto grid min-h-svh w-full max-w-md content-center gap-8 p-6">
      <ShellPublicThemeSwitch />
      <ShellPublicBrand />
      <ShellRouteNotFound />
    </main>
  );
}

import { Link } from "@tanstack/react-router";
import { SearchX } from "lucide-react";
import { buttonVariants } from "#/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia } from "#/components/ui/empty";
import { ShellPublicBrand, ShellPublicThemeSwitch } from "#/modules/shell";
import { SOURCE_PULL_COPY } from "../constants";

export function SourcePullNotFound() {
  return (
    <main id="main" className="mx-auto grid min-h-svh w-full max-w-md content-center gap-8 p-6">
      <ShellPublicThemeSwitch />
      <ShellPublicBrand />
      <Empty>
        <EmptyHeader className="gap-1.5">
          <EmptyMedia variant="icon">
            <SearchX />
          </EmptyMedia>
          <h1 className="text-xl font-semibold leading-none tracking-tight">{SOURCE_PULL_COPY.missingTitle}</h1>
          <EmptyDescription>{SOURCE_PULL_COPY.missingHint}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Link to="/settings/integrations/tanstack-source" className={buttonVariants({ variant: "outline" })}>
            {SOURCE_PULL_COPY.missingAction}
          </Link>
        </EmptyContent>
      </Empty>
    </main>
  );
}

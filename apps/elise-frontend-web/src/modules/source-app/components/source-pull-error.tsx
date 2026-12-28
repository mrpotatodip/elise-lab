import { Link, type ErrorComponentProps } from "@tanstack/react-router";
import { Lock } from "lucide-react";
import { buttonVariants } from "#/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia } from "#/components/ui/empty";
import { isForbidden } from "#/lib/engine-failure";
import { ShellPublicBrand, ShellPublicThemeSwitch, ShellRouteError } from "#/modules/shell";
import { SOURCE_PULL_COPY } from "../constants";

export function SourcePullError(props: ErrorComponentProps) {
  if (!(props.error instanceof Error) || !isForbidden(props.error)) return <ShellRouteError {...props} />;
  return (
    <main id="main" className="mx-auto grid min-h-svh w-full max-w-md content-center gap-8 p-6">
      <ShellPublicThemeSwitch />
      <ShellPublicBrand />
      <Empty>
        <EmptyHeader className="gap-1.5">
          <EmptyMedia variant="icon">
            <Lock />
          </EmptyMedia>
          <h1 className="text-xl font-semibold leading-none tracking-tight">{SOURCE_PULL_COPY.forbiddenTitle}</h1>
          <EmptyDescription>{SOURCE_PULL_COPY.forbiddenHint}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Link to="/overview" className={buttonVariants({ variant: "outline" })}>
            {SOURCE_PULL_COPY.back}
          </Link>
        </EmptyContent>
      </Empty>
    </main>
  );
}

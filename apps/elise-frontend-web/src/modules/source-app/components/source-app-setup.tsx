import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CircleCheck } from "lucide-react";
import { Button, buttonVariants } from "#/components/ui/button";
import { Card, CardContent, CardHeader } from "#/components/ui/card";
import { toastWriteProblem } from "#/lib/write-toast";
import { ShellPublicBrand, ShellPublicThemeSwitch } from "#/modules/shell";
import { installSourceApp } from "../api";
import { SOURCE_APP_COPY } from "../constants";
import { sourceAppKeys } from "../hooks";

function SetupShell({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto grid min-h-svh w-full max-w-lg content-center gap-8 p-6">
      <ShellPublicThemeSwitch />
      <ShellPublicBrand />
      <Card className="shadow-raised">{children}</Card>
    </main>
  );
}

export function SourceAppSetup({ code, accountName }: { code: string | undefined; accountName: string }) {
  const queryClient = useQueryClient();
  const connect = useMutation({
    mutationFn: (setupCode: string) => installSourceApp({ data: { code: setupCode } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: sourceAppKeys.all }),
    onError: (error) => toastWriteProblem("We couldn't connect the app.", error),
  });

  if (connect.isSuccess)
    return (
      <SetupShell>
        <CardHeader className="gap-1.5 px-8 py-8">
          <h1 className="flex items-center gap-2 text-xl font-semibold leading-none tracking-tight">
            <CircleCheck className="size-5 text-status-success" />
            {SOURCE_APP_COPY.doneTitle}
          </h1>
          <p className="text-sm text-muted-foreground">{SOURCE_APP_COPY.doneHint}</p>
        </CardHeader>
        <CardContent className="px-8 pb-8">
          <Link to="/settings/integrations/tanstack-source" className={buttonVariants({ size: "lg" })}>
            {SOURCE_APP_COPY.doneAction}
          </Link>
        </CardContent>
      </SetupShell>
    );

  if (!code)
    return (
      <SetupShell>
        <CardHeader className="gap-1.5 px-8 py-8">
          <h1 className="text-xl font-semibold leading-none tracking-tight">{SOURCE_APP_COPY.missingTitle}</h1>
          <p className="text-sm text-muted-foreground">{SOURCE_APP_COPY.missingHint}</p>
        </CardHeader>
        <CardContent className="px-8 pb-8">
          <Link to="/settings/integrations/tanstack-source" className={buttonVariants({ variant: "outline" })}>
            {SOURCE_APP_COPY.missingAction}
          </Link>
        </CardContent>
      </SetupShell>
    );

  return (
    <SetupShell>
      <CardHeader className="gap-1.5 px-8 pb-6 pt-8">
        <h1 className="text-xl font-semibold leading-none tracking-tight">{SOURCE_APP_COPY.setupTitle}</h1>
        <p className="text-sm text-muted-foreground">{SOURCE_APP_COPY.setupHint(accountName)}</p>
      </CardHeader>
      <CardContent className="px-8 pb-8">
        <Button size="lg" className="max-w-full" disabled={connect.isPending} onClick={() => connect.mutate(code)}>
          <span className="truncate">
            {connect.isPending ? SOURCE_APP_COPY.connecting : SOURCE_APP_COPY.connect(accountName)}
          </span>
        </Button>
      </CardContent>
    </SetupShell>
  );
}

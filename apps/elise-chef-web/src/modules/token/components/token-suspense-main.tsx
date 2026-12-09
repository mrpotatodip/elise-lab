import { CHEF_TOKEN_SCOPE_VALUES, type ChefTokenScopeValue } from "@repo/contracts/chef";
import { useForm } from "@tanstack/react-form";
import { Suspense } from "react";
import { Button } from "#/components/ui/button";
import { Card } from "#/components/ui/card";
import { FieldError } from "#/components/ui/field-error";
import { Input } from "#/components/ui/input";
import { Select } from "#/components/ui/select";
import { Skeleton } from "#/components/ui/skeleton";
import { fieldAria, fieldMessage } from "#/lib/form-field";
import { TokenNewSchema } from "../schemas/token-schemas";
import { useSuspenseTokens } from "../hooks/use-token";
import { useTokenActions } from "../hooks/use-token-actions";

const SCOPE_LABELS: Record<ChefTokenScopeValue, string> = {
  mcp: "Coding agent",
  helper: "Helper on a Mac",
};

export function TokenSuspenseMain() {
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-4 px-6 py-10">
      <h1 className="text-base font-semibold">Chef tokens</h1>
      <p className="text-sm text-muted-foreground">
        The helper on your Mac and a coding agent started by hand each sign in with their own kind. Revoking a token
        cuts its user off at once.
      </p>
      <Suspense fallback={<Skeleton className="h-40" />}>
        <TokenView />
      </Suspense>
    </main>
  );
}

function TokenView() {
  const tokens = useSuspenseTokens();
  const { createToken, revokeToken } = useTokenActions();
  const defaultValues: { name: string; scope: ChefTokenScopeValue } = { name: "", scope: "mcp" };
  const form = useForm({
    defaultValues,
    validators: { onSubmit: TokenNewSchema },
    onSubmit: async ({ value }) => {
      const body = { name: value.name.trim(), scope: value.scope };
      await createToken.mutateAsync(body, { onSuccess: () => form.reset() }).catch(() => {});
    },
  });
  const failed = createToken.error ?? revokeToken.error;

  return (
    <>
      <form
        noValidate
        className="flex flex-wrap items-start gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <form.Field name="name">
          {(field) => (
            <div className="flex min-w-48 flex-1 flex-col gap-1">
              <Input
                {...fieldAria(fieldMessage(field), "token-name")}
                aria-label="Token name"
                placeholder="Name, such as laptop"
                value={field.state.value}
                onChange={(event) => field.handleChange(event.target.value)}
              />
              <FieldError id="token-name" message={fieldMessage(field)} />
            </div>
          )}
        </form.Field>
        <form.Field name="scope">
          {(field) => (
            <Select
              aria-label="What the token is for"
              className="w-48"
              value={field.state.value}
              onChange={(event) =>
                field.handleChange(CHEF_TOKEN_SCOPE_VALUES.find((scope) => scope === event.target.value) ?? "mcp")
              }
            >
              {CHEF_TOKEN_SCOPE_VALUES.map((scope) => (
                <option key={scope} value={scope}>
                  {SCOPE_LABELS[scope]}
                </option>
              ))}
            </Select>
          )}
        </form.Field>
        <Button type="submit" disabled={createToken.isPending}>
          Make token
        </Button>
      </form>
      {createToken.data ? (
        <Card>
          <p className="text-sm">Copy this token now. Chef does not show it again.</p>
          <code className="select-all rounded-lg bg-muted px-3 py-2 text-sm">{createToken.data.token}</code>
          {createToken.variables.scope === "helper" ? (
            <p className="text-sm text-muted-foreground">
              On your Mac, with the token copied: <code>pbpaste | elise chef login --url &lt;Chef's address&gt;</code>,
              then <code>elise chef install</code>.
            </p>
          ) : null}
        </Card>
      ) : null}
      {failed ? (
        <p role="alert" className="text-sm text-destructive">
          {failed.message}
        </p>
      ) : null}
      <ul className="divide-y divide-border rounded-xl border border-border bg-card empty:hidden">
        {tokens.map((token) => (
          <li key={token.id} className="flex items-center justify-between gap-4 px-4 py-2 text-sm">
            <span>
              {token.name}
              <span className="ml-3 text-muted-foreground">
                {SCOPE_LABELS[token.scope]} · made {token.createdAt.slice(0, 10)}
              </span>
            </span>
            {token.revokedAt ? (
              <span className="text-muted-foreground">Revoked</span>
            ) : (
              <Button variant="outline" disabled={revokeToken.isPending} onClick={() => revokeToken.mutate(token.id)}>
                Revoke
              </Button>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

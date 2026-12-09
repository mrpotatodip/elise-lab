import { CHEF_TOKEN_SCOPE_VALUES, type ChefTokenScopeValue } from "@repo/contracts/chef";
import { useForm } from "@tanstack/react-form";
import { KeyRound } from "lucide-react";
import { Suspense } from "react";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "#/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "#/components/ui/empty";
import { FieldError } from "#/components/ui/field-error";
import { Input } from "#/components/ui/input";
import { Label } from "#/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "#/components/ui/select";
import { SkeletonCard } from "#/components/ui/skeleton";
import { fieldAria, fieldMessage } from "#/lib/form-field";
import { ShellPageHeader } from "#/modules/shell";
import { TokenNewSchema } from "../schemas/token-schemas";
import { useSuspenseTokens } from "../hooks/use-token";
import { useTokenActions } from "../hooks/use-token-actions";

const SCOPE_LABELS: Record<ChefTokenScopeValue, string> = {
  mcp: "Coding agent",
  helper: "Helper on a Mac",
};

const SCOPE_ITEMS = CHEF_TOKEN_SCOPE_VALUES.map((scope) => ({ value: scope, label: SCOPE_LABELS[scope] }));

export function TokenSuspenseMain() {
  return (
    <>
      <ShellPageHeader
        title="Tokens"
        description="The helper on your Mac and a coding agent started by hand each sign in with their own kind. Revoking a token cuts its user off at once."
      />
      <Suspense fallback={<SkeletonCard rows={2} rowClassName="h-12" />}>
        <TokenView />
      </Suspense>
    </>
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

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Make a token</CardTitle>
          <CardDescription>Chef shows a new token once. Copy it before you leave the page.</CardDescription>
        </CardHeader>
        <CardContent>
          <form
            noValidate
            className="grid gap-5 sm:grid-cols-[minmax(0,1fr)_14rem_auto] sm:items-start"
            onSubmit={(event) => {
              event.preventDefault();
              void form.handleSubmit();
            }}
          >
            <form.Field name="name">
              {(field) => (
                <div className="grid gap-2">
                  <Label htmlFor="token-name">What should the token be called?</Label>
                  <Input
                    {...fieldAria(fieldMessage(field), "token-name")}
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
                <div className="grid gap-2">
                  <Label htmlFor="token-scope">What is it for?</Label>
                  <Select
                    items={SCOPE_ITEMS}
                    value={field.state.value}
                    onValueChange={(value) =>
                      field.handleChange(CHEF_TOKEN_SCOPE_VALUES.find((scope) => scope === value) ?? "mcp")
                    }
                  >
                    <SelectTrigger id="token-scope" aria-label="What the token is for">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {SCOPE_ITEMS.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </form.Field>
            <Button type="submit" className="sm:mt-7" disabled={createToken.isPending}>
              Make token
            </Button>
          </form>
        </CardContent>
      </Card>
      {createToken.data ? (
        <Card>
          <CardHeader>
            <CardTitle>Copy this token now</CardTitle>
            <CardDescription>Chef does not show it again.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3">
            <code className="select-all rounded-lg border bg-muted/50 px-3 py-2 font-mono text-sm">
              {createToken.data.token}
            </code>
            {createToken.variables.scope === "helper" ? (
              <p className="text-sm text-muted-foreground">
                On your Mac, with the token copied:{" "}
                <code className="font-mono">pbpaste | elise chef login --url &lt;Chef's address&gt;</code>, then{" "}
                <code className="font-mono">elise chef install</code>.
              </p>
            ) : null}
          </CardContent>
        </Card>
      ) : null}
      {tokens.length === 0 ? (
        <Card>
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <KeyRound />
              </EmptyMedia>
              <EmptyTitle>No tokens yet</EmptyTitle>
              <EmptyDescription>Make one above for the helper on your Mac or for a coding agent.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>Your tokens</CardTitle>
          </CardHeader>
          <CardContent className="overflow-hidden p-0">
            <ul className="divide-y divide-border">
              {tokens.map((token) => (
                <li key={token.id} className="flex items-center justify-between gap-4 px-5 py-3.5 text-sm">
                  <span className="grid min-w-0 gap-0.5">
                    <span className="font-medium">{token.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {SCOPE_LABELS[token.scope]} · made {token.createdAt.slice(0, 10)}
                    </span>
                  </span>
                  {token.revokedAt ? (
                    <Badge variant="neutral">Revoked</Badge>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={revokeToken.isPending}
                      onClick={() => revokeToken.mutate(token.id)}
                    >
                      Revoke
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </>
  );
}

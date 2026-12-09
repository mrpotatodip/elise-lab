import { CHEF_TOKEN_NAME_MAX } from "@repo/contracts/chef";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "#/components/ui/button";
import { Card } from "#/components/ui/card";
import { Input } from "#/components/ui/input";
import { createTokenFn, revokeTokenFn } from "../api/token-fns";
import { tokenQueries } from "../hooks/token-queries";

export function TokenSuspenseMain() {
  const queryClient = useQueryClient();
  const tokens = useSuspenseQuery(tokenQueries.list()).data;
  const [name, setName] = useState("");
  const reload = () => queryClient.invalidateQueries(tokenQueries.list());
  const createToken = useMutation({
    mutationFn: (tokenName: string) => createTokenFn({ data: { name: tokenName } }),
    onSuccess: () => setName(""),
    onSettled: reload,
  });
  const revokeToken = useMutation({
    mutationFn: (tokenId: string) => revokeTokenFn({ data: { tokenId } }),
    onSettled: reload,
  });
  const failed = createToken.error ?? revokeToken.error;

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-4 px-6 py-10">
      <h1 className="text-base font-semibold">Chef tokens</h1>
      <p className="text-sm text-muted-foreground">
        The helper on your Mac and a coding agent started by hand sign in with one. Revoking it cuts them off at once.
      </p>
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim()) createToken.mutate(name.trim());
        }}
      >
        <Input
          aria-label="Token name"
          placeholder="Name, such as laptop"
          maxLength={CHEF_TOKEN_NAME_MAX}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <Button type="submit" disabled={!name.trim() || createToken.isPending}>
          Make token
        </Button>
      </form>
      {createToken.data ? (
        <Card>
          <p className="text-sm">Copy this token now. Chef does not show it again.</p>
          <code className="select-all rounded-lg bg-muted px-3 py-2 text-sm">{createToken.data.token}</code>
          <p className="text-sm text-muted-foreground">
            On your Mac, with the token copied: <code>pbpaste | elise chef login --url &lt;Chef's address&gt;</code>,
            then <code>elise chef install</code>.
          </p>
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
              <span className="ml-3 text-muted-foreground">made {token.createdAt.slice(0, 10)}</span>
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
    </main>
  );
}

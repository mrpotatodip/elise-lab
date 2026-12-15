import { useState } from "react";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "#/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "#/components/ui/card";
import { Label } from "#/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "#/components/ui/select";
import { writeProblem } from "#/lib/engine-timeout";
import { planDateLabel } from "#/modules/plan";
import { cancelOwnerTransfer, startOwnerTransfer } from "../api";
import { teamKeys, teamQuery } from "../hooks";
import { TeamConfirmDialog } from "./team-confirm-dialog";

const TEXT = "max-w-copy text-sm leading-relaxed text-muted-foreground";

export function TeamOwnerCard() {
  const { data: team } = useSuspenseQuery(teamQuery());
  const queryClient = useQueryClient();
  const [picked, setPicked] = useState<string | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: teamKeys.all });

  const start = useMutation({
    mutationFn: (partyId: string) => startOwnerTransfer({ data: { partyId } }),
    onSuccess: async () => {
      setPicked(null);
      await refresh();
    },
    onError: (error) => toast.error(writeProblem("We couldn't start the transfer.", error)),
  });
  const cancel = useMutation({
    mutationFn: () => cancelOwnerTransfer(),
    onSuccess: refresh,
    onError: (error) => toast.error(writeProblem("We couldn't cancel the transfer.", error)),
  });

  const { owner, ownerTransfer } = team;
  if (owner?.isCaller !== true) return null;

  const options = team.members
    .filter((member) => member.partyId !== owner.partyId)
    .map((member) => ({ value: member.partyId, label: `${member.name} (${member.email})` }));
  const offered = team.members.find((member) => member.partyId === ownerTransfer?.toPartyId)?.name ?? "the member";

  return (
    <Card id="owner">
      <CardHeader>
        <CardTitle>Account owner</CardTitle>
        <p className={TEXT}>
          You own this account, so only you can change the plan and billing. You can transfer it to another person here.
          They have to accept first, and you stay an admin.
        </p>
      </CardHeader>
      <CardContent className="grid justify-items-start gap-4">
        {ownerTransfer !== undefined && (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm">
              Waiting for {offered} to accept. The offer ends on {planDateLabel(ownerTransfer.expiresAt)}.
            </p>
            <TeamConfirmDialog
              triggerLabel="Cancel transfer"
              triggerAriaLabel={`Cancel the transfer to ${offered}`}
              title="Cancel this transfer?"
              description={`${offered} will no longer be able to accept it. You stay the account owner.`}
              confirmLabel="Cancel transfer"
              pending={cancel.isPending}
              onConfirm={async () => {
                await cancel.mutateAsync();
              }}
            />
          </div>
        )}
        {options.length === 0 ? (
          <p className={TEXT}>Add another person to the account before you can transfer it.</p>
        ) : (
          <div className="flex w-full flex-wrap items-end gap-3">
            <div className="grid w-full max-w-sm gap-1.5">
              <Label htmlFor="new-owner" className="text-xs">
                {ownerTransfer === undefined ? "New owner" : "Offer it to someone else instead"}
              </Label>
              <Select value={picked} items={options} onValueChange={setPicked}>
                <SelectTrigger id="new-owner" className="h-9">
                  <SelectValue placeholder="Pick a person" />
                </SelectTrigger>
                <SelectContent>
                  {options.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={picked === null || start.isPending}
              onClick={() => {
                if (picked !== null) start.mutate(picked);
              }}
            >
              Transfer ownership
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

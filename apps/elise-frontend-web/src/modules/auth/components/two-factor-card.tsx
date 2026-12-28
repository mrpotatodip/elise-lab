import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { toast } from "sonner";
import { Button } from "#/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "#/components/ui/card";
import { disableTwoFactor, regenerateBackupCodes } from "../api";
import { authKeys } from "../hooks";
import type { PasswordAndCodeSchema } from "../schemas";
import { canTurnOff } from "../utils";
import { TwoFactorConfirmForm } from "./two-factor-confirm-form";
import { BackupCodes, TwoFactorSetup } from "./two-factor-setup";

type Panel = "none" | "setup" | "regenerate" | "disable";

function RegenerateForm({ onCodes }: { onCodes: (codes: string[]) => void }) {
  const regenerate = useMutation({
    mutationFn: (input: typeof PasswordAndCodeSchema._output) => regenerateBackupCodes({ data: input }),
    onSuccess: onCodes,
  });
  return (
    <TwoFactorConfirmForm
      idPrefix="regenerate"
      submitLabel="Make new Backup codes"
      isPending={regenerate.isPending}
      failed={regenerate.error}
      onConfirm={(input) => regenerate.mutate(input)}
    >
      <p className="text-sm leading-relaxed text-muted-foreground">
        New Backup codes replace the old ten: the old ones stop working.
      </p>
    </TwoFactorConfirmForm>
  );
}

function DisableForm({ onDone, onRequired }: { onDone: () => void; onRequired: () => void }) {
  const disable = useMutation({
    mutationFn: (input: typeof PasswordAndCodeSchema._output) => disableTwoFactor({ data: input }),
    onSuccess: ({ accountRequires }) => {
      if (accountRequires) {
        toast.error("This account requires Two-factor, so it cannot be turned off.");
        onRequired();
        return;
      }
      toast.success("Two-factor sign-in is off.");
      onDone();
    },
  });
  return (
    <TwoFactorConfirmForm
      idPrefix="disable"
      submitLabel="Turn off Two-factor"
      variant="destructive"
      isPending={disable.isPending}
      failed={disable.error}
      onConfirm={(input) => disable.mutate(input)}
    />
  );
}

export function TwoFactorCard({
  enabled,
  role,
  accountRequires,
}: {
  enabled: boolean;
  role: string;
  accountRequires: boolean;
}) {
  const router = useRouter();
  const [learnedRequired, setLearnedRequired] = useState(false);
  const turnOffAllowed = canTurnOff(role) && !accountRequires && !learnedRequired;
  const queryClient = useQueryClient();
  const [panel, setPanel] = useState<Panel>("none");
  const [codes, setCodes] = useState<string[] | null>(null);

  const refresh = async () => {
    setPanel("none");
    setCodes(null);
    queryClient.removeQueries({ queryKey: authKeys.session() });
    await router.invalidate();
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Two-factor sign-in</CardTitle>
        <p className="max-w-copy text-sm leading-relaxed text-muted-foreground">
          {enabled
            ? "On. Signing in asks for a code from your Authenticator app after your password."
            : "Off. Turn it on so a stolen password is not enough to sign in as you."}
        </p>
      </CardHeader>
      <CardContent className="grid gap-5">
        {codes ? <BackupCodes codes={codes} onDone={() => void refresh()} doneLabel="Done" /> : null}
        {!codes && panel === "setup" ? <TwoFactorSetup onDone={() => void refresh()} /> : null}
        {!codes && panel === "regenerate" ? <RegenerateForm onCodes={setCodes} /> : null}
        {!codes && panel === "disable" ? (
          <DisableForm
            onDone={() => void refresh()}
            onRequired={() => {
              setLearnedRequired(true);
              setPanel("none");
            }}
          />
        ) : null}
        {!codes && panel === "none" ? (
          <div className="flex flex-wrap gap-3">
            {enabled ? (
              <>
                <Button variant="outline" onClick={() => setPanel("regenerate")}>
                  Make new Backup codes
                </Button>
                {turnOffAllowed ? (
                  <Button variant="outline" onClick={() => setPanel("disable")}>
                    Turn off
                  </Button>
                ) : (
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    {canTurnOff(role)
                      ? "This account requires Two-factor sign-in, so it cannot be turned off."
                      : "Your role needs Two-factor sign-in, so it cannot be turned off."}
                  </p>
                )}
              </>
            ) : (
              <Button onClick={() => setPanel("setup")}>Turn on Two-factor</Button>
            )}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

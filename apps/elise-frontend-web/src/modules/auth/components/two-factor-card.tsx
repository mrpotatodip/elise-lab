import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { toast } from "sonner";
import { Button } from "#/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "#/components/ui/card";
import { Input } from "#/components/ui/input";
import { Label } from "#/components/ui/label";
import { disableTwoFactor, regenerateBackupCodes } from "../api";
import { isRefusedWithCode } from "#/lib/engine-failure";
import { WRONG_PASSWORD_CODE } from "../constants";
import { authKeys } from "../hooks";
import { canTurnOff } from "../utils";
import { BackupCodes, TwoFactorSetup } from "./two-factor-setup";

type Panel = "none" | "setup" | "regenerate" | "disable";

function PasswordField({
  id,
  value,
  onChange,
  error,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  error?: string | null;
}) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>Your password</Label>
      <Input
        id={id}
        type="password"
        autoComplete="current-password"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
      />
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-xs text-status-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function CodeField({
  id,
  value,
  onChange,
  error,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  error: string | null;
}) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>Code from your Authenticator app, or a Backup code</Label>
      <Input
        id={id}
        autoComplete="one-time-code"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
      />
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-xs text-status-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

const fieldErrorsOf = (failed: Error | null) => {
  const isPassword = failed !== null && isRefusedWithCode(failed, WRONG_PASSWORD_CODE);
  const message = failed?.message ?? null;
  return { password: isPassword ? message : null, code: isPassword ? null : message };
};

function RegenerateForm({ onCodes }: { onCodes: (codes: string[]) => void }) {
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [failed, setFailed] = useState<Error | null>(null);
  const errors = fieldErrorsOf(failed);
  const regenerate = useMutation({
    mutationFn: () => regenerateBackupCodes({ data: { password, code } }),
    onSuccess: onCodes,
    onError: setFailed,
  });
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        setFailed(null);
        if (password !== "" && code.trim() !== "") regenerate.mutate();
      }}
      className="grid max-w-sm gap-4"
    >
      <p className="text-sm leading-relaxed text-muted-foreground">
        New Backup codes replace the old ten: the old ones stop working.
      </p>
      <PasswordField id="regenerate-password" value={password} onChange={setPassword} error={errors.password} />
      <CodeField id="regenerate-code" value={code} onChange={setCode} error={errors.code} />
      <Button type="submit" disabled={regenerate.isPending || password === "" || code.trim() === ""}>
        {regenerate.isPending ? "Please wait…" : "Make new Backup codes"}
      </Button>
    </form>
  );
}

function DisableForm({ onDone, onRequired }: { onDone: () => void; onRequired: () => void }) {
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [failed, setFailed] = useState<Error | null>(null);
  const errors = fieldErrorsOf(failed);
  const disable = useMutation({
    mutationFn: () => disableTwoFactor({ data: { password, code } }),
    onSuccess: ({ accountRequires }) => {
      if (accountRequires) {
        toast.error("This account requires Two-factor, so it cannot be turned off.");
        onRequired();
        return;
      }
      toast.success("Two-factor sign-in is off.");
      onDone();
    },
    onError: setFailed,
  });
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        setFailed(null);
        if (password !== "" && code.trim() !== "") disable.mutate();
      }}
      className="grid max-w-sm gap-4"
    >
      <PasswordField id="disable-password" value={password} onChange={setPassword} error={errors.password} />
      <CodeField id="disable-code" value={code} onChange={setCode} error={errors.code} />
      <Button type="submit" variant="destructive" disabled={disable.isPending || password === "" || code.trim() === ""}>
        {disable.isPending ? "Please wait…" : "Turn off Two-factor"}
      </Button>
    </form>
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

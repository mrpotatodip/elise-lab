import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouteContext } from "@tanstack/react-router";
import { toast } from "sonner";
import { FREE_ADMIN_POWER, hasAccessPower } from "@repo/contracts/elise";
import { Alert, AlertDescription } from "#/components/ui/alert";
import { Label } from "#/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "#/components/ui/select";
import { retryRead, writeProblem } from "#/lib/engine-timeout";
import { creditKeys } from "#/modules/credit";
import { runnersQuery } from "#/modules/runner";
import { saveFreePick } from "../api";
import { planKeys, planPickReposQuery } from "../hooks";
import type { FreeKeep, FreePickBody, PlanDetails } from "../schemas";
import { planFreeStartView } from "../utils";

type PickFieldProps = {
  id: string;
  label: string;
  placeholder: string;
  options: { value: string; label: string }[];
  value: string | null;
  disabled: boolean;
  onPick: (id: string) => void;
};

function PickField({ id, label, placeholder, options, value, disabled, onPick }: PickFieldProps) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      <Select
        value={value}
        items={options}
        disabled={disabled}
        onValueChange={(next) => {
          if (next !== null) onPick(next);
        }}
      >
        <SelectTrigger id={id} className="h-9">
          <SelectValue placeholder={placeholder} />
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
  );
}

function PickFields({ keep }: { keep: FreeKeep }) {
  const queryClient = useQueryClient();
  const { data: repoList } = useQuery({ ...planPickReposQuery(), retry: retryRead });
  const { data: runners } = useQuery({ ...runnersQuery(), retry: retryRead });
  const save = useMutation({
    mutationFn: (pick: FreePickBody) => saveFreePick({ data: pick }),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: planKeys.all }),
        queryClient.invalidateQueries({ queryKey: creditKeys.all }),
      ]),
    onError: (error) => toast.error(writeProblem("We couldn't save the pick.", error)),
  });

  return (
    <div className="grid w-full gap-3 sm:grid-cols-2">
      {keep.repoId !== undefined && (
        <PickField
          id="free-repo"
          label="Repository to keep using"
          placeholder="Pick a repository"
          options={(repoList?.repos ?? []).map((repo) => ({ value: repo.id, label: repo.url.replace("https://", "") }))}
          value={keep.repoId}
          disabled={save.isPending}
          onPick={(repoId) => save.mutate({ repoId })}
        />
      )}
      {keep.runnerId !== undefined && (
        <PickField
          id="free-runner"
          label="Runner to keep using"
          placeholder="Pick a Runner"
          options={(runners ?? [])
            .filter((runner) => runner.state === "connected")
            .map((runner) => ({ value: runner.id, label: runner.name }))}
          value={keep.runnerId}
          disabled={save.isPending}
          onPick={(runnerId) => save.mutate({ runnerId })}
        />
      )}
    </div>
  );
}

export const useIsFreeAdmin = () => {
  const { user } = useRouteContext({ from: "/_app" });
  return hasAccessPower(user?.powers ?? [], FREE_ADMIN_POWER);
};

export function PlanFreeStart({ free }: { free: NonNullable<PlanDetails["free"]> }) {
  const view = planFreeStartView(free, useIsFreeAdmin());
  if (view === null) return null;

  return (
    <Alert variant={view.blocked ? "warning" : "info"}>
      <AlertDescription className="grid gap-3 text-left">
        <span>{view.sentence}</span>
        {view.pick !== null && <PickFields keep={view.pick} />}
      </AlertDescription>
    </Alert>
  );
}

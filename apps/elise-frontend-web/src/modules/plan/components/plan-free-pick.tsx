import { useQuery } from "@tanstack/react-query";
import { Label } from "#/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "#/components/ui/select";
import { retryRead } from "#/lib/engine-timeout";
import { runnersQuery } from "#/modules/runner";
import { planPickReposQuery, usePlanActions } from "../hooks";
import type { FreeKeep } from "../schemas";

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

export function PlanFreePick({ keep }: { keep: FreeKeep }) {
  const { data: repoList } = useQuery({ ...planPickReposQuery(), retry: retryRead });
  const { data: runners } = useQuery({ ...runnersQuery(), retry: retryRead });
  const { keepFree } = usePlanActions();

  return (
    <div className="grid w-full gap-3 sm:grid-cols-2">
      {keep.repoId !== undefined && (
        <PickField
          id="free-repo"
          label="Repository to keep using"
          placeholder="Pick a repository"
          options={(repoList?.repos ?? []).map((repo) => ({ value: repo.id, label: repo.url.replace("https://", "") }))}
          value={keep.repoId}
          disabled={keepFree.isPending}
          onPick={(repoId) => keepFree.mutate({ repoId })}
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
          disabled={keepFree.isPending}
          onPick={(runnerId) => keepFree.mutate({ runnerId })}
        />
      )}
    </div>
  );
}

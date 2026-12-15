import { useState } from "react";
import { useForm, useStore } from "@tanstack/react-form";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "#/components/ui/alert";
import { Button } from "#/components/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "#/components/ui/collapsible";
import { DialogBody, DialogClose, DialogFooter } from "#/components/ui/dialog";
import { FieldError } from "#/components/ui/field-error";
import { Input } from "#/components/ui/input";
import { Label } from "#/components/ui/label";
import { Segmented } from "#/components/ui/segmented";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "#/components/ui/select";
import { Textarea } from "#/components/ui/textarea";
import { retryRead } from "#/lib/engine-timeout";
import { toastWriteProblem } from "#/lib/write-toast";
import { fieldAria, fieldMessage, fieldMessageAria } from "#/lib/form-field";
import { RUNNER_SPEND_LIMIT_MAX_USD } from "@repo/contracts/elise";
import { creditKeys, creditQuery } from "#/modules/credit";
import { freeLimitOf } from "#/lib/engine-failure";
import {
  planFreeStartView,
  PlanFreeNotice,
  PlanFreeStart,
  PlanLimitNotice,
  PlanTrialNotice,
  useIsFreeAdmin,
} from "#/modules/plan";
import { useNow } from "#/lib/use-now";
import {
  RUNNER_QUEUE_TIMEOUT_MINUTES,
  RunnerGitLoginHint,
  runnerCanStart,
  runnerPickable,
  runnerShownState,
  runnersQuery,
} from "#/modules/runner";
import {
  SCAN_DEFAULT_BRANCH,
  SCAN_EFFORT_OPTIONS,
  SCAN_MODEL_OPTIONS,
  SCAN_OTHER_BRANCH,
  SCAN_PRIVATE_BRANCH_FAILED,
  SCAN_PROFILE_OPTIONS,
  type ScanOption,
} from "../constants";
import { createScan } from "../api";
import { reposQuery } from "#/lib/repo-reads";
import { reportEvent } from "#/lib/reload-rules";
import { scansQuery } from "../hooks";
import {
  DEFAULT_SOURCE_PROVIDER_ID,
  isGitSourceProvider,
  sourceProviderOf,
  sourceProviderOfAddress,
} from "#/providers/registry";
import { CreateScanInputSchema, type CreateScanInput, type SourceProviderValue } from "../schemas";
import {
  scanArchivePick,
  scanCustomizeProblems,
  scanKnownRepos,
  scanPlanSummary,
  scanRepoChoices,
  scanRepoLinkPick,
  scanRepoPickSame,
  scanRepoPicks,
  SCAN_SCOPE_PATHS_LIMIT,
  scanScopePathsOf,
  scanSpendLimitOf,
  scanSpendLimitTextAfterProfileChange,
  scanStartProblem,
  type ScanRepoPick,
} from "../utils";
import { ScanNewBranch, useScanBranches } from "./scan-new-branch";
import { ScanNewProvider } from "./scan-new-provider";
import { ScanNewSearch, ScanRepoIcon } from "./scan-new-search";

const INITIAL: CreateScanInput = {
  repo: "",
  model: "claude-sonnet-5-5",
  effort: "high",
  profile: "standard",
};

type OptionSelectProps<T extends string> = {
  id: string;
  label: string;
  options: readonly ScanOption<T>[];
  value: T;
  onPick: (value: T) => void;
  help?: string;
};

const HELP_CLASS = "text-sm leading-relaxed text-muted-foreground";

function OptionSelect<T extends string>({ id, label, options, value, onPick, help }: OptionSelectProps<T>) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id} className="text-xs text-muted-foreground">
        {label}
      </Label>
      <Select
        value={value}
        items={options.map((option) => ({ value: option.value, label: option.label }))}
        onValueChange={(next) => {
          const picked = options.find((option) => option.value === next);
          if (picked) onPick(picked.value);
        }}
      >
        <SelectTrigger id={id} className="h-9" aria-describedby={help ? `${id}-help` : undefined}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              <span className="grid">
                <span>{option.label}</span>
                <span className="text-xs text-muted-foreground">{option.description}</span>
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {help && (
        <p id={`${id}-help`} className={HELP_CLASS}>
          {help}
        </p>
      )}
    </div>
  );
}

const labelOf = (options: readonly { value: string; label: string }[], value: string) =>
  options.find((option) => option.value === value)?.label ?? value;

type ScanNewFormProps = {
  onDone: () => void;
  repo?: string;
  startBranch?: string;
  startRef?: string;
  startOptions?: Partial<Pick<CreateScanInput, "model" | "effort" | "profile">>;
  provider?: SourceProviderValue;
  repoId?: string;
};

// -----
// The plan is the repository and branch the person chose plus the form's
// own values, so the validator runs on the plan, not on the raw fields.
// A branch problem goes under the branch field; any other is a repository
// problem, which only a bad link or a changed address can cause.
// -----
const planErrors = (plan: CreateScanInput) => {
  const parsed = CreateScanInputSchema.safeParse(plan);
  if (parsed.success) return undefined;
  const refIssue = parsed.error.issues.find((issue) => issue.path[0] === "ref");
  const repoIssue = parsed.error.issues.find((issue) => issue.path[0] !== "ref");
  return { fields: { ...(repoIssue && { repo: repoIssue.message }), ...(refIssue && { ref: refIssue.message }) } };
};

export function ScanNewForm({
  onDone,
  repo,
  startBranch,
  startRef,
  startOptions,
  provider: startProvider,
  repoId: startRepoId,
}: ScanNewFormProps) {
  const initial: CreateScanInput = { ...INITIAL, ...startOptions, ref: startRef ?? startBranch };
  const form = useForm({
    defaultValues: initial,
    validators: { onSubmit: () => planErrors(plan) },
    onSubmit: () => start.mutate(CreateScanInputSchema.parse(plan)),
    onSubmitInvalid: () => {
      const problem = planErrors(plan)?.fields.repo;
      if (problem) toast.error(problem);
    },
  });
  const values = useStore(form.store, (state) => state.values);
  // -----
  // The provider comes first. "Scan again" opens on the provider its
  // address belongs to, or the one it names: an upload app's name is
  // no address, so its pages name the provider and the app.
  // -----
  const [providerId, setProviderId] = useState<SourceProviderValue>(
    () =>
      startProvider ??
      (repo === undefined ? undefined : sourceProviderOfAddress(repo)?.id) ??
      DEFAULT_SOURCE_PROVIDER_ID,
  );
  const provider = sourceProviderOf(providerId);
  const hasBranches = provider.capabilities.hasBranches;
  const [startProblem, setStartProblem] = useState<string | null>(null);
  const [picked, setPicked] = useState<ScanRepoPick | null | undefined>(undefined);
  const [branchPick, setBranchPick] = useState(startRef ? SCAN_OTHER_BRANCH : (startBranch ?? SCAN_DEFAULT_BRANCH));
  const { data: list } = useQuery({ ...scansQuery(), retry: retryRead });
  const { data: repoList } = useQuery({ ...reposQuery(), retry: retryRead });
  const everyKnown = repoList ? scanRepoChoices(repoList.repos, list?.scans ?? []) : scanKnownRepos(list?.scans ?? []);
  const picks = scanRepoPicks(everyKnown, providerId);
  const fromProp =
    repo === undefined || provider.capabilities.isArchive
      ? null
      : (picks.find((item) => scanRepoPickSame(item.url, repo)) ?? scanRepoLinkPick(repo, providerId));
  // -----
  // The choice is remembered as a repository, not as the row that was clicked:
  // the list changes as scans load, and the card must follow it. A pasted
  // link is in no list, so it keeps its own row, and so does an upload app's
  // pick, which carries its zip.
  // -----
  const selected =
    picked === undefined
      ? fromProp
      : picked === null
        ? null
        : picked.archive
          ? picked
          : (picks.find((item) => scanRepoPickSame(item.url, picked.url)) ?? picked);
  // -----
  // An upload app has no branches: the zip is the version, so
  // nothing asks for a branch and the plan sends no ref.
  // -----
  const branches = useScanBranches(hasBranches ? selected : null);
  const typedBranch =
    hasBranches &&
    selected !== null &&
    (branches.kind === "typed" || branches.isError || branchPick === SCAN_OTHER_BRANCH);
  // -----
  // Every Scan runs on one of the account's connected Runners: the person's own
  // computer, on their own Claude and their own git login. It takes the one seen
  // most recently until the person picks another, and starts nothing without one.
  // The list is polled while the form is open, so a running default is held: two
  // running Runners would otherwise swap places between polls.
  // -----
  const { data: runners } = useQuery({ ...runnersQuery(() => true), retry: retryRead });
  const { data: credit } = useQuery({ ...creditQuery(), retry: retryRead });
  const keptRunnerId = credit?.free?.keep?.runnerId;
  const isFreeAdmin = useIsFreeAdmin();
  const freeStartBlocked = credit?.free !== undefined && planFreeStartView(credit.free, isFreeAdmin)?.blocked === true;
  const connectedRunners = (runners ?? [])
    .filter((item) => runnerPickable(item) && item.id === (keptRunnerId ?? item.id))
    .toSorted((a, b) => (b.lastSeenAt ?? b.pairedAt ?? "").localeCompare(a.lastSeenAt ?? a.pairedAt ?? ""));
  const now = useNow();
  const [heldRunnerId, setHeldRunnerId] = useState<string>();
  const heldRunner = connectedRunners.find(
    (item) => item.id === heldRunnerId && runnerShownState(item, now) === "connected",
  );
  const runner = connectedRunners.find((item) => item.id === values.runnerId) ?? heldRunner ?? connectedRunners[0];
  if (runner !== undefined && runner.id !== heldRunnerId) setHeldRunnerId(runner.id);
  const runnerAway = runner !== undefined && !runnerCanStart(runner, now);
  const showRunner = connectedRunners.length > 1;
  const noRunner = runners !== undefined && runner === undefined;
  const ref = !hasBranches
    ? undefined
    : typedBranch
      ? values.ref
      : branchPick === SCAN_DEFAULT_BRANCH
        ? undefined
        : branchPick;
  const profileCapUsd = credit?.profiles?.find((item) => item.profile === values.profile)?.capUsd;
  const [limitText, setLimitText] = useState<string | null>(null);
  const spendLimit = scanSpendLimitOf(limitText);
  const limitShown = limitText ?? (profileCapUsd === undefined ? "" : String(profileCapUsd));
  const [scopeText, setScopeText] = useState("");
  const scope = scanScopePathsOf(scopeText);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const customizeProblems = scanCustomizeProblems(spendLimit, scope);
  const plan: CreateScanInput = {
    ...values,
    maxBudgetUsd: spendLimit.usd,
    scopePaths: scope.paths,
    provider: providerId,
    runnerId: runner?.id,
    repo: selected?.url ?? "",
    ref,
    archiveId: selected?.archive?.id,
  };
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const choose = (next: ScanRepoPick | null) => {
    setPicked(next);
    setStartProblem(null);
    start.reset();
    setBranchPick(SCAN_DEFAULT_BRANCH);
    form.setFieldValue("ref", undefined);
  };

  const chooseProvider = (next: SourceProviderValue) => {
    setProviderId(next);
    choose(null);
  };

  const start = useMutation({
    mutationFn: (input: CreateScanInput) => createScan({ data: input }),
    onSuccess: async (scan) => {
      onDone();
      toast.success("Audit started. This page will update as it runs.");
      void reportEvent(queryClient, { type: "scan-changed", repoId: selected?.repoId ?? startRepoId });
      await navigate({ to: "/scans/$scanId", params: { scanId: scan.scanId } });
    },
    // -----
    // The reason also stays in the form, so a refusal the person must act
    // on (an older Runner that cannot read zips) is not gone with the toast.
    // -----
    onError: (error) => {
      void queryClient.invalidateQueries({ queryKey: creditKeys.all });
      if (freeLimitOf(error) === null) setStartProblem(scanStartProblem(error.message));
      toastWriteProblem("We couldn't start the audit.", error);
    },
  });
  const atLimit = freeLimitOf(start.error) !== null;

  const summary = scanPlanSummary(plan, runner?.name, selected?.archive?.label);
  const chips = [
    runner?.name ?? "No Runner connected",
    labelOf(SCAN_MODEL_OPTIONS, values.model),
    `${labelOf(SCAN_EFFORT_OPTIONS, values.effort)} effort`,
  ];

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        void form.handleSubmit();
      }}
      className="flex min-h-0 flex-1 flex-col"
    >
      <DialogBody className="grid content-start gap-6">
        <PlanTrialNotice />
        {credit?.free && !atLimit && <PlanFreeNotice free={credit.free} />}
        {credit?.free && <PlanFreeStart free={credit.free} />}
        {selected === null ? (
          <div className="grid gap-4">
            <ScanNewProvider value={providerId} onChange={chooseProvider} />
            {provider.ArchivePicker !== null && (
              <provider.ArchivePicker
                key={provider.id}
                startRepoId={startRepoId}
                onPick={(pick) =>
                  choose({
                    ...scanArchivePick(pick),
                    running: everyKnown.some((item) => item.repoId === pick.repoId && item.running),
                  })
                }
              />
            )}
            {isGitSourceProvider(provider) && (
              <ScanNewSearch
                key={provider.id}
                provider={provider}
                picks={picks}
                onPick={choose}
                hint={provider.Help !== null ? <provider.Help /> : undefined}
              />
            )}
          </div>
        ) : (
          <div className="grid gap-6 animate-in fade-in-0 duration-200">
            <div className="grid gap-3">
              <div className="grid gap-3 rounded-xl border bg-card p-3 shadow-control">
                <div className="flex items-center gap-3">
                  <ScanRepoIcon pick={selected} />
                  <span className="grid min-w-0 flex-1">
                    <span className="truncate text-sm font-medium">{selected.label}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {selected.archive
                        ? `Zip ${selected.archive.label}`
                        : selected.isPrivate
                          ? "Private repository"
                          : isGitSourceProvider(provider)
                            ? provider.address.repoNote
                            : provider.label}
                    </span>
                  </span>
                  <Button type="button" variant="ghost" size="sm" onClick={() => choose(null)}>
                    Change
                  </Button>
                </div>
                <ScanNewBranch branches={branches} branchPick={branchPick} onBranchPick={setBranchPick} />
              </div>
              {branches.isError && (
                <Alert variant="destructive">
                  <AlertDescription>{SCAN_PRIVATE_BRANCH_FAILED}</AlertDescription>
                </Alert>
              )}
              {typedBranch && (
                <form.Field name="ref">
                  {(field) => (
                    <div className="grid gap-1.5">
                      <Label htmlFor="ref">
                        {branches.kind === "typed" ? "Branch, tag or commit (optional)" : "Branch name or commit"}
                      </Label>
                      <Input
                        id="ref"
                        name={field.name}
                        className="font-mono"
                        autoComplete="off"
                        placeholder="Leave empty for the default branch"
                        value={field.state.value ?? ""}
                        onBlur={field.handleBlur}
                        onChange={(event) =>
                          field.handleChange(event.target.value === "" ? undefined : event.target.value)
                        }
                        {...fieldAria(field, "ref", "ref-help")}
                      />
                      {fieldMessage(field) ? (
                        <FieldError id="ref" message={fieldMessage(field)} />
                      ) : (
                        <p id="ref-help" className="text-sm leading-relaxed text-muted-foreground">
                          Capital letters count. A branch, tag or commit of the repository.
                        </p>
                      )}
                    </div>
                  )}
                </form.Field>
              )}
              {noRunner && (
                <Alert>
                  <AlertDescription>
                    An audit runs on your own Runner, and you have none connected. Install the Elise CLI from the{" "}
                    <Link to="/overview" className="font-medium underline underline-offset-2">
                      Getting started
                    </Link>{" "}
                    steps, then run <code className="font-mono">elise login</code> and{" "}
                    <code className="font-mono">elise run</code>.
                  </AlertDescription>
                </Alert>
              )}
              <PlanLimitNotice error={start.error} />
              {startProblem !== null && (
                <Alert variant="destructive">
                  <AlertDescription>{startProblem}</AlertDescription>
                </Alert>
              )}
              {selected.running && (
                <output className="block rounded-md border border-status-warning/25 bg-status-warning-soft px-3 py-2 text-sm text-status-warning">
                  A scan of {selected.label} is already running. Wait for it to finish before you start another.
                </output>
              )}
            </div>

            <div className="grid gap-1.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-sm font-medium">How much should it cover?</span>
                <Segmented
                  label="How much of the codebase should the audit cover?"
                  value={values.profile}
                  options={SCAN_PROFILE_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
                  onChange={(next) => {
                    setLimitText(scanSpendLimitTextAfterProfileChange(limitText, profileCapUsd));
                    form.setFieldValue("profile", next);
                  }}
                  className="w-full sm:w-72"
                />
              </div>
              <p className={HELP_CLASS}>
                {SCAN_PROFILE_OPTIONS.find((option) => option.value === values.profile)?.description}
              </p>
            </div>

            <Collapsible open={customizeOpen} onOpenChange={setCustomizeOpen}>
              <CollapsibleTrigger className="group flex min-h-6 w-full flex-wrap items-center gap-x-2 gap-y-1.5 rounded-md text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <span className="mr-auto inline-flex items-center gap-1 font-medium">
                  Customize
                  <ChevronDown className="size-3.5 text-muted-foreground transition-transform duration-200 group-hover:text-foreground group-data-[panel-open]:rotate-180" />
                </span>
                {chips.map((chip) => (
                  <span
                    key={chip}
                    className="rounded-full border bg-muted/40 px-2.5 py-0.5 text-xs text-muted-foreground group-data-[panel-open]:hidden"
                  >
                    {chip}
                  </span>
                ))}
              </CollapsibleTrigger>
              <CollapsiblePanel>
                <div className="mt-3 grid items-start gap-x-3 gap-y-6 border-t pt-4 sm:grid-cols-2">
                  {showRunner && (
                    <div className="grid gap-1.5">
                      <Label htmlFor="run-where" className="text-xs text-muted-foreground">
                        Run on
                      </Label>
                      <Select
                        value={runner?.id}
                        items={connectedRunners.map((item) => ({ value: item.id, label: item.name }))}
                        onValueChange={(next) =>
                          form.setFieldValue("runnerId", connectedRunners.find((item) => item.id === next)?.id)
                        }
                      >
                        <SelectTrigger id="run-where" className="h-9">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {connectedRunners.map((item) => (
                            <SelectItem key={item.id} value={item.id}>
                              <span className="grid">
                                <span>{item.name}</span>
                                <span className="text-xs text-muted-foreground">
                                  Your own computer. Uses its Claude login and its git login.
                                </span>
                              </span>
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                  <div className={showRunner ? undefined : "sm:col-span-2"}>
                    <OptionSelect
                      id="model"
                      label="Model"
                      options={SCAN_MODEL_OPTIONS}
                      value={values.model}
                      onPick={(v) => form.setFieldValue("model", v)}
                    />
                  </div>
                  <OptionSelect
                    id="effort"
                    label="Effort"
                    options={SCAN_EFFORT_OPTIONS}
                    value={values.effort}
                    onPick={(v) => form.setFieldValue("effort", v)}
                    help="Higher takes longer."
                  />
                  <div className="grid gap-1.5">
                    <Label htmlFor="spend-limit" className="text-xs text-muted-foreground">
                      Spend limit (USD)
                    </Label>
                    <Input
                      id="spend-limit"
                      className="h-9"
                      inputMode="decimal"
                      autoComplete="off"
                      value={limitShown}
                      placeholder="Profile default"
                      onChange={(event) => setLimitText(event.target.value)}
                      {...fieldMessageAria(
                        spendLimit.problem ?? undefined,
                        "spend-limit",
                        spendLimit.problem === null ? "spend-limit-help" : undefined,
                      )}
                    />
                    <FieldError
                      id="spend-limit"
                      message={spendLimit.problem ?? undefined}
                      className="text-sm leading-relaxed"
                    />
                    {spendLimit.problem === null && (
                      <p id="spend-limit-help" className={HELP_CLASS}>
                        $1 to ${RUNNER_SPEND_LIMIT_MAX_USD} of your Claude.
                      </p>
                    )}
                  </div>
                  <div className="grid gap-1.5 sm:col-span-2">
                    <Label htmlFor="scope-paths" className="text-xs text-muted-foreground">
                      Folders <span className="font-normal">(optional)</span>
                    </Label>
                    <Textarea
                      id="scope-paths"
                      rows={3}
                      autoComplete="off"
                      spellCheck={false}
                      value={scopeText}
                      placeholder={"apps/api\npackages/db"}
                      onChange={(event) => setScopeText(event.target.value)}
                      {...fieldMessageAria(scope.problem ?? undefined, "scope-paths", "scope-paths-help")}
                    />
                    <FieldError
                      id="scope-paths"
                      message={scope.problem ?? undefined}
                      className="text-sm leading-relaxed"
                    />
                    <p id="scope-paths-help" className={HELP_CLASS}>
                      One per line, up to {SCAN_SCOPE_PATHS_LIMIT}. Leave empty to scan everything. Folders make a
                      partial Scan.
                    </p>
                  </div>
                </div>
              </CollapsiblePanel>
              {!customizeOpen && customizeProblems.length > 0 && (
                <div role="alert" className="pt-3 text-sm leading-relaxed text-status-danger">
                  {customizeProblems.map((problem) => (
                    <p key={problem}>{problem}</p>
                  ))}
                  <p>Open Customize to fix it.</p>
                </div>
              )}
            </Collapsible>
          </div>
        )}
        {isGitSourceProvider(provider) && (selected !== null || provider.Help === null) && (
          <div className="border-t pt-4">
            <p className="text-sm leading-relaxed text-muted-foreground">
              <RunnerGitLoginHint />
            </p>
          </div>
        )}
      </DialogBody>

      <DialogFooter className="grid justify-stretch gap-3">
        <p className="text-sm leading-relaxed text-muted-foreground" aria-live="polite">
          {runner === undefined ? "Connect your own Runner to start an audit." : (summary ?? "Nothing chosen yet.")}
        </p>
        {runner !== undefined &&
          (runnerAway ? (
            <p className="text-sm leading-relaxed text-status-warning">
              {runner.name} is not running. Run <code className="font-mono">elise run</code> on that computer. The scan
              fails if nothing picks it up within {RUNNER_QUEUE_TIMEOUT_MINUTES} minutes. Start audit stays off until it
              runs.
            </p>
          ) : (
            <p className="text-sm leading-relaxed text-muted-foreground">
              Keep <code className="font-mono">elise run</code> open there with Claude Code signed in. Elise charges
              nothing per audit.
            </p>
          ))}
        <div className="flex items-center justify-end gap-3">
          <DialogClose render={<Button type="button" variant="outline" />}>Cancel</DialogClose>
          <Button
            type="submit"
            disabled={
              start.isPending ||
              selected === null ||
              selected.running ||
              noRunner ||
              runnerAway ||
              credit?.free?.scansLeft === 0 ||
              credit?.free?.paused === true ||
              freeStartBlocked ||
              spendLimit.problem !== null ||
              scope.problem !== null
            }
          >
            {start.isPending ? "Starting…" : "Start audit"}
          </Button>
        </div>
      </DialogFooter>
    </form>
  );
}

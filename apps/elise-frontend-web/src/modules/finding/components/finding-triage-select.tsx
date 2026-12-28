import { useId, useRef, useState } from "react";
import { useRouteContext } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button as AgentButton } from "@ui-sdk/react/button";
import { toast } from "sonner";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "#/components/ui/select";
import { FINDING_NEEDS_NOTE_CODE, hasAccessPower } from "@repo/contracts/elise";
import { isForbidden, isRefusedWithCode } from "#/lib/engine-failure";
import { writeProblem } from "#/lib/engine-timeout";
import { reportEvent } from "#/lib/reload-rules";
import { checkAcceptedRisk, setFindingTriage } from "../api";
import { FINDING_TRIAGE_OPTIONS } from "../constants";
import type { Finding, FindingTriage, FindingTriageStatus } from "../schemas";
import { asksWhatWasChecked, isLiveRisk } from "../utils";
import { FindingDismissDialog } from "./finding-dismiss-dialog";
import { FindingDuplicateDialog, type DuplicateCandidate } from "./finding-duplicate-dialog";
import { FindingRiskDialog, type RiskInput } from "./finding-risk-dialog";
import { FindingWeakReasonDialog } from "./finding-weak-reason-dialog";

type FindingTriageSelectProps = {
  finding: Pick<Finding, "repo" | "fingerprint" | "title" | "status"> & {
    triage: (Pick<FindingTriage, "status" | "note" | "acceptedUntil"> & { duplicateOf?: string | null }) | null;
  };
  repoId: string;
  options?: readonly FindingTriageStatus[];
  candidates?: readonly DuplicateCandidate[];
  onSaved?: (fingerprint: string, triage: FindingTriage) => void;
  possibleDuplicate?: PossibleDuplicate;
};

export type PossibleDuplicate = { fingerprint: string; title: string; onDismiss: () => void };

type Decision = {
  status: FindingTriageStatus;
  acceptDays?: number;
  note?: string | null;
  duplicateOf?: string;
  signalId?: string;
};

type RiskWarning = { input: RiskInput; signalId: string };

const SAVED_COPY = {
  open: "Reopened. It counts as open again.",
  fixed: "Marked fixed. It leaves the open count now, and the next scan will confirm it.",
  false_positive: "Dismissed as a false positive. It no longer counts as open.",
  accepted_risk: "Risk accepted. It stays out of the open count until the date you chose.",
  duplicate: "Marked as a duplicate. The finding you picked carries the problem now.",
} as const satisfies Record<FindingTriageStatus, string>;

export function FindingTriageSelect({
  finding,
  repoId,
  options,
  candidates = [],
  onSaved,
  possibleDuplicate,
}: FindingTriageSelectProps) {
  const { user } = useRouteContext({ from: "/_app" });
  const canAcceptRisk = hasAccessPower(user?.powers ?? [], "company:findings:accepted_risk:update");
  const adminsOnly = !canAcceptRisk && isLiveRisk(finding.triage);
  const adminsOnlyId = useId();
  const queryClient = useQueryClient();
  const trigger = useRef<HTMLButtonElement>(null);
  const riskNote = useRef<HTMLTextAreaElement>(null);
  const [accepting, setAccepting] = useState(false);
  const [marking, setMarking] = useState(false);
  const [dismissing, setDismissing] = useState(false);
  const [used, setUsed] = useState(false);
  const [warning, setWarning] = useState<RiskWarning | null>(null);
  const triageOptions = FINDING_TRIAGE_OPTIONS.filter((option) => !options || options.includes(option.value));

  const save = useMutation({
    mutationFn: ({ status, acceptDays, note, duplicateOf, signalId }: Decision) =>
      setFindingTriage({
        data: {
          repo: finding.repo,
          fingerprint: finding.fingerprint,
          status,
          note: note === undefined ? (finding.triage?.note ?? null) : note,
          acceptDays,
          duplicateOf,
          signalId,
        },
      }),
    onSuccess: (saved, decision) => {
      setAccepting(false);
      setWarning(null);
      setMarking(false);
      setDismissing(false);
      onSaved?.(finding.fingerprint, saved);
      toast.success(SAVED_COPY[decision.status]);
      void reportEvent(queryClient, {
        type: "decision-saved",
        repoId,
        repo: finding.repo,
        fingerprints: [finding.fingerprint],
      });
    },
    onError: (error) => {
      if (isRefusedWithCode(error, FINDING_NEEDS_NOTE_CODE)) setDismissing(true);
      toast.error(
        isForbidden(error)
          ? "Only an admin can accept a risk, or change one before it ends."
          : writeProblem("We couldn't save that decision.", error),
      );
    },
  });

  const check = useMutation({
    mutationFn: async (input: RiskInput) => {
      try {
        return (
          await checkAcceptedRisk({ data: { repo: finding.repo, fingerprint: finding.fingerprint, note: input.note } })
        ).signal;
      } catch {
        return null;
      }
    },
    onSuccess: (signal, input) => {
      if (signal) setWarning({ input, signalId: signal.id });
      else save.mutate({ status: "accepted_risk", note: input.note, acceptDays: input.days });
    },
  });

  return (
    <>
      <Select
        value={finding.triage?.status ?? "open"}
        items={triageOptions.map((option) => ({ value: option.value, label: option.label }))}
        disabled={adminsOnly}
        readOnly={save.isPending}
        onValueChange={(next) => {
          const picked = FINDING_TRIAGE_OPTIONS.find((option) => option.value === next);
          if (!picked) return;
          setUsed(true);
          if (picked.value === "duplicate") {
            setMarking(true);
            return;
          }
          if (picked.value === (finding.triage?.status ?? "open")) return;
          if (picked.value === "accepted_risk") setAccepting(true);
          else if (asksWhatWasChecked(finding.status, picked.value)) setDismissing(true);
          else save.mutate({ status: picked.value, note: picked.value === "open" ? null : undefined });
        }}
      >
        <SelectTrigger
          ref={trigger}
          aria-label="Your decision"
          aria-describedby={adminsOnly ? adminsOnlyId : undefined}
          className="h-8 w-40"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {triageOptions.map((option) => (
            <SelectItem
              key={option.value}
              value={option.value}
              disabled={option.value === "accepted_risk" && !canAcceptRisk}
            >
              <span className="grid">
                <span>{option.label}</span>
                {option.value === "accepted_risk" && !canAcceptRisk && (
                  <span className="text-xs text-muted-foreground">Admins only</span>
                )}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {adminsOnly && (
        <p id={adminsOnlyId} className="text-sm text-muted-foreground">
          Only an admin can change this before it ends.
        </p>
      )}
      {possibleDuplicate && (
        <p className="grid w-56 max-w-full text-sm text-muted-foreground">
          <span className="truncate" title={`Possible duplicate of ${possibleDuplicate.title}`}>
            Possible duplicate of <span className="font-medium text-foreground">{possibleDuplicate.title}</span>
          </span>
          <span className="flex gap-3">
            <AgentButton
              className="inline-flex min-h-6 items-center rounded-sm font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={`Review possible duplicate of ${possibleDuplicate.title}`}
              onClick={() => {
                setUsed(true);
                setMarking(true);
              }}
            >
              Review
            </AgentButton>
            <AgentButton
              className="inline-flex min-h-6 items-center rounded-sm underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={`Dismiss possible duplicate of ${possibleDuplicate.title}`}
              onClick={possibleDuplicate.onDismiss}
            >
              Dismiss
            </AgentButton>
          </span>
        </p>
      )}
      {used && (
        <>
          <FindingDuplicateDialog
            finalFocus={trigger}
            open={marking}
            onOpenChange={setMarking}
            suggested={finding.triage?.duplicateOf ?? possibleDuplicate?.fingerprint ?? null}
            findingTitle={finding.title}
            candidates={candidates.filter((candidate) => candidate.fingerprint !== finding.fingerprint)}
            pending={save.isPending}
            onConfirm={(duplicateOf) => save.mutate({ status: "duplicate", duplicateOf })}
          />
          <FindingDismissDialog
            finalFocus={trigger}
            open={dismissing}
            onOpenChange={setDismissing}
            findingTitle={finding.title}
            pending={save.isPending}
            onConfirm={(note) => save.mutate({ status: "false_positive", note })}
          />
          <FindingRiskDialog
            finalFocus={trigger}
            noteRef={riskNote}
            open={accepting}
            onOpenChange={setAccepting}
            findingTitle={finding.title}
            initialNote={finding.triage?.note ?? ""}
            pending={save.isPending || check.isPending}
            onConfirm={(input: RiskInput) => check.mutate(input)}
          />
          <FindingWeakReasonDialog
            finalFocus={accepting ? riskNote : trigger}
            open={warning !== null}
            onOpenChange={(open) => !open && setWarning(null)}
            pending={save.isPending}
            onSaveAnyway={() =>
              warning &&
              save.mutate({
                status: "accepted_risk",
                note: warning.input.note,
                acceptDays: warning.input.days,
                signalId: warning.signalId,
              })
            }
          />
        </>
      )}
    </>
  );
}

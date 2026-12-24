import { useState } from "react";
import { useForm } from "@tanstack/react-form";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "#/components/ui/button";
import {
  Dialog,
  DialogAction,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "#/components/ui/dialog";
import { FieldError } from "#/components/ui/field-error";
import { Input } from "#/components/ui/input";
import { Label } from "#/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "#/components/ui/select";
import { retryRead, writeProblem } from "#/lib/engine-timeout";
import { fieldAria, fieldMessage, focusFirstInvalidField } from "#/lib/form-field";
import { reportEvent } from "#/lib/reload-rules";
import {
  createProject,
  deleteProject,
  moveRepoToProject,
  PROJECT_NAME_MAX,
  ProjectNameDetailsSchema,
  REPO_ROLE_MAX,
  RepoRoleDetailsSchema,
  renameProject,
  setRepoRole,
  startCrossCheck,
  type Project,
} from "#/modules/project";
import { runnerPickable, runnersQuery } from "#/modules/runner";
import { REPO_CROSS_CHECK_COPY, REPO_ROLE_COPY } from "../constants";
import { crossCheckLastRunNote } from "../utils/repo-cross-check-last-run";
import { crossCheckRefusal } from "../utils/repo-cross-check-refusal";

const failure = (what: string) => (error: Error) => toast.error(writeProblem(`We couldn't ${what}.`, error));

export function useProjectRefresh() {
  const queryClient = useQueryClient();
  return () => reportEvent(queryClient, { type: "project-changed" });
}

type NameFormProps = {
  id: string;
  initial: string;
  pending: boolean;
  submitLabel: string;
  onSave: (name: string) => void;
};

function NameForm({ id, initial, pending, submitLabel, onSave }: NameFormProps) {
  const form = useForm({
    defaultValues: { name: initial },
    validators: { onSubmit: ProjectNameDetailsSchema },
    onSubmit: ({ value }) => onSave(value.name.trim()),
    onSubmitInvalid: focusFirstInvalidField,
  });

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
      <form.Field name="name">
        {(field) => (
          <DialogBody className="grid gap-2">
            <Label htmlFor={id}>Name</Label>
            <Input
              id={id}
              name={field.name}
              autoComplete="off"
              maxLength={PROJECT_NAME_MAX}
              placeholder="For example: Payments"
              value={field.state.value}
              onBlur={field.handleBlur}
              onChange={(event) => field.handleChange(event.target.value)}
              {...fieldAria(field, id, `${id}-help`)}
            />
            {fieldMessage(field) ? (
              <FieldError id={id} message={fieldMessage(field)} />
            ) : (
              <p id={`${id}-help`} className="text-xs text-muted-foreground">
                The product these repositories belong to. {field.state.value.length} of {PROJECT_NAME_MAX}.
              </p>
            )}
          </DialogBody>
        )}
      </form.Field>
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>Cancel</DialogClose>
        <DialogAction type="submit" pending={pending}>
          {pending ? "Saving…" : submitLabel}
        </DialogAction>
      </DialogFooter>
    </form>
  );
}

export function NewProjectDialog() {
  const [open, setOpen] = useState(false);
  const refresh = useProjectRefresh();
  const create = useMutation({
    mutationFn: (name: string) => createProject({ data: { name } }),
    onSuccess: async () => {
      setOpen(false);
      await refresh();
    },
    onError: failure("create the project"),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" size="sm" />}>
        <Plus className="size-3.5" />
        New project
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New project</DialogTitle>
          <DialogDescription>
            A project keeps repositories together so you can review them together. It scans nothing and grants nothing.
          </DialogDescription>
        </DialogHeader>
        {open && (
          <NameForm
            id="project-name"
            initial=""
            pending={create.isPending}
            submitLabel="Create project"
            onSave={(name) => create.mutate(name)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

export function RenameProjectDialog({ project }: { project: Project }) {
  const [open, setOpen] = useState(false);
  const refresh = useProjectRefresh();
  const rename = useMutation({
    mutationFn: (name: string) => renameProject({ data: { projectId: project.id, name } }),
    onSuccess: async () => {
      setOpen(false);
      await refresh();
    },
    onError: failure("rename the project"),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={<Button variant="ghost" size="icon-sm" aria-label={`Rename the project ${project.name}`} />}
      >
        <Pencil aria-hidden="true" className="size-3.5" />
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Rename project</DialogTitle>
          <DialogDescription>Its repositories stay where they are.</DialogDescription>
        </DialogHeader>
        {open && (
          <NameForm
            id={`project-rename-${project.id}`}
            initial={project.name}
            pending={rename.isPending}
            submitLabel="Save"
            onSave={(name) => rename.mutate(name)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

export function DeleteProjectDialog({ project }: { project: Project }) {
  const [open, setOpen] = useState(false);
  const refresh = useProjectRefresh();
  const drop = useMutation({
    mutationFn: () => deleteProject({ data: { projectId: project.id } }),
    onSuccess: async () => {
      setOpen(false);
      await refresh();
    },
    onError: failure("delete the project"),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Delete the project ${project.name}`}
            className="text-status-danger hover:text-status-danger"
          />
        }
      >
        Delete
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Delete {project.name}?</DialogTitle>
          <DialogDescription>
            Its repositories are not deleted. They move to Ungrouped, with every scan they have had.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Keep it</DialogClose>
          <DialogAction variant="destructive" pending={drop.isPending} onClick={() => drop.mutate()}>
            {drop.isPending ? "Deleting…" : "Delete project"}
          </DialogAction>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const NONE = "none";

type ProjectPickerProps = {
  id: string;
  projects: readonly Project[];
  value: string | null;
  onChange: (projectId: string | null) => void;
  disabled?: boolean;
};

export function ProjectPicker({ id, projects, value, onChange, disabled }: ProjectPickerProps) {
  const items = [
    { value: NONE, label: "No project" },
    ...projects.map((project) => ({ value: project.id, label: project.name })),
  ];
  return (
    <Select
      value={value ?? NONE}
      items={items}
      disabled={disabled}
      onValueChange={(next) => onChange(next === NONE || next === null ? null : next)}
    >
      <SelectTrigger id={id}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

type MoveRepoDialogProps = { repoId: string; repoLabel: string; current: string | null; projects: readonly Project[] };

export function MoveRepoDialog({ repoId, repoLabel, current, projects }: MoveRepoDialogProps) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string | null>(current);
  const refresh = useProjectRefresh();
  const move = useMutation({
    mutationFn: (projectId: string | null) => moveRepoToProject({ data: { repoId, projectId } }),
    onSuccess: async () => {
      setOpen(false);
      await refresh();
    },
    onError: failure("move the repository"),
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) setPicked(current);
        setOpen(next);
      }}
    >
      <DialogTrigger render={<Button variant="ghost" size="sm" aria-label={`Move ${repoLabel} to a project`} />}>
        Move to project…
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Move {repoLabel}</DialogTitle>
          <DialogDescription>
            A repository is in one project at most. Pick no project to take it out of its project.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-2">
          <Label htmlFor={`move-${repoId}`}>Project</Label>
          <ProjectPicker id={`move-${repoId}`} projects={projects} value={picked} onChange={setPicked} />
        </DialogBody>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <DialogAction pending={move.isPending} disabled={picked === current} onClick={() => move.mutate(picked)}>
            {move.isPending ? "Moving…" : "Move"}
          </DialogAction>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type RepoRoleDialogProps = { repoId: string; repoLabel: string; current: string | null };

export function RepoRoleDialog({ repoId, repoLabel, current }: RepoRoleDialogProps) {
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const refresh = useProjectRefresh();
  const save = useMutation({
    mutationFn: (role: string | null) => setRepoRole({ data: { repoId, role } }),
    onSuccess: async () => {
      setOpen(false);
      await refresh();
    },
    onError: (error: Error) => setProblem(error.message),
  });
  const form = useForm({
    defaultValues: { role: current ?? "" },
    validators: { onSubmit: RepoRoleDetailsSchema },
    onSubmit: ({ value }) => save.mutate(value.role.trim() === "" ? null : value.role.trim()),
    onSubmitInvalid: focusFirstInvalidField,
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          form.reset({ role: current ?? "" });
          setProblem(null);
        }
        setOpen(next);
      }}
    >
      <DialogTrigger render={<Button variant="ghost" size="sm" aria-label={`Set the role of ${repoLabel}`} />}>
        {current ? REPO_ROLE_COPY.current(current) : REPO_ROLE_COPY.none}
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Role of {repoLabel}</DialogTitle>
          <DialogDescription>{REPO_ROLE_COPY.description}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            void form.handleSubmit();
          }}
          className="flex min-h-0 flex-1 flex-col"
        >
          <form.Field name="role">
            {(field) => (
              <DialogBody className="grid gap-2">
                <Label htmlFor={`role-${repoId}`}>{REPO_ROLE_COPY.label}</Label>
                <Input
                  id={`role-${repoId}`}
                  name={field.name}
                  autoComplete="off"
                  maxLength={REPO_ROLE_MAX}
                  placeholder={REPO_ROLE_COPY.placeholder}
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(event) => {
                    field.handleChange(event.target.value);
                    setProblem(null);
                  }}
                  {...fieldAria(field, `role-${repoId}`)}
                />
                {fieldMessage(field) && <FieldError id={`role-${repoId}`} message={fieldMessage(field)} />}
                {problem !== null && <FieldError id={`role-${repoId}-refused`} message={problem} />}
              </DialogBody>
            )}
          </form.Field>
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>Cancel</DialogClose>
            <form.Subscribe selector={(state) => state.values.role.trim()}>
              {(role) => (
                <DialogAction type="submit" pending={save.isPending} disabled={role === (current ?? "")}>
                  {save.isPending
                    ? REPO_ROLE_COPY.saving
                    : role === "" && current
                      ? REPO_ROLE_COPY.clear
                      : REPO_ROLE_COPY.save}
                </DialogAction>
              )}
            </form.Subscribe>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type CrossCheckDialogProps = { project: Project; repoCount: number };

export function CrossCheckDialog({ project, repoCount }: CrossCheckDialogProps) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const refresh = useProjectRefresh();
  const lastRun = crossCheckLastRunNote(project.crossCheck);
  const { data: runners } = useQuery({ ...runnersQuery(), retry: retryRead, enabled: open });
  const connected = (runners ?? []).filter(runnerPickable);
  const runner = connected.find((item) => item.id === picked) ?? connected[0];
  const start = useMutation({
    mutationFn: (runnerId: string) => startCrossCheck({ data: { projectId: project.id, runner_id: runnerId } }),
    onSuccess: () => {
      setOpen(false);
      toast.success(REPO_CROSS_CHECK_COPY.queued);
      refresh();
    },
    onError: (error: Error) => setProblem(crossCheckRefusal(error)),
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) setProblem(null);
        setOpen(next);
      }}
    >
      <DialogTrigger render={<Button variant="ghost" size="sm" aria-label={`Cross-check ${project.name}`} />}>
        {REPO_CROSS_CHECK_COPY.trigger}
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Cross-check {project.name}</DialogTitle>
          <DialogDescription>{REPO_CROSS_CHECK_COPY.description(repoCount)}</DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-2">
          {lastRun !== null && <p className="text-sm leading-relaxed">{lastRun}</p>}
          {runners !== undefined && runner === undefined ? (
            <p className="text-sm text-muted-foreground">{REPO_CROSS_CHECK_COPY.noComputer}</p>
          ) : (
            runner !== undefined && (
              <>
                <Label htmlFor={`cross-check-${project.id}`}>{REPO_CROSS_CHECK_COPY.computer}</Label>
                <Select
                  value={runner?.id}
                  items={connected.map((item) => ({ value: item.id, label: item.name }))}
                  onValueChange={(next) => setPicked(next)}
                >
                  <SelectTrigger id={`cross-check-${project.id}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {connected.map((item) => (
                      <SelectItem key={item.id} value={item.id}>
                        {item.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </>
            )
          )}
          {problem !== null && <FieldError id={`cross-check-${project.id}-error`} message={problem} />}
        </DialogBody>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <DialogAction
            pending={start.isPending}
            disabled={runner === undefined}
            onClick={() => runner && start.mutate(runner.id)}
          >
            {start.isPending ? REPO_CROSS_CHECK_COPY.starting : REPO_CROSS_CHECK_COPY.start}
          </DialogAction>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

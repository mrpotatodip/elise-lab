import { useRef, useState } from "react";
import { useForm } from "@tanstack/react-form";
import { FINDING_COMMENT_BODY_MAX } from "@repo/contracts/elise";
import { Button } from "#/components/ui/button";
import { FieldError } from "#/components/ui/field-error";
import { Label } from "#/components/ui/label";
import { Textarea } from "#/components/ui/textarea";
import { fieldAria, fieldMessage } from "#/lib/form-field";
import { useFindingCommentDraft } from "../hooks";
import { FindingCommentDraftSchema } from "../schemas";
import { commentCountText, restoredDraft } from "../utils";

type FindingCommentComposerProps = {
  repo: string;
  fingerprint: string;
  onPost: (body: string) => Promise<boolean>;
};

// -----
// Clears at once, because the thread already shows the comment. If the
// post fails, the text comes back so nothing is lost. Text not posted
// yet stays with its finding when the sheet closes.
// -----
export function FindingCommentComposer({ repo, fingerprint, onPost }: FindingCommentComposerProps) {
  const box = useRef<HTMLTextAreaElement>(null);
  const draft = useFindingCommentDraft(repo, fingerprint);
  const [initialBody, setInitialBody] = useState(draft.read);
  const form = useForm({
    defaultValues: { body: initialBody },
    validators: { onSubmit: FindingCommentDraftSchema },
    onSubmit: async ({ value, formApi }) => {
      const body = value.body.trim();
      box.current?.focus();
      draft.write("");
      setInitialBody("");
      formApi.reset({ body: "" });
      if (await onPost(body)) return;
      const restored = restoredDraft(body, draft.read());
      draft.write(restored);
      formApi.setFieldValue("body", restored);
    },
    onSubmitInvalid: () => box.current?.focus(),
  });

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        void form.handleSubmit();
      }}
      className="grid gap-2"
    >
      <form.Field name="body">
        {(field) => (
          <div className="grid gap-2">
            <Label htmlFor="finding-comment-body" className="sr-only">
              Write a comment
            </Label>
            <Textarea
              ref={box}
              id="finding-comment-body"
              name={field.name}
              rows={3}
              value={field.state.value}
              onBlur={field.handleBlur}
              onChange={(event) => {
                draft.write(event.target.value);
                field.handleChange(event.target.value);
              }}
              placeholder="Write a comment"
              {...fieldAria(field, "finding-comment-body", "finding-comment-help")}
            />
            {fieldMessage(field) ? (
              <FieldError id="finding-comment-body" message={fieldMessage(field)} />
            ) : (
              <p id="finding-comment-help" className="text-sm leading-normal text-muted-foreground">
                Everyone in this account can read it. No one is notified.
                {field.state.value !== "" && (
                  <span className="tabular-nums">
                    {" "}
                    {commentCountText(field.state.value.length, FINDING_COMMENT_BODY_MAX)}.
                  </span>
                )}
              </p>
            )}
          </div>
        )}
      </form.Field>
      <div className="flex justify-end">
        <form.Subscribe selector={(state) => state.values.body.trim() === ""}>
          {(empty) => (
            <Button type="submit" size="sm" disabled={empty}>
              Comment
            </Button>
          )}
        </form.Subscribe>
      </div>
    </form>
  );
}

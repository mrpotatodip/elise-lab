import type { ChefDecisionAnswer } from "@repo/contracts/chef";
import { Markdown } from "#/components/ui/markdown";

type AnswerTextProps = { answer: Pick<ChefDecisionAnswer, "kind" | "text"> };

export function AnswerText({ answer }: AnswerTextProps) {
  return answer.kind === "accept" ? (
    <Markdown>{answer.text}</Markdown>
  ) : (
    <p className="whitespace-pre-wrap break-words">{answer.text}</p>
  );
}

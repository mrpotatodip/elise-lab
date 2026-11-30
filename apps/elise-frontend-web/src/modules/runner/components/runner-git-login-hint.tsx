import { RUNNER_GIT_LOGIN_HINT } from "../constants";

export function RunnerGitLoginHint() {
  return RUNNER_GIT_LOGIN_HINT.split("`").map((part, index) =>
    index % 2 === 1 ? (
      <code key={part} className="font-mono">
        {part}
      </code>
    ) : (
      part
    ),
  );
}

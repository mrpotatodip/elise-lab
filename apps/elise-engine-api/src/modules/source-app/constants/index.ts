// -----
// TanStack Source's app routes
// -----
export const SOURCE_API_BASE_URL = "https://source.tanstack.com/api/v1";
export const SOURCE_REQUEST_TIMEOUT_MS = 10_000;
export const SOURCE_APP_NOT_CONFIGURED_MESSAGE = "The TanStack Source app is not set up on this server";
export const SOURCE_APP_INSTALL_TAKEN = "This install already belongs to another Account";
export const SOURCE_REPO_NOT_IN_INSTALL = "repo: this repo is not included in the install";
export const SOURCE_INSTALL_NOT_FOUND = "This install does not belong to this Account";
export const SOURCE_CHECK_NOT_FOUND = "Pull request check not found";
export const SOURCE_CHECK_RUNNER_NOT_YOURS =
  "runnerId: pick one of your own connected Runners. Only a Runner's owner can turn the check on with it";
export const SOURCE_CHECK_TURN_OFF_FORBIDDEN =
  "Only the Runner owner or an Account admin can turn the pull request check off";
export const SOURCE_PULL_START_ACTIONS: readonly string[] = [
  "opened",
  "reopened",
  "ready_for_review",
  "synchronize",
  "edited",
];
export const SOURCE_PULL_END_ACTIONS: readonly string[] = ["closed", "merged"];
export const SOURCE_STATUS_TEXT_MAX = 140;
export const SOURCE_PULL_NOT_FOUND = "Pull request not found. It may be closed, or its repo has no check turned on";
export const SOURCE_PULL_START_FORBIDDEN =
  "Only the signed-in Runner owner of this repo's check can start a Scan of this pull request";
export const SOURCE_PULL_FORK_REFUSED =
  "Elise does not scan pull requests from forks: a fork controls its own branches, so the diff against its base cannot be trusted";
export const SOURCE_APP_SETUP_CODE_INVALID =
  "The setup code is not valid, or it was already used. Install the app again.";

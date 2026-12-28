import { FREE_MEMBERS_MAX } from "@repo/contracts/elise";

// -----
// Messages
// -----
export const TEAM_INVITE_INVALID = "This invite is invalid or has expired";
export const TEAM_INVITE_SIGN_IN_REQUIRED = "Sign in with the invited email to accept this invite";
export const TEAM_INVITE_DETAILS_REQUIRED = "firstName, lastName and password are required to accept this invite";
export const TEAM_ROLE_UNKNOWN = "Unknown role";
export const TEAM_GROUP_UNKNOWN = "Unknown group";
export const TEAM_ALREADY_MEMBER = "This person is already a member of the account";
export const TEAM_TOO_MANY_INVITES = "Too many pending invites. Revoke some first.";
const peopleOf = (count: number) => `${count} ${count === 1 ? "person" : "people"}`;
export const teamPlanFullMessage = (maxMembers: number, larger: { label: string; maxMembers: number } | null) =>
  `This plan holds ${peopleOf(maxMembers)}, counting invites that are still waiting. ${larger ? `${larger.label} holds up to ${peopleOf(larger.maxMembers)}.` : "The account owner can change the plan to invite more."}`;
export const teamTrialFullMessage = (maxMembers: number) =>
  `This account's free trial holds ${peopleOf(maxMembers)}. Ask the account owner to subscribe, then open this invite again.`;
export const TEAM_FREE_INVITE = `Free holds ${peopleOf(FREE_MEMBERS_MAX)}, so you can't invite anyone.`;
export const TEAM_FREE_JOIN = `This account is on Free, which holds ${peopleOf(FREE_MEMBERS_MAX)}. Ask the account owner to upgrade, then open this invite again.`;
export const TEAM_INVITE_RACE = "Another invite for this email was just made. Try again.";
const HOUR_MS = 60 * 60 * 1000;
export const TEAM_INVITE_WINDOW_MS = 24 * HOUR_MS;
export const TEAM_INVITES_PER_ADDRESS = 5;
export const TEAM_INVITES_PER_ACCOUNT = 50;
export const TEAM_INVITE_LIMIT_CODE = "INVITE_LIMIT";
const waitOf = (waitMs: number) => {
  const minutes = Math.max(1, Math.ceil(waitMs / 60_000));
  const [count, unit] = minutes < 60 ? [minutes, "minute"] : [Math.ceil(waitMs / HOUR_MS), "hour"];
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
};
export const teamAddressLimitMessage = (waitMs: number) =>
  `This address got ${TEAM_INVITES_PER_ADDRESS} invites in the last 24 hours. Try again in ${waitOf(waitMs)}.`;
export const teamAccountLimitMessage = (waitMs: number) =>
  `This account sent ${TEAM_INVITES_PER_ACCOUNT} invites in the last 24 hours. Try again in ${waitOf(waitMs)}.`;
export const TEAM_INVITE_NOT_FOUND = "Invite not found";
export const TEAM_EMAIL_TAKEN = "A login with this email already exists";
export const TEAM_MEMBER_NOT_FOUND = "Member not found";
export const TEAM_RESET_SELF = "Ask another admin to reset your Two-factor";
export const TEAM_RESET_ADMIN_FORBIDDEN = "Only an owner can reset another admin's Two-factor";
export const TEAM_RESET_USED_ELSEWHERE =
  "This person's login is also used outside this account, so only Elise support can reset its Two-factor";
export const TEAM_TRANSFER_SELF = "You already own this account";
export const TEAM_TRANSFER_NOT_FOUND = "No ownership transfer is waiting for you";
export const TEAM_TRANSFER_NONE_WAITING = "No ownership transfer is waiting";
export const TEAM_WORKSPACE_ADMIN_ROLE_KEY = "workspace_admin";

export const TEAM_PENDING_EMAIL_CONSTRAINT = "uq_tenant_team_invites_pending_email";

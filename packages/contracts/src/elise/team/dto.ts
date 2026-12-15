import { z } from "zod";
import { INVITE_EMAIL_STATUS_VALUES } from "../enums";
import {
  SIGN_UP_EMAIL_MAX,
  SIGN_UP_PASSWORD_MAX,
  SIGN_UP_PASSWORD_MIN,
  SIGN_UP_PERSON_NAME_MAX,
  TEAM_INVITE_GROUP_LIMIT,
} from "../constants";

export const TeamInviteIdSchema = z.uuid();
export const TeamPartyIdSchema = z.uuid();

export const TeamInviteParamSchema = z.object({
  inviteId: TeamInviteIdSchema,
});

export const TeamMemberParamSchema = z.object({
  partyId: TeamPartyIdSchema,
});

export const TeamInviteTokenParamSchema = z.object({
  token: z.string().min(1).max(128),
});

export const TeamRoleKeySchema = z.string().trim().min(1).max(64);

export const TeamRoleBodySchema = z.object({
  role: TeamRoleKeySchema,
});

export const UpdateTeamMemberBodySchema = TeamRoleBodySchema;

export const TeamRoleSchema = z.object({
  key: z.string(),
  label: z.string(),
  description: z.string().nullable(),
});

export const TeamTwoFactorResetSchema = z.object({
  partyId: TeamPartyIdSchema,
});

export const TeamTwoFactorRequirementSchema = z.object({
  required: z.boolean(),
});

export const UpdateTeamTwoFactorRequirementBodySchema = z.object({
  required: z.boolean(),
});

export const TeamRolesSchema = z.array(TeamRoleSchema);

export const CreateTeamInviteBodySchema = TeamRoleBodySchema.extend({
  email: z.email().max(SIGN_UP_EMAIL_MAX).trim().toLowerCase(),
  groupIds: z.array(z.uuid()).max(TEAM_INVITE_GROUP_LIMIT).optional(),
});

export const AcceptTeamInviteBodySchema = z.object({
  firstName: z.string().trim().min(1).max(SIGN_UP_PERSON_NAME_MAX).optional(),
  lastName: z.string().trim().min(1).max(SIGN_UP_PERSON_NAME_MAX).optional(),
  password: z.string().min(SIGN_UP_PASSWORD_MIN).max(SIGN_UP_PASSWORD_MAX).optional(),
});

export const TeamMemberSchema = z.object({
  partyId: TeamPartyIdSchema,
  name: z.string(),
  email: z.string(),
  role: z.string(),
  roleLabel: z.string(),
  groupIds: z.array(z.uuid()),
  // Optional while an older engine does not send it: whether this member has Two-factor on.
  twoFactorEnabled: z.boolean().optional(),
});

export const TeamInviteSchema = z.object({
  id: TeamInviteIdSchema,
  email: z.string(),
  role: z.string(),
  roleLabel: z.string(),
  groupIds: z.array(z.uuid()),
  expiresAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
  emailStatus: z.enum(INVITE_EMAIL_STATUS_VALUES).optional(),
  emailStatusAt: z.iso.datetime().nullable().optional(),
});

// -----
// The Account owner (ADR 0041): the person who pays. isCaller says
// whether the person asking is the owner. Optional on the reads while
// an older engine does not send it.
// -----
export const AccountOwnerSchema = z.object({
  partyId: TeamPartyIdSchema,
  name: z.string(),
  isCaller: z.boolean(),
});

// -----
// Handing the Account to a member (ADR 0041): the owner starts a
// transfer to a member and the member accepts or declines it. One
// transfer waits per Account and it stops after TEAM_INVITE_TTL_MS.
// -----
export const StartOwnerTransferBodySchema = z.object({ partyId: TeamPartyIdSchema });

export const OwnerTransferSchema = z.object({
  id: z.uuid(),
  toPartyId: TeamPartyIdSchema,
  expiresAt: z.iso.datetime(),
});

export const OwnerTransferEndedSchema = z.object({ id: z.uuid() });

// -----
// The transfer still waiting, as a read shows it. Only the owner and
// the named member get it; forCaller is true for the named member.
// -----
export const WaitingOwnerTransferSchema = OwnerTransferSchema.extend({ forCaller: z.boolean() });

// -----
// GET /team/owner-transfer: open to any member, because a named member
// may hold no Power to read the Team.
// -----
export const OwnerTransferReadSchema = z.object({
  owner: AccountOwnerSchema.optional(),
  ownerTransfer: WaitingOwnerTransferSchema.nullable(),
});

export const TeamListSchema = z.object({
  members: z.array(TeamMemberSchema),
  invites: z.array(TeamInviteSchema),
  owner: AccountOwnerSchema.optional(),
  ownerTransfer: WaitingOwnerTransferSchema.optional(),
});

export const CreatedTeamInviteSchema = z.object({
  token: z.string(),
  invite: TeamInviteSchema,
});

export const TeamDeletedSchema = z.object({ id: z.uuid() });

export const TeamInvitePreviewSchema = z.object({
  accountName: z.string(),
  role: z.string(),
  roleLabel: z.string(),
  hasAccount: z.boolean(),
});

export const AcceptedTeamInviteSchema = z.object({
  tenantId: z.uuid(),
});

export type TeamInviteParam = z.infer<typeof TeamInviteParamSchema>;
export type TeamMemberParam = z.infer<typeof TeamMemberParamSchema>;
export type TeamInviteTokenParam = z.infer<typeof TeamInviteTokenParamSchema>;
export type TeamTwoFactorReset = z.infer<typeof TeamTwoFactorResetSchema>;
export type TeamTwoFactorRequirement = z.infer<typeof TeamTwoFactorRequirementSchema>;
export type UpdateTeamTwoFactorRequirementBody = z.infer<typeof UpdateTeamTwoFactorRequirementBodySchema>;
export type TeamRole = z.infer<typeof TeamRoleSchema>;
export type TeamRoles = z.infer<typeof TeamRolesSchema>;
export type UpdateTeamMemberBody = z.infer<typeof UpdateTeamMemberBodySchema>;
export type TeamRoleBody = z.infer<typeof TeamRoleBodySchema>;
export type CreateTeamInviteBody = z.infer<typeof CreateTeamInviteBodySchema>;
export type AcceptTeamInviteBody = z.infer<typeof AcceptTeamInviteBodySchema>;
export type TeamMember = z.infer<typeof TeamMemberSchema>;
export type TeamInvite = z.infer<typeof TeamInviteSchema>;
export type AccountOwner = z.infer<typeof AccountOwnerSchema>;
export type StartOwnerTransferBody = z.infer<typeof StartOwnerTransferBodySchema>;
export type OwnerTransfer = z.infer<typeof OwnerTransferSchema>;
export type OwnerTransferEnded = z.infer<typeof OwnerTransferEndedSchema>;
export type WaitingOwnerTransfer = z.infer<typeof WaitingOwnerTransferSchema>;
export type OwnerTransferRead = z.infer<typeof OwnerTransferReadSchema>;
export type TeamList = z.infer<typeof TeamListSchema>;
export type CreatedTeamInvite = z.infer<typeof CreatedTeamInviteSchema>;
export type TeamDeleted = z.infer<typeof TeamDeletedSchema>;
export type TeamInvitePreview = z.infer<typeof TeamInvitePreviewSchema>;
export type AcceptedTeamInvite = z.infer<typeof AcceptedTeamInviteSchema>;

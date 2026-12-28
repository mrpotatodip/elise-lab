import { z } from "zod";

const codeField = z.string().trim().min(1, "Type a code").max(64);

export const CodeSchema = z.object({ code: codeField });
export const PasswordSchema = z.object({ password: z.string().min(1, "Type your password").max(256) });
export const PasswordAndCodeSchema = PasswordSchema.extend({ code: codeField });

export const EnableResponseSchema = z.object({ totpURI: z.string(), backupCodes: z.array(z.string()) });
export const BackupCodesResponseSchema = z.object({ backupCodes: z.array(z.string()) });

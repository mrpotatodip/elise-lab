import { sha256Hex } from "@repo/db-elise";
import { RUNNER_LOGIN_DEVICE_CODE_BYTES, RUNNER_TOKEN_BYTES } from "@repo/contracts/elise";
import {
  RUNNER_LOGIN_USER_CODE_LENGTH,
  RUNNER_PAIRING_ALPHABET,
  RUNNER_PAIRING_CODE_LENGTH,
  RUNNER_PAIRING_GROUP_LENGTH,
  RUNNER_TOKEN_PREFIX,
} from "#/modules/runners/constants";

const groupedCode = (length: number): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  const chars = Array.from(bytes, (byte) => RUNNER_PAIRING_ALPHABET.charAt(byte % RUNNER_PAIRING_ALPHABET.length)).join(
    "",
  );
  const groups = Array.from({ length: length / RUNNER_PAIRING_GROUP_LENGTH }, (_, i) =>
    chars.slice(i * RUNNER_PAIRING_GROUP_LENGTH, (i + 1) * RUNNER_PAIRING_GROUP_LENGTH),
  );
  return groups.join("-");
};

export const generatePairingCode = (): string => groupedCode(RUNNER_PAIRING_CODE_LENGTH);

export const generateUserCode = (): string => groupedCode(RUNNER_LOGIN_USER_CODE_LENGTH);

export const normalizePairingCode = (input: string): string => input.toUpperCase().replace(/[^A-Z0-9]/g, "");

export const hashPairingCode = (code: string): Promise<string> => sha256Hex(normalizePairingCode(code));

const base64UrlOf = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");

export const generateRunnerToken = (): string =>
  RUNNER_TOKEN_PREFIX + base64UrlOf(crypto.getRandomValues(new Uint8Array(RUNNER_TOKEN_BYTES)));

export const generateDeviceCode = (): string =>
  base64UrlOf(crypto.getRandomValues(new Uint8Array(RUNNER_LOGIN_DEVICE_CODE_BYTES)));

export const hashDeviceCode = (code: string): Promise<string> => sha256Hex(code);

export const hashRunnerToken = (token: string): Promise<string> => sha256Hex(token);

export const bearerTokenOf = (header: string | undefined): string | null => {
  const match = header?.match(/^Bearer\s+(\S+)$/i);
  return match?.[1] ?? null;
};

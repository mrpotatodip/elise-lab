import { withTimeLimit } from "#/lib/with-time-limit";
import {
  ANTHROPIC_API_VERSION,
  ANTHROPIC_KEY_CHECK_TIMEOUT_MS,
  ANTHROPIC_MODELS_URL,
} from "#/modules/anthropic-key/constants";

export const checkAnthropicKey = async (apiKey: string): Promise<boolean> => {
  const response = await withTimeLimit(
    "Anthropic key check (GET /v1/models)",
    ANTHROPIC_KEY_CHECK_TIMEOUT_MS,
    (signal) =>
      fetch(ANTHROPIC_MODELS_URL, {
        headers: { "x-api-key": apiKey, "anthropic-version": ANTHROPIC_API_VERSION },
        signal,
      }),
  );
  if (response.ok) return true;
  if (response.status === 401 || response.status === 403) return false;
  throw new Error(`Anthropic answered ${response.status}`);
};

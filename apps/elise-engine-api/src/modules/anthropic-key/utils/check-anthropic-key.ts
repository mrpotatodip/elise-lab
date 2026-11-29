import { withTimeLimit } from "#/lib/with-time-limit";
import {
  ANTHROPIC_API_VERSION,
  ANTHROPIC_KEY_CHECK_TIMEOUT_MS,
  ANTHROPIC_MODELS_URL,
} from "#/modules/anthropic-key/constants";

// -----
// Asks Anthropic to list one model: free, and it needs a working
// key. true is a key Anthropic accepts, false is one it refuses
// (401 or 403), and anything else (a 5xx, a network failure, no
// answer in time) throws, so an outage is never taken for a bad key.
// -----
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

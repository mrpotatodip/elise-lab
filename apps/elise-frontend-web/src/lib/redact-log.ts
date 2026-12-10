const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const EMAIL = /[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+/g;
const BEARER = /\bBearer\s+\S+/gi;
const LONG_TOKEN = /[A-Za-z0-9_-]{32,}/g;

export const redactForLog = (text: string): string =>
  text.replace(BEARER, "Bearer <token>").replace(EMAIL, "<email>").replace(UUID, "<id>").replace(LONG_TOKEN, "<token>");

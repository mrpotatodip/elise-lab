import { createMiddleware, createStart } from "@tanstack/react-start";
import { setResponseHeaders } from "@tanstack/react-start/server";

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "content-security-policy": "frame-ancestors 'none'",
  "x-frame-options": "DENY",
  "referrer-policy": "strict-origin-when-cross-origin",
};

const securityHeaders = createMiddleware().server(({ next }) => {
  setResponseHeaders(new Headers(SECURITY_HEADERS));
  return next();
});

export const startInstance = createStart(() => ({ requestMiddleware: [securityHeaders] }));

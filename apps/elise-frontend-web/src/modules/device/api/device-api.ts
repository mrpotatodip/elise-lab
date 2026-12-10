import { createServerFn } from "@tanstack/react-start";
import { getRequestHeader } from "@tanstack/react-start/server";
import { runEngine } from "#/lib/run-engine";
import { withSession } from "#/modules/auth/server/session";
import {
  DeviceApproveInputSchema,
  DeviceDenyInputSchema,
  RunnerLoginLookupQuerySchema,
  type DeviceLoginView,
} from "../schemas";
import { approveDeviceLoginEffect, denyDeviceLoginEffect, fetchDeviceLoginEffect } from "../server/runner-login";

// -----
// Reads the login the terminal started, the Accounts the person may add a
// Runner to, and the IP this request came from, to compare with the login's.
// -----
export const fetchDeviceLogin = createServerFn({ method: "GET" })
  .validator(RunnerLoginLookupQuerySchema)
  .handler(async ({ data }): Promise<DeviceLoginView> =>
    runEngine(
      withSession(({ token }) => fetchDeviceLoginEffect(token, data, getRequestHeader("cf-connecting-ip") ?? null)),
    ),
  );

// -----
// The Account is the person's choice among their own, so it is checked
// against /me here; the engine checks the Power again for that Account.
// -----
export const approveDeviceLogin = createServerFn({ method: "POST" })
  .validator(DeviceApproveInputSchema)
  .handler(async ({ data }) => runEngine(withSession(({ token }) => approveDeviceLoginEffect(token, data))));

// -----
// The engine checks the Power for the Account it is sent, so the Account is
// checked against /me here, as for approve.
// -----
export const denyDeviceLogin = createServerFn({ method: "POST" })
  .validator(DeviceDenyInputSchema)
  .handler(async ({ data }) => runEngine(withSession(({ token }) => denyDeviceLoginEffect(token, data))));

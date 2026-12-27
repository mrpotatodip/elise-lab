import { parseArgs } from "node:util";
import { drizzle } from "drizzle-orm/node-postgres";
import { Client } from "pg";
import { readLaunchNumbers } from "./launch-numbers";

async function main() {
  const { values } = parseArgs({ options: { own: { type: "string", multiple: true } } });
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const numbers = await readLaunchNumbers(drizzle(client), values.own ?? []);
    console.log(
      [
        `Signups (people with a verified email): ${numbers.signups}`,
        `Accounts that finished a Scan: ${numbers.finishedAScan}`,
        `Accounts that scanned again in a later week: ${numbers.scannedInALaterWeek}`,
        `Paying Accounts: ${numbers.paying}`,
        `Own Accounts left out: ${numbers.ownAccountsLeftOut}`,
        ...(["last4Weeks", "total"] as const).flatMap((window) => {
          const starts = numbers.starts[window];
          const label = window === "total" ? "total" : "last 4 weeks";
          return [
            `Scans started through the CLI, ${label}: ${starts.cli} (${starts.cliWithoutHint} with no hint)`,
            `  of those, a Coding agent looks to have started: ${starts.agentLike}`,
            `  Accounts with such a Scan: ${starts.agentAccounts.length}, first Scans on ${starts.agentAccounts.join(", ") || "none"}`,
            `Fix checks, ${label}: ${starts.fixChecks}`,
          ];
        }),
      ].join("\n"),
    );
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

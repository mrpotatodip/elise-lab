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

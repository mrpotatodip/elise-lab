import { sql } from "drizzle-orm";
import { openChef } from "./chef-session";

describe("a Chef token", () => {
  it("is what /mcp asks for: none, an unknown one and a revoked one are refused", async () => {
    const chef = await openChef();
    const call = (token?: string) => chef.mcpStatus(token ? { authorization: `Bearer ${token}` } : {});

    expect(await call()).toBe(401);
    const made = await chef.makeToken("laptop");
    expect(await call("chef_not-a-token")).toBe(401);
    expect(await call(made.token)).toBe(200);

    await chef.revokeToken(made.id);

    expect(await call(made.token)).toBe(401);
    await chef.close();
  });

  it("made for a coding agent cannot open a helper's line, so it gets no jobs", async () => {
    const chef = await openChef();
    const agent = await chef.makeToken("laptop", "mcp");
    const mac = await chef.makeToken("mac", "helper");

    expect((await chef.openHelperLine(agent.token)).status).toBe(401);
    expect(await chef.listHelpers()).toEqual([]);

    expect((await chef.openHelperLine(mac.token)).status).toBe(200);
    expect(await chef.mcpStatus({ authorization: `Bearer ${mac.token}` })).toBe(200);
    await chef.close();
  });

  it("cannot be revoked when it does not exist", async () => {
    const chef = await openChef();

    expect((await chef.revokeToken("0198f0a2-0000-4000-8000-00000000000f")).status).toBe(404);
    await chef.close();
  });
});

describe("Chef's tables", () => {
  it("are closed to elise_app, the role EliseLAB's tenant requests run as", async () => {
    const chef = await openChef();

    const open = await chef.db.execute(sql`
      select table_name from information_schema.tables
      where table_schema = 'public' and table_name like 'chef\_%'
        and has_table_privilege('elise_app', quote_ident(table_name), 'select, insert, update, delete')
    `);

    expect(open.rows).toEqual([]);
    await chef.close();
  });
});

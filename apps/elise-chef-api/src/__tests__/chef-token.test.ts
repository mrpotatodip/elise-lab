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
});

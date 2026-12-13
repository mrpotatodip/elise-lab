import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import { accessRefusal } from "#/lib/access";

const TEAM = "owner.cloudflareaccess.com";
const SETTINGS = { teamDomain: TEAM, audience: "chef-aud", allowUnprotected: false };

const access = await generateKeyPair("RS256");
const stranger = await generateKeyPair("RS256");
const keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(access.publicKey)), alg: "RS256" }] });

type Claims = { issuer?: string; audience?: string; expires?: string; signedBy?: CryptoKey };

const signed = ({ issuer = `https://${TEAM}`, audience = "chef-aud", expires = "5m", signedBy }: Claims = {}) =>
  new SignJWT({})
    .setProtectedHeader({ alg: "RS256" })
    .setIssuer(issuer)
    .setAudience(audience)
    .setExpirationTime(expires)
    .sign(signedBy ?? access.privateKey);

const asking = (jwt?: string) =>
  new Request("https://chef.test/", { headers: jwt ? { "cf-access-jwt-assertion": jwt } : {} });

describe("the Cloudflare Access check", () => {
  it.each([
    ["no token", async () => undefined],
    ["a token for another application", () => signed({ audience: "other" })],
    ["a token of another team", () => signed({ issuer: "https://other.cloudflareaccess.com" })],
    ["an expired token", () => signed({ expires: "-1m" })],
    ["a token Access did not sign", () => signed({ signedBy: stranger.privateKey })],
  ])("refuses %s", async (_why, jwt) => {
    const refused = await accessRefusal(asking(await jwt()), SETTINGS, keys);

    expect(refused?.status).toBe(403);
  });

  it("lets the owner's token through", async () => {
    expect(await accessRefusal(asking(await signed()), SETTINGS, keys)).toBeNull();
  });

  it("is off only in dev, where neither value is set, as on the owner's own computer", async () => {
    expect(await accessRefusal(asking(), { teamDomain: "", audience: "", allowUnprotected: true }, keys)).toBeNull();
  });

  it("refuses everything outside dev when neither value is set", async () => {
    const refused = await accessRefusal(asking(), { teamDomain: "", audience: "", allowUnprotected: false }, keys);

    expect(refused?.status).toBe(403);
  });

  it.each([
    { teamDomain: TEAM, audience: "", allowUnprotected: true },
    { teamDomain: "", audience: "chef-aud", allowUnprotected: true },
  ])("refuses everything when only one value is set: %o", async (settings) => {
    expect((await accessRefusal(asking(await signed()), settings, keys))?.status).toBe(403);
  });
});

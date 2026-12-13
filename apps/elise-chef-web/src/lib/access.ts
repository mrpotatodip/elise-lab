import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from "jose";

export type AccessSettings = { teamDomain: string; audience: string; allowUnprotected: boolean };

const remoteKeys = new Map<string, JWTVerifyGetKey>();

const keysOf = (teamDomain: string) => {
  const known = remoteKeys.get(teamDomain) ?? createRemoteJWKSet(new URL(`https://${teamDomain}/cdn-cgi/access/certs`));
  remoteKeys.set(teamDomain, known);
  return known;
};

const refused = () => new Response("Sign in through Cloudflare Access.", { status: 403 });

export async function accessRefusal(
  request: Request,
  { teamDomain, audience, allowUnprotected }: AccessSettings,
  keys?: JWTVerifyGetKey,
): Promise<Response | null> {
  if (!teamDomain && !audience && allowUnprotected) return null;
  const jwt = request.headers.get("cf-access-jwt-assertion");
  if (!teamDomain || !audience || !jwt) return refused();
  return jwtVerify(jwt, keys ?? keysOf(teamDomain), { issuer: `https://${teamDomain}`, audience }).then(
    () => null,
    refused,
  );
}

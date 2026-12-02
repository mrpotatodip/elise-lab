# Codes, tokens and refusals

How the engine makes the secrets it hands out, how it stores them, and how a route answers someone who sends a wrong one. A new public route follows the same rules. Terms: `apps/elise-engine-api/GLOSSARY.md` (Team invite, Open sign-up, Verified Login, Verification email, Runner, Paired Runner, Runner login, CLI access, Live finding). Why these routes run on the owner connection: ADR 0027. The Runner login flow: ADR 0007. CLI access: ADR 0019.

## Made once, returned once, stored as a hash

**The engine makes every token and code itself, from random bytes.** A Team invite token, a Runner token, a CLI access token and a Runner login's device code are 32 random bytes in base64url. A pairing code and a Runner login's user code come from the same random source.

**A token or code is in one answer only.** The create answer of a Team invite holds its token, a new Runner's answer holds its pairing code, enroll answers with the Runner token, and a collected Runner login answers with the Runner token and the CLI access token, each when the approval gave it. No later read returns any of them.

**Only the SHA-256 of a token or code is stored.** A copy of the tables cannot be used to accept an invite, pair, act as a Runner or act as a CLI access. A lookup hashes what the caller sent and matches the hash.

**No answer and no list holds a hash.** The Runners list, the CLI access list, a new Runner's answer and the approval page of a Runner login leave hashes and device codes out.

**An emailed link carries the token itself.** The stored hash cannot be turned back into a link, so the Team invite email is built from the token at create time. The queue message holds a live token until it is sent (ADR 0002).

**A typed code is normalised before it is hashed.** A pairing code or a user code may arrive in lower case, with spaces or without its dashes. The hash is of the upper-case letters and digits only, so every spelling of one code finds the same row.

## Prefixes

**A Runner token starts with `elr_` and a CLI access token with `elc_`.** A leaked one is easy to find in a log or a repo, and one is never mistaken for the other. A Team invite token has no prefix: it lives in a link, not in a config file.

**A pairing code and a user code use an alphabet with no 0, 1, I or O.** A person reads them and types them, so no two characters look alike. The alphabet has 32 characters, so a random byte taken modulo 32 is not biased. A pairing code is 12 characters in groups of four, a user code 8.

## A code works once

**A Team invite lasts 7 days, a pairing code and a Runner login 10 minutes.** A code that expires bounds how long a leaked one is worth anything.

**Using a code is one conditional `UPDATE`.** Accepting an invite matches only a pending one and marks it accepted. Pairing matches only an unexpired, unused code of a Runner not removed, clears the code and sets the token hash. Collecting a Runner login sets the token hash only while none is set. Two requests with one code cannot both win, and the loser gets the same refusal as a wrong code.

## Refusals that read the same

**A refused code gets one answer, whatever the reason.** A wrong, expired, used or revoked Team invite token is `403 This invite is invalid or has expired`. A wrong, expired or used pairing code is `403 This pairing code is invalid or has expired`. A user code that is wrong, expired or no longer pending gets one `403` on the approval page, the approve and the deny. A guesser cannot tell a code that never existed from one that did.

**The Runner's check tells only the device code's holder that a login expired.** A device code that is unknown or already collected answers the same `403` as a wrong user code. An expired one answers `expired` until cleanup deletes it, so the Runner can tell its person to start again. The device code never leaves the Runner that started the login, so a guesser has no device code to ask with.

**An unknown or a revoked token is the same 401.** That holds for the Runner token and for CLI access. A removed Runner learns only that it is out.

**A Runner that names another Runner's Scan gets the same 404 as for a Scan that does not exist.** Live findings and the Trace both answer `No Scan of this Runner has that ID.` A Runner cannot use the routes to learn which Scan IDs exist in other Accounts.

**Sign-up has one refusal for everything that is not a limit or bad input.** A taken email, an unverified Login that cannot be replaced, a failed Turnstile check and a slug that cannot be found all answer `409 SIGN_UP_REFUSED` with one message. A caller cannot use sign-up to learn whether an address has an Account.

**Resending a Verification email always answers `requested: true`.** A send that fails is logged, not returned. The answer never says whether the address has a Login.

**The invite preview never shows the invited address.** Before anyone signs in, it shows the Account's name, the Role and whether the address already has a Verified Login, so the page knows to ask for a sign-in or a new password. A person who holds a link learns nothing about whom it was meant for.

## Limits

**Where a route takes a secret, its limit answers like a wrong code.** Over the Team invite limit the answer is the invalid-invite `403`, and over either enroll limit it is the invalid-pairing-code `403`. A guesser cannot tell a refused code from a refused request, so the limit gives no signal to slow down for.

**A limit on a route with no secret answers with its own message.** Sign-up, sign-in, password reset and a Verification email resend answer `429` with a code of their own, and starting a Runner login answers `403` with its own message. Nothing there is guessed, so a real person gets a plain reason to wait.

**A route that any caller can fill counts per IP first, then in total.** Sign-up, enroll and starting a Runner login each have both limits. The per-IP count comes first, so one noisy address does not use up the total for everyone. The total holds when one caller rotates IPs.

**The enroll total is what bounds guessing.** A pairing code is matched across every Account, so a guess that matches any live code pairs. The number of tries a minute over all addresses is what keeps that chance small.

**Starting a Runner login is limited because it writes for anyone.** Each start makes a row and a pair of codes before anyone signs in, and the suggested fields are capped, so nobody can fill the table.

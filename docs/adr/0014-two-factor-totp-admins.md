# Two-factor is TOTP only, required for admins, enforced in the engine

A stolen password should not be enough to reach an Account's keys, Runners and Plan. We decided the second factor is a TOTP Authenticator with ten Backup codes, required of every Login that holds `tenant_admin` or `workspace_admin` and optional for the rest unless the Account sets a Two-factor requirement. The engine enforces it: a session of an admin with no Two-factor gets `403 TWO_FACTOR_SETUP_REQUIRED` on every route but setup, `/me` and sign-out, so the dashboard screen only reacts and calling the API directly gains nothing. It is asked at every sign-in, a password reset leaves it on, and a lost Authenticator with lost Backup codes is fixed by a 2FA reset from another admin, or by the operator for a sole `tenant_admin` and for a Login that also holds a Role outside the admin's Account. Replacing the Authenticator, making new Backup codes and turning Two-factor off each take a current code. Every code check counts towards one lock: five wrong codes in 15 minutes, at sign-in or signed in, and a wrong password on one of those three changes counts as a wrong code. The engine counts an attempt before it checks the code and keeps this lock itself (`src/modules/two-factor/lock-queries.ts`); the sign-in library's own lockout is off, so one place keeps the count. Runner tokens never pass through it.

## Considered Options

- Emailed codes: rejected, the mailbox is also the password reset path, so one stolen mailbox would beat both factors.
- Passkeys (WebAuthn): stronger, but a bigger build and its own recovery story. A later spec.
- Required for everyone: rejected for now, existing members have no Authenticator and no emailed fallback exists. Admins hold the keys, billing and Runners, so they go first.
- A dashboard-only gate: rejected, it is bypassed by calling the API.
- Trusted devices: left out, and the engine turns off the sign-in library's own option for them.
- Step-up prompts before other sensitive actions: left out to keep the first version small.

## Consequences

- A sole `tenant_admin` who loses both factors needs the operator and a documented `db:exec` procedure; this is accepted.
- An admin cannot help a member who also has their own Account; that member asks the operator. Without this rule an admin of one Account could remove the second factor of an admin of another.
- Every existing admin is held at the setup screen on the first request after deploy, so they are warned before it ships.

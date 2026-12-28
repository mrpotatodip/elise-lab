import { TWO_FACTOR_LOCK_MINUTES } from "@repo/contracts/elise";

// -----
// The code the engine's sign-in answers with for a Login that is not verified.
// -----
export const EMAIL_NOT_VERIFIED_CODE = "EMAIL_NOT_VERIFIED";

export const TWO_FACTOR_REQUIRED_CODE = "TWO_FACTOR_REQUIRED";
export const WRONG_PASSWORD_CODE = "INVALID_PASSWORD";

// -----
// A short-lived cookie set when the engine rejects the session cookie. The
// sign-in page reads it once, shows the notice and deletes it.
// -----
export const SIGNED_OUT_COOKIE = "elise_signed_out";
export const SIGNED_OUT_NOTICE = "You were signed out. This login may be open in another browser.";

export const AUTH_COPY = {
  signin: {
    title: "Sign in",
    hint: "Sign in to see your findings and what changed since the last scan.",
    submit: "Sign in",
    swap: "New here? Create an account",
    to: "/signup",
    forgot: "Forgot your password?",
    forgotTo: "/forgot-password",
  },
  forgot: {
    title: "Reset your password",
    hint: "Enter your email and we will send you a link to choose a new one.",
    submit: "Send reset link",
    swap: "Back to sign in",
    to: "/signin",
    sent: "If an account uses that email, a reset link is on its way. It works for one hour. Check the spam folder if it does not arrive.",
  },
  reset: {
    title: "Choose a new password",
    hint: "You will be signed out everywhere and asked to sign in with it.",
    submit: "Save password",
    swap: "Back to sign in",
    to: "/signin",
    done: "Password changed. Sign in with the new one.",
    noToken: "This link is incomplete. Open the link from the email again, or ask for a new one.",
    expired: "This link has expired or was already used. Ask for a new one.",
    askAgain: "Ask for a new link",
  },
  signup: {
    title: "Create an account",
    hint: "Start with your name, an account name, your email and a password.",
    submit: "Create account",
    swap: "I already have an account",
    to: "/signin",
    accountNameHelp: "The name of the new Elise account you are creating, for example your company or team.",
    checkUnavailable: "Sign-up is not available right now. Try again later.",
    consequence: "You will own this new account. We will email you a link to confirm your address first.",
  },
  checkEmail: {
    title: "Check your email",
    hint: "We sent a link to confirm your address. Open it to finish creating your account.",
    swap: "Back to sign in",
    to: "/signin",
    noAddress: "Open the link in the email we sent you.",
    sentTo: "We sent it to",
    delay: "It can take a minute; check the spam folder too.",
  },
  verifyFailed: {
    title: "This link did not work",
    hint: "This link was already used or has expired. Sign in, or enter your email and we will send a new one.",
    swap: "Back to sign in",
    to: "/signin",
  },
  verify: {
    resend: "Send the email again",
    sent: "Sent. It can take a minute; check the spam folder too.",
    wait: "Wait a minute before asking again.",
    failed: "Something went wrong",
    unverified: "Verify your email first. We just sent you a new link.",
  },
  twoFactor: {
    title: "Two-factor sign-in",
    hint: "Type the 6-digit code from your Authenticator app, or one of your Backup codes.",
    label: "Code",
    submit: "Continue",
    swap: "Back to sign in",
    to: "/signin",
    wrong: "That code did not work. Check the code and try again.",
    expired: "This sign-in took too long. Sign in again with your password.",
    other: "We could not check the code. Try again.",
    wrongPassword: "That password is not right. Check it and try again.",
    lockedSignedIn: `Too many wrong attempts. Wait ${TWO_FACTOR_LOCK_MINUTES} minutes, then try again.`,
    locked: (lockLasts: string, until: string) =>
      `Too many wrong codes. Codes are locked for ${lockLasts}; try again after ${until} at the latest.`,
  },
  setup: {
    title: "Set up Two-factor sign-in",
    hint: "Two-factor sign-in is required before you can use Elise. It takes a minute.",
    swap: "Sign out",
  },
} as const;

// -----
// The hero above the form on sign-in and sign-up. Every string is the
// marketing site's own, word for word (apps/elise-marketing-web/src/constants/
// site.ts): the tagline with the end its hero sets in the serif italic, the
// hero subline, the hero's trust link and the alt text of its Overview
// picture. Change them there first, then here.
// -----
export const AUTH_HERO_COPY = {
  headline: "Security findings that stay fixed.",
  headlineEmphasis: "stay fixed.",
  subline:
    "Your coding agent runs the audit. Elise remembers every finding, re-checks each fix and tells you whether a commit can ship.",
  trustLink: "Where your code goes",
  trustHref: "https://eliselab.com/faq#where-your-code-goes",
  pictureAlt:
    "The Overview page of the Elise dashboard, with example data. Seven findings are open and nothing that was fixed has come back. Below are the repositories to look at first and the latest scans.",
} as const;

// -----
// The marketing site's home page, linked from the sign-in page.
// -----
export const MARKETING_HOME_URL = "https://eliselab.com";
export const MARKETING_LINK_LABEL = "What is Elise?";

// -----
// What a field says when it is wrong: what to type, never the rule that failed.
// -----
export const AUTH_ERRORS = {
  emailEmpty: "Enter your email address.",
  email: "Enter a valid email address, like name@company.com.",
  password: "Enter your password.",
  firstName: "Enter your first name.",
  lastName: "Enter your last name.",
  accountName: "Enter a name for your account.",
  turnstile: "Complete the check above, then try again.",
  tooLong: (limit: number) => `Use ${limit} characters or fewer.`,
  newPasswordTooShort: (min: number) => `Use at least ${min} characters.`,
} as const;

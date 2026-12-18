/** English copy for the sign-in/sign-up screen. */

export interface AuthErrorCopy {
  invalidCredentials: string;
  accountBlocked: string;
  accountDeleted: string;
  emailTaken: string;
  registrationClosed: string;
  inviteRequired: string;
  invalidInput: string;
  rateLimited: string;
  unknown: string;
}

export interface AuthCopy {
  meta: { title: string };
  brand: {
    heading: string;
    bullets: string[];
    terminalReplay: string;
  };
  tabLogin: string;
  tabRegister: string;
  nameLabel: string;
  emailLabel: string;
  passwordLabel: string;
  passwordHint: string;
  showPassword: string;
  hidePassword: string;
  loginSubmit: string;
  registerSubmit: string;
  loginAltPrompt: string;
  loginAltLink: string;
  registerAltPrompt: string;
  registerAltLink: string;
  connectAgent: string;
  registrationInviteOnlyNote: string;
  registrationClosedNote: string;
  switchToLogin: string;
  errors: AuthErrorCopy;
}

export const AUTH_COPY: AuthCopy = {
  meta: { title: "Open Artifacts — sign in" },
  brand: {
    heading: "Your agents' artifacts, one link",
    bullets: [
      "Zero-trust sandbox: no access to the host's session or API",
      "Your server, your data — MIT-licensed",
      "MCP, REST, and a CLI out of the box — one command to connect",
    ],
    terminalReplay: "Replay",
  },
  tabLogin: "Sign in",
  tabRegister: "Sign up",
  nameLabel: "Name",
  emailLabel: "Email",
  passwordLabel: "Password",
  passwordHint: "At least 8 characters",
  showPassword: "Show password",
  hidePassword: "Hide password",
  loginSubmit: "Sign in",
  registerSubmit: "Create account",
  loginAltPrompt: "No account yet?",
  loginAltLink: "Sign up",
  registerAltPrompt: "Already have an account?",
  registerAltLink: "Sign in",
  connectAgent: "Connect an agent →",
  registrationInviteOnlyNote: "Registration on this server requires an invite link.",
  registrationClosedNote: "Registration on this server is closed.",
  switchToLogin: "Sign in with this email",
  errors: {
    invalidCredentials: "Incorrect email or password",
    accountBlocked: "This account is blocked. Contact an administrator",
    accountDeleted: "This account has been deleted",
    emailTaken: "This email is already registered",
    registrationClosed: "Registration on this server is closed",
    inviteRequired: "This server requires an invite link to register",
    invalidInput: "Check the fields — password must be at least 8 characters",
    rateLimited: "Too many attempts. Try again in a minute",
    unknown: "Something went wrong. Please try again",
  },
};

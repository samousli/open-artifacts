import type { ShareMode } from "@open-artifacts/shared";

/**
 * Interface strings of the public viewer shell. Everything here is static text: nothing
 * server-, user- or artifact-supplied ever goes through this table.
 */
export interface ViewerStrings {
  htmlLang: string;
  versionsTitle: string;
  versionWord: string;
  pinned: string;
  current: string;
  versionsMore: string;
  switchVersion: string;
  shareModes: Record<ShareMode, string>;
  shareModeHints: Record<ShareMode, string>;
  disabledForTeam: string;
  visibilityPrefix: string;
  visibilityTitle: string;
  whoCanOpen: string;
  newPassword: string;
  setPassword: string;
  copyLink: string;
  moreActions: string;
  downloadSource: string;
  openInWorkspace: string;
  showDetails: string;
  hideDetails: string;
  by: string;
  view: (n: number) => string;
  neverExpires: string;
  expires: string;
  olderVersionNotice: string;
  backToShared: string;
  homeAria: string;
  frameTitle: string;
  passwordRequired: string;
  passwordIntro: string;
  passwordPlaceholder: string;
  unlock: string;
  incorrectPassword: string;
  membersOnly: string;
  restricted: string;
  /** Contains an anchor placeholder: `{login}` wraps the link text. */
  restrictedBody: (loginHref: string) => string;
  unavailable: string;
  /** Strings the inline PANEL_SCRIPT needs at runtime. */
  script: {
    showDetails: string;
    hideDetails: string;
    copied: string;
    linkCopied: string;
    saving: string;
    visibilityUpdated: string;
    visibilityChangedTo: string;
    couldNotChange: string;
    passwordTooShort: string;
    styleChanged: string;
  };
  /** The "Appearance" popover: a viewer's own theme / colour mode / width, kept in their browser. */
  style: {
    title: string;
    asAuthor: string;
    theme: string;
    scheme: string;
    schemeSystem: string;
    schemeLight: string;
    schemeDark: string;
    width: string;
    widths: Record<"narrow" | "normal" | "wide" | "full", string>;
    reset: string;
    note: string;
  };
  notFound: string;
  noLongerAvailable: string;
  noContent: string;
  dateLocale: string;
}

export const VIEWER_STRINGS: ViewerStrings = {
  htmlLang: "en",
  versionsTitle: "Versions",
  versionWord: "Version",
  pinned: "pinned",
  current: "current",
  versionsMore: "Showing the most recent versions only.",
  switchVersion: "Switch version",
  shareModes: { team: "Team only", password: "Password protected", public: "Public" },
  shareModeHints: {
    team: "Signed-in members of this team",
    password: "Anyone with the link and the password",
    public: "Anyone with the link",
  },
  disabledForTeam: "Disabled for this team",
  visibilityPrefix: "Visibility: ",
  visibilityTitle: "Who can open this link",
  whoCanOpen: "Who can open this link",
  newPassword: "New password",
  setPassword: "Set password",
  copyLink: "Copy link",
  moreActions: "More actions",
  downloadSource: "Download source",
  openInWorkspace: "Open in workspace",
  showDetails: "Show details",
  hideDetails: "Hide details",
  by: "By",
  view: (n) => `${n} view${n === 1 ? "" : "s"}`,
  neverExpires: "Never expires",
  expires: "Expires",
  olderVersionNotice: "You're viewing an older version. Visitors of this link see the current one.",
  backToShared: "Back to the shared version",
  homeAria: "Open Artifacts home",
  frameTitle: "Shared artifact content",
  passwordRequired: "Password required",
  passwordIntro: "This shared artifact is protected. Enter the password to view it.",
  passwordPlaceholder: "Password",
  unlock: "Unlock",
  incorrectPassword: "Incorrect password.",
  membersOnly: "Members only",
  restricted: "Restricted",
  restrictedBody: (href) =>
    `This link is only available to members of that team. Ask whoever shared it to invite you, <a href="${href}">log in as someone else</a>, or go to your workspace.`,
  unavailable: "Unavailable",
  script: {
    showDetails: "Show details",
    hideDetails: "Hide details",
    copied: "Copied!",
    linkCopied: "Link copied",
    saving: "Saving…",
    visibilityUpdated: "Visibility updated",
    visibilityChangedTo: "Visibility changed to ",
    couldNotChange: "Could not change visibility.",
    passwordTooShort: "Password must be at least 4 characters.",
    styleChanged: "Appearance changed",
  },
  style: {
    title: "Appearance",
    asAuthor: "As the author set",
    theme: "Theme",
    scheme: "Colour mode",
    schemeSystem: "System",
    schemeLight: "Light",
    schemeDark: "Dark",
    width: "Width",
    widths: { narrow: "Narrow", normal: "Normal", wide: "Wide", full: "Fluid" },
    reset: "Reset to the author's look",
    note: "Saved in this browser only.",
  },
  notFound: "This link does not exist.",
  noLongerAvailable: "This link is no longer available.",
  noContent: "No content available.",
  dateLocale: "en-US",
};

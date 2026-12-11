// What the Create screen shows about accounts (#164). Pure rules; the screens only draw them.
import type { AccountState, CreditsResponse } from "@/lib/api/client";
import { freeBanner, freeLeft } from "@/lib/create";
import { needsRecordingFirst } from "@/lib/paywall";

/** Signed in means accounts are on and the server named a user. Unknown (not yet asked) counts as signed out. */
export const isSignedIn = (account: AccountState | null): boolean => !!account?.enabled && !!account.user;

export type GateCard = { title: string; body: string; link: { label: string; href: "/account" } };

/** The card under a refused tap. Only a signed-out user is ever refused, so a signed-in user gets none. */
export const gateCard = (signedIn: boolean): GateCard | null =>
  signedIn
    ? null
    : {
        title: "Keep this, in a voice you choose",
        body: "A free account saves your manifestations and plays them back to back, on any device.",
        link: { label: "Create a free account", href: "/account" },
      };

/**
 * Whether one more creation may start. The free count is for this device without an account;
 * a signed-in user is not held to it. The server still limits by visitor and by total spend.
 */
export const canCreate = (signedIn: boolean, used: number): boolean => signedIn || freeLeft(used) > 0;

export type Access = "checking" | "allowed" | "blocked";

/**
 * Whether Create may start. `checked` is true once an account lookup has finished, answered or failed.
 * Until then, with nothing known, Create waits rather than guess signed out. A failed lookup falls back
 * to the device count, so Create is never stuck waiting.
 */
export const createAccess = (account: AccountState | null, checked: boolean, used: number): Access =>
  !account && !checked ? "checking" : canCreate(isSignedIn(account), used) ? "allowed" : "blocked";

/** The line under the wish about free creations. Empty when signed in; says what lifts the limit when used up. */
export const freeNote = (signedIn: boolean, used: number): string =>
  signedIn ? "" : freeLeft(used) > 0 ? freeBanner(used) : `${freeBanner(used)} Create a free account to keep going.`;

/** The free-creations line for a screen. Nothing while the account is still unknown: signed out is not assumed. */
export const freeNoteFor = (access: Access, signedIn: boolean, used: number): string => (access === "checking" ? "" : freeNote(signedIn, used));

/** "Reset demo" is a test aid: development builds only, and only once something was used. */
export const showResetDemo = (isDev: boolean, used: number): boolean => isDev && used > 0;

/** What the Create screen should show under the wish box about the listener's name. */
export type NameHint = {
  /** Static instruction line, always shown. */
  hint: string;
  /** "Your name: <firstName>" when a first name is set; null otherwise. */
  nameLabel: string | null;
  /** True when no first name is set and the screen should link to Profile. */
  profileLink: boolean;
};

/**
 * Returns the name-hint content to render below the wish box.
 * Pure; no network, no storage. The Create screen calls this with the
 * value from profileNameStore so it stays in sync.
 */
export function nameHintInfo(firstName: string): NameHint {
  const hint =
    "Write it as ‘I am…’. We add your name and turn it into ‘you are…’. No need to type your name.";
  const trimmed = firstName.trim();
  if (trimmed) {
    return { hint, nameLabel: `Your name: ${trimmed}`, profileLink: false };
  }
  return { hint, nameLabel: null, profileLink: true };
}

/**
 * True when Create should be disabled while credits are still loading.
 * Only applies to signed-in users with paywall on: signed-out users go through the gate/sign-in
 * flow and must not be locked out by a credits-null state (their /api/credits returns 401).
 * When `fetchFailed` is true the fetch errored (503, network); fall through to server enforcement
 * rather than leaving the button permanently disabled with no way out.
 */
export const createDisabledWhileCreditsLoading = (
  credits: CreditsResponse | null,
  signedIn: boolean,
  paywallEnabled: boolean,
  fetchFailed?: boolean,
): boolean => paywallEnabled && credits === null && signedIn && !fetchFailed;

/**
 * True when the Deepen gate should show (spinner + upgrade button) instead of DeepenPanel.
 * `deepenIsActive` covers both loading (API call in flight) and pending (save retry needed);
 * when true the gate is bypassed so the panel stays mounted and the paid audio is not lost.
 */
export function shouldGateDeepenPanel(
  credits: CreditsResponse | null,
  signedIn: boolean,
  paywallEnabled: boolean,
  creditsError: boolean,
  deepenIsActive: boolean,
): boolean {
  if (!paywallEnabled) return false;
  if (deepenIsActive) return false;
  return createDisabledWhileCreditsLoading(credits, signedIn, true, creditsError)
    || (signedIn && needsRecordingFirst(credits));
}

/** Visible state for the Create button: label and disabled flag derived from form + session. */
export type CreateButtonProps = { label: string; disabled: boolean };

/**
 * Returns the Create button's label and disabled state.
 * `making` = true while an API call is in flight; the button must disable and
 * show "Creating…" so the user sees feedback instead of a silent screen.
 * `needsUpgrade` = true when the user has zero recordings left; the button
 * switches to "Upgrade to Record" and stays tappable to open the paywall sheet.
 */
export function createButtonProps(want: string, checking: boolean, making: boolean, needsUpgrade?: boolean): CreateButtonProps {
  if (needsUpgrade) return { label: "Upgrade to Record", disabled: false };
  return {
    label: making ? "Creating…" : "Create my manifestation",
    disabled: !want.trim() || checking || making,
  };
}

import { HERE } from "./deviceNames.ts";
import * as m from "./i18n/messages.generated.ts";
import type { SignInWarning } from "./providers.ts";

/**
 * Antigravity on a person's Google AI plan (INF-3776, the captain's
 * approved plan; docs/antigravity-client.md): the provider id its accounts
 * are stored under, which is also the provider an Antigravity-served model
 * is named under, and the words its sign-in shows before anything starts.
 * Shared so the renderer, the core and the journeys never drift on them.
 */

/** The provider id of a Google AI plan run through the installed Antigravity. */
export const ANTIGRAVITY_PROVIDER_ID = "google-antigravity";

/** Google's terms for Antigravity, which the sign-in links to. */
export const ANTIGRAVITY_TERMS_URL = "https://antigravity.google/terms";

/**
 * Google's Antigravity FAQ, which the sign-in links to beside the terms:
 * its answers on third-party software and headless use say what the terms
 * allow in plainer words.
 */
export const ANTIGRAVITY_FAQ_URL = "https://antigravity.google/docs/faq";

/**
 * Google's reply on the program's issue tracker, which the sign-in links to
 * beside the terms: a coordinating agent handing whole tasks to unmodified
 * `agy acp` sessions for one person is allowed. Infinitary's crewmates are
 * that use; its first mate is not, so it never runs on Antigravity.
 */
export const ANTIGRAVITY_TERMS_REPLY_URL =
  "https://github.com/google-antigravity/antigravity-cli/issues/2065";

/**
 * What the sign-in says before the person presses anything (INF-7957's
 * approved plan): what Google's terms allow, what a breach costs, and that
 * Google's FAQ says the same, then the two buttons.
 * Getters, so each read speaks the language the process speaks now.
 * Nothing starts until Sign in with Google.
 */
export const ANTIGRAVITY_SIGN_IN_WORDS = {
  get title() {
    return m.accountsAntigravityWarningTitle();
  },
  sentencesAt(here: string = HERE.this): readonly string[] {
    return [
      m.accountsAntigravityWarningRuns({ here }),
      m.accountsAntigravityWarningSignIn(),
      m.accountsAntigravityWarningAllowed(),
      m.accountsAntigravityWarningCrewOnly(),
      m.accountsAntigravityWarningSuspend(),
      m.accountsAntigravityWarningFaq(),
    ];
  },
  get sentences(): readonly string[] {
    return this.sentencesAt();
  },
  get terms() {
    return m.accountsAntigravityLinkTerms();
  },
  get faq() {
    return m.accountsAntigravityLinkFaq();
  },
  get reply() {
    return m.accountsAntigravityLinkReply();
  },
  get go() {
    return m.accountsAntigravitySignInGo();
  },
  get notNow() {
    return m.accountsAntigravityNotNow();
  },
};

/** The catalog entry's sign-in warning, read afresh on each use. */
export const ANTIGRAVITY_SIGN_IN_WARNING: SignInWarning = {
  get title() {
    return ANTIGRAVITY_SIGN_IN_WORDS.title;
  },
  get sentences() {
    return ANTIGRAVITY_SIGN_IN_WORDS.sentences;
  },
  get links() {
    return [
      { label: ANTIGRAVITY_SIGN_IN_WORDS.terms, url: ANTIGRAVITY_TERMS_URL },
      { label: ANTIGRAVITY_SIGN_IN_WORDS.faq, url: ANTIGRAVITY_FAQ_URL },
      { label: ANTIGRAVITY_SIGN_IN_WORDS.reply, url: ANTIGRAVITY_TERMS_REPLY_URL },
    ];
  },
  get go() {
    return ANTIGRAVITY_SIGN_IN_WORDS.go;
  },
  get notNow() {
    return ANTIGRAVITY_SIGN_IN_WORDS.notNow;
  },
};

/**
 * Google's install page for the Antigravity CLI (`agy`), opened on its CLI
 * tab: the program Infinitary runs, which Google installs apart from its
 * Antigravity desktop app and IDE.
 */
export const ANTIGRAVITY_CLI_INSTALL_URL =
  "https://antigravity.google/docs/getting-started/?tab=cli";

/** The note beside the disabled Antigravity chip while no program is installed. */
export function antigravityChipInstallNote(): string {
  return m.accountsAntigravityInstallFirst();
}

/**
 * The one sentence a computer with no Antigravity program shows; with
 * `appFound`, the one that says Google's Antigravity app or IDE is there
 * but its command-line program, which Infinitary runs, is not.
 */
export function antigravityMissingText(here: string = HERE.this, appFound = false): string {
  return appFound
    ? m.accountsAntigravityMissingApp({ here })
    : m.accountsAntigravityMissing({ here });
}

/** The link beside the disabled chip, to Google's install page for the program. */
export function antigravityInstallLink(): { label: string; url: string } {
  return { label: m.accountsAntigravityInstallLink(), url: ANTIGRAVITY_CLI_INSTALL_URL };
}

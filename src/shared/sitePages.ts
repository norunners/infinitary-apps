import { SOURCE_LANGUAGE } from "./i18n/languages.ts";

/**
 * Pages of the project's website and docs site that the desktop app or the phone opens. The privacy policy is English
 * only: the site serves no translated copy, so a language's own address would not answer.
 */
export const PRIVACY_POLICY_PAGE = "https://getinfinitary.com/privacy/";
/** Where a person gets Infinitary for their computer, which the phone's first screen names. */
export const DOWNLOADS_PAGE = "https://getinfinitary.com/downloads/";
/**
 * Infinitary for iPhone and iPad on the App Store: the phone's General settings open it, the desktop's phone panel
 * draws it as a code for the phone's camera, and `infinitary link --phone` prints it. The address names no country, so
 * Apple sends each visitor to their own country's store.
 */
export const APP_STORE_PAGE = "https://apps.apple.com/app/infinitary/id6838484382";
/**
 * Infinitary for Android phones on Google Play, which the desktop's phone panel draws beside the App Store's code and
 * `infinitary link --phone` prints. It stays null until the listing is live, since a code for an app Google Play does
 * not list opens its "not found" page; the listing's address is `https://play.google.com/store/apps/details?id=` and
 * the Android app's package name.
 */
export const GOOGLE_PLAY_PAGE: string | null = null;

/** Where each phone gets Infinitary, in the order the phone panel and the link command show them. */
export function phoneAppStores(
  googlePlay: string | null = GOOGLE_PLAY_PAGE,
): readonly { store: "app-store" | "google-play"; page: string }[] {
  return [
    { store: "app-store", page: APP_STORE_PAGE },
    ...(googlePlay ? [{ store: "google-play" as const, page: googlePlay }] : []),
  ];
}
/** Where the docs site is published; its own pages and the app's links to them name it. */
export const DOCS_SITE = "https://docs.getinfinitary.com";
/**
 * A docs site page and one of its sections in the person's language. English keeps the bare address and every other
 * language lives under its tag in lowercase; a language the site has not shipped yet redirects to the English page.
 * The section is the English heading's id, which every translated page keeps as `{#id}`.
 */
export function docsPage(page: string, section: string, language: string): string {
  const segment = language === SOURCE_LANGUAGE ? "" : `${language.toLowerCase()}/`;
  return `${DOCS_SITE}/${segment}${page}/#${section}`;
}

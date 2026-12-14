import { loadEveryLanguage } from "../../src/shared/i18n/load";

// A process loads a language's words before it speaks it (docs/i18n.md, "The
// catalog"). A test speaks one by setting it outright, as a process that
// already loaded it does, so every language's words load before any test runs:
// Vitest names this file among its setup files, and a Playwright file that
// words in a language other than English imports it.
await loadEveryLanguage();

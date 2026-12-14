import { runComingSoonProviders } from "../../src/shared/providers";

// The providers turned off for now (Antigravity) keep their code, and its
// tests: every test file starts with them running as though on, and a test
// of the off state turns them off itself (src/shared/providers.ts,
// `runComingSoonProviders`). The browser layer's fresh home, booted outside
// any test file, keeps the product's own answer.
runComingSoonProviders(true);

/**
 * The Tasks panel's three marks as a project's counts draw them: waiting on
 * you, working now and idle - the project pill's, and a project summary's
 * (the design skill's ProjectFocus and ProjectSummary).
 */
export const waitingMark = (
  <svg width="10" height="10" viewBox="0 0 16 16" aria-hidden="true" data-pf-mark="waiting">
    <circle cx="8" cy="8" r="6" fill="none" stroke="var(--accent)" strokeWidth="1.6" />
    <circle cx="8" cy="8" r="3" fill="var(--accent)" />
  </svg>
);
export const workingMark = (
  <svg width="10" height="10" viewBox="0 0 16 16" aria-hidden="true" data-pf-mark="working">
    <circle cx="8" cy="8" r="6" fill="var(--warn)" />
  </svg>
);
export const idleMark = (
  <svg width="10" height="10" viewBox="0 0 16 16" aria-hidden="true" data-pf-mark="idle">
    <circle cx="8" cy="8" r="6" fill="var(--ok)" />
  </svg>
);

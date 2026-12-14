import type { ReactNode } from "react";

/**
 * One computer's group in Settings -> Integrations' Where your projects live
 * box (docs/integrations.md, "Settings -> Integrations"; design skill
 * `components/devices/SignInOnAMac`): a hairline, the computer's name as a
 * micro label, one line on what its sign-ins do, a row per code host with
 * its Commits as row, and a foot of chips for the hosts it is not signed in
 * to yet. The first mate's computer and every other computer draw through
 * this one component, so no computer is a special case of the layout.
 */
export function ComputerGroup({
  id,
  label,
  line,
  children,
  foot,
}: {
  /** "home" for the first mate's computer, otherwise its device id. */
  id: string;
  label: string;
  line: string;
  children?: ReactNode;
  /** The chips, then the forms and codes they open, under the rows. */
  foot?: ReactNode;
}) {
  return (
    <section className="fm-forges-group" data-forge-group={id} aria-label={label}>
      <div className="fm-forges-group-head">
        <div className="fm-forges-group-label" data-forge-group-label="">
          {label}
        </div>
        <p className="fm-forges-group-line">{line}</p>
      </div>
      {children}
      {foot && (
        <div className="fm-forges-add" data-forge-group-foot={id}>
          {foot}
        </div>
      )}
    </section>
  );
}

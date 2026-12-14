import { type FirstMatesView, OWN_FIRST_MATE } from "@shared/firstMates";
import * as m from "@shared/i18n/messages.generated";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FirstMatesSectionView } from "./FirstMatesSection";

/**
 * Settings -> Devices' list of kept first mates (outside report #886: a kept
 * first mate's row offered no way out, and a refused Switch said nothing):
 * every other computer's first mate offers Leave, shown or not, and a row
 * whose switch was refused says why.
 */

/** This computer's own first mate, shown, then two kept on other computers. */
const VIEW: FirstMatesView = {
  shown: OWN_FIRST_MATE,
  rows: [
    {
      id: OWN_FIRST_MATE,
      name: "Mac mini",
      own: true,
      reach: "shown",
      runsWork: false,
      listedAsWork: false,
    },
    {
      id: "pro",
      name: "MacBook Pro",
      own: false,
      reach: "answers",
      runsWork: false,
      listedAsWork: false,
    },
    {
      id: "studio",
      name: "Studio",
      own: false,
      reach: "checking",
      runsWork: false,
      listedAsWork: false,
    },
  ],
  joinsByAddress: true,
  keeps: true,
};

function render(refused?: { id: string; refused: "busy" | "not-kept" }) {
  return renderToStaticMarkup(
    <FirstMatesSectionView
      view={VIEW}
      mac={null}
      refused={refused ?? null}
      onShow={() => {}}
      onLeave={async () => {}}
    />,
  );
}

describe("Settings -> Devices' kept first mates", () => {
  it("offers Leave on every other computer's first mate, none of them shown, and none on its own", () => {
    const html = render();
    expect(html).toContain(
      `aria-label="${m.settingsControllingLeaveNamed({ name: "MacBook Pro" })}"`,
    );
    expect(html).toContain(`aria-label="${m.settingsControllingLeaveNamed({ name: "Studio" })}"`);
    expect(html).not.toContain(
      `aria-label="${m.settingsControllingLeaveNamed({ name: "Mac mini" })}"`,
    );
  });

  it("says why a switch was refused on that first mate's row alone", () => {
    const html = render({ id: "studio", refused: "busy" });
    expect(html.match(/data-first-mate-refused="busy"/g)).toHaveLength(1);
    const studio = html.slice(html.indexOf('data-first-mate-row="studio"'));
    expect(studio).toContain(m.devicesFirstMatesRefusedBusy());
    expect(render({ id: "pro", refused: "not-kept" })).toContain(
      m.devicesFirstMatesRefusedNotKept(),
    );
  });
});

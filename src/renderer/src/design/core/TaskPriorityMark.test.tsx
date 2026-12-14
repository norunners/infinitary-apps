import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TaskPriorityMark } from "./TaskPriorityMark";

// The captain's approved plan for showing priority (form A, a chevron mark):
// urgent, high and low draw a mark on open and active work; normal, any other
// number and closed work draw nothing.
const drawn = (priority: number, status: string) => {
  const markup = renderToStaticMarkup(<TaskPriorityMark task={{ priority, status }} />);
  if (!markup) return null;
  return {
    level: markup.match(/data-task-priority="([^"]+)"/)?.[1],
    name: markup.match(/aria-label="([^"]+)"/)?.[1],
    chevrons: markup.match(/<path /g)?.length ?? 0,
  };
};

describe("the priority mark", () => {
  it.each(["open", "active"])("draws urgent, high and low on %s work, each named", (status) => {
    expect(drawn(0, status)).toEqual({ level: "urgent", name: "Urgent", chevrons: 2 });
    expect(drawn(1, status)).toEqual({ level: "high", name: "High", chevrons: 1 });
    expect(drawn(3, status)).toEqual({ level: "low", name: "Low", chevrons: 1 });
  });

  it("draws nothing at normal or an unknown number", () => {
    expect(drawn(2, "open")).toBeNull();
    expect(drawn(4, "active")).toBeNull();
    expect(drawn(-1, "open")).toBeNull();
  });

  it.each(["done", "dropped"])("draws nothing on %s work, urgent or not", (status) => {
    expect(drawn(0, status)).toBeNull();
    expect(drawn(3, status)).toBeNull();
  });

  it("points high up and low down", () => {
    // Up: the chevron's middle point sits above both its ends (a smaller y).
    const pointsUp = (priority: number) => {
      const d = renderToStaticMarkup(
        <TaskPriorityMark task={{ priority, status: "open" }} />,
      ).match(/ d="M([^"]+)"/)?.[1];
      const [, y1 = Number.NaN, , y2 = Number.NaN, , y3 = Number.NaN] = (d ?? "")
        .split(" ")
        .map(Number);
      return y2 < y1 && y2 < y3;
    };
    expect(pointsUp(0)).toBe(true);
    expect(pointsUp(1)).toBe(true);
    expect(pointsUp(3)).toBe(false);
  });

  // docs/keyboard.md, "Facts shown on rest": where nothing around the mark is
  // a Tab stop (a past card's strip), the mark is one, so focus shows its word.
  it("is a Tab stop only where it is asked to be one", () => {
    const task = { priority: 0, status: "open" };
    expect(renderToStaticMarkup(<TaskPriorityMark task={task} focusable />)).toContain(
      'tabindex="0"',
    );
    expect(renderToStaticMarkup(<TaskPriorityMark task={task} />)).not.toContain("tabindex");
  });
});

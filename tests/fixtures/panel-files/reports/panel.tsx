import type { PanelKeptFile, PanelProps } from "@infinitary/contracts";
import { Button, Row } from "@infinitary/ui";
import { useEffect, useState } from "react";
import { asKept } from "./kept";

/**
 * The panel-files fixture (tests/e2e/panel-kept-files.spec.ts): each file
 * its server kept, with a Show that opens it in the app's viewer on the
 * captain's press. Show later asks on its own a moment after the press, when
 * the captain may be elsewhere, and says what the app answered.
 */
export default function Panel({ id, store, files }: PanelProps) {
  const [kept, setKept] = useState<PanelKeptFile[]>([]);
  const [later, setLater] = useState("");
  useEffect(() => {
    const read = () => void store.get("kept").then((value) => setKept(asKept(value)));
    read();
    return store.subscribe(read);
  }, [store]);
  return (
    <div data-fixture={id}>
      {kept.map((file) => (
        <div key={file.id} style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <Row title={file.name} tone="idle" />
          </div>
          <Button size="sm" data-fixture-show={file.name} onClick={() => void files.show(file.id)}>
            Show
          </Button>
          <Button
            size="sm"
            variant="ghost"
            data-fixture-show-later={file.name}
            onClick={() =>
              setTimeout(
                () =>
                  void files.show(file.id).then(
                    (shown) => setLater(String(shown)),
                    (error: unknown) => setLater(String(error)),
                  ),
                1_500,
              )
            }
          >
            Show later
          </Button>
        </div>
      ))}
      <Button
        size="sm"
        variant="ghost"
        data-fixture-show-foreign=""
        onClick={() =>
          void files.show("0".repeat(32)).then(
            (shown) => setLater(`never kept: ${shown}`),
            (error: unknown) => setLater(String(error)),
          )
        }
      >
        Show a file it never kept
      </Button>
      <p data-fixture-later={later} style={{ margin: 0 }}>
        {later}
      </p>
    </div>
  );
}

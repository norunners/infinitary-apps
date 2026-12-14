import type { PanelKeptFile, PanelProps } from "@infinitary/contracts";
import { Button } from "@infinitary/ui";
import { useEffect, useState } from "react";
import { asKept } from "../kept";

/** The panel's card: the same kept files, each shown from the card itself. */
export default function Shelf({ store, files }: PanelProps) {
  const [kept, setKept] = useState<PanelKeptFile[]>([]);
  useEffect(() => {
    const read = () => void store.get("kept").then((value) => setKept(asKept(value)));
    read();
    return store.subscribe(read);
  }, [store]);
  return (
    <div data-fixture-shelf="">
      {kept.map((file) => (
        <Button
          key={file.id}
          size="sm"
          data-fixture-shelf-show={file.name}
          onClick={() => void files.show(file.id)}
        >
          Show {file.name}
        </Button>
      ))}
    </div>
  );
}

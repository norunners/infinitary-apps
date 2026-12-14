import { Button, TextArea } from "@infinitary/ui";
import { useState } from "react";

export function NoteField({ send }: { send: (words: string) => void }) {
  const [words, setWords] = useState("");
  const add = () => {
    send(words);
    setWords("");
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
      <TextArea value={words} onChange={(event) => setWords(event.target.value)} onSend={add} />
      <Button onClick={add}>Add note</Button>
    </div>
  );
}

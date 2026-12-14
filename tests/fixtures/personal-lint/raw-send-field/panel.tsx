import { Button } from "@infinitary/ui";
import { useState } from "react";

export default function Panel({ invoke }: { invoke: (action: string, words: string) => void }) {
  const [words, setWords] = useState("");
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        invoke("note", words);
      }}
    >
      <textarea value={words} onChange={(event) => setWords(event.target.value)} />
      <Button type="submit">Add note</Button>
    </form>
  );
}

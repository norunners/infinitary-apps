import type { ImageContent, Message, TextContent } from "@earendil-works/pi-ai";
import { SERVED_WORDS_MARK, servedTextBlocks } from "@shared/servedFrame";

/**
 * The messages a Pi session sends, each user text cut into text blocks at
 * its words marks (`servedTextBlocks`), so a person's typed words reach the
 * model as a text block of their own. Pi keeps a prompt or steer as one text
 * part in its record, so this runs where Pi turns the record into the
 * request (`convertToLlm`), and the record, its reads and its hashes keep
 * the one marked string.
 */
export function typedWordsBlocks(messages: Message[]): Message[] {
  if (!messages.some(marked)) return messages;
  return messages.map((message) => {
    if (!marked(message) || message.role !== "user") return message;
    const content =
      typeof message.content === "string"
        ? servedTextBlocks(message.content).map((text) => ({ type: "text" as const, text }))
        : message.content.flatMap((part): (TextContent | ImageContent)[] =>
            part.type === "text"
              ? servedTextBlocks(part.text).map((text) => ({ ...part, text }))
              : [part],
          );
    return { ...message, content };
  });
}

function marked(message: Message): boolean {
  if (message.role !== "user") return false;
  return typeof message.content === "string"
    ? message.content.includes(SERVED_WORDS_MARK)
    : message.content.some((part) => part.type === "text" && part.text.includes(SERVED_WORDS_MARK));
}

import type { Plugin } from "vite";

const WIDE = /(\\*)([^\u0000-ÿ])/g;

/**
 * Writes every built script in Latin-1, each letter past it as a `\uXXXX`
 * escape (docs/architecture.md, "Loading the main code"). V8 keeps a
 * script's whole source in memory, at one byte a letter while every letter
 * is Latin-1 and at two bytes a letter once one is not: a single arrow in a
 * comment doubles the memory a large script's source takes.
 *
 * The escape means the same letter wherever it lands: in a string, a
 * template's cooked text, a regular expression (an astral letter as its two
 * escaped halves, which a `u` expression reads as one letter again), an
 * identifier and a comment. A letter written after a backslash, an identity
 * escape such as `"\→"`, keeps the meaning by dropping that backslash.
 */
export function asciiSourcePlugin(): Plugin {
  return {
    name: "ascii-source",
    renderChunk(code) {
      if (!/[^\u0000-ÿ]/.test(code)) return null;
      const escaped = code.replace(WIDE, (_, slashes: string, letter: string) => {
        const unit = `\\u${letter.charCodeAt(0).toString(16).padStart(4, "0")}`;
        return slashes.length % 2 === 1 ? slashes.slice(1) + unit : slashes + unit;
      });
      return { code: escaped, map: null };
    },
  };
}

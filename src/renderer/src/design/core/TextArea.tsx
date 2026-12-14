import type React from "react";
import { useState } from "react";
import { sendOnKey } from "./fieldKeys";
import { fieldStyle } from "./Input";

export type TextAreaProps = {
  value?: string;
  onChange?: React.ChangeEventHandler<HTMLTextAreaElement>;
  /** Render in JetBrains Mono - for data-shaped values. */
  mono?: boolean;
  size?: "md" | "lg";
  style?: React.CSSProperties;
  ref?: React.Ref<HTMLTextAreaElement>;
  /**
   * What the field sends, on ⌘Enter or Ctrl+Enter, while Enter adds a line;
   * never on an input method's Enter or a held key's repeats (`fieldKeys.ts`).
   */
  onSend?: () => void;
} & Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, "style">;

/** `Input`'s many-line sibling, in the same look, for words that run to more than a line. */
export function TextArea({
  value,
  onChange,
  mono,
  size = "md",
  style,
  rows = 3,
  onFocus,
  onBlur,
  onSend,
  onKeyDown,
  ...rest
}: TextAreaProps) {
  const [focus, setFocus] = useState(false);
  return (
    <textarea
      value={value}
      onChange={onChange}
      rows={rows}
      onFocus={(event) => {
        setFocus(true);
        onFocus?.(event);
      }}
      onBlur={(event) => {
        setFocus(false);
        onBlur?.(event);
      }}
      onKeyDown={sendOnKey("lines", onSend, onKeyDown)}
      style={fieldStyle(focus, size, mono, {
        resize: "vertical",
        lineHeight: "var(--leading-body)",
        display: "block",
        ...style,
      })}
      {...rest}
    />
  );
}

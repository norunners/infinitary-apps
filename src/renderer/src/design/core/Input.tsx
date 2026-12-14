import type React from "react";
import { useState } from "react";
import { sendOnKey } from "./fieldKeys";

export type InputProps = {
  placeholder?: string;
  value?: string;
  onChange?: React.ChangeEventHandler<HTMLInputElement>;
  /** Render in JetBrains Mono - for data-shaped values (hosts, ids). */
  mono?: boolean;
  size?: "md" | "lg";
  style?: React.CSSProperties;
  /** The input element itself, for a field whose value is read only when it is sent. */
  ref?: React.Ref<HTMLInputElement>;
  /**
   * What the field sends, on Enter, ⌘Enter or Ctrl+Enter, never on an input
   * method's Enter or a held key's repeats (`fieldKeys.ts`). A key the
   * field's own `onKeyDown` prevented sends nothing.
   */
  onSend?: () => void;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, "size" | "style">;

/** The bordered field's look, which `TextArea` shares. */
export function fieldStyle(
  focus: boolean,
  size: "md" | "lg",
  mono: boolean | undefined,
  style: React.CSSProperties | undefined,
): React.CSSProperties {
  return {
    fontFamily: mono ? "var(--font-mono)" : "var(--font-ui)",
    fontSize: size === "lg" ? "var(--text-md)" : "var(--text-base)",
    color: "var(--fg-1)",
    background: "var(--surface-input)",
    border: `1px solid ${focus ? "var(--line-2)" : "var(--line-1)"}`,
    borderRadius: "var(--radius-m)",
    padding: size === "lg" ? "14px 20px" : "9px 14px",
    outline: "none",
    boxShadow: focus ? "var(--focus-ring)" : "none",
    transition:
      "border-color var(--dur-fast) var(--ease-out),box-shadow var(--dur-fast) var(--ease-out)",
    width: "100%",
    boxSizing: "border-box",
    ...style,
  };
}

export function Input({
  placeholder,
  value,
  onChange,
  mono,
  size = "md",
  style,
  onFocus,
  onBlur,
  onSend,
  onKeyDown,
  ...rest
}: InputProps) {
  const [focus, setFocus] = useState(false);
  return (
    <input
      placeholder={placeholder}
      value={value}
      onChange={onChange}
      onFocus={(event) => {
        setFocus(true);
        onFocus?.(event);
      }}
      onBlur={(event) => {
        setFocus(false);
        onBlur?.(event);
      }}
      onKeyDown={sendOnKey("line", onSend, onKeyDown)}
      style={fieldStyle(focus, size, mono, style)}
      {...rest}
    />
  );
}

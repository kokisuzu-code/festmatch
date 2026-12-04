"use client";
import { useEffect, useRef } from "react";
export default function RichEditor({
  value,
  onChange,
  label = "本文",
}: {
  value: string;
  onChange: (html: string) => void;
  label?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ref.current && ref.current.innerHTML !== value)
      ref.current.innerHTML = value;
  }, [value]);
  function format(command: string) {
    ref.current?.focus();
    document.execCommand(command);
    onChange(ref.current?.innerHTML ?? "");
  }
  return (
    <div className="mail-rich">
      <div className="mail-format" role="toolbar" aria-label="本文の書式">
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => format("bold")}
        >
          太字
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => format("italic")}
        >
          斜体
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => format("insertUnorderedList")}
        >
          箇条書き
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => format("removeFormat")}
        >
          書式を解除
        </button>
      </div>
      <div
        ref={ref}
        role="textbox"
        aria-label={label}
        aria-multiline
        contentEditable
        suppressContentEditableWarning
        onInput={(e) => onChange(e.currentTarget.innerHTML)}
        onPaste={(e) => {
          e.preventDefault();
          document.execCommand(
            "insertText",
            false,
            e.clipboardData.getData("text/plain"),
          );
        }}
      />
    </div>
  );
}

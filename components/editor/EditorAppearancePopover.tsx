"use client";

import React, { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import {
  AnchorRect,
  HexColorSelector,
  SURFACE_COLOR_PRESETS,
  TEXT_COLOR_PRESETS,
} from "../common/HexColorPopover";
import {
  DEFAULT_EDITOR_PREFERENCES,
  EditorPreferences,
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
} from "../../lib/hooks/useEditorPreferences";
import { RotateCcwIcon } from "../common/Icons";

export interface EditorAppearancePopoverProps {
  isOpen: boolean;
  anchorRect: AnchorRect | null;
  preferences: EditorPreferences;
  isCustomized: boolean;
  onUpdate: (patch: Partial<EditorPreferences>) => void;
  onReset: () => void;
  onClose: () => void;
}

const POPOVER_WIDTH = 304;
const FONT_SIZE_PRESETS = [14, 15, 16, 18, 20, 22] as const;

const CARET_PRESETS = [
  { name: "Cobalt", hex: "#388bfd" },
  { name: "Emerald", hex: "#3fb950" },
  { name: "Amber", hex: "#d29922" },
  { name: "Violet", hex: "#a371f7" },
  { name: "Rose", hex: "#f85149" },
  { name: "Cyan", hex: "#22d3ee" },
];

/**
 * Popover for global, persisted document appearance settings: base font size,
 * default text color, canvas background, and cursor color.
 */
export function EditorAppearancePopover({
  isOpen,
  anchorRect,
  preferences,
  isCustomized,
  onUpdate,
  onReset,
  onClose,
}: EditorAppearancePopoverProps) {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (target?.closest('[data-popover-trigger="editor-appearance"]')) {
        return;
      }
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        onClose();
      }
    };

    const handleResize = () => onClose();

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("resize", handleResize);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("resize", handleResize);
    };
  }, [isOpen, onClose]);

  if (!isOpen || !anchorRect || typeof document === "undefined") {
    return null;
  }

  const maxLeft = Math.max(12, window.innerWidth - POPOVER_WIDTH - 12);
  const left = Math.min(Math.max(12, anchorRect.right - POPOVER_WIDTH), maxLeft);
  const top = anchorRect.bottom + 6;

  return createPortal(
    <div
      ref={panelRef}
      style={{ top, left, width: POPOVER_WIDTH }}
      className="fixed z-50 max-h-[calc(100vh-5rem)] overflow-y-auto rounded-lg bg-surface-container border border-outline-variant/70 shadow-xl p-3.5 space-y-3.5"
      role="dialog"
      aria-label="Editor appearance settings"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-outline-variant/40">
        <div>
          <h3 className="font-sans text-xs font-semibold text-on-surface">
            Editor Appearance
          </h3>
          <p className="font-mono text-[10px] text-outline">
            Saved locally for all notes
          </p>
        </div>
        {isCustomized && (
          <button
            type="button"
            onClick={onReset}
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-surface-container-high hover:bg-surface-container-highest text-outline hover:text-on-surface font-mono text-[10px] border border-outline-variant/40 transition-colors cursor-pointer"
            title={`Restore defaults (${DEFAULT_EDITOR_PREFERENCES.fontSize}px, theme colors)`}
          >
            <RotateCcwIcon size={10} />
            <span>Reset</span>
          </button>
        )}
      </div>

      {/* Document font size */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-outline">
            Document Font Size
          </span>
          <div className="flex items-center bg-surface-container-lowest rounded border border-outline-variant/60">
            <button
              type="button"
              disabled={preferences.fontSize <= MIN_FONT_SIZE}
              onClick={() =>
                onUpdate({
                  fontSize: Math.max(MIN_FONT_SIZE, preferences.fontSize - 1),
                })
              }
              className="px-2 py-0.5 font-mono text-xs text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
              title="Decrease document font size"
            >
              -
            </button>
            <span className="px-2 font-mono text-[11px] text-primary font-semibold tabular-nums min-w-[3.2rem] text-center">
              {preferences.fontSize}px
            </span>
            <button
              type="button"
              disabled={preferences.fontSize >= MAX_FONT_SIZE}
              onClick={() =>
                onUpdate({
                  fontSize: Math.min(MAX_FONT_SIZE, preferences.fontSize + 1),
                })
              }
              className="px-2 py-0.5 font-mono text-xs text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
              title="Increase document font size"
            >
              +
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1 flex-wrap">
          {FONT_SIZE_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => onUpdate({ fontSize: preset })}
              className={`px-2 py-0.5 rounded font-mono text-[10px] border transition-colors cursor-pointer ${
                preferences.fontSize === preset
                  ? "bg-primary-container/25 border-primary text-primary font-semibold"
                  : "bg-surface-container-lowest border-outline-variant/40 text-outline hover:text-on-surface hover:bg-surface-container-high"
              }`}
            >
              {preset}px
            </button>
          ))}
        </div>
      </div>

      <div className="h-px bg-outline-variant/40" />

      {/* Default text color */}
      <HexColorSelector
        label="Default Text Color"
        value={preferences.editorTextColor}
        onChange={(editorTextColor) => onUpdate({ editorTextColor })}
        presets={TEXT_COLOR_PRESETS}
        resetLabel="Theme"
        fallbackPickerHex="#dae3ee"
      />

      <div className="h-px bg-outline-variant/40" />

      {/* Page background */}
      <HexColorSelector
        label="Page Background"
        value={preferences.editorBgColor}
        onChange={(editorBgColor) => onUpdate({ editorBgColor })}
        presets={SURFACE_COLOR_PRESETS}
        resetLabel="Theme"
        fallbackPickerHex="#0b141c"
      />

      <div className="h-px bg-outline-variant/40" />

      {/* Caret color */}
      <HexColorSelector
        label="Cursor Color"
        value={preferences.editorCaretColor}
        onChange={(editorCaretColor) => onUpdate({ editorCaretColor })}
        presets={CARET_PRESETS}
        resetLabel="Theme"
        fallbackPickerHex="#388bfd"
      />
    </div>,
    document.body
  );
}

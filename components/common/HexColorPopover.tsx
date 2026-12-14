"use client";

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CheckIcon, RotateCcwIcon } from "./Icons";

export interface ColorPreset {
  name: string;
  hex: string;
}

export const TEXT_COLOR_PRESETS: ColorPreset[] = [
  { name: "Cobalt", hex: "#388bfd" },
  { name: "Sky", hex: "#aac7ff" },
  { name: "Emerald", hex: "#3fb950" },
  { name: "Amber", hex: "#d29922" },
  { name: "Violet", hex: "#a371f7" },
  { name: "Rose", hex: "#f85149" },
  { name: "Cyan", hex: "#22d3ee" },
  { name: "Pink", hex: "#ec4899" },
  { name: "Orange", hex: "#f97316" },
  { name: "Ice White", hex: "#f0f6fc" },
  { name: "Slate", hex: "#94a3b8" },
  { name: "Ink", hex: "#1f2328" },
];

export const SURFACE_COLOR_PRESETS: ColorPreset[] = [
  { name: "Terminal Noir", hex: "#0b141c" },
  { name: "Deep Void", hex: "#060f16" },
  { name: "GitHub Canvas", hex: "#0d1117" },
  { name: "Slate Night", hex: "#141c24" },
  { name: "Paper White", hex: "#ffffff" },
  { name: "Cool Paper", hex: "#f6f8fa" },
  { name: "Warm Paper", hex: "#fdfbf7" },
  { name: "Sepia", hex: "#f4ecd8" },
];

export function isValidHexColor(hex: string): boolean {
  return /^#([0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$/.test(hex);
}

/** Expands `#rgb` to `#rrggbb` so `<input type="color">` always receives 6-digit hex. */
export function normalizeHex6(hex: string | null, fallback = "#388bfd"): string {
  if (!hex || !isValidHexColor(hex)) return fallback;
  if (hex.length === 4) {
    const [, r, g, b] = hex;
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return hex.toLowerCase();
}

export interface AnchorRect {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

export interface HexColorSelectorProps {
  value: string | null;
  onChange: (hex: string | null) => void;
  presets?: ColorPreset[];
  label?: string;
  resetLabel?: string;
  /** Optional fallback color shown in the native color input when value is null. */
  fallbackPickerHex?: string;
}

/**
 * Inline Terminal Noir swatch grid + validated hex input + native color input.
 * Can be embedded directly in popovers or wrapped in `HexColorPopover`.
 */
export function HexColorSelector({
  value,
  onChange,
  presets = TEXT_COLOR_PRESETS,
  label = "Color",
  resetLabel = "Default",
  fallbackPickerHex = "#388bfd",
}: HexColorSelectorProps) {
  const [prevValue, setPrevValue] = useState(value);
  const [hexInput, setHexInput] = useState(value ?? "");
  const [inputError, setInputError] = useState<string | null>(null);

  if (value !== prevValue) {
    setPrevValue(value);
    setHexInput(value ?? "");
    setInputError(null);
  }

  const handleHexInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    let next = e.target.value.trim();
    if (next && !next.startsWith("#")) {
      next = `#${next}`;
    }
    setHexInput(next);

    if (next === "" || next === "#") {
      setInputError(null);
      return;
    }

    if (isValidHexColor(next)) {
      setInputError(null);
      onChange(next.toLowerCase());
    } else {
      setInputError("Use #RGB or #RRGGBB");
    }
  };

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-outline select-none">
          {label}
        </span>
        <button
          type="button"
          onClick={() => {
            setHexInput("");
            setInputError(null);
            onChange(null);
          }}
          className="inline-flex items-center gap-1 font-mono text-[10px] text-outline hover:text-on-surface transition-colors cursor-pointer"
          title={`Reset to ${resetLabel.toLowerCase()}`}
        >
          <RotateCcwIcon size={10} />
          <span>{resetLabel}</span>
        </button>
      </div>

      {/* Curated swatches */}
      <div className="grid grid-cols-6 gap-1.5">
        {presets.map((preset) => {
          const isSelected =
            value !== null &&
            normalizeHex6(value) === normalizeHex6(preset.hex);
          return (
            <button
              key={preset.hex}
              type="button"
              onClick={() => {
                setHexInput(preset.hex);
                setInputError(null);
                onChange(preset.hex);
              }}
              title={`${preset.name} (${preset.hex})`}
              className={`w-7 h-7 rounded border transition-all cursor-pointer flex items-center justify-center ${
                isSelected
                  ? "border-primary ring-2 ring-primary/60 scale-105"
                  : "border-outline-variant/60 hover:scale-105 hover:border-outline"
              }`}
              style={{ backgroundColor: preset.hex }}
            >
              {isSelected && (
                <CheckIcon
                  size={12}
                  className="text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Custom hex + native spectrum color input */}
      <div className="flex items-center gap-1.5 pt-0.5">
        <label
          className="relative w-7 h-7 rounded border border-outline-variant/60 shrink-0 overflow-hidden cursor-pointer hover:border-primary transition-colors"
          style={{
            backgroundColor:
              value && isValidHexColor(value) ? value : fallbackPickerHex,
          }}
          title="Pick custom color"
        >
          <input
            type="color"
            value={normalizeHex6(value, fallbackPickerHex)}
            onChange={(e) => {
              const picked = e.target.value.toLowerCase();
              setHexInput(picked);
              setInputError(null);
              onChange(picked);
            }}
            className="absolute inset-0 opacity-0 w-full h-full cursor-pointer"
            aria-label={`Custom ${label.toLowerCase()} picker`}
          />
        </label>

        <input
          type="text"
          value={hexInput}
          onChange={handleHexInputChange}
          placeholder="#388bfd"
          maxLength={7}
          aria-label={`${label} hex code`}
          className="flex-1 min-w-0 bg-surface-container-lowest border border-outline-variant/60 rounded px-2 py-1 font-mono text-[11px] text-on-surface placeholder:text-text-muted focus:outline-none focus:border-primary uppercase"
        />
      </div>
      {inputError && (
        <p className="font-mono text-[10px] text-error">{inputError}</p>
      )}
    </div>
  );
}

export interface HexColorPopoverProps extends HexColorSelectorProps {
  isOpen: boolean;
  anchorRect: AnchorRect | null;
  onClose: () => void;
  /** Optional `data-popover-trigger` value of the toggle button to avoid close+reopen bounce. */
  triggerId?: string;
}

const POPOVER_WIDTH = 236;

/**
 * Portaled color picker popover so triggers inside `overflow-x-auto` toolbars
 * are never clipped.
 */
export function HexColorPopover({
  isOpen,
  anchorRect,
  onClose,
  triggerId,
  ...selectorProps
}: HexColorPopoverProps) {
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
      if (triggerId && target?.closest(`[data-popover-trigger="${triggerId}"]`)) {
        return;
      }
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        onClose();
      }
    };

    const handleViewportChange = () => onClose();

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("resize", handleViewportChange);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("resize", handleViewportChange);
    };
  }, [isOpen, onClose, triggerId]);

  if (!isOpen || !anchorRect || typeof document === "undefined") {
    return null;
  }

  const maxLeft = Math.max(12, window.innerWidth - POPOVER_WIDTH - 12);
  const left = Math.min(Math.max(12, anchorRect.left), maxLeft);
  const top = anchorRect.bottom + 6;

  return createPortal(
    <div
      ref={panelRef}
      style={{ top, left, width: POPOVER_WIDTH }}
      className="fixed z-50 rounded-lg bg-surface-container border border-outline-variant/70 shadow-xl p-3"
      role="dialog"
      aria-label={selectorProps.label ?? "Color picker"}
    >
      <HexColorSelector {...selectorProps} />
    </div>,
    document.body
  );
}

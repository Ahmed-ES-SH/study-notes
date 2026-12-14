"use client";

import { useCallback, useSyncExternalStore } from "react";
import { isValidHexColor } from "../../components/common/HexColorPopover";

export const EDITOR_PREFS_STORAGE_KEY = "study-notes-editor-prefs";
export const EDITOR_PREFS_CHANGED_EVENT = "study-notes:editor-prefs-changed";

export const MIN_FONT_SIZE = 12;
export const MAX_FONT_SIZE = 24;

export interface EditorPreferences {
  fontSize: number;
  editorTextColor: string | null;
  editorBgColor: string | null;
  editorCaretColor: string | null;
}

export const DEFAULT_EDITOR_PREFERENCES: EditorPreferences = {
  fontSize: 16,
  editorTextColor: null,
  editorBgColor: null,
  editorCaretColor: null,
};

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function sanitizeColor(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return isValidHexColor(trimmed) ? trimmed.toLowerCase() : null;
}

interface LegacyStoredPreferences extends Partial<EditorPreferences> {
  previewFontSize?: number;
  editorFontSize?: number;
}

function parsePreferences(raw: string | null): EditorPreferences {
  if (!raw) return DEFAULT_EDITOR_PREFERENCES;
  try {
    const parsed = JSON.parse(raw) as LegacyStoredPreferences;
    const rawSize =
      parsed.fontSize ?? parsed.previewFontSize ?? parsed.editorFontSize;
    return {
      fontSize: clampInt(
        rawSize,
        MIN_FONT_SIZE,
        MAX_FONT_SIZE,
        DEFAULT_EDITOR_PREFERENCES.fontSize
      ),
      editorTextColor: sanitizeColor(parsed.editorTextColor),
      editorBgColor: sanitizeColor(parsed.editorBgColor),
      editorCaretColor: sanitizeColor(parsed.editorCaretColor),
    };
  } catch {
    return DEFAULT_EDITOR_PREFERENCES;
  }
}

let cachedRaw: string | null | undefined;
let cachedPrefs: EditorPreferences = DEFAULT_EDITOR_PREFERENCES;

function getSnapshot(): EditorPreferences {
  if (typeof window === "undefined") return DEFAULT_EDITOR_PREFERENCES;
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(EDITOR_PREFS_STORAGE_KEY);
  } catch {
    raw = null;
  }
  if (raw === cachedRaw) {
    return cachedPrefs;
  }
  cachedRaw = raw;
  cachedPrefs = parsePreferences(raw);
  return cachedPrefs;
}

function getServerSnapshot(): EditorPreferences {
  return DEFAULT_EDITOR_PREFERENCES;
}

function subscribe(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === EDITOR_PREFS_STORAGE_KEY) {
      listener();
    }
  };
  window.addEventListener(EDITOR_PREFS_CHANGED_EVENT, listener);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(EDITOR_PREFS_CHANGED_EVENT, listener);
    window.removeEventListener("storage", onStorage);
  };
}

function persistPreferences(next: EditorPreferences): void {
  const normalized: EditorPreferences = {
    fontSize: clampInt(
      next.fontSize,
      MIN_FONT_SIZE,
      MAX_FONT_SIZE,
      DEFAULT_EDITOR_PREFERENCES.fontSize
    ),
    editorTextColor: sanitizeColor(next.editorTextColor),
    editorBgColor: sanitizeColor(next.editorBgColor),
    editorCaretColor: sanitizeColor(next.editorCaretColor),
  };

  const serialized = JSON.stringify(normalized);
  cachedRaw = serialized;
  cachedPrefs = normalized;

  try {
    window.localStorage.setItem(EDITOR_PREFS_STORAGE_KEY, serialized);
  } catch {
    // Storage unavailable (private mode etc.) — still notifies active views via cache.
  }
  window.dispatchEvent(new Event(EDITOR_PREFS_CHANGED_EVENT));
}

/**
 * Shared, localStorage-persisted editor appearance preferences (document font
 * size and canvas/text/cursor colors). Synchronizes live across the editor and
 * Focus Mode.
 */
export function useEditorPreferences() {
  const preferences = useSyncExternalStore(
    subscribe,
    getSnapshot,
    getServerSnapshot
  );

  const updatePreferences = useCallback(
    (
      updater:
        | Partial<EditorPreferences>
        | ((prev: EditorPreferences) => EditorPreferences)
    ) => {
      const current = getSnapshot();
      const next =
        typeof updater === "function"
          ? updater(current)
          : { ...current, ...updater };
      persistPreferences(next);
    },
    []
  );

  const resetPreferences = useCallback(() => {
    persistPreferences(DEFAULT_EDITOR_PREFERENCES);
  }, []);

  const isCustomized =
    preferences.fontSize !== DEFAULT_EDITOR_PREFERENCES.fontSize ||
    preferences.editorTextColor !== null ||
    preferences.editorBgColor !== null ||
    preferences.editorCaretColor !== null;

  return {
    preferences,
    updatePreferences,
    resetPreferences,
    isCustomized,
  };
}

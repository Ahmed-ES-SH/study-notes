"use client";

import { useCallback } from "react";

/**
 * Window event fired by global entry points (command palette) to ask the
 * open editor page to export its note as PDF. The editor page owns the
 * listener because only it has the note state and pending-autosave handle.
 */
export const PRINT_EXPORT_EVENT = "study-notes:export-note-pdf";

export function requestPrintExport(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(PRINT_EXPORT_EVENT));
  }
}

/** Upper bound for waiting on embedded images to decode before printing. */
const PRINT_ASSET_TIMEOUT_MS = 5000;

/** Counts managed asset references (`![alt](assets/<id>)`) in markdown. */
function countAssetRefs(markdown: string): number {
  const re = /!\[[^\]]*\]\(assets\/[^)\s]+\)/g;
  return (markdown.match(re) ?? []).length;
}

/**
 * Waits until every image reference of the note is rendered inside the print
 * root and fully decoded, so data-URL images reach the PDF. Gives up after a
 * bounded time so a missing file never blocks the export.
 */
async function waitForPrintAssets(content: string): Promise<void> {
  if (typeof document === "undefined") return;
  const expected = countAssetRefs(content);
  if (expected === 0) return;

  const deadline = Date.now() + PRINT_ASSET_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const root = document.getElementById("print-root");
    if (root) {
      const images = Array.from(root.querySelectorAll<HTMLImageElement>("img.md-img"));
      const placeholders = root.querySelectorAll(".md-img-missing").length;
      const pending = images.filter((img) => !img.complete).length;
      if (images.length + placeholders >= expected && pending === 0) return;
    }
    await new Promise((resolve) => window.setTimeout(resolve, 100));
  }
}

/**
 * PDF export trigger shared by the editor header, Ctrl+P, and the command
 * palette: flushes pending autosave so the printed content matches the
 * textarea, gives React a beat to commit, waits for images, then opens the
 * print dialog. WebKitGTK (Tauri's Linux webview) maps window.print() to the
 * native WebKit print operation, whose dialog offers "Print to File → PDF".
 */
export function usePrintExport(flushSave: () => Promise<void>, content = "") {
  return useCallback(async () => {
    await flushSave();
    await new Promise((resolve) => window.setTimeout(resolve, 150));
    await waitForPrintAssets(content);
    window.print();
  }, [flushSave, content]);
}

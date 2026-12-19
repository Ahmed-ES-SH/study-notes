import { invoke } from "@tauri-apps/api/core";
import { ExportSummary, ImportPreview, ImportSummary } from "./types";

/** Opens a save dialog and exports everything. `null` means cancelled. */
export async function exportData(): Promise<ExportSummary | null> {
  return await invoke<ExportSummary | null>("export_data");
}

/**
 * Opens a file picker and validates the chosen export without changing any
 * data. `null` means cancelled.
 */
export async function prepareImport(): Promise<ImportPreview | null> {
  return await invoke<ImportPreview | null>("prepare_import");
}

/** Replaces all data with the file validated by `prepareImport`. */
export async function applyImport(): Promise<ImportSummary> {
  return await invoke<ImportSummary>("apply_import");
}

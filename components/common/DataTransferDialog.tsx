"use client";

import React, { useState } from "react";
import { createPortal } from "react-dom";
import { applyImport, exportData, prepareImport } from "../../lib/api/transfer";
import {
  ExportSummary,
  ImportPreview,
  ImportSummary,
  LibraryCounts,
} from "../../lib/api/types";
import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { AlertTriangleIcon, ArrowDownIcon, ArrowUpIcon, CheckIcon } from "./Icons";

export interface DataTransferDialogProps {
  onClose: () => void;
  /** Saves pending edits so they are part of the export or backup. */
  onBeforeTransfer?: () => Promise<void>;
}

type Step =
  | { kind: "menu" }
  | { kind: "exported"; summary: ExportSummary }
  | { kind: "confirm"; preview: ImportPreview }
  | { kind: "imported"; summary: ImportSummary };

const COUNT_LABELS: { key: keyof LibraryCounts; label: string }[] = [
  { key: "sections", label: "Sections" },
  { key: "subsections", label: "Subsections" },
  { key: "notes", label: "Notes" },
  { key: "images", label: "Images" },
];

/**
 * Moves the whole library between devices: export to one file, or replace
 * everything on this device with an exported file. Mount it to open it.
 */
export function DataTransferDialog({ onClose, onBeforeTransfer }: DataTransferDialogProps) {
  const [step, setStep] = useState<Step>({ kind: "menu" });
  const [busy, setBusy] = useState<"export" | "import" | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** Runs one action; a `null` next step means the user cancelled the picker. */
  const run = async (action: "export" | "import", next: () => Promise<Step | null>) => {
    setBusy(action);
    setError(null);
    try {
      await onBeforeTransfer?.();
      const nextStep = await next();
      if (nextStep) setStep(nextStep);
    } catch (err) {
      console.error(`Data ${action} failed:`, err);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleExport = () =>
    run("export", async () => {
      const summary = await exportData();
      return summary && { kind: "exported", summary };
    });

  const handlePickImport = () =>
    run("import", async () => {
      const preview = await prepareImport();
      return preview && { kind: "confirm", preview };
    });

  const handleApplyImport = () =>
    run("import", async () => ({ kind: "imported", summary: await applyImport() }));

  const handleClose = () => {
    if (busy) return;
    if (step.kind === "imported") {
      // Every loaded page, cache and open note is stale now, so reload fully.
      window.location.assign("/");
      return;
    }
    onClose();
  };

  // Rendered in the body so the sidebar's stacking context can't cover it.
  return createPortal(
    <Dialog
      isOpen
      onClose={handleClose}
      title="Backup & Transfer"
      description="Move all your notes and images to another device with one file."
    >
      <div className="flex flex-col gap-5">
        {step.kind === "menu" && (
          <div className="flex flex-col gap-3">
            <TransferOption
              title="Export"
              description="Save everything on this device to one file. The file is not encrypted, so keep it somewhere private."
              action={
                <Button
                  variant="primary"
                  icon={<ArrowUpIcon size={14} />}
                  isLoading={busy === "export"}
                  disabled={busy !== null}
                  onClick={handleExport}
                >
                  Export data
                </Button>
              }
            />
            <TransferOption
              title="Import"
              description="Load a .studynotes file exported on another device. You can review it before anything changes."
              action={
                <Button
                  icon={<ArrowDownIcon size={14} />}
                  isLoading={busy === "import"}
                  disabled={busy !== null}
                  onClick={handlePickImport}
                >
                  Choose file
                </Button>
              }
            />
          </div>
        )}

        {step.kind === "exported" && (
          <>
            <SuccessMessage title="Export complete" path={step.summary.path}>
              Copy this file to your other device, then choose Import there.
            </SuccessMessage>
            <CountsTable columns={[{ label: "Exported", counts: step.summary.counts }]} />
            {step.summary.missing_images > 0 && (
              <p className="text-xs text-accent-amber">
                Image files missing on this device and not exported:{" "}
                {step.summary.missing_images}
              </p>
            )}
          </>
        )}

        {step.kind === "confirm" && (
          <>
            <div className="p-4 rounded-lg border border-accent-rose/40 bg-accent-rose/5 flex items-start gap-3">
              <AlertTriangleIcon size={20} className="text-accent-rose shrink-0 mt-0.5" />
              <div className="min-w-0 space-y-1 text-sm">
                <h4 className="font-semibold text-on-surface">
                  This replaces everything on this device
                </h4>
                <p className="text-on-surface-variant leading-relaxed">
                  Your current data is backed up first, so you can undo this by importing the
                  backup.
                </p>
                <p className="font-mono text-xs text-outline break-all">
                  {step.preview.file_name}
                </p>
              </div>
            </div>
            <CountsTable
              columns={[
                { label: "On this device", counts: step.preview.current },
                { label: "In this file", counts: step.preview.incoming },
              ]}
            />
          </>
        )}

        {step.kind === "imported" && (
          <>
            <SuccessMessage title="Import complete" path={step.summary.backup_path}>
              Your previous data was saved to this file:
            </SuccessMessage>
            <CountsTable columns={[{ label: "Imported", counts: step.summary.counts }]} />
          </>
        )}

        {error && (
          <p role="alert" className="font-mono text-xs text-error break-words">
            {error}
          </p>
        )}

        {step.kind !== "menu" && (
          <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-outline-variant/50">
            {step.kind === "confirm" ? (
              <>
                <Button variant="ghost" onClick={handleClose} disabled={busy !== null}>
                  Cancel
                </Button>
                <Button
                  variant="danger-solid"
                  isLoading={busy === "import"}
                  onClick={handleApplyImport}
                >
                  Replace my data
                </Button>
              </>
            ) : (
              <Button variant="primary" onClick={handleClose}>
                {step.kind === "imported" ? "Open my notes" : "Done"}
              </Button>
            )}
          </div>
        )}
      </div>
    </Dialog>,
    document.body
  );
}

function TransferOption({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action: React.ReactNode;
}) {
  return (
    <div className="p-4 rounded-lg bg-surface-container border border-outline-variant/60 flex items-center justify-between gap-4">
      <div className="space-y-1">
        <h4 className="text-sm font-semibold text-on-surface">{title}</h4>
        <p className="text-xs text-on-surface-variant leading-relaxed">{description}</p>
      </div>
      <div className="shrink-0">{action}</div>
    </div>
  );
}

function SuccessMessage({
  title,
  path,
  children,
}: {
  title: string;
  path: string;
  children: React.ReactNode;
}) {
  return (
    <div role="status" className="flex items-start gap-3">
      <CheckIcon size={20} className="text-secondary shrink-0 mt-0.5" />
      <div className="min-w-0 space-y-1 text-sm">
        <h4 className="font-semibold text-on-surface">{title}</h4>
        <p className="text-on-surface-variant leading-relaxed">{children}</p>
        <p className="font-mono text-xs text-outline break-all select-text">{path}</p>
      </div>
    </div>
  );
}

function CountsTable({ columns }: { columns: { label: string; counts: LibraryCounts }[] }) {
  return (
    <table className="w-full font-mono text-xs text-on-surface">
      <thead>
        <tr className="text-outline border-b border-outline-variant/60">
          <th className="py-1.5 text-left font-medium">
            <span className="sr-only">Type</span>
          </th>
          {columns.map((column) => (
            <th key={column.label} className="py-1.5 text-right font-medium">
              {column.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {COUNT_LABELS.map(({ key, label }) => (
          <tr key={key} className="border-b border-outline-variant/30">
            <th className="py-1.5 text-left font-normal text-on-surface-variant">{label}</th>
            {columns.map((column) => (
              <td key={column.label} className="py-1.5 text-right font-semibold">
                {column.counts[key]}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

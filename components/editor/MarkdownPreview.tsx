"use client";

import React, { useCallback, useMemo, useRef } from "react";
import { renderMarkdown } from "../../lib/utils/markdownRenderer";
import { useAssetSrcMap } from "../../lib/hooks/useAssetSrcMap";

export interface MarkdownPreviewProps {
  content: string;
  /** Bump to re-resolve asset data URLs after attachments change. */
  assetsVersion?: number;
  className?: string;
  /**
   * Called with the document-order index of a clicked checklist item so the
   * preview can drive the same completion state as the rich editor.
   */
  onToggleTask?: (index: number) => void;
}

export function MarkdownPreview({
  content,
  assetsVersion = 0,
  className = "",
  onToggleTask,
}: MarkdownPreviewProps) {
  const assetSrcMap = useAssetSrcMap(content, assetsVersion);
  const containerRef = useRef<HTMLDivElement>(null);

  const html = useMemo(
    () => renderMarkdown(content, assetSrcMap),
    [content, assetSrcMap]
  );

  // Event delegation for the code-block copy buttons and the checklist
  // markers (the HTML string can't carry React handlers).
  const handleClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement;

      // Checklist marker — toggle the matching task item.
      const checkbox = target.closest(".md-task-checkbox");
      if (checkbox && onToggleTask) {
        const boxes = Array.from(
          containerRef.current?.querySelectorAll(".md-task-checkbox") ?? []
        );
        const index = boxes.indexOf(checkbox);
        if (index >= 0) {
          onToggleTask(index);
          return;
        }
      }

      const button = target.closest(".md-copy-btn");
      if (!button) return;

      const codeblock = button.closest(".md-codeblock");
      const code = codeblock?.querySelector("pre code");
      if (!code) return;

      const text = code.textContent ?? "";
      const fallbackCopy = () => {
        const area = document.createElement("textarea");
        area.value = text;
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        try {
          document.execCommand("copy");
        } finally {
          document.body.removeChild(area);
        }
      };

      const done = () => {
        const original = button.textContent;
        button.textContent = "Copied!";
        window.setTimeout(() => {
          button.textContent = original;
        }, 1500);
      };

      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(text).then(done, () => {
          fallbackCopy();
          done();
        });
      } else {
        fallbackCopy();
        done();
      }
    },
    [onToggleTask]
  );

  return (
    <div
      ref={containerRef}
      className={`md-prose ${className}`}
      onClick={handleClick}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

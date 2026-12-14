/**
 * Checklist (task list) helpers shared by the markdown renderer, the
 * rich-editor DOM layer and the preview.
 *
 * The on-disk format is GitHub compatible:
 *
 * ```md
 * - [ ] Pending task
 * - [x] Completed task
 *   - [ ] Nested task
 * ```
 */

/** Matches the `[ ]` / `[x]` marker at the start of a list item's content. */
export const TASK_MARKER_RE = /^\[([ xX])\]\s*(.*)$/;

/** Matches a whole markdown list line that carries a task marker. */
const TASK_LINE_RE = /^(\s*)([-*+]|\d+\.)\s+\[([ xX])\](.*)$/;

export function isCheckedMarker(marker: string): boolean {
  return marker.trim().toLowerCase() === "x";
}

/**
 * Flips the completion state of the task item at `index` (document order,
 * counting only real task items — fenced code blocks are ignored).
 *
 * The markdown is edited in place so indentation, list markers and every
 * other byte of the document stay untouched.
 */
export function toggleTaskInMarkdown(markdown: string, index: number): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let inFence = false;
  let seen = -1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    const match = TASK_LINE_RE.exec(line);
    if (!match) continue;

    seen += 1;
    if (seen !== index) continue;

    const [, indent, marker, state, rest] = match;
    const next = isCheckedMarker(state) ? " " : "x";
    lines[i] = `${indent}${marker} [${next}]${rest}`;
    return lines.join("\n");
  }

  return markdown;
}

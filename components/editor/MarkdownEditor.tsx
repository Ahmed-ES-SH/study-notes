"use client";

import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { useAssetSrcMap } from "../../lib/hooks/useAssetSrcMap";
import {
  ActiveEditorFormats,
  applyCodeBlockLanguage,
  applyInlineStyleToRange,
  autoTagCodeBlockLanguage,
  domToMarkdown,
  InlineStylePatch,
  insertCalloutAtRange,
  insertCodeBlockAtRange,
  insertImageAtRange,
  insertLinkAtRange,
  inspectActiveFormats,
  isCaretAtCodeBlockEdge,
  leaveCodeBlock,
  markdownToEditorHtml,
  toggleBlockType,
  toggleChecklistAtRange,
  toggleInlineCodeOnRange,
  toggleTaskAtIndex as toggleTaskAtIndexInDom,
  toggleTaskCheckbox,
  tryConvertToCallout,
  tryConvertToTaskItem,
} from "../../lib/utils/richEditorDom";
import { CalloutType } from "../../lib/utils/callouts";
import { AUTO_LANGUAGE_ID } from "../../lib/utils/codeLanguages";

export interface EditorCommandOptions {
  /** Whether to move keyboard focus back to the editor after applying (default true). */
  focus?: boolean;
}

export interface MarkdownEditorHandle {
  toggleBold: () => void;
  toggleItalic: () => void;
  toggleStrikethrough: () => void;
  toggleBlock: (target: "h1" | "h2" | "h3" | "blockquote") => void;
  toggleBulletList: () => void;
  toggleOrderedList: () => void;
  toggleInlineCode: () => void;
  insertCodeBlock: (lang: string) => void;
  /**
   * Applies a language to the code block at the caret. Returns false when the
   * caret is not inside a code block.
   */
  setCodeBlockLanguage: (lang: string) => boolean;
  /** Inserts a study callout, or switches the type of the current callout. */
  insertCallout: (type: CalloutType) => void;
  /** Turns the current block into a checklist, or back into a plain list. */
  toggleChecklist: () => void;
  /** Toggles the checklist item at `index` (document order). */
  toggleTaskAtIndex: (index: number) => boolean;
  applyInlineStyle: (patch: InlineStylePatch, options?: EditorCommandOptions) => void;
  insertLink: (url: string, label?: string) => void;
  insertImage: (assetPath: string, dataUrl: string, alt: string) => void;
  getSelectedText: () => string;
  focus: () => void;
}

export interface MarkdownEditorProps {
  value: string;
  onChange: (value: string) => void;
  assetsVersion?: number;
  disabled?: boolean;
  /** Document base font size in px (defaults to 16). */
  fontSize?: number;
  /** Optional text color override for the document canvas. */
  textColor?: string | null;
  /** Optional background color override for the document canvas. */
  bgColor?: string | null;
  /** Optional cursor/caret color override. */
  caretColor?: string | null;
  /** Called whenever active formatting at the cursor/selection changes. */
  onFormatsChange?: (formats: ActiveEditorFormats) => void;
  /** Called when the user triggers Ctrl/Cmd+K inside the editor. */
  onRequestLink?: () => void;
}

const UNDO_GROUP_MS = 450;
const HISTORY_LIMIT = 120;

interface HistorySnapshot {
  html: string;
  markdown: string;
}

function setDomSelection(range: Range | null, root: HTMLElement, focusEditor: boolean) {
  if (!range || typeof window === "undefined") return;
  if (focusEditor) {
    root.focus({ preventScroll: true });
  }
  const sel = window.getSelection();
  if (!sel) return;
  sel.removeAllRanges();
  sel.addRange(range);
}

/** Finds the code block that holds the current selection, if any. */
function codeBlockAtCaret(root: HTMLElement): HTMLElement | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  const node = sel.getRangeAt(0).startContainer;
  const el =
    node.nodeType === Node.ELEMENT_NODE
      ? (node as HTMLElement)
      : node.parentElement;
  const block = el?.closest?.(".md-codeblock") as HTMLElement | null;
  return block && root.contains(block) ? block : null;
}

/**
 * Word-like WYSIWYG rich-text editor backed by `contentEditable` and `.md-prose`
 * typography. Users edit formatted headings, bold/italic, lists, code blocks,
 * images, colors, and font sizes directly with zero raw HTML tags shown;
 * changes serialize silently to Markdown for SQLite + FTS5 + PDF export.
 */
export const MarkdownEditor = forwardRef<MarkdownEditorHandle, MarkdownEditorProps>(
  function MarkdownEditor(
    {
      value,
      onChange,
      assetsVersion = 0,
      disabled = false,
      fontSize = 16,
      textColor = null,
      bgColor = null,
      caretColor = null,
      onFormatsChange,
      onRequestLink,
    },
    ref
  ) {
    const editableRef = useRef<HTMLDivElement>(null);
    const savedRangeRef = useRef<Range | null>(null);
    const lastEmittedMarkdownRef = useRef<string | null>(null);
    const historyRef = useRef<{ entries: HistorySnapshot[]; index: number }>({
      entries: [],
      index: -1,
    });
    const lastEditAtRef = useRef(0);
    const [isEmpty, setIsEmpty] = useState(() => value.trim() === "");

    const assetSrcMap = useAssetSrcMap(value, assetsVersion);

    const refreshFormats = useCallback(() => {
      const root = editableRef.current;
      if (!root || !onFormatsChange) return;
      onFormatsChange(inspectActiveFormats(root));
    }, [onFormatsChange]);

    const recordHistory = useCallback(
      (html: string, markdown: string, coalesce: boolean) => {
        const history = historyRef.current;
        const now = Date.now();
        const shouldCoalesce =
          coalesce &&
          now - lastEditAtRef.current < UNDO_GROUP_MS &&
          history.index >= 0;
        lastEditAtRef.current = now;

        if (shouldCoalesce) {
          history.entries[history.index] = { html, markdown };
          return;
        }

        const next = [
          ...history.entries.slice(0, history.index + 1),
          { html, markdown },
        ].slice(-HISTORY_LIMIT);
        history.entries = next;
        history.index = next.length - 1;
      },
      []
    );

    const commitFromDom = useCallback(
      (coalesceHistory = false) => {
        const root = editableRef.current;
        if (!root) return;

        // Ensure there is always at least one block element to type into.
        if (root.childNodes.length === 0) {
          const p = document.createElement("p");
          p.className = "md-p";
          p.appendChild(document.createElement("br"));
          root.appendChild(p);
        }

        const nextMarkdown = domToMarkdown(root);
        setIsEmpty(nextMarkdown.trim() === "" && (root.textContent ?? "").trim() === "");
        lastEmittedMarkdownRef.current = nextMarkdown;
        recordHistory(root.innerHTML, nextMarkdown, coalesceHistory);
        onChange(nextMarkdown);
        refreshFormats();
      },
      [onChange, recordHistory, refreshFormats]
    );

    const autoTagActiveCodeBlock = useCallback(() => {
      const root = editableRef.current;
      if (!root || disabled) return;
      const block = codeBlockAtCaret(root);
      if (block) autoTagCodeBlockLanguage(block);
    }, [disabled]);

    // Hydrate / sync external value changes (initial load, note switch, reload).
    useEffect(() => {
      const root = editableRef.current;
      if (!root) return;
      if (value === lastEmittedMarkdownRef.current) return;

      const html = markdownToEditorHtml(value, assetSrcMap);
      root.innerHTML = html;
      lastEmittedMarkdownRef.current = value;
      setIsEmpty(value.trim() === "");
      historyRef.current = {
        entries: [{ html, markdown: value }],
        index: 0,
      };
      lastEditAtRef.current = 0;
      savedRangeRef.current = null;
    }, [value, assetSrcMap]);

    // Update inline asset image data URLs in place once async resolution finishes.
    useEffect(() => {
      const root = editableRef.current;
      if (!root) return;

      root.querySelectorAll<HTMLElement>("[data-asset-path]").forEach((el) => {
        const path = el.getAttribute("data-asset-path");
        if (!path) return;
        const resolved = assetSrcMap[path];
        if (!resolved) return;

        if (el.tagName.toLowerCase() === "img") {
          if ((el as HTMLImageElement).src !== resolved) {
            (el as HTMLImageElement).src = resolved;
          }
        } else if (el.classList.contains("md-img-missing")) {
          const img = document.createElement("img");
          img.src = resolved;
          img.setAttribute("data-asset-path", path);
          img.alt = el.getAttribute("data-alt-text") || "image";
          img.className = "md-img";
          el.replaceWith(img);
        }
      });
    }, [assetSrcMap]);

    // Track active selection inside the editor so toolbar controls know both
    // the active formatting and the target Range even after focus leaves.
    useEffect(() => {
      const handleSelectionChange = () => {
        const root = editableRef.current;
        if (!root) return;
        const sel = window.getSelection();
        if (!sel || sel.rangeCount === 0) return;
        const range = sel.getRangeAt(0);
        if (!root.contains(range.commonAncestorContainer)) return;

        savedRangeRef.current = range.cloneRange();
        refreshFormats();
      };

      document.addEventListener("selectionchange", handleSelectionChange);
      return () => {
        document.removeEventListener("selectionchange", handleSelectionChange);
      };
    }, [refreshFormats]);

    const getTargetRange = useCallback((): Range | null => {
      const root = editableRef.current;
      if (!root) return null;

      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0) {
        const live = sel.getRangeAt(0);
        if (root.contains(live.commonAncestorContainer)) {
          return live;
        }
      }

      if (
        savedRangeRef.current &&
        root.contains(savedRangeRef.current.commonAncestorContainer)
      ) {
        return savedRangeRef.current;
      }

      // Fallback: place caret at end of document.
      const fallback = document.createRange();
      fallback.selectNodeContents(root);
      fallback.collapse(false);
      return fallback;
    }, []);

    const undo = useCallback(() => {
      const root = editableRef.current;
      const history = historyRef.current;
      if (!root || disabled || history.index <= 0) return;
      history.index -= 1;
      const snap = history.entries[history.index];
      root.innerHTML = snap.html;
      lastEmittedMarkdownRef.current = snap.markdown;
      lastEditAtRef.current = 0;
      setIsEmpty(snap.markdown.trim() === "");
      onChange(snap.markdown);

      const endRange = document.createRange();
      endRange.selectNodeContents(root);
      endRange.collapse(false);
      savedRangeRef.current = endRange.cloneRange();
      setDomSelection(endRange, root, true);
      refreshFormats();
    }, [disabled, onChange, refreshFormats]);

    const redo = useCallback(() => {
      const root = editableRef.current;
      const history = historyRef.current;
      if (!root || disabled || history.index >= history.entries.length - 1) return;
      history.index += 1;
      const snap = history.entries[history.index];
      root.innerHTML = snap.html;
      lastEmittedMarkdownRef.current = snap.markdown;
      lastEditAtRef.current = 0;
      setIsEmpty(snap.markdown.trim() === "");
      onChange(snap.markdown);

      const endRange = document.createRange();
      endRange.selectNodeContents(root);
      endRange.collapse(false);
      savedRangeRef.current = endRange.cloneRange();
      setDomSelection(endRange, root, true);
      refreshFormats();
    }, [disabled, onChange, refreshFormats]);

    const runExecCommand = useCallback(
      (command: string) => {
        const root = editableRef.current;
        if (!root || disabled) return;
        const range = getTargetRange();
        setDomSelection(range, root, true);
        document.execCommand(command, false);
        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0 && root.contains(sel.getRangeAt(0).commonAncestorContainer)) {
          savedRangeRef.current = sel.getRangeAt(0).cloneRange();
        }
        commitFromDom(false);
      },
      [commitFromDom, disabled, getTargetRange]
    );

    const runRangeTransform = useCallback(
      (
        transform: (root: HTMLElement, range: Range) => Range | null,
        focusEditor = true
      ) => {
        const root = editableRef.current;
        if (!root || disabled) return;
        const range = getTargetRange();
        if (!range) return;

        const nextRange = transform(root, range);
        if (nextRange) {
          savedRangeRef.current = nextRange.cloneRange();
          if (focusEditor) {
            setDomSelection(nextRange, root, true);
          } else {
            // Keep focus in the calling control (e.g. hex color input) while
            // still keeping the selection range highlighted if possible.
            const sel = window.getSelection();
            if (sel && document.activeElement === root) {
              sel.removeAllRanges();
              sel.addRange(nextRange);
            }
          }
        }
        commitFromDom(false);
      },
      [commitFromDom, disabled, getTargetRange]
    );

    useImperativeHandle(
      ref,
      () => ({
        toggleBold: () => runExecCommand("bold"),
        toggleItalic: () => runExecCommand("italic"),
        toggleStrikethrough: () => runExecCommand("strikeThrough"),
        toggleBlock: (target) =>
          runRangeTransform((root, range) => toggleBlockType(root, range, target)),
        toggleBulletList: () => runExecCommand("insertUnorderedList"),
        toggleOrderedList: () => runExecCommand("insertOrderedList"),
        toggleInlineCode: () =>
          runRangeTransform((root, range) => toggleInlineCodeOnRange(root, range)),
        insertCodeBlock: (lang) =>
          runRangeTransform((root, range) => insertCodeBlockAtRange(root, range, lang)),
        setCodeBlockLanguage: (lang) => {
          const root = editableRef.current;
          if (!root || disabled) return false;
          const block = codeBlockAtCaret(root);
          if (!block) return false;
          if (lang.trim().toLowerCase() === AUTO_LANGUAGE_ID) {
            applyCodeBlockLanguage(block, "text");
            autoTagCodeBlockLanguage(block);
          } else {
            applyCodeBlockLanguage(block, lang);
          }
          commitFromDom(false);
          return true;
        },
        insertCallout: (type) =>
          runRangeTransform((root, range) => insertCalloutAtRange(root, range, type)),
        toggleChecklist: () =>
          runRangeTransform((root, range) => toggleChecklistAtRange(root, range)),
        toggleTaskAtIndex: (index) => {
          const root = editableRef.current;
          if (!root || disabled) return false;
          const changed = toggleTaskAtIndexInDom(root, index);
          if (changed) commitFromDom(false);
          return changed;
        },
        applyInlineStyle: (patch, options) =>
          runRangeTransform(
            (root, range) => applyInlineStyleToRange(root, range, patch),
            options?.focus ?? true
          ),
        insertLink: (url, label) =>
          runRangeTransform((root, range) =>
            insertLinkAtRange(root, range, url, label)
          ),
        insertImage: (assetPath, dataUrl, alt) =>
          runRangeTransform((root, range) =>
            insertImageAtRange(root, range, assetPath, dataUrl, alt)
          ),
        getSelectedText: () => getTargetRange()?.toString() ?? "",
        focus: () => editableRef.current?.focus(),
      }),
      [commitFromDom, disabled, getTargetRange, runExecCommand, runRangeTransform]
    );

    // Convert classic markdown line prefixes (`# `, `- `, `1. `, `> `) as the
    // user types Space, just like Notion / Word / Obsidian Live Preview.
    const tryLiveBlockShortcut = useCallback(
      (root: HTMLElement): boolean => {
        const sel = window.getSelection();
        if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) return false;
        const range = sel.getRangeAt(0);
        const startEl =
          range.startContainer.nodeType === Node.ELEMENT_NODE
            ? (range.startContainer as HTMLElement)
            : range.startContainer.parentElement;

        if (!startEl || startEl.closest(".md-codeblock, pre, li")) return false;
        const block = startEl.closest("p, div");
        if (!block || block.parentNode !== root) return false;

        const prefixRange = document.createRange();
        prefixRange.setStart(block, 0);
        prefixRange.setEnd(range.startContainer, range.startOffset);
        const typed = prefixRange.toString();

        const clearPrefix = () => {
          prefixRange.deleteContents();
          if (block.textContent === "" && block.childNodes.length === 0) {
            block.appendChild(document.createElement("br"));
          }
          const r = document.createRange();
          r.selectNodeContents(block);
          r.collapse(true);
          sel.removeAllRanges();
          sel.addRange(r);
        };

        if (typed === "#" || typed === "##" || typed === "###") {
          clearPrefix();
          const tag = (`h${typed.length}`) as "h1" | "h2" | "h3";
          const next = toggleBlockType(root, sel.getRangeAt(0), tag);
          setDomSelection(next, root, true);
          commitFromDom(false);
          return true;
        }
        if (typed === ">") {
          clearPrefix();
          const next = toggleBlockType(root, sel.getRangeAt(0), "blockquote");
          setDomSelection(next, root, true);
          commitFromDom(false);
          return true;
        }
        if (typed === "-" || typed === "*") {
          clearPrefix();
          document.execCommand("insertUnorderedList", false);
          commitFromDom(false);
          return true;
        }
        if (typed === "1.") {
          clearPrefix();
          document.execCommand("insertOrderedList", false);
          commitFromDom(false);
          return true;
        }

        return false;
      },
      [commitFromDom]
    );

    const handleKeyDown = useCallback(
      (e: React.KeyboardEvent<HTMLDivElement>) => {
        const root = editableRef.current;
        if (!root || disabled) return;

        const mod = e.metaKey || e.ctrlKey;

        if (mod && !e.altKey) {
          const key = e.key.toLowerCase();
          if (key === "z") {
            e.preventDefault();
            if (e.shiftKey) redo();
            else undo();
            return;
          }
          if (key === "y") {
            e.preventDefault();
            redo();
            return;
          }
          if (key === "b" && !e.shiftKey) {
            e.preventDefault();
            runExecCommand("bold");
            return;
          }
          if (key === "i" && !e.shiftKey) {
            e.preventDefault();
            runExecCommand("italic");
            return;
          }
          if (key === "x" && e.shiftKey) {
            e.preventDefault();
            runExecCommand("strikeThrough");
            return;
          }
          if (key === "e" && !e.shiftKey) {
            e.preventDefault();
            runRangeTransform((r, rng) => toggleInlineCodeOnRange(r, rng));
            return;
          }
          if (key === "k" && !e.shiftKey) {
            e.preventDefault();
            onRequestLink?.();
            return;
          }
        }

        const sel = window.getSelection();
        const activeNode = sel?.anchorNode ?? null;
        const activeEl =
          activeNode?.nodeType === Node.ELEMENT_NODE
            ? (activeNode as HTMLElement)
            : activeNode?.parentElement ?? null;
        const inCodeBlock = Boolean(activeEl?.closest(".md-codeblock pre, pre"));

        // Inside a code block: Enter inserts a literal newline, Tab inserts 2 spaces.
        if (inCodeBlock) {
          const codeRange =
            sel && sel.rangeCount > 0 ? sel.getRangeAt(0) : null;

          // Ways out of the block: Ctrl/Cmd+Enter always adds a paragraph
          // below, and the arrow keys leave the block at its first/last line.
          if (codeRange && e.key === "Enter" && mod) {
            e.preventDefault();
            const next = leaveCodeBlock(root, codeRange, {
              placement: "after",
              forceNew: true,
            });
            if (next) {
              setDomSelection(next, root, true);
              commitFromDom(false);
            }
            return;
          }

          if (
            codeRange &&
            !e.shiftKey &&
            (e.key === "ArrowDown" || e.key === "ArrowUp")
          ) {
            const placement = e.key === "ArrowDown" ? "after" : "before";
            const edge = placement === "after" ? "end" : "start";
            if (isCaretAtCodeBlockEdge(root, codeRange, edge)) {
              const next = leaveCodeBlock(root, codeRange, { placement });
              if (next) {
                e.preventDefault();
                setDomSelection(next, root, true);
                commitFromDom(false);
                return;
              }
            }
          }

          if (e.key === "Enter") {
            e.preventDefault();
            document.execCommand("insertText", false, "\n");
            commitFromDom(false);
            return;
          }
          if (e.key === "Tab") {
            e.preventDefault();
            document.execCommand("insertText", false, "  ");
            commitFromDom(false);
            return;
          }
        }

        // Live markdown block shortcuts on Space (`# `, `## `, `- `, `1. `, `> `).
        if (e.key === " " && !mod && !e.altKey) {
          // Study blocks complete on Space too: `> [!NOTE]` becomes a callout
          // and `- [ ]` becomes a checklist item.
          const liveRange =
            sel && sel.rangeCount > 0 && sel.isCollapsed
              ? sel.getRangeAt(0)
              : null;

          if (!inCodeBlock && liveRange && root.contains(liveRange.commonAncestorContainer)) {
            const calloutRange = tryConvertToCallout(root, liveRange);
            if (calloutRange) {
              e.preventDefault();
              setDomSelection(calloutRange, root, true);
              commitFromDom(false);
              return;
            }

            const taskRange = tryConvertToTaskItem(root, liveRange);
            if (taskRange) {
              e.preventDefault();
              setDomSelection(taskRange, root, true);
              commitFromDom(false);
              return;
            }
          }

          if (tryLiveBlockShortcut(root)) {
            e.preventDefault();
            return;
          }
        }

        // Convert `---` + Enter into a horizontal rule.
        if (e.key === "Enter" && !e.shiftKey && !mod && sel?.isCollapsed) {
          const block = activeEl?.closest("p, div");
          if (block && block.parentNode === root && block.textContent?.trim() === "---") {
            e.preventDefault();
            const hr = document.createElement("hr");
            hr.className = "md-hr";
            const nextP = document.createElement("p");
            nextP.className = "md-p";
            nextP.appendChild(document.createElement("br"));
            block.replaceWith(hr);
            hr.after(nextP);
            const r = document.createRange();
            r.selectNodeContents(nextP);
            r.collapse(true);
            setDomSelection(r, root, true);
            commitFromDom(false);
            return;
          }
        }

        // Keep Tab inside lists/paragraphs as soft indent instead of losing focus.
        if (e.key === "Tab" && !inCodeBlock) {
          if (activeEl?.closest("li")) {
            e.preventDefault();
            document.execCommand(e.shiftKey ? "outdent" : "indent", false);
            commitFromDom(false);
          } else if (!e.shiftKey) {
            e.preventDefault();
            document.execCommand("insertText", false, "  ");
            commitFromDom(true);
          }
        }
      },
      [
        commitFromDom,
        disabled,
        onRequestLink,
        redo,
        runExecCommand,
        runRangeTransform,
        tryLiveBlockShortcut,
        undo,
      ]
    );

    const handlePaste = useCallback(
      (e: React.ClipboardEvent<HTMLDivElement>) => {
        if (disabled) return;
        const text = e.clipboardData.getData("text/plain");
        if (!text) return;
        e.preventDefault();
        document.execCommand("insertText", false, text);
        // Pasting code into an untagged block attaches its language.
        autoTagActiveCodeBlock();
        commitFromDom(false);
      },
      [autoTagActiveCodeBlock, commitFromDom, disabled]
    );

    const handleInput = useCallback(() => {
      // Typing code into an untagged block attaches its language as soon as
      // enough signature is present.
      autoTagActiveCodeBlock();
      commitFromDom(true);
    }, [autoTagActiveCodeBlock, commitFromDom]);

    return (
      <div
        className="flex-1 min-h-0 overflow-y-auto px-6 sm:px-8 py-5"
        style={{ backgroundColor: bgColor ?? undefined }}
        onClick={(e) => {
          // Clicking empty canvas space below the content focuses the editor.
          if (e.target === e.currentTarget && editableRef.current) {
            editableRef.current.focus();
          }
        }}
      >
        <div
          id="editor-rich-canvas"
          ref={editableRef}
          contentEditable={!disabled}
          suppressContentEditableWarning
          spellCheck
          dir="auto"
          data-empty={isEmpty ? "true" : "false"}
          data-placeholder="Start writing your note..."
          onInput={handleInput}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          onMouseDown={(e) => {
            // Clicking a checklist marker toggles it. The default action is
            // prevented so the caret and the current selection survive.
            const target = e.target as HTMLElement | null;
            const checkbox = target?.closest?.(".md-task-checkbox");
            const editorRoot = editableRef.current;
            if (!checkbox || !(checkbox instanceof HTMLElement) || !editorRoot) {
              return;
            }
            if (!editorRoot.contains(checkbox)) return;
            e.preventDefault();
            if (toggleTaskCheckbox(editorRoot, checkbox)) {
              commitFromDom(false);
            }
          }}
          onMouseUp={refreshFormats}
          onKeyUp={refreshFormats}
          onFocus={refreshFormats}
          style={{
            fontSize: `${fontSize}px`,
            color: textColor ?? undefined,
            caretColor: caretColor ?? undefined,
          }}
          className="rich-editor-canvas md-prose relative mx-auto w-full max-w-[72rem] min-h-full pb-16 focus:outline-none"
        />
      </div>
    );
  }
);

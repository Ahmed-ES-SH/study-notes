"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  BlockquoteIcon,
  BoldIcon,
  BulletListIcon,
  CalloutIcon,
  ChecklistIcon,
  CodeBlockIcon,
  FontSizeIcon,
  ImageIcon,
  InlineCodeIcon,
  ItalicIcon,
  LinkIcon,
  NumberedListIcon,
  StrikethroughIcon,
  TextColorIcon,
} from "../common/Icons";
import { AnchorRect, HexColorPopover } from "../common/HexColorPopover";
import {
  ActiveEditorFormats,
  DEFAULT_ACTIVE_FORMATS,
} from "../../lib/utils/richEditorDom";
import { CALLOUT_DEFINITIONS, CalloutType } from "../../lib/utils/callouts";
import {
  AUTO_LANGUAGE_ID,
  CODE_LANGUAGE_OPTIONS,
  languageLabel,
} from "../../lib/utils/codeLanguages";
import { MarkdownEditorHandle } from "./MarkdownEditor";

export interface EditorToolbarProps {
  editorRef: React.RefObject<MarkdownEditorHandle | null>;
  onAttachImage: () => void;
  activeFormats?: ActiveEditorFormats;
  /** Controlled link popover trigger (also opened via Ctrl/Cmd+K). */
  linkPopoverOpenSignal?: number;
  disabled?: boolean;
}

/** Every language the highlighter supports, shared with the renderer. */
const CODE_LANGUAGES = CODE_LANGUAGE_OPTIONS;
const INLINE_FONT_SIZES = [
  "12px",
  "14px",
  "16px",
  "18px",
  "22px",
  "28px",
  "36px",
] as const;

export function EditorToolbar({
  editorRef,
  onAttachImage,
  activeFormats = DEFAULT_ACTIVE_FORMATS,
  linkPopoverOpenSignal = 0,
  disabled = false,
}: EditorToolbarProps) {
  // New blocks start as "auto": the editor attaches the language from the
  // code itself, and the picker can force a specific one.
  const [codeLang, setCodeLang] = useState<string>(AUTO_LANGUAGE_ID);
  const [calloutType, setCalloutType] = useState<CalloutType>("note");
  const [isColorOpen, setIsColorOpen] = useState(false);
  const [colorAnchorRect, setColorAnchorRect] = useState<AnchorRect | null>(
    null
  );

  const [isLinkOpen, setIsLinkOpen] = useState(false);
  const [linkAnchorRect, setLinkAnchorRect] = useState<AnchorRect | null>(null);
  const [linkUrl, setLinkUrl] = useState("");
  const [linkLabel, setLinkLabel] = useState("");
  const linkBtnRef = useRef<HTMLButtonElement>(null);
  const linkPanelRef = useRef<HTMLDivElement>(null);
  const prevSignalRef = useRef(linkPopoverOpenSignal);

  // Open link popover when parent signals Ctrl/Cmd+K.
  useEffect(() => {
    if (linkPopoverOpenSignal === prevSignalRef.current) return;
    prevSignalRef.current = linkPopoverOpenSignal;
    const rect = linkBtnRef.current?.getBoundingClientRect() ?? null;
    if (!rect) return;
    setLinkAnchorRect(rect);
    setLinkLabel(editorRef.current?.getSelectedText() ?? "");
    setLinkUrl("");
    setIsLinkOpen(true);
  }, [linkPopoverOpenSignal, editorRef]);

  useEffect(() => {
    if (!isLinkOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setIsLinkOpen(false);
      }
    };
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (target?.closest('[data-popover-trigger="toolbar-link"]')) return;
      if (linkPanelRef.current && !linkPanelRef.current.contains(target)) {
        setIsLinkOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mousedown", onMouseDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mousedown", onMouseDown);
    };
  }, [isLinkOpen]);

  const handleToggleColorPopover = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      if (isColorOpen) {
        setIsColorOpen(false);
        return;
      }
      setIsLinkOpen(false);
      setColorAnchorRect(e.currentTarget.getBoundingClientRect());
      setIsColorOpen(true);
    },
    [isColorOpen]
  );

  const handleInlineColorChange = useCallback(
    (color: string | null) => {
      editorRef.current?.applyInlineStyle({ color }, { focus: false });
    },
    [editorRef]
  );

  const handleInlineFontSizeChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      const next = e.target.value;
      editorRef.current?.applyInlineStyle(
        { fontSize: next ? next : null },
        { focus: true }
      );
    },
    [editorRef]
  );

  const handleOpenLinkPopover = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      if (isLinkOpen) {
        setIsLinkOpen(false);
        return;
      }
      setIsColorOpen(false);
      setLinkAnchorRect(e.currentTarget.getBoundingClientRect());
      setLinkLabel(editorRef.current?.getSelectedText() ?? "");
      setLinkUrl("");
      setIsLinkOpen(true);
    },
    [isLinkOpen, editorRef]
  );

  const handleSubmitLink = (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkUrl.trim()) return;
    editorRef.current?.insertLink(linkUrl.trim(), linkLabel.trim() || undefined);
    setIsLinkOpen(false);
  };

  const handleInlineAction = useCallback(
    (action: "bold" | "italic" | "strikethrough") => {
      if (action === "bold") editorRef.current?.toggleBold();
      else if (action === "italic") editorRef.current?.toggleItalic();
      else editorRef.current?.toggleStrikethrough();
    },
    [editorRef]
  );

  const inlineButtons: {
    action: "bold" | "italic" | "strikethrough";
    icon: React.ReactNode;
    title: string;
    active: boolean;
  }[] = [
    {
      action: "bold",
      icon: <BoldIcon size={14} />,
      title: "Bold (Ctrl+B)",
      active: activeFormats.bold,
    },
    {
      action: "italic",
      icon: <ItalicIcon size={14} />,
      title: "Italic (Ctrl+I)",
      active: activeFormats.italic,
    },
    {
      action: "strikethrough",
      icon: <StrikethroughIcon size={14} />,
      title: "Strikethrough (Ctrl+Shift+X)",
      active: activeFormats.strikethrough,
    },
  ];

  const activeColor = activeFormats.color;
  const activeFontSize = activeFormats.fontSize ?? "";

  // While the caret sits inside a callout, the selector mirrors that
  // callout's type and picking another one retitles it in place.
  const selectedCalloutType = activeFormats.calloutType ?? calloutType;

  const handleCalloutTypeChange = useCallback(
    (type: CalloutType) => {
      setCalloutType(type);
      if (activeFormats.calloutType) {
        editorRef.current?.insertCallout(type);
      }
    },
    [activeFormats.calloutType, editorRef]
  );

  return (
    <div className="sticky top-[6.5rem] z-20 w-full bg-surface-container-low/95 backdrop-blur-md border-b border-outline-variant/40 px-4 py-1.5 flex items-center gap-1 overflow-x-auto select-none">
      {/* Headings */}
      <div className="flex items-center bg-surface-container rounded p-0.5 border border-outline-variant/30">
        {(["h1", "h2", "h3"] as const).map((h, i) => {
          const isActive = activeFormats.blockType === h;
          return (
            <button
              key={h}
              type="button"
              disabled={disabled}
              onClick={() => editorRef.current?.toggleBlock(h)}
              className={`px-2 py-0.5 rounded font-mono text-[11px] transition-colors disabled:opacity-40 cursor-pointer ${
                isActive
                  ? "bg-surface-container-highest text-primary font-semibold"
                  : "text-outline hover:text-on-surface hover:bg-surface-container-high"
              }`}
              title={`Heading ${i + 1}`}
            >
              H{i + 1}
            </button>
          );
        })}
      </div>

      <Divider />

      {/* Inline styles */}
      <div className="flex items-center bg-surface-container rounded p-0.5 border border-outline-variant/30">
        {inlineButtons.map((btn) => (
          <button
            key={btn.title}
            type="button"
            disabled={disabled}
            onClick={() => handleInlineAction(btn.action)}
            className={`p-1.5 rounded transition-colors disabled:opacity-40 cursor-pointer ${
              btn.active
                ? "bg-surface-container-highest text-primary"
                : "text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high"
            }`}
            title={btn.title}
          >
            {btn.icon}
          </button>
        ))}
      </div>

      <Divider />

      {/* Visual text color & font size */}
      <div className="flex items-center gap-1 bg-surface-container rounded p-0.5 border border-outline-variant/30">
        <button
          type="button"
          disabled={disabled}
          data-popover-trigger="toolbar-text-color"
          onClick={handleToggleColorPopover}
          className={`p-1.5 rounded transition-colors disabled:opacity-40 cursor-pointer ${
            isColorOpen || activeColor
              ? "bg-surface-container-high text-on-surface"
              : "text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high"
          }`}
          title="Text color"
        >
          <TextColorIcon size={14} barColor={activeColor ?? "#388bfd"} />
        </button>

        <div
          className="flex items-center gap-1 pl-1 pr-0.5"
          title="Text font size"
        >
          <FontSizeIcon size={12} className="text-outline shrink-0" />
          <select
            value={activeFontSize}
            disabled={disabled}
            onChange={handleInlineFontSizeChange}
            aria-label="Text font size"
            className="bg-surface-container-highest text-on-surface-variant font-mono text-[10px] rounded px-1.5 py-0.5 border border-outline-variant/40 focus:outline-none focus:ring-1 focus:ring-primary cursor-pointer disabled:opacity-40"
          >
            <option value="" className="bg-surface-container text-on-surface">
              Size
            </option>
            {INLINE_FONT_SIZES.map((size) => (
              <option
                key={size}
                value={size}
                className="bg-surface-container text-on-surface"
              >
                {size}
              </option>
            ))}
            {activeFontSize &&
              !INLINE_FONT_SIZES.includes(
                activeFontSize as (typeof INLINE_FONT_SIZES)[number]
              ) && (
                <option
                  value={activeFontSize}
                  className="bg-surface-container text-on-surface"
                >
                  {activeFontSize}
                </option>
              )}
          </select>
        </div>
      </div>

      <HexColorPopover
        isOpen={isColorOpen}
        anchorRect={colorAnchorRect}
        value={activeColor}
        onChange={handleInlineColorChange}
        onClose={() => {
          setIsColorOpen(false);
          editorRef.current?.focus();
        }}
        triggerId="toolbar-text-color"
        label="Text Color"
        resetLabel="Default"
      />

      <Divider />

      {/* Code */}
      <div className="flex items-center bg-surface-container rounded p-0.5 border border-outline-variant/30">
        <button
          type="button"
          disabled={disabled}
          onClick={() => editorRef.current?.insertCodeBlock(codeLang)}
          className="flex items-center gap-1 px-2 py-0.5 rounded text-primary hover:bg-surface-container-high font-mono text-[11px] transition-colors disabled:opacity-40 cursor-pointer"
          title={`Insert code block (${
            codeLang === AUTO_LANGUAGE_ID ? "auto detect" : languageLabel(codeLang)
          })`}
        >
          <CodeBlockIcon size={13} />
          <span>Block</span>
        </button>
        <select
          value={codeLang}
          onChange={(e) => {
            const next = e.target.value;
            setCodeLang(next);
            // Changing the language while the caret sits in a code block
            // re-tags that block instead of inserting a new one.
            editorRef.current?.setCodeBlockLanguage(next);
          }}
          className="bg-surface-container-highest text-outline font-mono text-[10px] rounded px-1 py-0.5 border border-outline-variant/40 focus:outline-none focus:ring-1 focus:ring-primary cursor-pointer max-w-[6.5rem]"
          title="Code block language"
          aria-label="Code block language"
        >
          {CODE_LANGUAGES.map((lang) => (
            <option
              key={lang.id}
              value={lang.id}
              className="bg-surface-container text-on-surface"
            >
              {lang.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={disabled}
          onClick={() => editorRef.current?.toggleInlineCode()}
          className={`p-1.5 rounded transition-colors disabled:opacity-40 cursor-pointer ${
            activeFormats.inlineCode
              ? "bg-surface-container-highest text-primary"
              : "text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high"
          }`}
          title="Inline code (Ctrl+E)"
        >
          <InlineCodeIcon size={13} />
        </button>
      </div>

      <Divider />

      {/* Lists & structure */}
      <div className="flex items-center bg-surface-container rounded p-0.5 border border-outline-variant/30">
        <button
          type="button"
          disabled={disabled}
          onClick={() => editorRef.current?.toggleBulletList()}
          className={`p-1.5 rounded transition-colors disabled:opacity-40 cursor-pointer ${
            activeFormats.blockType === "ul"
              ? "bg-surface-container-highest text-primary"
              : "text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high"
          }`}
          title="Bullet list"
        >
          <BulletListIcon size={13} />
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => editorRef.current?.toggleOrderedList()}
          className={`p-1.5 rounded transition-colors disabled:opacity-40 cursor-pointer ${
            activeFormats.blockType === "ol"
              ? "bg-surface-container-highest text-primary"
              : "text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high"
          }`}
          title="Numbered list"
        >
          <NumberedListIcon size={13} />
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => editorRef.current?.toggleBlock("blockquote")}
          className={`p-1.5 rounded transition-colors disabled:opacity-40 cursor-pointer ${
            activeFormats.blockType === "blockquote"
              ? "bg-surface-container-highest text-primary"
              : "text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high"
          }`}
          title="Blockquote"
        >
          <BlockquoteIcon size={13} />
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => editorRef.current?.toggleChecklist()}
          className={`p-1.5 rounded transition-colors disabled:opacity-40 cursor-pointer ${
            activeFormats.blockType === "checklist"
              ? "bg-surface-container-highest text-primary"
              : "text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high"
          }`}
          title="Checklist"
        >
          <ChecklistIcon size={13} />
        </button>
      </div>

      <Divider />

      {/* Study callouts */}
      <div className="flex items-center bg-surface-container rounded p-0.5 border border-outline-variant/30">
        <button
          type="button"
          disabled={disabled}
          onClick={() => editorRef.current?.insertCallout(selectedCalloutType)}
          className={`flex items-center gap-1 px-2 py-0.5 rounded font-mono text-[11px] transition-colors disabled:opacity-40 cursor-pointer ${
            activeFormats.blockType === "callout"
              ? "bg-surface-container-highest text-primary"
              : "text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high"
          }`}
          title={
            activeFormats.blockType === "callout"
              ? `Change callout type to ${selectedCalloutType}`
              : `Insert ${selectedCalloutType} callout`
          }
        >
          <CalloutIcon size={13} />
          <span>Callout</span>
        </button>
        <select
          value={selectedCalloutType}
          onChange={(e) => handleCalloutTypeChange(e.target.value as CalloutType)}
          className="bg-surface-container-highest text-outline font-mono text-[10px] uppercase rounded px-1 py-0.5 border border-outline-variant/40 focus:outline-none focus:ring-1 focus:ring-primary cursor-pointer"
          title="Callout type"
          aria-label="Callout type"
        >
          {CALLOUT_DEFINITIONS.map((definition) => (
            <option
              key={definition.type}
              value={definition.type}
              className="bg-surface-container text-on-surface"
            >
              {definition.label}
            </option>
          ))}
        </select>
      </div>

      <Divider />

      {/* Inserts */}
      <div className="flex items-center gap-1">
        <button
          ref={linkBtnRef}
          type="button"
          disabled={disabled}
          data-popover-trigger="toolbar-link"
          onClick={handleOpenLinkPopover}
          className={`flex items-center gap-1 px-2 py-1 rounded font-mono text-[11px] border transition-colors disabled:opacity-40 cursor-pointer ${
            isLinkOpen
              ? "bg-surface-container-high border-primary/60 text-primary"
              : "bg-surface-container hover:bg-surface-container-high text-on-surface-variant hover:text-on-surface border-outline-variant/30"
          }`}
          title="Insert link (Ctrl+K)"
        >
          <LinkIcon size={13} />
          <span>Link</span>
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={onAttachImage}
          className="flex items-center gap-1 px-2 py-1 rounded bg-surface-container hover:bg-surface-container-high text-on-surface-variant hover:text-on-surface font-mono text-[11px] border border-outline-variant/30 transition-colors disabled:opacity-40 cursor-pointer"
          title="Attach local image"
        >
          <ImageIcon size={13} />
          <span>Image</span>
        </button>
      </div>

      {/* Portaled link insert popover */}
      {isLinkOpen &&
        linkAnchorRect &&
        typeof document !== "undefined" &&
        createPortal(
          <form
            ref={(node) => {
              linkPanelRef.current = node as unknown as HTMLDivElement;
            }}
            onSubmit={handleSubmitLink}
            style={{
              top: linkAnchorRect.bottom + 6,
              left: Math.min(
                Math.max(12, linkAnchorRect.left),
                Math.max(12, window.innerWidth - 280 - 12)
              ),
              width: 280,
            }}
            className="fixed z-50 rounded-lg bg-surface-container border border-outline-variant/70 shadow-xl p-3 space-y-2.5"
          >
            <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-outline">
              Insert Link
            </div>
            <input
              type="text"
              value={linkLabel}
              onChange={(e) => setLinkLabel(e.target.value)}
              placeholder="Display text (optional)"
              className="w-full bg-surface-container-lowest border border-outline-variant/60 rounded px-2.5 py-1.5 font-sans text-xs text-on-surface placeholder:text-text-muted focus:outline-none focus:border-primary"
            />
            <input
              type="text"
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              placeholder="Enter URL or anchor (#section)"
              autoFocus
              className="w-full bg-surface-container-lowest border border-outline-variant/60 rounded px-2.5 py-1.5 font-mono text-xs text-on-surface placeholder:text-text-muted focus:outline-none focus:border-primary"
            />
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setIsLinkOpen(false)}
                className="px-2.5 py-1 rounded bg-surface-container-high text-outline hover:text-on-surface font-mono text-[11px] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-2.5 py-1 rounded bg-primary-container hover:bg-primary text-on-primary font-mono text-[11px] font-semibold cursor-pointer"
              >
                Insert
              </button>
            </div>
          </form>,
          document.body
        )}
    </div>
  );
}

function Divider() {
  return <div className="h-4 w-px bg-outline-variant/40 mx-1 shrink-0" />;
}

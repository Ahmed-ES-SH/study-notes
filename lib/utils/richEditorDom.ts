import { renderMarkdown, sanitizeSpanStyle } from "./markdownRenderer";
import {
  CalloutMarker,
  CalloutType,
  formatCalloutMarker,
  getCalloutDefinition,
  normalizeCalloutType,
  parseCalloutMarker,
} from "./callouts";
import { isCheckedMarker } from "./taskList";
import {
  detectLanguage,
  isUntaggedLanguage,
  normalizeLanguageId,
} from "./codeLanguages";

export type EditorBlockType =
  | "p"
  | "h1"
  | "h2"
  | "h3"
  | "ul"
  | "ol"
  | "blockquote"
  | "code"
  | "callout"
  | "checklist";

export interface ActiveEditorFormats {
  bold: boolean;
  italic: boolean;
  strikethrough: boolean;
  inlineCode: boolean;
  blockType: EditorBlockType;
  color: string | null;
  fontSize: string | null;
  /** Type of the callout the caret sits in, if any. */
  calloutType: CalloutType | null;
}

export const DEFAULT_ACTIVE_FORMATS: ActiveEditorFormats = {
  bold: false,
  italic: false,
  strikethrough: false,
  inlineCode: false,
  blockType: "p",
  color: null,
  fontSize: null,
  calloutType: null,
};

export interface InlineStylePatch {
  /** `undefined` = keep existing, `null` = clear, `string` = set value. */
  color?: string | null;
  fontSize?: string | null;
}

const ZERO_WIDTH_SPACE = "\u200B";

/** Converts CSS `rgb(r, g, b)` or `#rgb`/`#rrggbb` into lowercase `#rrggbb`. */
export function cssColorToHex(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  if (/^#[0-9a-f]{3}$/i.test(trimmed)) {
    const [, r, g, b] = trimmed;
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  const rgb = trimmed.match(
    /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*[\d.]+)?\s*\)$/i
  );
  if (rgb) {
    const toHex = (n: string) =>
      Math.min(255, Math.max(0, parseInt(n, 10)))
        .toString(16)
        .padStart(2, "0");
    return `#${toHex(rgb[1])}${toHex(rgb[2])}${toHex(rgb[3])}`;
  }
  return null;
}

function readElementSpanStyle(el: HTMLElement): {
  color: string | null;
  fontSize: string | null;
} {
  const color = cssColorToHex(el.style.color || el.getAttribute("color"));
  const fontSizeRaw = el.style.fontSize?.trim() || "";
  const sanitizedSize =
    fontSizeRaw && sanitizeSpanStyle(`font-size: ${fontSizeRaw}`)
      ? fontSizeRaw.toLowerCase()
      : null;
  return { color, fontSize: sanitizedSize };
}

function formatNormalizedSpanStyle(
  color: string | null,
  fontSize: string | null
): string | null {
  const raw = [
    color ? `color: ${color}` : "",
    fontSize ? `font-size: ${fontSize}` : "",
  ]
    .filter(Boolean)
    .join("; ");
  return raw ? sanitizeSpanStyle(raw) : null;
}

// ── Markdown -> Rich Editor HTML ────────────────────────────────────

/**
 * Converts stored markdown into WYSIWYG editor HTML. Code block headers are
 * marked non-editable so typing inside code blocks only edits the code body.
 */
export function markdownToEditorHtml(
  markdown: string,
  assetSrcMap: Record<string, string> = {}
): string {
  if (!markdown.trim()) {
    return '<p class="md-p"><br></p>';
  }

  let html = renderMarkdown(markdown, assetSrcMap);
  // Code block chrome is already non-editable in the generated markup; the
  // <pre> only needs spellcheck off so code is not underlined.
  html = html.replace(/<pre><code>/g, '<pre spellcheck="false"><code>');
  // Callout chrome is chrome, not prose: the title is edited from the
  // toolbar, and the body stays editable.
  html = html.replace(
    /<div class="md-callout-header">/g,
    '<div class="md-callout-header" contenteditable="false">'
  );
  // Checklist markers are controls, never caret targets.
  html = html.replace(
    /<span class="md-task-checkbox"/g,
    '<span contenteditable="false" class="md-task-checkbox"'
  );

  if (!html.trim()) {
    return '<p class="md-p"><br></p>';
  }
  return html;
}

// ── Rich Editor DOM -> Markdown ─────────────────────────────────────

function serializeInlineChildren(node: Node): string {
  let out = "";
  node.childNodes.forEach((child) => {
    out += serializeInlineNode(child);
  });
  return out;
}

function serializeInlineNode(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return (node.textContent ?? "").replaceAll(ZERO_WIDTH_SPACE, "");
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return "";
  }

  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();

  if (tag === "br") {
    return "\n";
  }

  if (tag === "img") {
    const assetPath = el.getAttribute("data-asset-path");
    const src = assetPath || el.getAttribute("src") || "";
    const alt = el.getAttribute("alt") || "";
    return src ? `![${alt}](${src})` : "";
  }

  if (el.classList.contains("md-img-missing")) {
    const assetPath = el.getAttribute("data-asset-path");
    const alt = el.getAttribute("data-alt-text") || "";
    return assetPath ? `![${alt}](${assetPath})` : "";
  }

  const inner = serializeInlineChildren(el);

  if (tag === "strong" || tag === "b") {
    return inner ? `**${inner}**` : "";
  }
  if (tag === "em" || tag === "i") {
    return inner ? `*${inner}*` : "";
  }
  if (tag === "del" || tag === "s" || tag === "strike") {
    return inner ? `~~${inner}~~` : "";
  }
  if (tag === "code") {
    const clean = inner.replace(/`/g, "");
    return clean ? `\`${clean}\`` : "";
  }
  if (tag === "a") {
    const href = el.getAttribute("href") || "";
    return href ? `[${inner || href}](${href})` : inner;
  }
  if (tag === "span" || tag === "font") {
    if (!inner) return "";
    const { color, fontSize } = readElementSpanStyle(el);
    const safeStyle = formatNormalizedSpanStyle(color, fontSize);
    if (safeStyle) {
      return `<span style="${safeStyle}">${inner}</span>`;
    }
    return inner;
  }

  return inner;
}

function serializeCodeBlock(el: HTMLElement): string {
  const lang =
    el.querySelector(".md-codeblock-lang")?.textContent?.trim().toLowerCase() ?? "";
  const codeEl = el.querySelector("pre code") ?? el.querySelector("pre");
  const codeText = (codeEl?.textContent ?? "")
    .replaceAll(ZERO_WIDTH_SPACE, "")
    .replace(/\n$/, "");
  const fenceLang = lang === "text" ? "" : lang;
  return `\`\`\`${fenceLang}\n${codeText}\n\`\`\``;
}

// ── Study callouts & checklists ─────────────────────────────────────

/**
 * Collects the inline content of a list item, skipping nested lists and the
 * checklist control — the latter is rebuilt from the completion state.
 */
function collectListItemInline(li: HTMLElement): string {
  let out = "";
  li.childNodes.forEach((child) => {
    if (child.nodeType === Node.ELEMENT_NODE) {
      const el = child as HTMLElement;
      const tag = el.tagName.toLowerCase();
      if (tag === "ul" || tag === "ol") return;
      if (el.classList.contains("md-task-checkbox")) return;
    }
    out += serializeInlineNode(child);
  });
  return out.replace(/\n+$/g, "");
}

/**
 * Serializes a list and every nested list inside it back to Markdown.
 * Nested lists are indented by two spaces per level.
 */
function serializeList(listEl: HTMLElement, depth: number): string[] {
  const ordered = listEl.tagName.toLowerCase() === "ol";
  const parsedStart = Number.parseInt(listEl.getAttribute("start") ?? "", 10);
  let counter = Number.isFinite(parsedStart) && parsedStart > 0 ? parsedStart : 1;
  const indent = "  ".repeat(depth);
  const lines: string[] = [];

  Array.from(listEl.children).forEach((child) => {
    if (child.tagName.toLowerCase() !== "li") return;
    const li = child as HTMLElement;
    const isTask = li.classList.contains("md-task-item");
    const checked = li.getAttribute("data-checked") === "true";
    const marker = ordered ? `${counter}.` : "-";
    const taskMark = isTask ? ` [${checked ? "x" : " "}]` : "";
    const inline = collectListItemInline(li);

    const line = `${indent}${marker}${taskMark} ${inline}`;
    lines.push(inline ? line : line.trimEnd());
    counter += 1;

    Array.from(li.children).forEach((sub) => {
      const subTag = sub.tagName.toLowerCase();
      if (subTag === "ul" || subTag === "ol") {
        lines.push(...serializeList(sub as HTMLElement, depth + 1));
      }
    });
  });

  return lines;
}

/** Serializes a callout back to its GitHub/Obsidian blockquote form. */
function serializeCallout(el: HTMLElement): string {
  const type =
    normalizeCalloutType(el.getAttribute("data-callout-type") ?? "") ?? "note";
  const definition = getCalloutDefinition(type);
  const titleEl = el.querySelector(
    ":scope > .md-callout-header .md-callout-title"
  );
  const title = (titleEl?.textContent ?? "").trim();
  const customTitle = title && title !== definition.label ? title : "";
  // The marker line is a blockquote line: `> [!NOTE]`.
  const marker = `> ${formatCalloutMarker(type, customTitle)}`;

  const bodyEl = el.querySelector(":scope > .md-callout-body") as HTMLElement | null;
  const bodyMarkdown = bodyEl ? serializeBlocks(bodyEl).join("\n\n") : "";
  if (!bodyMarkdown.trim()) return marker;

  const quoted = bodyMarkdown
    .split("\n")
    .map((line) => (line.trim() ? `> ${line}` : ">"))
    .join("\n");
  return `${marker}\n${quoted}`;
}

function serializeBlockNode(node: Node): string | null {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = (node.textContent ?? "").replaceAll(ZERO_WIDTH_SPACE, "");
    return text.trim() === "" ? null : text;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return null;
  }

  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();

  if (el.classList.contains("md-callout")) {
    return serializeCallout(el);
  }
  if (el.classList.contains("md-codeblock")) {
    return serializeCodeBlock(el);
  }
  if (tag === "pre") {
    const codeText = (el.textContent ?? "")
      .replaceAll(ZERO_WIDTH_SPACE, "")
      .replace(/\n$/, "");
    return `\`\`\`\n${codeText}\n\`\`\``;
  }
  if (tag === "hr") {
    return "---";
  }

  const headingMatch = tag.match(/^h([1-6])$/);
  if (headingMatch) {
    const level = Number(headingMatch[1]);
    const text = serializeInlineChildren(el).replace(/\n+$/g, "").trim();
    return text ? `${"#".repeat(level)} ${text}` : "";
  }

  if (tag === "blockquote") {
    const inner = serializeInlineChildren(el).replace(/\n+$/g, "");
    return inner
      .split("\n")
      .map((line) => (line ? `> ${line}` : ">"))
      .join("\n");
  }

  if (tag === "ul" || tag === "ol") {
    return serializeList(el, 0).join("\n");
  }

  if (tag === "p" || tag === "div") {
    const text = serializeInlineChildren(el).replace(/\n+$/g, "");
    return text;
  }

  return serializeInlineChildren(el);
}

/** Serializes the block children of a container into Markdown blocks. */
function serializeBlocks(container: HTMLElement): string[] {
  const blocks: string[] = [];

  container.childNodes.forEach((child) => {
    const serialized = serializeBlockNode(child);
    if (serialized !== null) {
      blocks.push(serialized);
    }
  });

  // Drop trailing blank paragraphs added as typing targets.
  while (blocks.length > 0 && blocks[blocks.length - 1] === "") {
    blocks.pop();
  }

  return blocks;
}

/** Converts the rich-text editor's DOM back into clean Markdown. */
export function domToMarkdown(root: HTMLElement): string {
  return serializeBlocks(root).join("\n\n");
}

// ── Active format inspection ────────────────────────────────────────

export function inspectActiveFormats(root: HTMLElement): ActiveEditorFormats {
  if (typeof window === "undefined") return DEFAULT_ACTIVE_FORMATS;
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return DEFAULT_ACTIVE_FORMATS;

  const anchor = sel.anchorNode;
  if (!anchor || !root.contains(anchor)) return DEFAULT_ACTIVE_FORMATS;

  let bold = false;
  let italic = false;
  let strikethrough = false;
  let inlineCode = false;
  let blockType: EditorBlockType = "p";
  let color: string | null = null;
  let fontSize: string | null = null;
  let calloutEl: HTMLElement | null = null;

  let curr: Node | null = anchor;
  while (curr && curr !== root) {
    if (curr.nodeType === Node.ELEMENT_NODE) {
      const el = curr as HTMLElement;
      const tag = el.tagName.toLowerCase();

      if (!calloutEl && el.classList.contains("md-callout")) calloutEl = el;

      if (tag === "strong" || tag === "b") bold = true;
      if (tag === "em" || tag === "i") italic = true;
      if (tag === "del" || tag === "s" || tag === "strike") strikethrough = true;
      if (tag === "code" && !el.closest(".md-codeblock, pre")) inlineCode = true;

      if (blockType === "p") {
        if (
          el.classList.contains("md-callout") ||
          el.classList.contains("md-callout-body")
        ) {
          blockType = "callout";
        } else if (el.classList.contains("md-task-item")) {
          blockType = "checklist";
        } else if (el.classList.contains("md-codeblock") || tag === "pre") {
          blockType = "code";
        } else if (tag === "h1") {
          blockType = "h1";
        } else if (tag === "h2") {
          blockType = "h2";
        } else if (tag === "h3") {
          blockType = "h3";
        } else if (tag === "blockquote") {
          blockType = "blockquote";
        } else if (tag === "ul") {
          blockType = "ul";
        } else if (tag === "ol") {
          blockType = "ol";
        }
      }

      if (tag === "span" || tag === "font") {
        const style = readElementSpanStyle(el);
        if (!color && style.color) color = style.color;
        if (!fontSize && style.fontSize) fontSize = style.fontSize;
      }
    }
    curr = curr.parentNode;
  }

  return {
    bold,
    italic,
    strikethrough,
    inlineCode,
    blockType,
    color,
    fontSize,
    calloutType: calloutEl
      ? normalizeCalloutType(calloutEl.getAttribute("data-callout-type") ?? "")
      : null,
  };
}

// ── DOM Range formatting helpers ────────────────────────────────────

function findNearestStyledSpan(node: Node | null, root: HTMLElement): HTMLElement | null {
  let curr = node;
  while (curr && curr !== root) {
    if (
      curr.nodeType === Node.ELEMENT_NODE &&
      (curr as HTMLElement).tagName.toLowerCase() === "span" &&
      (curr as HTMLElement).classList.contains("md-styled-span")
    ) {
      return curr as HTMLElement;
    }
    curr = curr.parentNode;
  }
  return null;
}

function getEffectiveSpanStyle(
  node: Node | null,
  root: HTMLElement
): { color: string | null; fontSize: string | null } {
  let color: string | null = null;
  let fontSize: string | null = null;
  let curr = node;
  while (curr && curr !== root) {
    if (
      curr.nodeType === Node.ELEMENT_NODE &&
      (curr as HTMLElement).tagName.toLowerCase() === "span"
    ) {
      const style = readElementSpanStyle(curr as HTMLElement);
      if (!color && style.color) color = style.color;
      if (!fontSize && style.fontSize) fontSize = style.fontSize;
    }
    curr = curr.parentNode;
  }
  return { color, fontSize };
}

function createStyledSpan(
  color: string | null,
  fontSize: string | null
): HTMLSpanElement {
  const span = document.createElement("span");
  span.className = "md-styled-span";
  if (color) span.style.color = color;
  if (fontSize) span.style.fontSize = fontSize;
  return span;
}

function unwrapElement(el: HTMLElement): void {
  const parent = el.parentNode;
  if (!parent) return;
  while (el.firstChild) {
    parent.insertBefore(el.firstChild, el);
  }
  parent.removeChild(el);
}

/**
 * Splits `span` so `targetChild` is isolated into its own middle span (and
 * returns that middle span). Avoids breaking surrounding sibling text styles.
 */
function isolateChildInSpan(
  span: HTMLElement,
  targetChild: Node
): HTMLElement {
  const children = Array.from(span.childNodes);
  const idx = children.indexOf(targetChild as ChildNode);
  if (idx === -1 || children.length === 1) return span;

  const { color, fontSize } = readElementSpanStyle(span);
  const parent = span.parentNode;
  if (!parent) return span;

  if (idx > 0) {
    const beforeSpan = createStyledSpan(color, fontSize);
    for (let i = 0; i < idx; i++) {
      beforeSpan.appendChild(children[i]);
    }
    parent.insertBefore(beforeSpan, span);
  }

  if (idx < children.length - 1) {
    const afterSpan = createStyledSpan(color, fontSize);
    for (let i = idx + 1; i < children.length; i++) {
      afterSpan.appendChild(children[i]);
    }
    parent.insertBefore(afterSpan, span.nextSibling);
  }

  return span;
}

function mergeAdjacentStyledSpans(container: HTMLElement): void {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_ELEMENT);
  const spans: HTMLElement[] = [];
  let node = walker.nextNode();
  while (node) {
    const el = node as HTMLElement;
    if (el.tagName.toLowerCase() === "span" && el.classList.contains("md-styled-span")) {
      spans.push(el);
    }
    node = walker.nextNode();
  }

  for (const span of spans) {
    if (!span.isConnected) continue;
    let next = span.nextSibling;
    while (
      next &&
      next.nodeType === Node.ELEMENT_NODE &&
      (next as HTMLElement).classList.contains("md-styled-span")
    ) {
      const nextEl = next as HTMLElement;
      const a = readElementSpanStyle(span);
      const b = readElementSpanStyle(nextEl);
      if (a.color === b.color && a.fontSize === b.fontSize) {
        while (nextEl.firstChild) {
          span.appendChild(nextEl.firstChild);
        }
        nextEl.remove();
        next = span.nextSibling;
      } else {
        break;
      }
    }
  }
}

/**
 * Applies `color` and/or `fontSize` visually to `range` inside `root` without
 * exposing HTML tags. Supports partial text selections, multi-element spans,
 * and collapsed-caret typing.
 */
export function applyInlineStyleToRange(
  root: HTMLElement,
  range: Range,
  patch: InlineStylePatch
): Range | null {
  if (!root.contains(range.commonAncestorContainer)) return null;

  if (range.collapsed) {
    const existingSpan = findNearestStyledSpan(range.startContainer, root);
    const inherited = getEffectiveSpanStyle(range.startContainer, root);
    const nextColor =
      patch.color !== undefined ? patch.color : inherited.color;
    const nextFontSize =
      patch.fontSize !== undefined ? patch.fontSize : inherited.fontSize;

    if (
      existingSpan &&
      (existingSpan.textContent === "" ||
        existingSpan.textContent === ZERO_WIDTH_SPACE)
    ) {
      if (!nextColor && !nextFontSize) {
        const parent = existingSpan.parentNode;
        const idx = parent
          ? Array.from(parent.childNodes).indexOf(existingSpan)
          : 0;
        existingSpan.remove();
        const nextRange = document.createRange();
        if (parent) {
          nextRange.setStart(parent, Math.min(idx, parent.childNodes.length));
          nextRange.collapse(true);
        }
        return nextRange;
      }
      existingSpan.style.color = nextColor ?? "";
      existingSpan.style.fontSize = nextFontSize ?? "";
      const nextRange = document.createRange();
      const txt = existingSpan.firstChild;
      if (txt && txt.nodeType === Node.TEXT_NODE) {
        nextRange.setStart(txt, txt.textContent?.length ?? 0);
      } else {
        nextRange.selectNodeContents(existingSpan);
      }
      nextRange.collapse(true);
      return nextRange;
    }

    if (!nextColor && !nextFontSize) {
      return range;
    }

    const span = createStyledSpan(nextColor, nextFontSize);
    const zwsp = document.createTextNode(ZERO_WIDTH_SPACE);
    span.appendChild(zwsp);
    range.insertNode(span);
    const nextRange = document.createRange();
    nextRange.setStart(zwsp, 1);
    nextRange.collapse(true);
    return nextRange;
  }

  // Non-collapsed selection: collect intersecting text nodes.
  const textNodes: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let curr = walker.nextNode();
  while (curr) {
    const textNode = curr as Text;
    const parentEl = textNode.parentElement;
    const insideCode = Boolean(parentEl?.closest(".md-codeblock, pre"));
    if (
      !insideCode &&
      textNode.length > 0 &&
      range.intersectsNode(textNode)
    ) {
      textNodes.push(textNode);
    }
    curr = walker.nextNode();
  }

  if (textNodes.length === 0) return range;

  const startContainer = range.startContainer;
  const startOffset = range.startOffset;
  const endContainer = range.endContainer;
  const endOffset = range.endOffset;

  const formattedTextNodes: Text[] = [];

  for (const originalNode of textNodes) {
    let target = originalNode;
    let sliceStart = 0;
    let sliceEnd = target.length;

    if (target === startContainer) {
      sliceStart = startOffset;
    }
    if (target === endContainer) {
      sliceEnd = endOffset;
    }

    if (sliceStart >= sliceEnd) continue;

    if (sliceEnd < target.length) {
      target.splitText(sliceEnd);
    }
    if (sliceStart > 0) {
      target = target.splitText(sliceStart);
    }

    const inherited = getEffectiveSpanStyle(target, root);
    const nextColor =
      patch.color !== undefined ? patch.color : inherited.color;
    const nextFontSize =
      patch.fontSize !== undefined ? patch.fontSize : inherited.fontSize;

    const directSpan =
      target.parentElement?.tagName.toLowerCase() === "span" &&
      target.parentElement.classList.contains("md-styled-span")
        ? target.parentElement
        : null;

    if (directSpan) {
      const isolated = isolateChildInSpan(directSpan, target);
      if (!nextColor && !nextFontSize) {
        unwrapElement(isolated);
      } else {
        isolated.style.color = nextColor ?? "";
        isolated.style.fontSize = nextFontSize ?? "";
      }
    } else if (nextColor || nextFontSize) {
      const span = createStyledSpan(nextColor, nextFontSize);
      target.parentNode?.insertBefore(span, target);
      span.appendChild(target);
    }

    formattedTextNodes.push(target);
  }

  mergeAdjacentStyledSpans(root);

  if (formattedTextNodes.length === 0) return range;
  const first = formattedTextNodes[0];
  const last = formattedTextNodes[formattedTextNodes.length - 1];
  const nextRange = document.createRange();
  nextRange.setStart(first, 0);
  nextRange.setEnd(last, last.length);
  return nextRange;
}

// ── Block & inline structural commands ──────────────────────────────

function findTopLevelBlock(node: Node | null, root: HTMLElement): HTMLElement | null {
  let curr = node;
  while (curr && curr.parentNode !== root) {
    curr = curr.parentNode;
  }
  return curr && curr.nodeType === Node.ELEMENT_NODE ? (curr as HTMLElement) : null;
}

export function toggleBlockType(
  root: HTMLElement,
  range: Range,
  target: "h1" | "h2" | "h3" | "blockquote"
): Range | null {
  let block = findTopLevelBlock(range.startContainer, root);
  if (!block) {
    // Wrap loose text node directly inside root into a paragraph first.
    const p = document.createElement("p");
    p.className = "md-p";
    if (range.startContainer.parentNode === root) {
      root.insertBefore(p, range.startContainer);
      p.appendChild(range.startContainer);
      block = p;
    } else {
      return range;
    }
  }

  if (block.classList.contains("md-codeblock") || block.tagName.toLowerCase() === "pre") {
    return range;
  }

  const currentTag = block.tagName.toLowerCase();
  const nextTag = currentTag === target ? "p" : target;

  const replacement = document.createElement(nextTag);
  if (nextTag === "p") {
    replacement.className = "md-p";
  } else if (nextTag === "blockquote") {
    replacement.className = "md-blockquote";
  } else {
    replacement.className = `md-h md-${nextTag}`;
  }

  while (block.firstChild) {
    replacement.appendChild(block.firstChild);
  }
  if (!replacement.firstChild) {
    replacement.appendChild(document.createElement("br"));
  }
  block.replaceWith(replacement);

  const nextRange = document.createRange();
  nextRange.selectNodeContents(replacement);
  nextRange.collapse(false);
  return nextRange;
}

export function toggleInlineCodeOnRange(
  root: HTMLElement,
  range: Range
): Range | null {
  if (!root.contains(range.commonAncestorContainer)) return null;

  const existingCode = (
    range.startContainer.nodeType === Node.ELEMENT_NODE
      ? (range.startContainer as HTMLElement)
      : range.startContainer.parentElement
  )?.closest("code");

  if (existingCode && root.contains(existingCode) && !existingCode.closest(".md-codeblock, pre")) {
    const text = existingCode.textContent ?? "";
    const textNode = document.createTextNode(text);
    existingCode.replaceWith(textNode);
    const nextRange = document.createRange();
    nextRange.setStart(textNode, 0);
    nextRange.setEnd(textNode, text.length);
    return nextRange;
  }

  const code = document.createElement("code");
  code.className = "md-code-inline";

  if (range.collapsed) {
    const textNode = document.createTextNode("code");
    code.appendChild(textNode);
    range.insertNode(code);
    const nextRange = document.createRange();
    nextRange.selectNodeContents(code);
    return nextRange;
  }

  const extracted = range.extractContents();
  code.textContent = extracted.textContent ?? "";
  range.insertNode(code);
  const nextRange = document.createRange();
  nextRange.selectNodeContents(code);
  return nextRange;
}

/**
 * Sets the language of a code block: the badge text (which is what gets
 * serialized into the fence) and the `data-lang` hook that drives the
 * per-language block colors.
 */
export function applyCodeBlockLanguage(block: HTMLElement, lang: string): string {
  const id = normalizeLanguageId(lang);
  block.setAttribute("data-lang", id);
  const badge = block.querySelector(".md-codeblock-lang");
  if (badge) badge.textContent = id;
  return id;
}

/**
 * Auto-attach language logic: when a code block has no language yet, guess it
 * from the code itself. Returns true when a language was attached, so the
 * caller can re-serialize the document.
 */
export function autoTagCodeBlockLanguage(block: HTMLElement): boolean {
  const badge = block.querySelector(".md-codeblock-lang");
  const current = badge?.textContent ?? block.getAttribute("data-lang") ?? "";
  if (!isUntaggedLanguage(current)) return false;

  const code =
    block.querySelector("pre code")?.textContent ??
    block.querySelector("pre")?.textContent ??
    "";
  const detected = detectLanguage(code);
  if (!detected) return false;

  applyCodeBlockLanguage(block, detected);
  return true;
}

export function insertCodeBlockAtRange(
  root: HTMLElement,
  range: Range,
  lang: string
): Range | null {
  // `auto` (or an empty language) starts untagged; the language is guessed
  // from the selected text and again while the user types code.
  const wantsAuto = lang.trim() === "" || lang.trim().toLowerCase() === "auto";
  const block = document.createElement("div");
  block.className = "md-codeblock";
  block.setAttribute("data-lang", wantsAuto ? "text" : normalizeLanguageId(lang));

  const header = document.createElement("div");
  header.className = "md-codeblock-header";
  header.setAttribute("contenteditable", "false");

  const langBadge = document.createElement("span");
  langBadge.className = "md-codeblock-lang";
  langBadge.textContent = wantsAuto ? "text" : normalizeLanguageId(lang);
  header.appendChild(langBadge);

  const pre = document.createElement("pre");
  pre.setAttribute("spellcheck", "false");
  const code = document.createElement("code");
  const selectedText = range.collapsed ? "" : range.toString();
  const codeTextNode = document.createTextNode(selectedText || " ");
  code.appendChild(codeTextNode);
  pre.appendChild(code);

  block.appendChild(header);
  block.appendChild(pre);

  if (wantsAuto) {
    autoTagCodeBlockLanguage(block);
  }

  const trailingP = document.createElement("p");
  trailingP.className = "md-p";
  trailingP.appendChild(document.createElement("br"));

  const currentTop = findTopLevelBlock(range.startContainer, root);
  if (currentTop && currentTop.parentNode === root) {
    if (
      currentTop.tagName.toLowerCase() === "p" &&
      currentTop.textContent?.trim() === ""
    ) {
      currentTop.replaceWith(block);
    } else {
      currentTop.after(block);
    }
  } else {
    root.appendChild(block);
  }
  block.after(trailingP);

  const nextRange = document.createRange();
  if (selectedText) {
    nextRange.selectNodeContents(code);
  } else {
    nextRange.setStart(codeTextNode, 0);
    nextRange.setEnd(codeTextNode, codeTextNode.length);
  }
  return nextRange;
}

export function insertLinkAtRange(
  root: HTMLElement,
  range: Range,
  url: string,
  label?: string
): Range | null {
  if (!root.contains(range.commonAncestorContainer)) return null;
  const trimmedUrl = url.trim();
  if (!trimmedUrl) return range;

  const anchor = document.createElement("a");
  anchor.className = "md-link";
  anchor.href = trimmedUrl;
  anchor.target = "_blank";
  anchor.rel = "noopener noreferrer";

  if (range.collapsed) {
    anchor.textContent = label?.trim() || trimmedUrl;
    range.insertNode(anchor);
  } else {
    const content = range.extractContents();
    if (!content.textContent?.trim() && label?.trim()) {
      anchor.textContent = label.trim();
    } else {
      anchor.appendChild(content);
    }
    range.insertNode(anchor);
  }

  const nextRange = document.createRange();
  nextRange.setStartAfter(anchor);
  nextRange.collapse(true);
  return nextRange;
}

export function insertImageAtRange(
  root: HTMLElement,
  range: Range,
  assetPath: string,
  dataUrl: string,
  alt: string
): Range | null {
  if (!root.contains(range.commonAncestorContainer)) return null;

  const img = document.createElement("img");
  img.src = dataUrl;
  img.setAttribute("data-asset-path", assetPath);
  img.alt = alt || "image";
  img.className = "md-img";

  range.deleteContents();
  range.insertNode(img);

  const nextRange = document.createRange();
  nextRange.setStartAfter(img);
  nextRange.collapse(true);
  return nextRange;
}

// ── Study callouts & checklists (editor commands) ───────────────────

const SVG_NS = "http://www.w3.org/2000/svg";

/** Builds the semantic icon of a callout as a live SVG element. */
function createCalloutIcon(type: CalloutType): SVGElement {
  const definition = getCalloutDefinition(type);
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  definition.iconPaths.forEach((d) => {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.appendChild(path);
  });
  return svg;
}

/** Builds a callout block with a non-editable header and an editable body. */
function createCalloutElement(type: CalloutType): HTMLElement {
  const definition = getCalloutDefinition(type);

  const el = document.createElement("div");
  el.className = `md-callout md-callout-${type}`;
  el.setAttribute("data-callout-type", type);

  const header = document.createElement("div");
  header.className = "md-callout-header";
  header.setAttribute("contenteditable", "false");

  const icon = document.createElement("span");
  icon.className = "md-callout-icon";
  icon.setAttribute("aria-hidden", "true");
  icon.appendChild(createCalloutIcon(type));

  const title = document.createElement("span");
  title.className = "md-callout-title";
  title.textContent = definition.label;

  header.appendChild(icon);
  header.appendChild(title);

  const body = document.createElement("div");
  body.className = "md-callout-body";

  el.appendChild(header);
  el.appendChild(body);
  return el;
}

/** Switches an existing callout to another type, keeping a custom title. */
function setCalloutType(el: HTMLElement, type: CalloutType): void {
  const previous = normalizeCalloutType(
    el.getAttribute("data-callout-type") ?? ""
  );
  const previousDefinition = previous ? getCalloutDefinition(previous) : null;
  const definition = getCalloutDefinition(type);

  const titleEl = el.querySelector(
    ":scope > .md-callout-header .md-callout-title"
  );
  const currentTitle = (titleEl?.textContent ?? "").trim();
  const customTitle =
    previousDefinition && currentTitle !== previousDefinition.label
      ? currentTitle
      : "";

  el.setAttribute("data-callout-type", type);
  el.className = `md-callout md-callout-${type}`;

  const iconEl = el.querySelector(
    ":scope > .md-callout-header .md-callout-icon"
  );
  if (iconEl) iconEl.replaceChildren(createCalloutIcon(type));
  if (titleEl) titleEl.textContent = customTitle || definition.label;
}

function isBlockLevelElement(el: HTMLElement): boolean {
  const tag = el.tagName.toLowerCase();
  return (
    tag === "ul" ||
    tag === "ol" ||
    tag === "pre" ||
    tag === "blockquote" ||
    tag === "hr" ||
    el.classList.contains("md-codeblock")
  );
}

/** Moves a block's content into a callout body, wrapping loose text in a paragraph. */
function moveBlockContentInto(body: HTMLElement, block: HTMLElement): void {
  const children = Array.from(block.childNodes);
  if (children.length === 0) {
    const p = document.createElement("p");
    p.className = "md-p";
    p.appendChild(document.createElement("br"));
    body.appendChild(p);
    return;
  }

  const hasBlockLevel = children.some(
    (child) =>
      child.nodeType === Node.ELEMENT_NODE &&
      isBlockLevelElement(child as HTMLElement)
  );

  if (hasBlockLevel) {
    children.forEach((child) => body.appendChild(child));
    return;
  }

  const p = document.createElement("p");
  p.className = "md-p";
  children.forEach((child) => p.appendChild(child));
  body.appendChild(p);
}

/**
 * Places the caret at the end of a block. An empty block is represented by a
 * trailing `<br>`; the caret belongs in front of it so typing replaces the
 * placeholder instead of opening a second line.
 */
function caretAtEndOf(container: HTMLElement): Range {
  const range = document.createRange();
  const target = container.lastElementChild ?? container;
  const placeholder = target.lastElementChild;

  if (
    target.textContent === "" &&
    placeholder?.tagName.toLowerCase() === "br"
  ) {
    range.setStart(target, 0);
    range.collapse(true);
    return range;
  }

  range.selectNodeContents(target);
  range.collapse(false);
  return range;
}

/**
 * Inserts a callout at `range`. When the current block already is a callout,
 * its type is switched instead.
 */
export function insertCalloutAtRange(
  root: HTMLElement,
  range: Range,
  type: CalloutType
): Range | null {
  const block = findTopLevelBlock(range.startContainer, root);
  if (!block) return null;

  if (block.classList.contains("md-callout")) {
    // Switching the type does not restructure the block, so the caret stays
    // exactly where the user left it.
    setCalloutType(block, type);
    return range;
  }

  const callout = createCalloutElement(type);
  const body = callout.querySelector(":scope > .md-callout-body") as HTMLElement;
  moveBlockContentInto(body, block);
  block.replaceWith(callout);
  return caretAtEndOf(body);
}

/** Builds the checkbox control that marks a list item as a checklist item. */
function createTaskCheckbox(): HTMLSpanElement {
  const checkbox = document.createElement("span");
  checkbox.className = "md-task-checkbox";
  checkbox.setAttribute("contenteditable", "false");
  checkbox.setAttribute("role", "checkbox");
  checkbox.setAttribute("tabindex", "0");
  checkbox.setAttribute("aria-checked", "false");
  checkbox.setAttribute("data-checked", "false");
  return checkbox;
}

/** Adds the checklist control to a list item. */
function setTaskState(li: HTMLElement, checked: boolean): void {
  li.classList.add("md-task-item");
  li.setAttribute("data-checked", checked ? "true" : "false");

  const parent = li.parentElement;
  if (parent) {
    const parentTag = parent.tagName.toLowerCase();
    if (parentTag === "ul" || parentTag === "ol") {
      parent.classList.add("md-tasklist");
    }
  }

  let checkbox = li.querySelector(
    ":scope > .md-task-checkbox"
  ) as HTMLElement | null;
  if (!checkbox) {
    checkbox = createTaskCheckbox();
    li.insertBefore(checkbox, li.firstChild);
  }
  checkbox.setAttribute("aria-checked", checked ? "true" : "false");
  checkbox.setAttribute("data-checked", checked ? "true" : "false");
}

/** Removes the checklist control from a list item. */
function clearTaskState(li: HTMLElement): void {
  li.classList.remove("md-task-item");
  li.removeAttribute("data-checked");
  li.querySelector(":scope > .md-task-checkbox")?.remove();
}

/** Toggles the checklist item that owns `checkbox`. */
export function toggleTaskCheckbox(
  root: HTMLElement,
  checkbox: HTMLElement
): boolean {
  const li = checkbox.closest("li");
  if (!li || !root.contains(li)) return false;
  const checked = checkbox.getAttribute("data-checked") === "true";
  setTaskState(li, !checked);
  return true;
}

/**
 * Toggles the checklist item at `index` (document order). Used to mirror a
 * click in the preview back into the editor.
 */
export function toggleTaskAtIndex(root: HTMLElement, index: number): boolean {
  const checkboxes = Array.from(root.querySelectorAll(".md-task-checkbox"));
  const checkbox = checkboxes[index];
  if (!checkbox) return false;
  return toggleTaskCheckbox(root, checkbox as HTMLElement);
}

/**
 * Converts the block at `range` into a checklist item, or back into a plain
 * list when it already is one.
 */
export function toggleChecklistAtRange(
  root: HTMLElement,
  range: Range
): Range | null {
  const block = findTopLevelBlock(range.startContainer, root);
  if (!block) return null;
  const tag = block.tagName.toLowerCase();

  if (tag === "ul" || tag === "ol") {
    const items = Array.from(block.children).filter(
      (child): child is HTMLElement => child.tagName.toLowerCase() === "li"
    );
    if (items.length === 0) return range;

    if (items.some((li) => li.classList.contains("md-task-item"))) {
      items.forEach(clearTaskState);
      block.classList.remove("md-tasklist");
      return range;
    }

    items.forEach((li) => setTaskState(li, false));
    block.classList.add("md-tasklist");
    return range;
  }

  if (tag === "p" || tag === "div") {
    const list = document.createElement("ul");
    list.className = "md-ul md-tasklist";

    const li = document.createElement("li");
    li.className = "md-li md-task-item";
    li.setAttribute("data-checked", "false");
    li.appendChild(createTaskCheckbox());

    while (block.firstChild) li.appendChild(block.firstChild);
    list.appendChild(li);
    block.replaceWith(list);

    const caret = document.createRange();
    caret.selectNodeContents(li);
    caret.collapse(false);
    return caret;
  }

  return range;
}

/** Returns the text between the start of `container` and the caret. */
function textBeforeCaret(container: Node, range: Range): string {
  const prefix = document.createRange();
  prefix.setStart(container, 0);
  prefix.setEnd(range.startContainer, range.startOffset);
  return prefix.toString();
}

/**
 * Converts the block around the caret into a callout when the text typed so
 * far is a callout marker (`[!NOTE]`).
 */
export function tryConvertToCallout(
  root: HTMLElement,
  range: Range
): Range | null {
  if (!range.collapsed) return null;

  const startEl =
    range.startContainer.nodeType === Node.ELEMENT_NODE
      ? (range.startContainer as HTMLElement)
      : range.startContainer.parentElement;
  if (!startEl) return null;

  const blockquote = startEl.closest("blockquote");
  if (blockquote && root.contains(blockquote)) {
    const marker = parseCalloutMarker(textBeforeCaret(blockquote, range));
    if (!marker) return null;
    return convertBlockToCallout(blockquote, marker, range);
  }

  const block = findTopLevelBlock(range.startContainer, root);
  if (!block) return null;
  const tag = block.tagName.toLowerCase();
  if (tag !== "p" && tag !== "div") return null;

  const marker = parseCalloutMarker(textBeforeCaret(block, range));
  if (!marker) return null;
  return convertBlockToCallout(block, marker, range);
}

function convertBlockToCallout(
  block: HTMLElement,
  marker: CalloutMarker,
  range: Range
): Range | null {
  const callout = createCalloutElement(marker.type);
  const body = callout.querySelector(":scope > .md-callout-body") as HTMLElement;

  // Strip the `[!TYPE]` marker text from the block.
  const markerRange = document.createRange();
  markerRange.setStart(block, 0);
  markerRange.setEnd(range.startContainer, range.startOffset);
  markerRange.deleteContents();

  moveBlockContentInto(body, block);
  block.replaceWith(callout);
  return caretAtEndOf(body);
}

/** Locates the fenced code block that holds the caret, if any. */
function codeBlockAtRange(
  root: HTMLElement,
  range: Range
): { block: HTMLElement; codeEl: HTMLElement } | null {
  const startEl =
    range.startContainer.nodeType === Node.ELEMENT_NODE
      ? (range.startContainer as HTMLElement)
      : range.startContainer.parentElement;
  if (!startEl) return null;

  const pre = startEl.closest("pre");
  if (!pre || !root.contains(pre)) return null;

  const codeEl = (pre.querySelector("code") ?? pre) as HTMLElement;
  const block = (pre.closest(".md-codeblock") ?? pre) as HTMLElement;
  return { block, codeEl };
}

/**
 * True when the caret sits on the first/last line of a code block, so the
 * arrow keys can leave the block instead of being trapped inside it.
 */
export function isCaretAtCodeBlockEdge(
  root: HTMLElement,
  range: Range,
  edge: "start" | "end"
): boolean {
  if (!range.collapsed) return false;
  const found = codeBlockAtRange(root, range);
  if (!found || !found.codeEl.contains(range.startContainer)) return false;

  const probe = document.createRange();
  probe.selectNodeContents(found.codeEl);
  if (edge === "end") {
    probe.setStart(range.startContainer, range.startOffset);
  } else {
    probe.setEnd(range.startContainer, range.startOffset);
  }
  return probe.toString().replaceAll(ZERO_WIDTH_SPACE, "").trim() === "";
}

/**
 * Moves the caret out of the code block that holds `range`, either into the
 * neighbouring paragraph or into a fresh one placed above/below the block.
 * Returns the new caret range, or null when the caret is not in a code block.
 */
export function leaveCodeBlock(
  root: HTMLElement,
  range: Range,
  options: { placement?: "after" | "before"; forceNew?: boolean } = {}
): Range | null {
  const found = codeBlockAtRange(root, range);
  if (!found) return null;

  const placement = options.placement ?? "after";
  const forceNew = options.forceNew ?? false;
  const block = found.block;
  const sibling =
    placement === "after" ? block.nextElementSibling : block.previousElementSibling;

  let target: HTMLElement;
  if (!forceNew && sibling instanceof HTMLElement && sibling.tagName === "P") {
    target = sibling;
  } else {
    const p = document.createElement("p");
    p.className = "md-p";
    p.appendChild(document.createElement("br"));
    if (placement === "after") block.after(p);
    else block.before(p);
    target = p;
  }

  const caret = document.createRange();
  caret.selectNodeContents(target);
  caret.collapse(placement === "after");
  return caret;
}

/**
 * Converts the list item around the caret into a checklist item when the text
 * typed so far is a task marker (`[ ]`, `[x]`).
 */
export function tryConvertToTaskItem(
  root: HTMLElement,
  range: Range
): Range | null {
  if (!range.collapsed) return null;

  const startEl =
    range.startContainer.nodeType === Node.ELEMENT_NODE
      ? (range.startContainer as HTMLElement)
      : range.startContainer.parentElement;
  if (!startEl) return null;

  const li = startEl.closest("li");
  if (!li || !root.contains(li)) return null;
  if (li.classList.contains("md-task-item")) return null;

  const match = /^\[([ xX])\]$/.exec(textBeforeCaret(li, range).trim());
  if (!match) return null;

  const markerRange = document.createRange();
  markerRange.setStart(li, 0);
  markerRange.setEnd(range.startContainer, range.startOffset);
  markerRange.deleteContents();

  setTaskState(li, isCheckedMarker(match[1]));

  const caret = document.createRange();
  const checkbox = li.querySelector(":scope > .md-task-checkbox");
  if (checkbox) caret.setStartAfter(checkbox);
  else caret.setStart(li, 0);
  caret.collapse(true);
  return caret;
}

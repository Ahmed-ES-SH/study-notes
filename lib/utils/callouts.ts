/**
 * Study callout (admonition) metadata shared by the markdown renderer, the
 * rich-editor DOM layer and the editor toolbar.
 *
 * The on-disk format is GitHub/Obsidian compatible:
 *
 * ```md
 * > [!NOTE]
 * > Optional custom title
 * > Body content
 * ```
 *
 * The marker line carries the type; everything after it is the callout body.
 */

export type CalloutType = "note" | "tip" | "warning" | "important" | "caution";

export interface CalloutDefinition {
  type: CalloutType;
  /** Title used when the marker line carries no custom title. */
  label: string;
  /** CSS custom property holding this type's accent colour. */
  accentVar: string;
  /** Stroke path data (24x24 viewBox) for the semantic icon. */
  iconPaths: string[];
}

export const CALLOUT_DEFINITIONS: readonly CalloutDefinition[] = [
  {
    type: "note",
    label: "Note",
    accentVar: "--color-accent-cobalt",
    iconPaths: [
      "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z",
      "M12 16v-4",
      "M12 8h.01",
    ],
  },
  {
    type: "tip",
    label: "Tip",
    accentVar: "--color-accent-green",
    iconPaths: [
      "M9 18h6",
      "M10 22h4",
      "M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.4 1 2.3h6c0-.9.4-1.8 1-2.3A7 7 0 0 0 12 2z",
    ],
  },
  {
    type: "warning",
    label: "Warning",
    accentVar: "--color-accent-amber",
    iconPaths: [
      "M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z",
      "M12 9v4",
      "M12 17h.01",
    ],
  },
  {
    type: "important",
    label: "Important",
    accentVar: "--color-accent-violet",
    iconPaths: [
      "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z",
      "M12 8v4",
      "M12 16h.01",
    ],
  },
  {
    type: "caution",
    label: "Caution",
    accentVar: "--color-accent-rose",
    iconPaths: [
      "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z",
      "M15 9l-6 6",
      "M9 9l6 6",
    ],
  },
];

const DEFINITIONS_BY_TYPE = new Map<CalloutType, CalloutDefinition>(
  CALLOUT_DEFINITIONS.map((definition) => [definition.type, definition])
);

/** Marker syntax shared by GitHub and Obsidian: `[!NOTE]`. */
const CALLOUT_MARKER_RE = /^\[!([A-Za-z]+)\]\s*(.*)$/;

export interface CalloutMarker {
  type: CalloutType;
  /** Custom title taken from the marker line, or "" to use the default label. */
  title: string;
}

function isCalloutType(value: string): value is CalloutType {
  return DEFINITIONS_BY_TYPE.has(value.trim().toLowerCase() as CalloutType);
}

export function getCalloutDefinition(type: CalloutType): CalloutDefinition {
  return DEFINITIONS_BY_TYPE.get(type) ?? CALLOUT_DEFINITIONS[0];
}

/** Normalises a user-typed marker word such as `NOTE`, `note` or `Warning`. */
export function normalizeCalloutType(value: string): CalloutType | null {
  const candidate = value.trim().toLowerCase();
  return isCalloutType(candidate) ? candidate : null;
}

/**
 * Parses the first line of a blockquote. Returns `null` when the line is not
 * a callout marker, which lets the caller fall back to a plain blockquote.
 */
export function parseCalloutMarker(line: string): CalloutMarker | null {
  const match = CALLOUT_MARKER_RE.exec(line.trim());
  if (!match) return null;
  const type = normalizeCalloutType(match[1]);
  if (!type) return null;
  return { type, title: match[2].trim() };
}

/** Rebuilds a marker line from a type and an optional custom title. */
export function formatCalloutMarker(type: CalloutType, title: string): string {
  const clean = title.trim();
  const marker = `[!${type.toUpperCase()}]`;
  return clean ? `${marker} ${clean}` : marker;
}

/** Inline SVG markup for a callout's semantic icon. */
export function calloutIconSvg(type: CalloutType): string {
  const definition = getCalloutDefinition(type);
  const paths = definition.iconPaths
    .map((d) => `<path d="${d}" />`)
    .join("");
  return (
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" ` +
    `stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`
  );
}

# Phase 11.3: Coding Study Blocks & Syntax Highlighting

## 1. Study Callout Blocks (Admonitions)

- **Supported Types:**
  - `Note` (Cobalt)
  - `Tip` (Emerald)
  - `Warning` (Amber)
  - `Important` (Violet)
  - `Caution` (Rose)

- **WYSIWYG Representation:**
  - Add a toolbar **Callout** selector.
  - Support Markdown shortcuts:
    - `> [!NOTE]`
    - `> [!TIP]`
    - `> [!WARNING]`
    - `> [!IMPORTANT]`
    - `> [!CAUTION]`
  - Convert shortcuts into styled callout blocks when the user completes the trigger.
  - Render callouts inside `#editor-rich-canvas` as editable cards with:
    - Semantic icons.
    - Colored accent borders.
    - Consistent typography and spacing.
    - Editable body content.
  - Support nested lists, inline formatting, and code inside callouts.
  - Preserve callout content and type during editing and serialization.

- **Markdown Compatibility & Round-Trip:**
  - Serialize callouts into GitHub/Obsidian-compatible blockquotes.
  - Support nested callouts where possible without corrupting Markdown structure.
  - Ensure `domToMarkdown` and `markdownToEditorHtml` preserve callout types and content.
  - Ensure `markdownRenderer.ts` renders the same visual structure as the editor.

## 2. Interactive Study Checklists

- **WYSIWYG Task Lists:**
  - Add a toolbar **Checklist** button.
  - Support shortcuts:
    - `- [ ] `
    - `- [x] `
    - `- [X] `
  - Convert recognized Markdown syntax into interactive checkboxes.
  - Support nested task lists and mixed ordered/unordered lists.

- **Interactive Behavior:**
  - Clicking a checkbox inside the editor or Preview toggles its completion state.
  - Completed items use dimmed text and optional strikethrough styling.
  - Checkbox state must remain synchronized across:
    - Rich Editor.
    - Markdown Preview.
    - Serialized Markdown.
  - Preserve list indentation and nesting when toggling items.
  - Checkbox interaction must not unexpectedly move the caret or destroy the current selection.

- **Persistence:**
  - Serialize checked items as `- [x]`.
  - Serialize unchecked items as `- [ ]`.
  - Ensure repeated edit/serialize cycles do not duplicate list markers or lose completion states.

## 3. Expanded Offline Syntax Highlighting

- **Language Support (`markdownRenderer.ts`):**
  - Expand offline syntax highlighting to support:
    - Bash / Shell.
    - Go.
    - JSON.
    - YAML.
    - HTML.
    - CSS.
    - C.
    - C++.
  - Retain existing support for:
    - JavaScript.
    - TypeScript.
    - Rust.
    - Python.
    - SQL.

- **Tokenizer Requirements:**
  - Use deterministic, offline-compatible tokenization.
  - Prefer an existing lightweight local highlighting library if already available and compatible with the project.
  - Avoid fragile, overlapping regex rules.
  - Preserve exact source text, whitespace, tabs, and line breaks.
  - Escape HTML before inserting highlighted output.
  - Never execute code blocks or interpret their contents as HTML.
  - Provide graceful fallback to plain text for unsupported languages.

- **Highlighting Coverage:**
  - Bash: commands, flags, variables, strings, comments, pipes, and operators.
  - Go: keywords, types, functions, strings, comments, and operators.
  - JSON: keys, strings, numbers, booleans, and null.
  - YAML: keys, values, strings, comments, and document separators.
  - HTML: tags, attributes, strings, and comments.
  - CSS: selectors, properties, values, units, and comments.
  - C/C++: keywords, types, functions, strings, preprocessor directives, and comments.

## 4. Code Block Metadata & Study Annotations

- **Filename Metadata:**
  - Support optional filenames in fenced code headers.
  - Example:
    ```ts:src/hooks/useAuth.ts
    export function useAuth() {}
    ```
  - Display filenames in `.md-codeblock-header`.
  - Preserve language and filename independently.
  - Support filenames containing directories, dots, hyphens, and underscores.

- **Highlighted Lines:**
  - Support optional line ranges in fence metadata.
  - Examples:

    ```rust {3}

    ```

    ```rust {3,5-7}

    ```

  - Highlight specified lines in the rendered code block.
  - Support multiple individual lines and ranges.
  - Validate ranges and ignore invalid or out-of-bounds values safely.
  - Preserve original line numbering and source content.

- **Code Block Actions:**
  - Add a Copy Code button.
  - Copy the original source without syntax-highlighting markup.
  - Ensure copied code preserves exact indentation and whitespace.
  - Keep filename and language metadata out of copied source.
  - Provide clear copy feedback.

---

# Phase 11.4: Rich Editor UX Polish & Verification

## 1. Caret-Preserving Undo / Redo

- **History Snapshot Improvements (`MarkdownEditor.tsx`):**
  - Extend `HistorySnapshot` to preserve:
    - Document content.
    - Active block identifier or stable block reference.
    - Character offset within the block.
    - Selection anchor and focus offsets.
    - Selection direction where supported.
  - Restore the exact caret position or selected range after:
    - `Ctrl + Z`.
    - `Ctrl + Shift + Z`.
    - `Ctrl + Y`.

- **History Reliability:**
  - Preserve selection across formatting operations.
  - Preserve selection when inserting or removing blocks.
  - Prevent duplicate history entries for unchanged content.
  - Group continuous typing into reasonable history transactions.
  - Ensure undo/redo does not trigger recursive history updates.
  - Handle deleted or structurally modified blocks with safe fallback restoration.
  - Avoid unnecessary full-document DOM reconstruction.

## 2. Floating Selection Quick-Format Toolbar

- **Selection Detection:**
  - Display a floating toolbar when a non-collapsed text selection exists inside editable prose.
  - Do not display it when:
    - The selection is inside a code block.
    - The selection is outside `#editor-rich-canvas`.
    - The editor is not editable.
    - The selection is collapsed.

- **Toolbar Actions:**
  - Bold.
  - Italic.
  - Inline Code.
  - Text Color.
  - Font Size.
  - Insert / Edit Link.

- **Interaction Requirements:**
  - Render using a portal.
  - Position relative to the selected text.
  - Prevent toolbar interaction from unintentionally destroying the active selection.
  - Preserve selection bookmarks before executing formatting actions.
  - Recalculate position on scrolling and resizing.
  - Keep the toolbar inside the viewport.
  - Hide it when the selection becomes invalid or the user clicks outside.
  - Support keyboard navigation and accessible labels.

## 3. Keyboard Block Reordering

- **Keyboard Shortcuts:**
  - `Alt + ArrowUp`: Move the active block upward.
  - `Alt + ArrowDown`: Move the active block downward.

- **Supported Blocks:**
  - Paragraphs.
  - Headings.
  - List items.
  - Code blocks.
  - Callout blocks.
  - Other supported top-level editor blocks.

- **Reordering Rules:**
  - Preserve complete block contents and formatting.
  - Preserve nested list structures.
  - Prevent moving a child block outside its parent accidentally.
  - Preserve the active selection and caret after movement.
  - Avoid invalid DOM structures.
  - Integrate block movement with Undo / Redo.
  - Prevent browser default behavior when the shortcut is handled.

## 4. Editor Status Bar

- **Compact Footer Bar:**
  Display live editor statistics at the bottom of the editor pane.

- **Statistics:**
  - Word Count.
  - Character Count.
  - Code Block Count.
  - Active Block Type:
    - Paragraph.
    - H1 / H2 / H3.
    - List.
    - Checklist.
    - Callout.
    - Code: TS / JS / etc.
  - Estimated Reading Time.

- **Behavior:**
  - Update statistics efficiently after document changes.
  - Avoid unnecessary full-document recalculations on every keystroke.
  - Handle empty documents correctly.
  - Exclude hidden editor metadata from counts.
  - Use consistent reading-speed assumptions.
  - Respect the application's RTL/LTR direction.

## 5. Additional Editor Productivity Improvements

- **List Indentation:**
  - `Tab`: Increase indentation for the active list item.
  - `Shift + Tab`: Decrease indentation.
  - Preserve nested list structure.
  - Prevent focus from leaving the editor unexpectedly.

- **Multi-line Editing:**
  - Support indentation and outdentation for selected multiple lines.
  - Preserve line breaks and selection ranges.
  - Avoid modifying text inside unrelated blocks.

- **Selection & Formatting:**
  - Preserve selection when applying inline formatting.
  - Support repeated formatting operations without losing the active range.
  - Ensure toolbar interactions do not cause unexpected caret jumps.

- **Keyboard Accessibility:**
  - Provide predictable keyboard navigation.
  - Avoid conflicting with browser and operating-system shortcuts.
  - Ensure all toolbar actions are keyboard accessible.

---

# Phase 11.5: Quality Gates & Automated Verification

## 1. Strict Offline Compliance (FR-11)

- **Zero Network Dependency:**
  - No runtime `fetch`.
  - No `XMLHttpRequest`.
  - No WebSocket connections.
  - No remote fonts.
  - No external scripts or stylesheets.
  - No remote syntax-highlighting dependencies.
  - No runtime CDN dependencies.

- **Verification:**
  - Add `pnpm check:offline`.
  - Include PowerShell-compatible static checks.
  - Configure Tauri CSP with:
    - `connect-src 'none'`.
    - Appropriate local-only resource policies.
  - Verify all highlighting assets and editor dependencies are bundled locally.
  - Ensure the application works without an internet connection.

## 2. Lint & Type Safety

- Run:
  - `pnpm lint`
  - `pnpm exec tsc --noEmit`

- Requirements:
  - Zero ESLint errors.
  - Zero ESLint warnings.
  - No TypeScript errors.
  - Resolve React Hooks violations, including:
    - `react-hooks/refs`.
    - `react-hooks/set-state-in-effect`.
  - Avoid unnecessary `any` types and unsafe type assertions.
  - Keep editor state and DOM manipulation properly typed.

## 3. Static Export Build

- Run:
  - `pnpm build`
  - On Windows, if required:
    `pnpm exec next build --webpack`

- Requirements:
  - Successful static export into `./out`.
  - All routes compile successfully.
  - Resolve Suspense requirements.
  - No runtime dependency on remote services.
  - Verify the production build works inside the Tauri environment.

## 4. Markdown Round-Trip Tests

- Add automated Node.js tests covering:

  **Block Elements:**
  - Headings.
  - Paragraphs.
  - Nested lists.
  - Ordered and unordered lists.
  - Blockquotes.
  - Callouts.
  - Nested callouts where supported.
  - Interactive checklists.
  - Code blocks.

  **Inline Elements:**
  - Bold.
  - Italic.
  - Inline code.
  - Links.
  - Text colors.
  - Font sizes.

  **Media:**
  - Images.
  - Local image references using `data-asset-path`.

  **Code Preservation:**
  - Multi-line code blocks.
  - Exact ASCII spaces.
  - Tabs.
  - Leading indentation.
  - Trailing spaces where applicable.
  - Highlighted line metadata.
  - Filename metadata.

- **Critical Invariants:**
  - No duplicated Markdown markers.
  - No lost content.
  - No unexpected HTML entities.
  - No `\u00A0` corruption of code indentation.
  - No accidental conversion of code content into HTML.
  - No loss of checklist completion states.
  - No loss of callout types.
  - Repeated round-trips must remain stable.

## 5. Editor Interaction Tests

- Verify:
  - Undo / Redo restores document content and selection.
  - Formatting preserves the selected range.
  - Floating toolbar positioning remains correct during scrolling.
  - Checklist toggling preserves editor state.
  - Block reordering preserves content and selection.
  - Nested lists maintain valid structure.
  - Keyboard shortcuts do not conflict with normal typing.
  - Editor and Preview remain synchronized.

## 6. Final Acceptance Criteria

- All supported Markdown elements survive repeated round-trips.
- Editor and Preview produce consistent output.
- No content corruption during formatting or reordering.
- No caret jumps during normal editing operations.
- No network access is required.
- No lint, TypeScript, or build errors.
- All automated tests pass.
- Existing editor functionality remains intact.

**Implementation Rule:**
Do not rewrite the entire editor architecture as part of these phases. Reuse existing components and utilities, isolate new functionality, and preserve backward compatibility with existing notes.

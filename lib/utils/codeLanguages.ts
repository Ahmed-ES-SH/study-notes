/**
 * Registry of every code-block language the app understands: canonical id,
 * display label, aliases accepted in a fence (` ```ts ` / ` ```typescript `)
 * and content-based detection used by the editor's auto-language logic.
 *
 * Everything here is offline and dependency-free.
 */

export interface CodeLanguageOption {
  id: string;
  label: string;
}

/** `[id, label, aliases]` — the id is what we write into the fence. */
const LANGUAGE_TABLE: Array<[string, string, string[]]> = [
  ["javascript", "JavaScript", ["js", "jsx", "mjs", "cjs", "node"]],
  ["typescript", "TypeScript", ["ts", "tsx"]],
  ["json", "JSON", ["jsonc", "json5"]],
  ["html", "HTML", ["htm", "xhtml", "vue", "svelte"]],
  ["css", "CSS", ["scss", "sass", "less", "stylus"]],
  ["rust", "Rust", ["rs"]],
  ["python", "Python", ["py", "python3"]],
  ["go", "Go", ["golang"]],
  ["java", "Java", []],
  ["kotlin", "Kotlin", ["kt", "kts"]],
  ["swift", "Swift", []],
  ["c", "C", []],
  ["cpp", "C++", ["c++", "cc", "cxx", "hpp"]],
  ["csharp", "C#", ["cs", "c#", "dotnet"]],
  ["php", "PHP", []],
  ["ruby", "Ruby", ["rb"]],
  ["sql", "SQL", ["sqlite", "postgres", "postgresql", "mysql"]],
  ["bash", "Bash", ["sh", "shell", "zsh", "console", "terminal"]],
  ["powershell", "PowerShell", ["ps1", "pwsh"]],
  ["yaml", "YAML", ["yml"]],
  ["toml", "TOML", []],
  ["ini", "INI", ["conf", "config", "env", "dotenv"]],
  ["markdown", "Markdown", ["md", "mdx"]],
  ["lua", "Lua", []],
  ["haskell", "Haskell", ["hs"]],
  ["elixir", "Elixir", ["ex", "exs"]],
  ["erlang", "Erlang", ["erl"]],
  ["scala", "Scala", []],
  ["dart", "Dart", []],
  ["r", "R", ["rscript"]],
  ["perl", "Perl", ["pl"]],
  ["docker", "Dockerfile", ["dockerfile"]],
  ["makefile", "Makefile", ["make", "mk"]],
  ["nix", "Nix", []],
  ["graphql", "GraphQL", ["gql"]],
  ["diff", "Diff", ["patch"]],
  ["zig", "Zig", []],
  ["assembly", "Assembly", ["asm", "nasm"]],
  ["text", "Plain text", ["plaintext", "plain", "txt", "none"]],
];

const ALIAS_TO_ID = new Map<string, string>();
LANGUAGE_TABLE.forEach(([id, , aliases]) => {
  ALIAS_TO_ID.set(id, id);
  aliases.forEach((alias) => ALIAS_TO_ID.set(alias, id));
});

const ID_TO_LABEL = new Map<string, string>(
  LANGUAGE_TABLE.map(([id, label]) => [id, label])
);

/** Picker id that asks the editor to guess the language from the code. */
export const AUTO_LANGUAGE_ID = "auto";

/**
 * Languages offered in the toolbar picker: auto-detect first, plain text
 * last, everything else alphabetically.
 */
export const CODE_LANGUAGE_OPTIONS: CodeLanguageOption[] = [
  { id: AUTO_LANGUAGE_ID, label: "Auto detect" },
]
  .concat(
    LANGUAGE_TABLE.filter(([id]) => id !== "text")
      .map(([id, label]) => ({ id, label }))
      .sort((a, b) => a.label.localeCompare(b.label))
  )
  .concat([{ id: "text", label: ID_TO_LABEL.get("text") ?? "Plain text" }]);

/**
 * Maps a fence language or alias to its canonical id. Unknown languages are
 * returned lowercased so their badge still shows what the author wrote.
 */
export function normalizeLanguageId(lang: string): string {
  const key = lang
    .trim()
    .toLowerCase()
    .replace(/^language-/, "")
    .replace(/^\./, "");
  if (!key) return "text";
  return ALIAS_TO_ID.get(key) ?? key;
}

/** Human label for a language (`""` → "Plain text"). */
export function languageLabel(lang: string): string {
  const id = normalizeLanguageId(lang);
  return ID_TO_LABEL.get(id) ?? id;
}

/** True when the fence language is empty or an explicit "no language". */
export function isUntaggedLanguage(lang: string): boolean {
  const id = normalizeLanguageId(lang);
  return id === "text";
}

type Detector = { id: string; test: RegExp };

/**
 * Ordered signature checks: the first match wins. Each pattern targets markup
 * that a language almost never shares with another one.
 */
const DETECTORS: Detector[] = [
  { id: "html", test: /<!DOCTYPE\s+html|<html[\s>]|<\/?(?:head|body|div|span|section|ul|table)[\s>]/i },
  { id: "php", test: /<\?php/i },
  { id: "diff", test: /^(?:diff --git|@@ -\d)/m },
  {
    id: "docker",
    test: /^(?:FROM|RUN|CMD|COPY|ENTRYPOINT|WORKDIR|EXPOSE)\s+\S+/m,
  },
  { id: "bash", test: /^#!\s*\S*\/(?:ba|z|k)?sh\b/m },
  { id: "powershell", test: /^\s*(?:Get-\w+|Write-Host|Set-\w+)\b|^#requires/m },
  {
    id: "python",
    test: /^\s*(?:from\s+[\w.]+\s+import\s+|def\s+\w+\s*\(|import\s+[\w.]+$)/m,
  },
  {
    id: "rust",
    test: /^\s*(?:use\s+(?:std|crate|super)::|pub\s+fn\s|fn\s+main\s*\(|impl\s+\w+|#\[derive\()/m,
  },
  { id: "zig", test: /@import\s*\(|^\s*pub\s+fn\s+\w+\s*\([^)]*\)\s*\w+\s*\{/m },
  { id: "go", test: /^\s*package\s+\w+\s*$|^\s*func\s+\w+\s*\(/m },
  {
    id: "csharp",
    test: /^\s*using\s+System(?:\.\w+)*;|^\s*namespace\s+[\w.]+\s*\{/m,
  },
  {
    id: "cpp",
    test: /#include\s*<(?:iostream|vector|string|map|memory|algorithm)>|\bstd::|^\s*template\s*</m,
  },
  { id: "c", test: /^\s*#include\s*<[\w/]+\.h>|^\s*int\s+main\s*\(/m },
  {
    id: "java",
    test: /^\s*(?:public|private|protected)\s+(?:static\s+)?(?:final\s+)?(?:class|interface)\s+\w+|^\s*import\s+java\./m,
  },
  { id: "kotlin", test: /^\s*(?:fun\s+main\s*\(|val\s+\w+\s*=|data\s+class\s+\w+)/m },
  { id: "swift", test: /^\s*import\s+(?:Swift|Foundation|UIKit|SwiftUI)\b|^\s*func\s+\w+\([^)]*\)\s*->/m },
  { id: "scala", test: /^\s*(?:object\s+\w+\s*\{|def\s+main\s*\()/m },
  { id: "dart", test: /^\s*import\s+'package:|\bvoid\s+main\s*\(\s*\)/m },
  { id: "ruby", test: /^\s*(?:def\s+\w+[?!]?\s*$|class\s+\w+\s*<\s*\w+|require\s+['"])|\bputs\s|\bdo\s*\|/m },
  { id: "elixir", test: /^\s*defmodule\s|^\s*defp?\s+\w+|\|>/m },
  { id: "erlang", test: /^\s*-(?:module|record|spec|behaviou?r)\s*\(/m },
  { id: "haskell", test: /^\s*(?:module\s+[\w.]+\s+where|import\s+qualified)\b|\w+\s*::\s*[A-Z][\w.\[\] ]*$/m },
  { id: "perl", test: /^\s*(?:use\s+strict;|use\s+warnings;|my\s+[$@%]\w+)/m },
  { id: "lua", test: /^\s*(?:local\s+\w+\s*=|function\s+[\w.:]+\s*\()/m },
  { id: "r", test: /^\s*(?:library\(\w+\)|\w+\s*<-\s*(?:function|c\())/m },
  {
    id: "sql",
    test: /^\s*(?:SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM|CREATE\s+TABLE|ALTER\s+TABLE)\b/im,
  },
  { id: "graphql", test: /^\s*(?:query|mutation|subscription|fragment)\s+\w+/m },
  { id: "nix", test: /^\s*\{\s*[\w-]+.*\}\s*:|builtins\.|with\s+import\s+<nixpkgs>/m },
  { id: "makefile", test: /^[\w%.-]+:(?:\s+[\w%.-]+)*\s*$[\s\S]*^\t\S/m },
  { id: "json", test: /^\s*[[{][\s\S]*"[^"\n]+"\s*:/m },
  { id: "css", test: /^(?:\s*[.#:@][\w-]+[^{}\n]*\{|\s*[\w-]+\s*:\s*[^;{\n]+;\s*$)/m },
  { id: "yaml", test: /^---\s*$|^\s*[\w.-]+:\s*(?:\S.*)?$/m },
  { id: "toml", test: /^\s*\[\s*[\w.-]+\s*\]\s*$|^\s*[\w.-]+\s*=\s*(?:"|'|\d|true|false|\[)/m },
  { id: "markdown", test: /^(?:#{1,6}\s+\S|\s*[-*]\s+\S)/m },
];

const JS_SHAPE = /^\s*(?:import\s+.*\s+from\s+|export\s+(?:default|const|function|class)\s|const\s+\w+\s*=\s*require\(|console\.log\()|=>/m;
const TS_SHAPE =
  /:\s*(?:string|number|boolean|void|unknown|any)\b|\binterface\s+\w+\s*\{|\bimport\s+type\b|\btype\s+\w+\s*=/;

/**
 * Guesses the language of a snippet. Returns a canonical id, or `null` when
 * no signature matches well enough to be worth tagging.
 */
export function detectLanguage(code: string): string | null {
  const text = code.replace(/\r\n/g, "\n").trim();
  if (text.length < 8) return null;

  if (TS_SHAPE.test(text)) return "typescript";
  if (JS_SHAPE.test(text)) return "javascript";

  for (const detector of DETECTORS) {
    if (detector.test.test(text)) return detector.id;
  }
  return null;
}

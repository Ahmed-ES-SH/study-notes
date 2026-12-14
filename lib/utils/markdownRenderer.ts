import { TableOfContentsItem } from "../api/types";
import { isManagedAssetPath } from "./assetPath";
import { languageLabel, normalizeLanguageId } from "./codeLanguages";
import {
  calloutIconSvg,
  CalloutMarker,
  getCalloutDefinition,
  parseCalloutMarker,
} from "./callouts";
import { isCheckedMarker, TASK_MARKER_RE } from "./taskList";

// ── Primitives ──────────────────────────────────────────────────────

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Deterministic anchor id for a heading located on `lineNumber` (0-based).
 * Shared between the preview renderer and the TOC extractor so jumps always
 * line up with rendered headings.
 */
export function headingAnchorId(lineNumber: number): string {
  return `heading-${lineNumber}`;
}

// ── Syntax highlighting (offline, regex-tokenized) ─────────────────

interface TokenRule {
  /** Sticky regex evaluated at the current scan position. */
  re: RegExp;
  cls: string;
}

const CLS = {
  comment: "text-text-muted italic",
  string: "text-accent-green",
  keyword: "text-accent-rose",
  number: "text-accent-amber",
  fn: "text-accent-cobalt",
  type: "text-accent-violet",
  punct: "text-text-secondary",
};

const STRING_RE = /`(?:\\[\s\S]|[^`\\])*`|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/y;
const NUMBER_RE = /\b0[xXbBoO][0-9a-fA-F_]+\b|\b\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?\b/y;
const FN_RE = /\b[A-Za-z_$][\w$]*(?=\s*\()/y;
const TYPE_RE = /\b[A-Z][A-Za-z0-9_]*\b/y;
const PUNCT_RE = /[{}()[\];,.:=+\-*/%!&|<>?@#^~]+/y;

/** Escapes a literal token so it can be embedded in a regex. */
function escRe(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Sticky rule from a raw pattern. `flags` may add `i` (case-insensitive) or
 * `m` (needed for `^`-anchored line rules, e.g. YAML keys).
 */
function rule(pattern: string, cls: string, flags = ""): TokenRule {
  return { re: new RegExp(pattern, `y${flags}`), cls };
}

interface LanguageSpec {
  /** Line-comment openers (`//`, `#`, `--`, `;`). */
  line?: string[];
  /** Block-comment delimiters. */
  block?: [string, string];
  keywords?: string[];
  /** Keywords are matched case-insensitively (SQL, Dockerfile). */
  caseInsensitive?: boolean;
  /** Language-specific rules, evaluated before keywords. */
  extra?: TokenRule[];
  /** Highlight `Foo(...)` as calls and `Foo` as types (default true). */
  calls?: boolean;
  /** Highlight Capitalised identifiers as types. */
  types?: boolean;
}

/** Builds the ordered token rules for one language. */
function buildRules(spec: LanguageSpec): TokenRule[] {
  const rules: TokenRule[] = [];
  if (spec.block) {
    const [open, close] = spec.block;
    rules.push(
      rule(`${escRe(open)}[\\s\\S]*?${escRe(close)}`, CLS.comment)
    );
  }
  for (const opener of spec.line ?? []) {
    rules.push(rule(`${escRe(opener)}[^\\n]*`, CLS.comment));
  }
  rules.push(...(spec.extra ?? []));
  rules.push({ re: STRING_RE, cls: CLS.string });
  if (spec.keywords?.length) {
    rules.push(
      rule(
        `\\b(?:${spec.keywords.join("|")})\\b`,
        CLS.keyword,
        spec.caseInsensitive ? "i" : ""
      )
    );
  }
  if (spec.types) rules.push({ re: TYPE_RE, cls: CLS.type });
  if (spec.calls !== false) rules.push({ re: FN_RE, cls: CLS.fn });
  rules.push({ re: NUMBER_RE, cls: CLS.number });
  rules.push({ re: PUNCT_RE, cls: CLS.punct });
  return rules;
}

const JS_KEYWORDS =
  "as|async|await|break|case|catch|class|const|continue|debugger|default|delete|do|else|enum|export|extends|false|finally|for|from|function|if|implements|import|in|instanceof|interface|let|new|null|of|private|protected|public|readonly|return|satisfies|static|super|switch|this|throw|true|try|type|typeof|undefined|var|void|while|yield";
const RUST_KEYWORDS =
  "as|async|await|break|const|continue|crate|dyn|else|enum|extern|false|fn|for|if|impl|in|let|loop|match|mod|move|mut|pub|ref|return|self|Self|static|struct|super|trait|true|type|unsafe|use|where|while";
const PY_KEYWORDS =
  "and|as|assert|async|await|break|class|continue|def|del|elif|else|except|False|finally|for|from|global|if|import|in|is|lambda|None|nonlocal|not|or|pass|raise|return|True|try|while|with|yield";
const SQL_KEYWORDS =
  "ADD|ALTER|AND|AS|ASC|BEGIN|BETWEEN|BY|CASE|CHECK|COMMIT|CREATE|CROSS|DEFAULT|DELETE|DESC|DISTINCT|DROP|ELSE|END|EXISTS|FOREIGN|FROM|FULL|GROUP|HAVING|IF|IN|INDEX|INNER|INSERT|INTO|IS|JOIN|KEY|LEFT|LIKE|LIMIT|NOT|NULL|ON|OR|ORDER|OUTER|PRIMARY|REFERENCES|RIGHT|ROLLBACK|SELECT|SET|TABLE|THEN|TRANSACTION|UNION|UPDATE|VALUES|VIEW|WHEN|WHERE|WITH";
const GO_KEYWORDS =
  "break|case|chan|const|continue|default|defer|else|fallthrough|for|func|go|goto|if|import|interface|map|package|range|return|select|struct|switch|type|var|nil|true|false";
const JAVA_KEYWORDS =
  "abstract|assert|boolean|break|byte|case|catch|char|class|const|continue|default|do|double|else|enum|extends|final|finally|float|for|if|implements|import|instanceof|int|interface|long|native|new|package|private|protected|public|return|short|static|strictfp|super|switch|synchronized|this|throw|throws|transient|try|void|volatile|while|true|false|null|var|record|sealed";
const CSHARP_KEYWORDS =
  "abstract|as|async|await|base|bool|break|byte|case|catch|char|class|const|continue|decimal|default|delegate|do|double|else|enum|event|explicit|extern|false|finally|fixed|float|for|foreach|get|if|implicit|in|int|interface|internal|is|lock|long|namespace|new|null|object|operator|out|override|params|private|protected|public|readonly|record|ref|return|sbyte|sealed|set|short|sizeof|stackalloc|static|string|struct|switch|this|throw|true|try|typeof|uint|ulong|unsafe|ushort|using|var|virtual|void|volatile|while|yield";
const C_KEYWORDS =
  "auto|break|case|char|const|continue|default|do|double|else|enum|extern|float|for|goto|if|inline|int|long|register|restrict|return|short|signed|sizeof|static|struct|switch|typedef|union|unsigned|void|volatile|while|NULL|true|false";
const CPP_KEYWORDS =
  "alignas|alignof|auto|bool|break|case|catch|char|class|const|constexpr|continue|decltype|default|delete|do|double|else|enum|explicit|export|extern|false|float|for|friend|goto|if|inline|int|long|mutable|namespace|new|nullptr|operator|private|protected|public|register|return|short|signed|sizeof|static|static_cast|struct|switch|template|this|throw|true|try|typedef|typename|union|unsigned|using|virtual|void|volatile|while";
const KOTLIN_KEYWORDS =
  "abstract|actual|annotation|as|break|by|catch|class|companion|const|constructor|continue|crossinline|data|delegate|do|else|enum|expect|external|false|final|finally|for|fun|get|if|import|in|infix|init|inline|inner|interface|internal|is|lateinit|object|open|operator|out|override|package|private|protected|public|return|sealed|set|super|suspend|tailrec|this|throw|true|try|typealias|val|var|vararg|when|where|while";
const SWIFT_KEYWORDS =
  "associatedtype|class|deinit|enum|extension|fileprivate|func|import|init|inout|internal|let|open|operator|private|protocol|public|rethrows|static|struct|subscript|typealias|var|break|case|catch|continue|default|defer|do|else|fallthrough|for|guard|if|in|repeat|return|throw|switch|where|while|as|Any|false|is|nil|self|Self|super|throws|true|try|weak|lazy";
const PHP_KEYWORDS =
  "abstract|and|array|as|break|callable|case|catch|class|clone|const|continue|declare|default|do|echo|else|elseif|empty|enddeclare|endfor|endforeach|endif|endswitch|endwhile|enum|eval|exit|extends|final|finally|fn|for|foreach|function|global|goto|if|implements|include|include_once|instanceof|insteadof|interface|isset|list|match|namespace|new|or|print|private|protected|public|readonly|require|require_once|return|static|switch|throw|trait|try|unset|use|var|while|xor|yield|true|false|null";
const RUBY_KEYWORDS =
  "alias|and|begin|break|case|class|def|defined|do|else|elsif|end|ensure|false|for|if|in|module|next|nil|not|or|redo|rescue|retry|return|self|super|then|true|undef|unless|until|when|while|yield|require|require_relative|attr_accessor|attr_reader|puts|print";
const BASH_KEYWORDS =
  "if|then|elif|else|fi|for|while|until|do|done|case|esac|function|return|local|export|readonly|declare|source|alias|unalias|set|unset|shift|exit|cd|echo|printf|read|test|sudo|git|npm|pnpm|yarn|cargo|rustc|pacman|yay|systemctl|mkdir|rm|cp|mv|ls|cat|grep|sed|awk|curl|wget|chmod|chown|tar|make";
const LUA_KEYWORDS =
  "and|break|do|else|elseif|end|false|for|function|goto|if|in|local|nil|not|or|repeat|return|then|true|until|while|require|print|pairs|ipairs";
const YAML_KEYWORDS =
  "true|false|null|yes|no|on|off|True|False|Null";
const MARKDOWN_KEYWORDS = "TODO|FIXME|NOTE|WARNING";

const RULES_BY_ID: Record<string, TokenRule[]> = {
  javascript: buildRules({
    line: ["//"],
    block: ["/*", "*/"],
    keywords: JS_KEYWORDS.split("|"),
    extra: [rule("\\b(?:document|window|console|process|module|require)\\b", CLS.type)],
    types: true,
  }),
  typescript: buildRules({
    line: ["//"],
    block: ["/*", "*/"],
    keywords: JS_KEYWORDS.split("|").concat(["declare", "keyof", "infer", "abstract", "namespace"]),
    extra: [rule("\\b(?:document|window|console|process|module|require)\\b", CLS.type)],
    types: true,
  }),
  json: buildRules({
    line: ["//"],
    keywords: ["true", "false", "null"],
    calls: false,
    extra: [rule('"[^"\\n]*"(?=\\s*:)', CLS.fn)],
  }),
  html: buildRules({
    block: ["<!--", "-->"],
    calls: false,
    extra: [
      rule("</?[A-Za-z][\\w:-]*", CLS.type),
      rule("[A-Za-z_:][\\w:.-]*(?==)", CLS.fn),
      rule("&[a-zA-Z#0-9]+;", CLS.number),
    ],
  }),
  css: buildRules({
    block: ["/*", "*/"],
    calls: false,
    extra: [
      rule("@[\\w-]+", CLS.keyword),
      rule("(?:^|[\\s,>+~])(?:[.#][\\w-]+|:{1,2}[\\w-]+)", CLS.type),
      rule("[\\w-]+(?=\\s*:)", CLS.fn),
      rule("#[0-9a-fA-F]{3,8}\\b", CLS.number),
      rule("--[\\w-]+", CLS.type),
    ],
  }),
  rust: buildRules({
    line: ["//"],
    block: ["/*", "*/"],
    keywords: RUST_KEYWORDS.split("|"),
    extra: [rule("#!?\\[[^\\]]*\\]", CLS.type), rule("'[a-z_][\\w]*(?!\\s*\\()", CLS.type), rule("![a-z]+(?=[\\s(])", CLS.fn)],
    types: true,
  }),
  python: buildRules({
    line: ["#"],
    keywords: PY_KEYWORDS.split("|"),
    extra: [
      rule("\"\"\"[\\s\\S]*?\"\"\"|'''[\\s\\S]*?'''", CLS.string),
      rule("@[\\w.]+", CLS.type),
      rule("\\b(?:self|cls)\\b", CLS.keyword),
    ],
    types: true,
  }),
  go: buildRules({
    line: ["//"],
    block: ["/*", "*/"],
    keywords: GO_KEYWORDS.split("|"),
    extra: [rule("\\b(?:fmt|os|io|net|http|strings|errors|time|context)\\b", CLS.type)],
    types: true,
  }),
  java: buildRules({
    line: ["//"],
    block: ["/*", "*/"],
    keywords: JAVA_KEYWORDS.split("|"),
    extra: [rule("@[A-Za-z][\\w.]*", CLS.type)],
    types: true,
  }),
  kotlin: buildRules({
    line: ["//"],
    block: ["/*", "*/"],
    keywords: KOTLIN_KEYWORDS.split("|"),
    extra: [rule("@[A-Za-z][\\w.]*", CLS.type)],
    types: true,
  }),
  swift: buildRules({
    line: ["//"],
    block: ["/*", "*/"],
    keywords: SWIFT_KEYWORDS.split("|"),
    extra: [rule("@[\\w]+", CLS.type)],
    types: true,
  }),
  c: buildRules({
    line: ["//"],
    block: ["/*", "*/"],
    keywords: C_KEYWORDS.split("|"),
    extra: [rule("#\\s*(?:include|define|ifdef|ifndef|endif|pragma|undef)", CLS.type)],
    types: true,
  }),
  cpp: buildRules({
    line: ["//"],
    block: ["/*", "*/"],
    keywords: CPP_KEYWORDS.split("|"),
    extra: [rule("#\\s*(?:include|define|ifdef|ifndef|endif|pragma|undef)", CLS.type), rule("\\bstd\\b", CLS.type)],
    types: true,
  }),
  csharp: buildRules({
    line: ["//"],
    block: ["/*", "*/"],
    keywords: CSHARP_KEYWORDS.split("|"),
    extra: [rule("\\[[A-Z][\\w]*(?=[\\]()])", CLS.type), rule("#\\w+", CLS.type)],
    types: true,
  }),
  php: buildRules({
    line: ["//", "#"],
    block: ["/*", "*/"],
    keywords: PHP_KEYWORDS.split("|"),
    extra: [rule("<\\?php|\\?>", CLS.type), rule("\\$[\\w]+", CLS.fn), rule("->[\\w]+", CLS.type)],
    types: true,
  }),
  ruby: buildRules({
    line: ["#"],
    keywords: RUBY_KEYWORDS.split("|"),
    extra: [rule("@@?[\\w]+", CLS.fn), rule(":\\w+", CLS.type)],
    types: true,
  }),
  sql: buildRules({
    line: ["--"],
    block: ["/*", "*/"],
    keywords: SQL_KEYWORDS.split("|"),
    caseInsensitive: true,
  }),
  bash: buildRules({
    line: ["#"],
    keywords: BASH_KEYWORDS.split("|"),
    extra: [rule("\\$\\{[^}]*\\}|\\$\\w+|\\$[0-9]", CLS.type)],
  }),
  powershell: buildRules({
    line: ["#"],
    block: ["<#", "#>"],
    keywords: ["if", "else", "elseif", "foreach", "while", "function", "param", "return", "try", "catch", "finally", "throw", "switch", "class", "begin", "process", "end", "get", "set"],
    extra: [rule("\\$\\w+", CLS.type), rule("-[A-Za-z][\\w]*", CLS.fn)],
    caseInsensitive: true,
  }),
  yaml: buildRules({
    line: ["#"],
    keywords: YAML_KEYWORDS.split("|"),
    calls: false,
    extra: [rule("^[\\s-]*[\\w.-]+(?=\\s*:)", CLS.fn, "m"), rule("^\\s*-\\s", CLS.punct, "m")],
  }),
  toml: buildRules({
    line: ["#"],
    calls: false,
    extra: [rule("^\\s*\\[+?[\\w.-]+\\]+?\\s*$", CLS.type, "m"), rule("[\\w.-]+(?=\\s*=)", CLS.fn)],
  }),
  ini: buildRules({
    line: ["#", ";"],
    calls: false,
    extra: [rule("^\\s*\\[[^\\]\\n]+\\]", CLS.type, "m"), rule("[\\w.-]+(?=\\s*=)", CLS.fn)],
  }),
  markdown: buildRules({
    calls: false,
    keywords: MARKDOWN_KEYWORDS.split("|"),
    extra: [
      rule("^#{1,6}\\s.*$", CLS.type, "m"),
      rule("`{1,3}[^\\n`]*`{1,3}", CLS.string),
      rule("\\*\\*[^\\n*]+\\*\\*", CLS.keyword),
      rule("!?\\[[^\\]\\n]*\\]\\([^)\\n]*\\)", CLS.fn),
    ],
  }),
  lua: buildRules({
    line: ["--"],
    block: ["--[[", "]]"],
    keywords: LUA_KEYWORDS.split("|"),
  }),
  haskell: buildRules({
    line: ["--"],
    block: ["{-", "-}"],
    keywords: ["case", "class", "data", "deriving", "do", "else", "if", "import", "in", "instance", "let", "module", "otherwise", "then", "type", "where"],
    types: true,
  }),
  elixir: buildRules({
    line: ["#"],
    keywords: ["do", "end", "def", "defp", "defmodule", "defstruct", "defmacro", "fn", "case", "cond", "if", "else", "unless", "when", "import", "alias", "use", "require", "true", "false", "nil"],
    extra: [rule("@[\\w]+", CLS.type), rule(":\\w+", CLS.fn)],
  }),
  erlang: buildRules({
    line: ["%"],
    keywords: ["after", "begin", "case", "catch", "end", "fun", "if", "of", "receive", "try", "when", "andalso", "orelse", "not"],
    extra: [rule("-[a-z]+", CLS.type), rule("\\b[a-z][\\w]*:", CLS.fn)],
  }),
  scala: buildRules({
    line: ["//"],
    block: ["/*", "*/"],
    keywords: ["abstract", "case", "catch", "class", "def", "do", "else", "enum", "extends", "false", "final", "finally", "for", "forSome", "if", "implicit", "import", "lazy", "match", "new", "null", "object", "override", "package", "private", "protected", "return", "sealed", "super", "this", "throw", "trait", "true", "try", "type", "val", "var", "while", "with", "yield"],
    types: true,
  }),
  dart: buildRules({
    line: ["//"],
    block: ["/*", "*/"],
    keywords: ["abstract", "as", "async", "await", "break", "case", "catch", "class", "const", "continue", "default", "do", "else", "enum", "extends", "false", "final", "finally", "for", "if", "implements", "import", "in", "is", "late", "new", "null", "override", "return", "static", "super", "switch", "this", "throw", "true", "try", "var", "void", "while", "with", "yield"],
    extra: [rule("@[\\w]+", CLS.type)],
    types: true,
  }),
  r: buildRules({
    line: ["#"],
    keywords: ["function", "if", "else", "for", "while", "repeat", "in", "next", "break", "TRUE", "FALSE", "NULL", "NA", "Inf", "NaN"],
  }),
  perl: buildRules({
    line: ["#"],
    keywords: ["my", "our", "local", "sub", "use", "package", "if", "elsif", "else", "unless", "while", "for", "foreach", "return", "print", "say", "die", "warn", "last", "next", "redo"],
    extra: [rule("[$@%][\\w]+", CLS.type)],
  }),
  docker: buildRules({
    line: ["#"],
    keywords: ["FROM", "RUN", "CMD", "LABEL", "MAINTAINER", "EXPOSE", "ENV", "ADD", "COPY", "ENTRYPOINT", "VOLUME", "USER", "WORKDIR", "ARG", "ONBUILD", "STOPSIGNAL", "HEALTHCHECK", "SHELL", "AS"],
    caseInsensitive: true,
    calls: false,
    extra: [rule("--[a-zA-Z][\\w-]*", CLS.type)],
  }),
  makefile: buildRules({
    line: ["#"],
    calls: false,
    extra: [rule("^[\\w%.-]+(?=\\s*:)", CLS.type, "m"), rule("\\$[({][^)}]*[)}]", CLS.fn), rule("^\\t\\S+", CLS.keyword, "m")],
  }),
  nix: buildRules({
    line: ["#"],
    block: ["/*", "*/"],
    keywords: ["let", "in", "with", "rec", "inherit", "if", "then", "else", "assert", "true", "false", "null"],
    extra: [rule("\\$\\{", CLS.type), rule("[a-zA-Z_][\\w-]*(?=\\s*=)", CLS.fn), rule("<[\\w./-]+>", CLS.type)],
  }),
  graphql: buildRules({
    line: ["#"],
    keywords: ["query", "mutation", "subscription", "fragment", "on", "type", "input", "enum", "scalar", "interface", "union", "implements", "extend", "schema", "directive", "true", "false", "null"],
    extra: [rule("[A-Za-z_][\\w]*(?=\\s*:)", CLS.fn), rule("@[\\w]+", CLS.type)],
  }),
  zig: buildRules({
    line: ["//"],
    keywords: ["const", "var", "fn", "pub", "return", "if", "else", "while", "for", "switch", "struct", "enum", "union", "error", "try", "catch", "defer", "async", "await", "comptime", "inline", "export", "extern", "test", "true", "false", "null", "undefined"],
    extra: [rule("@[a-zA-Z]+", CLS.type)],
    types: true,
  }),
  assembly: buildRules({
    line: [";"],
    keywords: ["mov", "lea", "push", "pop", "call", "ret", "jmp", "je", "jne", "jz", "jnz", "cmp", "test", "add", "sub", "mul", "div", "and", "or", "xor", "not", "shl", "shr", "int", "syscall", "section", "global", "db", "dw", "dd", "dq"],
    calls: false,
    extra: [rule("%?\\b(?:e?[abcd]x|e?[sd]i|e?[sb]p|r[0-9]{1,2}|rip|rsp|rbp|rax|xmm[0-9]+|x[0-9]+)\\b", CLS.type)],
  }),
};

/** Diff rules: additions green, removals red, hunks muted. */
const DIFF_RULES: TokenRule[] = [
  rule("^diff [^\\n]*|^index [^\\n]*", CLS.comment, "m"),
  rule("^@@[^\\n]*", CLS.type, "m"),
  rule("^\\+[^\\n]*", CLS.string, "m"),
  rule("^-[^\\n]*", CLS.keyword, "m"),
  rule("^ \\S[^\\n]*", CLS.punct, "m"),
];

function rulesForLanguage(lang: string): TokenRule[] {
  const id = normalizeLanguageId(lang);
  if (id === "diff") return DIFF_RULES;
  return RULES_BY_ID[id] ?? [];
}

function highlightCode(code: string, lang: string): string {
  const rules = rulesForLanguage(lang);
  if (rules.length === 0) return escapeHtml(code);

  let out = "";
  let plain = "";
  let i = 0;

  const flushPlain = () => {
    if (plain) {
      out += escapeHtml(plain);
      plain = "";
    }
  };

  while (i < code.length) {
    let matched = false;
    for (const rule of rules) {
      rule.re.lastIndex = i;
      const m = rule.re.exec(code);
      if (m && m.index === i && m[0].length > 0) {
        flushPlain();
        out += `<span class="${rule.cls}">${escapeHtml(m[0])}</span>`;
        i += m[0].length;
        matched = true;
        break;
      }
    }
    if (!matched) {
      plain += code[i];
      i += 1;
    }
  }
  flushPlain();
  return out;
}

// ── Inline markdown ─────────────────────────────────────────────────

const SAFE_URL = /^(https?:\/\/|mailto:|\/|#|\.\/)/i;

const HEX_COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const FONT_SIZE_RE = /^(\d+(?:\.\d+)?)(px|em|rem)$/i;

/**
 * Validates and normalizes an inline `<span style="...">` declaration list.
 * Only `color` (3/6-digit hex) and `font-size` (bounded `px`/`em`/`rem`) are
 * allowed; all other properties are discarded.
 */
export function sanitizeSpanStyle(rawStyle: string): string | null {
  const declarations = rawStyle.split(";");
  let safeColor: string | null = null;
  let safeFontSize: string | null = null;

  for (const decl of declarations) {
    const colonIdx = decl.indexOf(":");
    if (colonIdx === -1) continue;
    const prop = decl.slice(0, colonIdx).trim().toLowerCase();
    const val = decl.slice(colonIdx + 1).trim();
    if (!val) continue;

    if (prop === "color" && HEX_COLOR_RE.test(val)) {
      safeColor = val.toLowerCase();
    } else if (prop === "font-size") {
      const m = val.match(FONT_SIZE_RE);
      if (m) {
        const num = parseFloat(m[1]);
        const unit = m[2].toLowerCase();
        const valid =
          unit === "px" ? num >= 10 && num <= 48 : num >= 0.7 && num <= 2.5;
        if (valid) {
          safeFontSize = `${num}${unit}`;
        }
      }
    }
  }

  const parts: string[] = [];
  if (safeColor) parts.push(`color: ${safeColor}`);
  if (safeFontSize) parts.push(`font-size: ${safeFontSize}`);
  return parts.length > 0 ? parts.join("; ") : null;
}

const ESCAPED_SPAN_RE =
  /&lt;span\s+style=(?:&quot;([^\n]*?)&quot;|&#39;([^\n]*?)&#39;)&gt;((?:(?!&lt;span\b)[\s\S])*?)&lt;\/span&gt;/gi;

function restoreAllowedSpans(html: string): string {
  let current = html;
  for (let pass = 0; pass < 6; pass++) {
    let changed = false;
    const next = current.replace(
      ESCAPED_SPAN_RE,
      (match, dqStyle: string | undefined, sqStyle: string | undefined, inner: string) => {
        const safeStyle = sanitizeSpanStyle(dqStyle ?? sqStyle ?? "");
        if (!safeStyle) return match;
        changed = true;
        return `<span class="md-styled-span" style="${safeStyle}">${inner}</span>`;
      }
    );
    current = next;
    if (!changed) break;
  }
  return current;
}

function renderSafeUrl(url: string): string | null {
  const trimmed = url.trim();
  return SAFE_URL.test(trimmed) ? trimmed : null;
}

function renderInline(text: string, assetSrcMap: Record<string, string>): string {
  // 0. Escape the entire source up front so no user text can ever emit
  //    markup; the rules below only ever *wrap* already-escaped spans.
  let working = escapeHtml(text);

  // 1. Extract inline code first so it is never touched by later rules.
  const codeSpans: string[] = [];
  working = working.replace(/`([^`\n]+)`/g, (_m, code: string) => {
    codeSpans.push(`<code class="md-code-inline">${code}</code>`);
    return `\u0000${codeSpans.length - 1}\u0000`;
  });

  // 2. Images.
  working = working.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_m, alt: string, src: string) => {
    const safeAlt = alt;
    const trimmed = src.trim();
    if (isManagedAssetPath(trimmed)) {
      const resolved = assetSrcMap[trimmed];
      if (resolved) {
        return `<img src="${escapeHtml(resolved)}" data-asset-path="${escapeHtml(trimmed)}" alt="${safeAlt}" class="md-img" loading="lazy" />`;
      }
      return `<span class="md-img-missing" data-asset-path="${escapeHtml(trimmed)}" data-alt-text="${safeAlt}" role="img" aria-label="${safeAlt}"><span class="md-img-missing-icon">▢</span><span class="md-img-missing-text">${safeAlt || "Image unavailable"}</span><span class="md-img-missing-hint">asset not found on disk</span></span>`;
    }
    // The app is 100% offline — never reference remote image sources.
    return `<span class="md-img-missing" role="img" aria-label="${safeAlt}"><span class="md-img-missing-icon">▢</span><span class="md-img-missing-text">${safeAlt || "External image"}</span><span class="md-img-missing-hint">${trimmed}</span></span>`;
  });

  // 3. Links.
  working = working.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label: string, href: string) => {
    const safeHref = renderSafeUrl(href);
    if (safeHref === null) return label;
    return `<a href="${safeHref}" class="md-link" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });

  // 4. Emphasis.
  working = working
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
    .replace(/__([^_\n]+)__/g, "<strong>$1</strong>")
    .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, "$1<em>$2</em>")
    .replace(/(^|[^_\w])_([^_\n]+)_(?!\w)/g, "$1<em>$2</em>")
    .replace(/~~([^~\n]+)~~/g, "<del>$1</del>");

  // 5. Sanitized inline color / font-size spans.
  working = restoreAllowedSpans(working);

  // 6. Restore code spans (escaped content already wrapped).
  return working.replace(/\u0000(\d+)\u0000/g, (_m, idx: string) => {
    return codeSpans[Number(idx)] ?? "";
  });
}

// ── Block rendering ─────────────────────────────────────────────────

function renderCodeBlock(lang: string, code: string): string {
  const id = normalizeLanguageId(lang);
  const safeLang = escapeHtml(id);
  const safeLabel = escapeHtml(languageLabel(lang));
  // `data-lang` drives the per-language block colors (app/globals.css).
  return (
    `<div class="md-codeblock" data-lang="${safeLang}">` +
    `<div class="md-codeblock-header" contenteditable="false" title="${safeLabel}">` +
    `<span class="md-codeblock-lang">${safeLang}</span>` +
    `<button type="button" class="md-copy-btn" aria-label="Copy code">Copy</button>` +
    `</div>` +
    `<pre><code>${highlightCode(code, id)}</code></pre>` +
    `</div>`
  );
}

/**
 * Renders a GitHub/Obsidian callout. The body is rendered as blocks so it can
 * hold nested lists, code and further (nested) callouts.
 */
function renderCallout(
  marker: CalloutMarker,
  bodyLines: string[],
  assetSrcMap: Record<string, string>,
  idPrefix: string
): string {
  const definition = getCalloutDefinition(marker.type);
  const title = marker.title || definition.label;
  const body = renderBlocks(bodyLines, assetSrcMap, idPrefix).join("\n");

  return (
    `<div class="md-callout md-callout-${marker.type}" data-callout-type="${marker.type}">` +
    `<div class="md-callout-header">` +
    `<span class="md-callout-icon" aria-hidden="true">${calloutIconSvg(marker.type)}</span>` +
    `<span class="md-callout-title">${escapeHtml(title)}</span>` +
    `</div>` +
    `<div class="md-callout-body">${body}</div>` +
    `</div>`
  );
}

// ── Lists (unordered, ordered, nested, task lists) ─────────────────

interface ParsedListItem {
  /** Leading whitespace width, tabs expanded to two spaces. */
  indent: number;
  ordered: boolean;
  /** Original marker text (`-`, `*`, `1.`). */
  marker: string;
  content: string;
}

interface ListNode {
  ordered: boolean;
  marker: string;
  content: string;
  children: ListNode[];
}

const LIST_ITEM_RE = /^(\s*)([-*+]|\d+\.)\s+(.*)$/;

function parseListItem(line: string): ParsedListItem | null {
  const match = LIST_ITEM_RE.exec(line);
  if (!match) return null;
  return {
    indent: match[1].replace(/\t/g, "  ").length,
    ordered: /^\d/.test(match[2]),
    marker: match[2],
    content: match[3],
  };
}

/**
 * Turns a flat run of list lines into a tree, using the indentation of each
 * line to decide whether it nests under the previous item.
 */
function buildListTree(items: ParsedListItem[]): ListNode[] {
  const roots: ListNode[] = [];
  const stack: { indent: number; node: ListNode }[] = [];

  for (const item of items) {
    const node: ListNode = {
      ordered: item.ordered,
      marker: item.marker,
      content: item.content,
      children: [],
    };

    while (stack.length > 0 && stack[stack.length - 1].indent > item.indent) {
      stack.pop();
    }

    if (stack.length === 0) {
      roots.push(node);
    } else {
      const top = stack[stack.length - 1];
      if (item.indent > top.indent) {
        top.node.children.push(node);
      } else {
        const parent = stack.length > 1 ? stack[stack.length - 2].node : null;
        if (parent) parent.children.push(node);
        else roots.push(node);
        stack.pop();
      }
    }

    stack.push({ indent: item.indent, node });
  }

  return roots;
}

function renderListNodes(
  nodes: ListNode[],
  assetSrcMap: Record<string, string>
): string {
  // Consecutive siblings with the same list style share one <ul>/<ol>;
  // mixed ordered/unordered runs are split into separate lists.
  const groups: { ordered: boolean; items: ListNode[] }[] = [];
  for (const node of nodes) {
    const last = groups[groups.length - 1];
    if (last && last.ordered === node.ordered) last.items.push(node);
    else groups.push({ ordered: node.ordered, items: [node] });
  }

  return groups
    .map((group) => {
      const tag = group.ordered ? "ol" : "ul";
      const cls = group.ordered ? "md-ol" : "md-ul";
      const items = group.items
        .map((node) => renderListItem(node, assetSrcMap))
        .join("");
      const start = group.ordered ? parseOrderedStart(group.items[0].marker) : 1;
      const startAttr = start > 1 ? ` start="${start}"` : "";
      return `<${tag} class="${cls}"${startAttr}>${items}</${tag}>`;
    })
    .join("");
}

function parseOrderedStart(marker: string): number {
  const parsed = Number.parseInt(marker, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

function renderListItem(
  node: ListNode,
  assetSrcMap: Record<string, string>
): string {
  const nested =
    node.children.length > 0 ? renderListNodes(node.children, assetSrcMap) : "";
  const task = TASK_MARKER_RE.exec(node.content);

  if (task) {
    const checked = isCheckedMarker(task[1]);
    return (
      `<li class="md-li md-task-item" data-checked="${checked}">` +
      `<span class="md-task-checkbox" role="checkbox" aria-checked="${checked}" ` +
      `tabindex="0" data-checked="${checked}"></span>` +
      renderInline(task[2], assetSrcMap) +
      nested +
      `</li>`
    );
  }

  return (
    `<li class="md-li">${renderInline(node.content, assetSrcMap)}${nested}</li>`
  );
}

/**
 * Renders the blockquote that starts at `start` — a callout when its first
 * line carries a `[!TYPE]` marker, a plain blockquote otherwise. Returns the
 * rendered HTML and the index of the first line after the quote.
 */
function renderQuoteBlock(
  lines: string[],
  start: number,
  assetSrcMap: Record<string, string>,
  idPrefix: string
): { html: string; next: number } {
  const quoteLines: string[] = [];
  let i = start;
  while (i < lines.length && /^\s*>/.test(lines[i])) {
    quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
    i += 1;
  }

  const marker = parseCalloutMarker(quoteLines[0] ?? "");
  if (marker) {
    return {
      html: renderCallout(
        marker,
        quoteLines.slice(1),
        assetSrcMap,
        `${idPrefix}co${start}-`
      ),
      next: i,
    };
  }

  // Escape first, then turn the line breaks into real <br> elements —
  // replacing them beforehand would escape the markup into literal text.
  const inline = renderInline(quoteLines.join("\n"), assetSrcMap).replace(
    /\n/g,
    "<br>"
  );
  return {
    html: `<blockquote class="md-blockquote">${inline}</blockquote>`,
    next: i,
  };
}

/**
 * Renders the list run that starts at `start` — unordered, ordered, nested
 * and task items. Returns the rendered HTML and the index of the first line
 * after the list.
 */
function renderListBlock(
  lines: string[],
  start: number,
  assetSrcMap: Record<string, string>
): { html: string; next: number } {
  const items: ParsedListItem[] = [];
  let i = start;
  while (i < lines.length) {
    const parsed = parseListItem(lines[i]);
    if (!parsed) break;
    items.push(parsed);
    i += 1;
  }
  return {
    html: renderListNodes(buildListTree(items), assetSrcMap),
    next: i,
  };
}

/**
 * Renders a block of markdown lines into block-level HTML.
 *
 * `idPrefix` namespaces heading anchors so headings nested inside a callout
 * never collide with the document-level anchors used by the table of contents.
 */
function renderBlocks(
  lines: string[],
  assetSrcMap: Record<string, string>,
  idPrefix = ""
): string[] {
  const out: string[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block.
    const fence = line.match(/^```([\w+#-]*)\s*$/);
    if (fence) {
      const lang = fence[1] || "";
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1; // closing fence (or EOF)
      out.push(renderCodeBlock(lang, codeLines.join("\n")));
      continue;
    }

    // Heading.
    const heading = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (heading) {
      const level = heading[1].length;
      const inner = renderInline(heading[2], assetSrcMap);
      out.push(
        `<h${level} id="${idPrefix}${headingAnchorId(i)}" class="md-h md-h${level}">${inner}</h${level}>`
      );
      i += 1;
      continue;
    }

    // Horizontal rule.
    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      out.push(`<hr class="md-hr" />`);
      i += 1;
      continue;
    }

    // Callout or plain blockquote.
    if (/^\s*>/.test(line)) {
      const quote = renderQuoteBlock(lines, i, assetSrcMap, idPrefix);
      out.push(quote.html);
      i = quote.next;
      continue;
    }

    // List run (unordered, ordered, nested and task items).
    if (parseListItem(line)) {
      const list = renderListBlock(lines, i, assetSrcMap);
      out.push(list.html);
      i = list.next;
      continue;
    }

    // Blank line.
    if (line.trim() === "") {
      i += 1;
      continue;
    }

    // Paragraph: consume consecutive plain lines.
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !/^(#{1,6})\s/.test(lines[i]) &&
      !/^```/.test(lines[i]) &&
      !/^\s*>/.test(lines[i]) &&
      !parseListItem(lines[i]) &&
      !/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    out.push(
      `<p class="md-p">${renderInline(paraLines.join("\n"), assetSrcMap).replace(
        /\n/g,
        "<br>"
      )}</p>`
    );
  }

  return out;
}

/**
 * Renders an (offline) markdown subset to a sanitized HTML string. All user
 * text is HTML-escaped before being wrapped in generated markup, so the
 * result is safe to inject via `dangerouslySetInnerHTML`.
 *
 * `assetSrcMap` maps managed asset paths (`assets/<uuid>.<ext>`) to resolved
 * inline data URLs for embedded images.
 */
export function renderMarkdown(
  markdown: string,
  assetSrcMap: Record<string, string> = {}
): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  return renderBlocks(lines, assetSrcMap).join("\n");
}

// ── Table of contents extraction ───────────────────────────────────

/**
 * Extracts the heading outline (`#`–`###`) from raw markdown, using the same
 * anchor id convention as `renderMarkdown`.
 */
export function parseTableOfContents(markdown: string): TableOfContentsItem[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const items: TableOfContentsItem[] = [];

  let inFence = false;
  lines.forEach((line, index) => {
    if (/^```/.test(line)) {
      inFence = !inFence;
      return;
    }
    if (inFence) return;

    const heading = line.match(/^(#{1,3})\s+(.*?)\s*#*\s*$/);
    if (heading) {
      const text = heading[2]
        .replace(/<\/?span\b[^>]*>/gi, "")
        .replace(/[*_`~]/g, "")
        .trim();
      if (text) {
        items.push({
          id: headingAnchorId(index),
          text,
          level: heading[1].length,
          line_number: index,
        });
      }
    }
  });

  return items;
}

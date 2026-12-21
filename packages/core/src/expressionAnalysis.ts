export interface OssieSqlReference {
  dataset: string;
  name: string;
  kind: "field" | "metric";
  datasetQuoted: boolean;
  nameQuoted: boolean;
  raw: string;
}

export interface OssieSqlAnalysis {
  parseStatus: "parsed" | "opaque";
  references: OssieSqlReference[];
  opaqueReason: string | null;
}

interface Token {
  kind: "identifier" | "dot" | "left" | "right" | "other";
  value: string;
  quoted: boolean;
}

/**
 * Extract only explicit `dataset.field` references from the portable Ossie expression
 * subset. This is deliberately not a SQL equivalence engine: unsupported lexical forms
 * are retained by the caller but produce no lineage claims.
 */
export function analyzeOssieSql(expression: string): OssieSqlAnalysis {
  const tokens: Token[] = [];
  const delimiters: string[] = [];
  let index = 0;
  let opaqueReason: string | null = null;

  while (index < expression.length) {
    const char = expression[index]!;
    if (/\s/.test(char)) {
      index++;
      continue;
    }

    if (char === "-" && expression[index + 1] === "-") {
      index += 2;
      while (index < expression.length && expression[index] !== "\n") index++;
      continue;
    }
    if (char === "/" && expression[index + 1] === "*") {
      index += 2;
      const end = expression.indexOf("*/", index);
      if (end < 0) {
        opaqueReason = "Unterminated block comment";
        break;
      }
      index = end + 2;
      continue;
    }

    if (char === "'") {
      index++;
      let closed = false;
      while (index < expression.length) {
        if (expression[index] === "'" && expression[index + 1] === "'") {
          index += 2;
        } else if (expression[index] === "'") {
          index++;
          closed = true;
          break;
        } else {
          index++;
        }
      }
      if (!closed) {
        opaqueReason = "Unterminated string literal";
        break;
      }
      tokens.push({ kind: "other", value: "<string>", quoted: false });
      continue;
    }

    if (char === '"') {
      index++;
      let value = "";
      let closed = false;
      while (index < expression.length) {
        if (expression[index] === '"' && expression[index + 1] === '"') {
          value += '"';
          index += 2;
        } else if (expression[index] === '"') {
          index++;
          closed = true;
          break;
        } else {
          value += expression[index]!;
          index++;
        }
      }
      if (!closed || value.length === 0) {
        opaqueReason = "Invalid delimited identifier";
        break;
      }
      tokens.push({ kind: "identifier", value, quoted: true });
      continue;
    }

    if (/[A-Za-z_]/.test(char)) {
      const start = index++;
      while (index < expression.length && /[A-Za-z0-9_$]/.test(expression[index]!)) index++;
      tokens.push({
        kind: "identifier",
        value: expression.slice(start, index),
        quoted: false
      });
      continue;
    }

    if (/[0-9]/.test(char)) {
      index++;
      while (index < expression.length && /[0-9]/.test(expression[index]!)) index++;
      if (
        expression[index] === "." &&
        index + 1 < expression.length &&
        /[0-9]/.test(expression[index + 1]!)
      ) {
        index += 2;
        while (index < expression.length && /[0-9]/.test(expression[index]!)) index++;
      }
      tokens.push({ kind: "other", value: "<number>", quoted: false });
      continue;
    }

    if (char === "(" || char === "[") {
      delimiters.push(char);
      tokens.push({ kind: "left", value: char, quoted: false });
      index++;
      continue;
    }
    if (char === ")" || char === "]") {
      const open = delimiters.pop();
      if ((char === ")" && open !== "(") || (char === "]" && open !== "[")) {
        opaqueReason = "Unbalanced grouping delimiter";
        break;
      }
      tokens.push({ kind: "right", value: char, quoted: false });
      index++;
      continue;
    }
    if (char === ".") {
      tokens.push({ kind: "dot", value: char, quoted: false });
      index++;
      continue;
    }
    if (/[,+*/%<>=!?:;&|^-]/.test(char)) {
      tokens.push({ kind: "other", value: char, quoted: false });
      index++;
      continue;
    }

    opaqueReason = `Unsupported character "${char}"`;
    break;
  }

  if (!opaqueReason && delimiters.length > 0) {
    opaqueReason = "Unbalanced grouping delimiter";
  }
  if (opaqueReason) {
    return { parseStatus: "opaque", references: [], opaqueReason };
  }

  const references: OssieSqlReference[] = [];
  const seen = new Set<string>();
  for (let cursor = 0; cursor < tokens.length; cursor++) {
    const dataset = tokens[cursor];
    if (!dataset || dataset.kind !== "identifier" || tokens[cursor + 1]?.kind !== "dot") {
      continue;
    }
    const name = tokens[cursor + 2];
    if (!name || name.kind !== "identifier") continue;
    if (tokens[cursor + 3]?.kind === "dot") {
      return {
        parseStatus: "opaque",
        references: [],
        opaqueReason: "Qualified names with more than two parts are not resolved"
      };
    }

    const previous = tokens[cursor - 1];
    const isAggregateReference =
      previous?.kind === "left" &&
      tokens[cursor - 2]?.kind === "identifier" &&
      tokens[cursor - 2]?.value.toUpperCase() === "AGG";
    const kind = isAggregateReference ? "metric" : "field";
    const key = `${kind}\u0000${dataset.quoted ? "q" : "u"}\u0000${dataset.value}\u0000${name.quoted ? "q" : "u"}\u0000${name.value}`;
    if (seen.has(key)) continue;
    seen.add(key);
    references.push({
      dataset: dataset.value,
      name: name.value,
      kind,
      datasetQuoted: dataset.quoted,
      nameQuoted: name.quoted,
      raw: `${dataset.quoted ? `"${dataset.value}"` : dataset.value}.${name.quoted ? `"${name.value}"` : name.value}`
    });
  }

  return { parseStatus: "parsed", references, opaqueReason: null };
}

export interface OntologyPathToken {
  raw: string;
  segments: string[];
}

/** Returns dotted Ossie paths; bare variable names are intentionally not dependencies. */
export function extractOntologyPaths(expression: string): OntologyPathToken[] {
  const out: OntologyPathToken[] = [];
  const seen = new Set<string>();
  const pathPattern = /[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)+/g;
  const searchable =
    expression.includes("'") ||
    expression.includes('"') ||
    expression.includes("--") ||
    expression.includes("/*")
      ? expression.split("")
      : null;
  if (searchable) {
    let index = 0;
    while (index < expression.length) {
      const char = expression[index]!;
      let end = index;
      if (char === "-" && expression[index + 1] === "-") {
        end = index + 2;
        while (end < expression.length && expression[end] !== "\n" && expression[end] !== "\r") {
          end++;
        }
      } else if (char === "/" && expression[index + 1] === "*") {
        const commentEnd = expression.indexOf("*/", index + 2);
        end = commentEnd < 0 ? expression.length : commentEnd + 2;
      } else if (char === "'" || char === '"') {
        const quote = char;
        end = index + 1;
        while (end < expression.length) {
          if (expression[end] === "\\") {
            end += end + 1 < expression.length ? 2 : 1;
          } else if (expression[end] === quote && expression[end + 1] === quote) {
            end += 2;
          } else if (expression[end] === quote) {
            end++;
            break;
          } else {
            end++;
          }
        }
      }

      if (end > index) {
        for (let masked = index; masked < end; masked++) {
          if (searchable[masked] !== "\n" && searchable[masked] !== "\r") {
            searchable[masked] = " ";
          }
        }
        index = end;
      } else {
        index++;
      }
    }
  }

  for (const match of (searchable ? searchable.join("") : expression).matchAll(pathPattern)) {
    const raw = match[0];
    if (!raw || seen.has(raw)) continue;
    seen.add(raw);
    out.push({ raw, segments: raw.split(".") });
  }
  return out;
}

/**
 * Splits assistant message text into plain text, inline math and display math.
 *
 * Supported delimiters: $...$ and \(...\) for inline math, $$...$$ and \[...\] for display math.
 * \$ is always a literal dollar sign.
 *
 * Currency must never turn into math, so inline $...$ follows pandoc-style rules plus a few
 * money-specific ones:
 *  - the opening $ is not followed by whitespace or another $;
 *  - the closing $ is not preceded by whitespace and not followed by a digit ("$5 and $10" stays text);
 *  - inline math does not cross a blank line;
 *  - a closing $ directly followed by another amount ("$20/$30", "$5-$10") is not a closer;
 *  - content that reads like a list of prices ("5, $10, and $15", "5 or $10") is not math.
 */

export type MathSegment =
  | { type: "text"; text: string }
  | { type: "inline"; tex: string; raw: string }
  | { type: "display"; tex: string; raw: string };

const isDigit = (ch: string | undefined) => ch !== undefined && ch >= "0" && ch <= "9";
const isSpace = (ch: string | undefined) => ch === undefined || /\s/.test(ch);

/** True when the $ at index i is escaped by an odd run of backslashes. */
function escaped(text: string, i: number): boolean {
  let n = 0;
  for (let k = i - 1; k >= 0 && text[k] === "\\"; k -= 1) n += 1;
  return n % 2 === 1;
}

/** Finds the next unescaped occurrence of token at or after from, or -1. */
function findToken(text: string, token: string, from: number): number {
  let i = from;
  while (i < text.length) {
    const at = text.indexOf(token, i);
    if (at < 0) return -1;
    if (!escaped(text, at)) return at;
    i = at + 1;
  }
  return -1;
}

/** Content that reads like prices rather than a formula. */
function looksLikeMoney(content: string): boolean {
  // "5, " then another amount, or "5 or "/"5 and " then another amount.
  if (/^\s*\d[\d.,]*\s*(?:,\s*(?:(?:and|or)\s+)?|(?:and|or|to)\s+)\$?\s*\d/i.test(content)) return true;
  // Starts with an amount and contains a currency word or a second dollar sign.
  if (/^\s*\d[\d.,]*\s*(?:dollars?|usd|bucks|each|per\b|\/\s*(?:month|year|hour|day|week|kg|lb))/i.test(content)) return true;
  if (/^\s*\d[\d.,]*[^$]*\$\s*\d/.test(content)) return true;
  return false;
}

/** A closing $ directly followed by "/30", "-10", "–10" and a digit means a price range or ratio. */
function priceJoin(text: string, close: number): boolean {
  const next = text[close + 1];
  if (next === undefined || !/[/\-–—]/.test(next)) return false;
  let k = close + 2;
  while (text[k] === " ") k += 1;
  return isDigit(text[k]);
}

function findInlineDollarClose(text: string, open: number): number {
  let i = open + 1;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === "\n" && /^\n\s*\n/.test(text.slice(i))) return -1;
    if (ch === "$" && !escaped(text, i)) {
      if (text[i + 1] === "$") return -1; // ran into a display delimiter
      if (i === open + 1) return -1; // empty
      // A $ after whitespace that starts a new expression ("and $E") opens the next formula,
      // so the earlier $ was a literal dollar sign.
      if (isSpace(text[i - 1])) {
        if (!isSpace(text[i + 1]) && text[i + 1] !== "$") return -1;
        i += 1;
        continue;
      }
      if (isDigit(text[i + 1])) return -1;
      if (priceJoin(text, i)) return -1;
      return i;
    }
    i += 1;
  }
  return -1;
}

function findDisplayDollarClose(text: string, open: number): number {
  let i = open + 2;
  while (i < text.length) {
    if (text[i] === "$" && text[i + 1] === "$" && !escaped(text, i)) return i === open + 2 ? -1 : i;
    i += 1;
  }
  return -1;
}

/** Turns \$ into $ inside plain text. */
function unescapeText(text: string): string {
  return text.replace(/\\\$/g, "$");
}

export function parseMathText(input: string): MathSegment[] {
  const text = input ?? "";
  const out: MathSegment[] = [];
  let plain = "";
  const flush = () => {
    if (plain) out.push({ type: "text", text: unescapeText(plain) });
    plain = "";
  };
  const push = (segment: MathSegment) => {
    flush();
    const last = out[out.length - 1];
    void last;
    out.push(segment);
  };

  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;

    // Inline code and fenced code are never math.
    if (ch === "\`" && !escaped(text, i)) {
      const fence = text.startsWith("\`\`\`", i) ? "\`\`\`" : "\`";
      const end = text.indexOf(fence, i + fence.length);
      if (end > 0 && (fence === "\`\`\`" || !text.slice(i + 1, end).includes("\n"))) {
        plain += text.slice(i, end + fence.length);
        i = end + fence.length;
        continue;
      }
    }

    if (ch === "\\" && (text[i + 1] === "(" || text[i + 1] === "[") && !escaped(text, i)) {
      const display = text[i + 1] === "[";
      const close = findToken(text, display ? "\\]" : "\\)", i + 2);
      const tex = close > 0 ? text.slice(i + 2, close).trim() : "";
      if (close > 0 && tex) {
        push({ type: display ? "display" : "inline", tex, raw: text.slice(i, close + 2) });
        i = close + 2;
        continue;
      }
    }

    if (ch === "$" && !escaped(text, i)) {
      if (text[i + 1] === "$") {
        const close = findDisplayDollarClose(text, i);
        const tex = close > 0 ? text.slice(i + 2, close).trim() : "";
        if (close > 0 && tex) {
          push({ type: "display", tex, raw: text.slice(i, close + 2) });
          i = close + 2;
          continue;
        }
        plain += "$$";
        i += 2;
        continue;
      }
      const next = text[i + 1];
      // "$5" : a dollar sign right before an amount is currency unless closed properly; the close rules decide.
      if (!isSpace(next) && next !== undefined) {
        const close = findInlineDollarClose(text, i);
        if (close > 0) {
          const content = text.slice(i + 1, close);
          if (content.trim() && !looksLikeMoney(content)) {
            push({ type: "inline", tex: content.trim(), raw: text.slice(i, close + 1) });
            i = close + 1;
            continue;
          }
        }
      }
    }

    plain += ch;
    i += 1;
  }
  flush();

  // Merge neighbouring text segments.
  const merged: MathSegment[] = [];
  for (const segment of out) {
    const last = merged[merged.length - 1];
    if (segment.type === "text" && last?.type === "text") last.text += segment.text;
    else merged.push(segment);
  }
  return merged;
}

/** True when the text contains at least one math segment. */
export function hasMath(input: string): boolean {
  if (!input || (!input.includes("$") && !input.includes("\\(") && !input.includes("\\["))) return false;
  return parseMathText(input).some((segment) => segment.type !== "text");
}

/** Plain readable text for previews and accessibility: math shown as its LaTeX source. */
export function mathPlainText(input: string): string {
  return parseMathText(input).map((segment) => (segment.type === "text" ? segment.text : segment.tex)).join("");
}

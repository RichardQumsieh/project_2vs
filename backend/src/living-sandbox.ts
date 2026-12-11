/**
 * Sophia mini-app sandbox: a small, safe JavaScript-subset interpreter written in JS.
 *
 * Shared, dependency-free file. The canonical copy lives in backend/src/living-sandbox.ts and an
 * identical copy in frontend/lib/living/sandbox.ts (used by the mobile app). A backend test fails
 * if the two drift apart.
 *
 * Generated code never touches real JavaScript objects or functions:
 * - No globals besides a tiny allow-list (Math, JSON, Object.keys/values/entries, Number, String...).
 * - No new, this, class, import, eval, regex, getters, prototypes or constructor access.
 * - Objects are prototype-less; member reads see own properties only, plus allow-listed
 *   string/array/number methods implemented here.
 * - A step budget, call-depth limit and size caps stop runaway or memory-hungry code.
 * - Host capabilities (storage, send-with-approval) are explicit functions passed in by the app,
 *   and only ever receive JSON copies of sandbox values.
 */

export class SandboxError extends Error {
  constructor(message: string, readonly code: "syntax" | "runtime" | "budget" | "forbidden" = "runtime") {
    super(message);
    this.name = "SandboxError";
  }
}

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export type HostFunction = (...args: JsonValue[]) => unknown;
export type HostNamespace = { [name: string]: HostFunction | number | string | boolean | null };

export const SANDBOX_LIMITS = {
  sourceChars: 16_000,
  steps: 250_000,
  callDepth: 64,
  arrayLength: 5_000,
  stringLength: 50_000,
  jsonDepth: 24,
} as const;

const BLOCKED_KEYS = new Set([
  "__proto__", "constructor", "prototype", "__defineGetter__", "__defineSetter__",
  "__lookupGetter__", "__lookupSetter__", "caller", "callee", "arguments",
]);
const KEYWORDS = new Set([
  "var", "let", "const", "function", "return", "if", "else", "for", "of", "in", "while", "do",
  "break", "continue", "true", "false", "null", "undefined", "typeof", "new", "this", "class",
  "import", "export", "try", "catch", "finally", "throw", "switch", "case", "default", "with",
  "delete", "void", "yield", "await", "async", "super", "extends", "debugger", "instanceof",
]);
const FORBIDDEN_WORDS = new Set(["new", "this", "class", "import", "export", "with", "yield", "await", "async", "super", "extends", "debugger", "delete", "void", "instanceof", "eval", "Function", "globalThis", "window", "global", "self", "require", "process", "fetch", "XMLHttpRequest", "WebSocket"]);

type Tok = { k: "num" | "str" | "name" | "punct" | "tmpl" | "eof"; v: string; n?: number; parts?: string[]; exprs?: string[]; nl: boolean; pos: number };

const PUNCT = [
  "===", "!==", "**=", "...", "&&=", "||=", "??=",
  "=>", "==", "!=", "<=", ">=", "&&", "||", "??", "?.", "++", "--", "+=", "-=", "*=", "/=", "%=", "**",
  "{", "}", "(", ")", "[", "]", ";", ",", ".", "<", ">", "+", "-", "*", "/", "%", "=", "!", "?", ":",
];

function tokenize(source: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  let nl = false;
  const n = source.length;
  while (i < n) {
    const c = source[i]!;
    if (c === "\n") { nl = true; i++; continue; }
    if (c === " " || c === "\t" || c === "\r") { i++; continue; }
    if (c === "/" && source[i + 1] === "/") { while (i < n && source[i] !== "\n") i++; continue; }
    if (c === "/" && source[i + 1] === "*") {
      const end = source.indexOf("*/", i + 2);
      if (end < 0) throw new SandboxError("Unclosed comment", "syntax");
      if (source.slice(i, end).includes("\n")) nl = true;
      i = end + 2;
      continue;
    }
    const pos = i;
    if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(source[i + 1] ?? ""))) {
      const m = /^(?:0[xX][0-9a-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/.exec(source.slice(i));
      if (!m) throw new SandboxError("Bad number", "syntax");
      out.push({ k: "num", v: m[0], n: Number(m[0]), nl, pos });
      i += m[0].length; nl = false; continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      const m = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(source.slice(i))!;
      out.push({ k: "name", v: m[0], nl, pos });
      i += m[0].length; nl = false; continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1; let s = "";
      while (j < n && source[j] !== c) {
        if (source[j] === "\n") throw new SandboxError("Unterminated string", "syntax");
        if (source[j] === "\\") { s += escapeChar(source, j); j += escapeLength(source, j); continue; }
        s += source[j]; j++;
      }
      if (j >= n) throw new SandboxError("Unterminated string", "syntax");
      out.push({ k: "str", v: s, nl, pos });
      i = j + 1; nl = false; continue;
    }
    if (c === "`") {
      const parts: string[] = []; const exprs: string[] = [];
      let j = i + 1; let s = "";
      while (j < n && source[j] !== "`") {
        if (source[j] === "\\") { s += escapeChar(source, j); j += escapeLength(source, j); continue; }
        if (source[j] === "$" && source[j + 1] === "{") {
          parts.push(s); s = "";
          let depth = 1; let k = j + 2;
          while (k < n && depth > 0) {
            const ch = source[k];
            if (ch === "{") depth++;
            else if (ch === "}") depth--;
            else if (ch === '"' || ch === "'") { const q = ch; k++; while (k < n && source[k] !== q) { if (source[k] === "\\") k++; k++; } }
            if (depth > 0) k++;
          }
          if (k >= n) throw new SandboxError("Unterminated template", "syntax");
          exprs.push(source.slice(j + 2, k));
          j = k + 1; continue;
        }
        s += source[j]; j++;
      }
      if (j >= n) throw new SandboxError("Unterminated template", "syntax");
      parts.push(s);
      out.push({ k: "tmpl", v: "`", parts, exprs, nl, pos });
      i = j + 1; nl = false; continue;
    }
    const p = PUNCT.find((item) => source.startsWith(item, i));
    if (!p) throw new SandboxError("Unexpected character " + JSON.stringify(c), "syntax");
    // "?." followed by a digit is a conditional with a number, not optional chaining.
    if (p === "?." && /[0-9]/.test(source[i + 2] ?? "")) { out.push({ k: "punct", v: "?", nl, pos }); i += 1; nl = false; continue; }
    out.push({ k: "punct", v: p, nl, pos });
    i += p.length; nl = false;
  }
  out.push({ k: "eof", v: "", nl, pos: n });
  return out;
}

function escapeLength(source: string, j: number) {
  const next = source[j + 1];
  if (next === "u") return source[j + 2] === "{" ? source.indexOf("}", j) - j + 1 : 6;
  if (next === "x") return 4;
  return 2;
}
function escapeChar(source: string, j: number) {
  const next = source[j + 1] ?? "";
  switch (next) {
    case "n": return "\n";
    case "t": return "\t";
    case "r": return "\r";
    case "0": return "\0";
    case "b": return "\b";
    case "\n": return "";
    case "u": {
      const hex = source[j + 2] === "{" ? source.slice(j + 3, source.indexOf("}", j)) : source.slice(j + 2, j + 6);
      const code = parseInt(hex, 16);
      if (!Number.isFinite(code) || code > 0x10ffff) throw new SandboxError("Bad escape", "syntax");
      return String.fromCodePoint(code);
    }
    case "x": return String.fromCharCode(parseInt(source.slice(j + 2, j + 4), 16));
    default: return next;
  }
}

// ---------------------------------------------------------------- parser

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = { t: string; [key: string]: any };

class Parser {
  private i = 0;
  constructor(private readonly toks: Tok[]) {}
  private peek(offset = 0) { return this.toks[Math.min(this.i + offset, this.toks.length - 1)]!; }
  private next() { const tok = this.peek(); this.i++; return tok; }
  private is(v: string, offset = 0) { const tok = this.peek(offset); return (tok.k === "punct" || tok.k === "name") && tok.v === v; }
  private eat(v: string) { if (this.is(v)) { this.i++; return true; } return false; }
  private expect(v: string) {
    if (!this.eat(v)) throw new SandboxError("Expected " + v + " near " + (this.peek().v || "end of code"), "syntax");
  }
  private ident(): string {
    const tok = this.next();
    if (tok.k !== "name" || KEYWORDS.has(tok.v)) throw new SandboxError("Expected a name near " + (tok.v || "end of code"), "syntax");
    if (FORBIDDEN_WORDS.has(tok.v)) throw new SandboxError(tok.v + " is not available in mini-apps", "forbidden");
    return tok.v;
  }
  program(): Node {
    const body: Node[] = [];
    while (this.peek().k !== "eof") body.push(this.statement());
    return { t: "Program", body };
  }
  private semi() { this.eat(";"); }
  private statement(): Node {
    const tok = this.peek();
    if (tok.k === "name" && FORBIDDEN_WORDS.has(tok.v)) throw new SandboxError(tok.v + " is not available in mini-apps", "forbidden");
    if (tok.k === "name" && ["try", "throw", "switch", "do"].includes(tok.v)) throw new SandboxError(tok.v + " is not supported in mini-apps", "syntax");
    if (this.is("{")) return this.block();
    if (this.eat(";")) return { t: "Empty" };
    if (this.is("var") || this.is("let") || this.is("const")) { const d = this.varDecl(); this.semi(); return d; }
    if (this.is("function")) {
      this.next();
      const name = this.ident();
      const fn = this.functionRest(name);
      return { t: "FuncDecl", name, fn };
    }
    if (this.eat("return")) {
      if (this.is(";") || this.is("}") || this.peek().nl || this.peek().k === "eof") { this.semi(); return { t: "Return", arg: null }; }
      const arg = this.expression(); this.semi();
      return { t: "Return", arg };
    }
    if (this.eat("if")) {
      this.expect("("); const test = this.expression(); this.expect(")");
      const then = this.statement();
      const otherwise = this.eat("else") ? this.statement() : null;
      return { t: "If", test, then, otherwise };
    }
    if (this.eat("while")) {
      this.expect("("); const test = this.expression(); this.expect(")");
      return { t: "While", test, body: this.statement() };
    }
    if (this.eat("for")) {
      this.expect("(");
      if ((this.is("const") || this.is("let") || this.is("var")) && this.forOfAhead()) {
        const kind = this.next().v;
        const target = this.pattern();
        this.expect("of");
        const iterable = this.expression(); this.expect(")");
        return { t: "ForOf", kind, target, iterable, body: this.statement() };
      }
      if (this.is("in", 2)) throw new SandboxError("for...in is not supported; use Object.keys", "syntax");
      const init = this.is(";") ? null : (this.is("var") || this.is("let") || this.is("const")) ? this.varDecl() : { t: "Expr", expr: this.expression() };
      this.expect(";");
      const test = this.is(";") ? null : this.expression();
      this.expect(";");
      const update = this.is(")") ? null : this.expression();
      this.expect(")");
      return { t: "For", init, test, update, body: this.statement() };
    }
    if (this.eat("break")) { this.semi(); return { t: "Break" }; }
    if (this.eat("continue")) { this.semi(); return { t: "Continue" }; }
    const expr = this.expression(); this.semi();
    return { t: "Expr", expr };
  }
  private forOfAhead() {
    // for (const x of ...) / for (const [a, b] of ...) / for (const {a} of ...)
    let depth = 0;
    for (let k = 1; k < 64; k++) {
      const tok = this.peek(k);
      if (tok.k === "eof") return false;
      if (tok.v === "[" || tok.v === "{" || tok.v === "(") depth++;
      else if (tok.v === "]" || tok.v === "}" || tok.v === ")") { if (depth === 0) return false; depth--; }
      else if (depth === 0 && tok.k === "name" && tok.v === "of") return true;
      else if (depth === 0 && (tok.v === "=" || tok.v === ";")) return false;
    }
    return false;
  }
  private block(): Node {
    this.expect("{");
    const body: Node[] = [];
    while (!this.is("}")) {
      if (this.peek().k === "eof") throw new SandboxError("Missing }", "syntax");
      body.push(this.statement());
    }
    this.expect("}");
    return { t: "Block", body };
  }
  private varDecl(): Node {
    const kind = this.next().v;
    const decls: { target: Node; init: Node | null }[] = [];
    do {
      const target = this.pattern();
      const init = this.eat("=") ? this.assignment() : null;
      if (kind === "const" && !init) throw new SandboxError("const needs a value", "syntax");
      decls.push({ target, init });
    } while (this.eat(","));
    return { t: "Var", kind, decls };
  }
  private pattern(): Node {
    if (this.eat("[")) {
      const elems: (Node | null)[] = [];
      while (!this.is("]")) {
        if (this.is(",")) { this.next(); elems.push(null); continue; }
        const target = this.pattern();
        const dflt = this.eat("=") ? this.assignment() : null;
        elems.push({ t: "PatElem", target, dflt });
        if (!this.is("]")) this.expect(",");
      }
      this.expect("]");
      return { t: "ArrPat", elems };
    }
    if (this.eat("{")) {
      const props: { key: string; target: Node; dflt: Node | null }[] = [];
      while (!this.is("}")) {
        const keyTok = this.next();
        if (keyTok.k !== "name" && keyTok.k !== "str") throw new SandboxError("Bad destructuring", "syntax");
        const key = keyTok.v;
        if (BLOCKED_KEYS.has(key)) throw new SandboxError("That property is not available", "forbidden");
        const target = this.eat(":") ? this.pattern() : (() => { if (keyTok.k !== "name" || KEYWORDS.has(key) || FORBIDDEN_WORDS.has(key)) throw new SandboxError("Bad destructuring", "syntax"); return { t: "Id", name: key }; })();
        const dflt = this.eat("=") ? this.assignment() : null;
        props.push({ key, target, dflt });
        if (!this.is("}")) this.expect(",");
      }
      this.expect("}");
      return { t: "ObjPat", props };
    }
    return { t: "Id", name: this.ident() };
  }
  private functionRest(name: string | null): Node {
    this.expect("(");
    const params = this.params(")");
    const body = this.block();
    return { t: "Func", name, params, body, expr: false };
  }
  private params(close: string): Node[] {
    const params: Node[] = [];
    while (!this.is(close)) {
      if (this.eat("...")) { params.push({ t: "Rest", target: this.pattern() }); break; }
      const target = this.pattern();
      const dflt = this.eat("=") ? this.assignment() : null;
      params.push({ t: "Param", target, dflt });
      if (!this.is(close)) this.expect(",");
    }
    this.expect(close);
    return params;
  }
  expression(): Node {
    const first = this.assignment();
    if (!this.is(",")) return first;
    const list = [first];
    while (this.eat(",")) list.push(this.assignment());
    return { t: "Seq", list };
  }
  private arrowAhead(): boolean {
    if (this.peek().k === "name" && this.is("=>", 1)) return true;
    if (!this.is("(")) return false;
    let depth = 0;
    for (let k = 0; k < 400; k++) {
      const tok = this.peek(k);
      if (tok.k === "eof") return false;
      if (tok.k === "punct" && (tok.v === "(" || tok.v === "[" || tok.v === "{")) depth++;
      if (tok.k === "punct" && (tok.v === ")" || tok.v === "]" || tok.v === "}")) { depth--; if (depth === 0) return this.is("=>", k + 1); }
    }
    return false;
  }
  private assignment(): Node {
    if (this.arrowAhead()) {
      let params: Node[];
      if (this.peek().k === "name") params = [{ t: "Param", target: { t: "Id", name: this.ident() }, dflt: null }];
      else { this.expect("("); params = this.params(")"); }
      this.expect("=>");
      if (this.is("{")) return { t: "Func", name: null, params, body: this.block(), expr: false };
      return { t: "Func", name: null, params, body: this.assignment(), expr: true };
    }
    if (this.is("function")) { this.next(); const name = this.peek().k === "name" && !this.is("(") ? this.ident() : null; return this.functionRest(name); }
    const left = this.conditional();
    const tok = this.peek();
    if (tok.k === "punct" && ["=", "+=", "-=", "*=", "/=", "%=", "**=", "&&=", "||=", "??="].includes(tok.v)) {
      if (left.t !== "Id" && left.t !== "Member") throw new SandboxError("Can only assign to a name or property", "syntax");
      this.next();
      return { t: "Assign", op: tok.v, target: left, value: this.assignment() };
    }
    return left;
  }
  private conditional(): Node {
    const test = this.binary(0);
    if (!this.eat("?")) return test;
    const then = this.assignment();
    this.expect(":");
    return { t: "Cond", test, then, otherwise: this.assignment() };
  }
  private static readonly LEVELS: string[][] = [
    ["??"], ["||"], ["&&"], ["===", "!==", "==", "!="], ["<", ">", "<=", ">="], ["+", "-"], ["*", "/", "%"],
  ];
  private binary(level: number): Node {
    if (level >= Parser.LEVELS.length) return this.exponent();
    let left = this.binary(level + 1);
    for (;;) {
      const tok = this.peek();
      if (tok.k !== "punct" || !Parser.LEVELS[level]!.includes(tok.v)) {
        if (tok.k === "name" && tok.v === "in" && level === 4) throw new SandboxError("The in operator is not supported", "syntax");
        return left;
      }
      this.next();
      const right = this.binary(level + 1);
      left = { t: level <= 2 ? "Logical" : "Binary", op: tok.v, left, right };
    }
  }
  private exponent(): Node {
    const base = this.unary();
    if (this.eat("**")) return { t: "Binary", op: "**", left: base, right: this.exponent() };
    return base;
  }
  private unary(): Node {
    const tok = this.peek();
    if (tok.k === "punct" && (tok.v === "!" || tok.v === "-" || tok.v === "+")) { this.next(); return { t: "Unary", op: tok.v, arg: this.unary() }; }
    if (tok.k === "name" && tok.v === "typeof") { this.next(); return { t: "Unary", op: "typeof", arg: this.unary() }; }
    if (tok.k === "punct" && (tok.v === "++" || tok.v === "--")) {
      this.next();
      const arg = this.unary();
      if (arg.t !== "Id" && arg.t !== "Member") throw new SandboxError("Bad update target", "syntax");
      return { t: "Update", op: tok.v, prefix: true, arg };
    }
    const expr = this.postfix();
    const after = this.peek();
    if (after.k === "punct" && (after.v === "++" || after.v === "--") && !after.nl) {
      if (expr.t !== "Id" && expr.t !== "Member") throw new SandboxError("Bad update target", "syntax");
      this.next();
      return { t: "Update", op: after.v, prefix: false, arg: expr };
    }
    return expr;
  }
  private postfix(): Node {
    let expr = this.primary();
    for (;;) {
      if (this.eat(".")) { expr = { t: "Member", obj: expr, prop: { t: "Str", v: this.propName() }, optional: false }; continue; }
      if (this.eat("?.")) {
        if (this.eat("(")) { expr = { t: "Call", callee: expr, args: this.args(), optional: true }; continue; }
        if (this.eat("[")) { const prop = this.expression(); this.expect("]"); expr = { t: "Member", obj: expr, prop, optional: true }; continue; }
        expr = { t: "Member", obj: expr, prop: { t: "Str", v: this.propName() }, optional: true }; continue;
      }
      if (this.is("[") ) { this.next(); const prop = this.expression(); this.expect("]"); expr = { t: "Member", obj: expr, prop, optional: false }; continue; }
      if (this.is("(")) { this.next(); expr = { t: "Call", callee: expr, args: this.args(), optional: false }; continue; }
      if (this.peek().k === "tmpl") throw new SandboxError("Tagged templates are not supported", "syntax");
      return expr;
    }
  }
  private propName(): string {
    const tok = this.next();
    if (tok.k !== "name") throw new SandboxError("Expected a property name", "syntax");
    if (BLOCKED_KEYS.has(tok.v)) throw new SandboxError("That property is not available", "forbidden");
    return tok.v;
  }
  private args(): Node[] {
    const list: Node[] = [];
    while (!this.is(")")) {
      list.push(this.eat("...") ? { t: "Spread", arg: this.assignment() } : this.assignment());
      if (!this.is(")")) this.expect(",");
    }
    this.expect(")");
    return list;
  }
  private primary(): Node {
    const tok = this.next();
    if (tok.k === "num") return { t: "Num", v: tok.n };
    if (tok.k === "str") return { t: "Str", v: tok.v };
    if (tok.k === "tmpl") {
      const exprs = (tok.exprs ?? []).map((src) => {
        const sub = new Parser(tokenize(src));
        const expr = sub.expression();
        if (sub.peek().k !== "eof") throw new SandboxError("Bad template expression", "syntax");
        return expr;
      });
      return { t: "Tmpl", parts: tok.parts, exprs };
    }
    if (tok.k === "punct") {
      if (tok.v === "(") { const expr = this.expression(); this.expect(")"); return expr; }
      if (tok.v === "[") {
        const elems: Node[] = [];
        while (!this.is("]")) {
          if (this.is(",")) { this.next(); elems.push({ t: "Undef" }); continue; }
          elems.push(this.eat("...") ? { t: "Spread", arg: this.assignment() } : this.assignment());
          if (!this.is("]")) this.expect(",");
        }
        this.expect("]");
        return { t: "Arr", elems };
      }
      if (tok.v === "{") {
        const props: Node[] = [];
        while (!this.is("}")) {
          if (this.eat("...")) { props.push({ t: "SpreadProp", arg: this.assignment() }); if (!this.is("}")) this.expect(","); continue; }
          let key: Node; let shorthandName: string | null = null;
          const keyTok = this.next();
          if (keyTok.k === "name") { key = { t: "Str", v: keyTok.v }; shorthandName = keyTok.v; }
          else if (keyTok.k === "str") key = { t: "Str", v: keyTok.v };
          else if (keyTok.k === "num") key = { t: "Str", v: String(keyTok.n) };
          else if (keyTok.k === "punct" && keyTok.v === "[") { key = this.assignment(); this.expect("]"); }
          else throw new SandboxError("Bad object key", "syntax");
          if (key.t === "Str" && BLOCKED_KEYS.has(key.v)) throw new SandboxError("That property is not available", "forbidden");
          if (this.is("(")) { props.push({ t: "Prop", key, value: this.functionRest(shorthandName) }); }
          else if (this.eat(":")) props.push({ t: "Prop", key, value: this.assignment() });
          else {
            if (!shorthandName || KEYWORDS.has(shorthandName)) throw new SandboxError("Bad object literal", "syntax");
            if (FORBIDDEN_WORDS.has(shorthandName)) throw new SandboxError(shorthandName + " is not available in mini-apps", "forbidden");
            props.push({ t: "Prop", key, value: { t: "Id", name: shorthandName } });
          }
          if (!this.is("}")) this.expect(",");
        }
        this.expect("}");
        return { t: "Obj", props };
      }
    }
    if (tok.k === "name") {
      if (tok.v === "true") return { t: "Bool", v: true };
      if (tok.v === "false") return { t: "Bool", v: false };
      if (tok.v === "null") return { t: "Null" };
      if (tok.v === "undefined") return { t: "Undef" };
      if (FORBIDDEN_WORDS.has(tok.v)) throw new SandboxError(tok.v + " is not available in mini-apps", "forbidden");
      if (KEYWORDS.has(tok.v)) throw new SandboxError("Unexpected " + tok.v, "syntax");
      return { t: "Id", name: tok.v };
    }
    throw new SandboxError("Unexpected " + (tok.v || "end of code"), "syntax");
  }
}

export function parseMiniAppSource(source: string): Node {
  if (typeof source !== "string") throw new SandboxError("Source must be text", "syntax");
  if (source.length > SANDBOX_LIMITS.sourceChars) throw new SandboxError("Mini-app code is too long", "syntax");
  return new Parser(tokenize(source)).program();
}

// ---------------------------------------------------------------- runtime values

class Closure {
  constructor(readonly fn: Node, readonly scope: Scope, readonly name: string) {}
}
class NativeFn {
  constructor(readonly name: string, readonly call: (args: unknown[]) => unknown) {}
}
type Rec = Record<string, unknown>;
function record(): Rec { return Object.create(null) as Rec; }
const FROZEN = new WeakSet<object>();

class Scope {
  private readonly vars = new Map<string, { value: unknown; constant: boolean }>();
  constructor(readonly parent: Scope | null) {}
  declare(name: string, value: unknown, constant: boolean) {
    if (BLOCKED_KEYS.has(name)) throw new SandboxError("That name is not available", "forbidden");
    this.vars.set(name, { value, constant });
  }
  lookup(name: string): { value: unknown; constant: boolean } | null {
    let scope: Scope | null = this;
    while (scope) { const slot = scope.vars.get(name); if (slot) return slot; scope = scope.parent; }
    return null;
  }
}

const BREAK = Symbol("break");
const CONTINUE = Symbol("continue");
class ReturnSignal { constructor(readonly value: unknown) {} }

const STRING_METHODS = new Set(["toUpperCase", "toLowerCase", "trim", "trimStart", "trimEnd", "split", "slice", "substring", "includes", "indexOf", "lastIndexOf", "startsWith", "endsWith", "padStart", "padEnd", "repeat", "replace", "replaceAll", "charAt", "concat", "at", "toString"]);
const ARRAY_METHODS = new Set(["push", "pop", "shift", "unshift", "slice", "splice", "concat", "join", "indexOf", "lastIndexOf", "includes", "reverse", "map", "filter", "reduce", "forEach", "find", "findIndex", "some", "every", "sort", "flat", "at", "fill"]);
const NUMBER_METHODS = new Set(["toFixed", "toString"]);

export type SandboxOptions = {
  /** Extra namespaces such as { sophia: { get, set, send } }. Values are host functions or constants. */
  host?: Record<string, HostNamespace>;
  maxSteps?: number;
  /** Deterministic randomness for tests. */
  random?: () => number;
};

export class SandboxInstance {
  private readonly globals = new Scope(null);
  private steps = 0;
  private depth = 0;
  private maxSteps: number;
  readonly logs: string[] = [];

  constructor(source: string, private readonly options: SandboxOptions = {}) {
    this.maxSteps = options.maxSteps ?? SANDBOX_LIMITS.steps;
    const program = parseMiniAppSource(source);
    this.installGlobals();
    this.steps = 0;
    this.hoist(program.body, this.globals);
    this.execBody(program.body, this.globals);
  }

  has(name: string) {
    const slot = this.globals.lookup(name);
    return Boolean(slot && (slot.value instanceof Closure || slot.value instanceof NativeFn));
  }

  /** Call a top-level function with JSON arguments; returns a JSON copy of its result. */
  call(name: string, args: JsonValue[] = []): JsonValue | undefined {
    const slot = this.globals.lookup(name);
    if (!slot || !(slot.value instanceof Closure)) throw new SandboxError(name + " is not defined", "runtime");
    this.steps = 0;
    this.depth = 0;
    const result = this.invoke(slot.value, args.map((arg) => fromJson(arg)));
    return toJson(result, 0);
  }

  private tick() {
    this.steps++;
    if (this.steps > this.maxSteps) throw new SandboxError("The mini-app took too long and was stopped", "budget");
  }

  private native(name: string, fn: (args: unknown[]) => unknown) { return new NativeFn(name, fn); }

  private namespace(entries: Record<string, unknown>): Rec {
    const ns = record();
    for (const [key, value] of Object.entries(entries)) ns[key] = value;
    FROZEN.add(ns);
    return ns;
  }

  private installGlobals() {
    const random = this.options.random ?? Math.random;
    const num = (v: unknown) => toNumber(v);
    const g = this.globals;
    g.declare("Math", this.namespace({
      PI: Math.PI, E: Math.E,
      floor: this.native("floor", (a) => Math.floor(num(a[0]))),
      ceil: this.native("ceil", (a) => Math.ceil(num(a[0]))),
      round: this.native("round", (a) => Math.round(num(a[0]))),
      trunc: this.native("trunc", (a) => Math.trunc(num(a[0]))),
      abs: this.native("abs", (a) => Math.abs(num(a[0]))),
      sign: this.native("sign", (a) => Math.sign(num(a[0]))),
      sqrt: this.native("sqrt", (a) => Math.sqrt(num(a[0]))),
      pow: this.native("pow", (a) => Math.pow(num(a[0]), num(a[1]))),
      min: this.native("min", (a) => Math.min(...a.map(num))),
      max: this.native("max", (a) => Math.max(...a.map(num))),
      random: this.native("random", () => random()),
      sin: this.native("sin", (a) => Math.sin(num(a[0]))),
      cos: this.native("cos", (a) => Math.cos(num(a[0]))),
      log: this.native("log", (a) => Math.log(num(a[0]))),
    }), true);
    g.declare("JSON", this.namespace({
      stringify: this.native("stringify", (a) => {
        const text = JSON.stringify(toJson(a[0], 0) ?? null);
        this.checkString(text);
        return text;
      }),
      parse: this.native("parse", (a) => {
        const text = String(a[0] ?? "");
        this.checkString(text);
        try { return fromJson(JSON.parse(text) as JsonValue); } catch { throw new SandboxError("JSON.parse got invalid JSON", "runtime"); }
      }),
    }), true);
    g.declare("Object", this.namespace({
      keys: this.native("keys", (a) => ownKeys(a[0])),
      values: this.native("values", (a) => ownKeys(a[0]).map((key) => getOwn(a[0], key))),
      entries: this.native("entries", (a) => ownKeys(a[0]).map((key) => [key, getOwn(a[0], key)])),
      assign: this.native("assign", (a) => {
        const target = a[0];
        if (!isRec(target) || FROZEN.has(target)) throw new SandboxError("Object.assign needs a plain object", "runtime");
        for (const source of a.slice(1)) for (const key of ownKeys(source)) setProp(target, key, getOwn(source, key));
        return target;
      }),
    }), true);
    g.declare("Array", this.namespace({
      isArray: this.native("isArray", (a) => Array.isArray(a[0])),
      from: this.native("from", (a) => {
        const src = a[0];
        if (Array.isArray(src)) return src.slice();
        if (typeof src === "string") return Array.from(src);
        const length = isRec(src) ? toNumber(src.length) : 0;
        if (!Number.isFinite(length) || length < 0 || length > SANDBOX_LIMITS.arrayLength) throw new SandboxError("Array too large", "runtime");
        const mapper = a[1];
        return Array.from({ length }, (_, index) => mapper ? this.callValue(mapper, [undefined, index]) : undefined);
      }),
    }), true);
    g.declare("Number", this.native("Number", (a) => toNumber(a[0])), true);
    g.declare("String", this.native("String", (a) => stringify(a[0])), true);
    g.declare("Boolean", this.native("Boolean", (a) => Boolean(a[0])), true);
    g.declare("parseInt", this.native("parseInt", (a) => parseInt(String(a[0]), a[1] === undefined ? 10 : toNumber(a[1]))), true);
    g.declare("parseFloat", this.native("parseFloat", (a) => parseFloat(String(a[0]))), true);
    g.declare("isNaN", this.native("isNaN", (a) => Number.isNaN(toNumber(a[0]))), true);
    g.declare("isFinite", this.native("isFinite", (a) => Number.isFinite(toNumber(a[0]))), true);
    g.declare("NaN", NaN, true);
    g.declare("Infinity", Infinity, true);
    g.declare("console", this.namespace({
      log: this.native("log", (a) => { if (this.logs.length < 50) this.logs.push(a.map((item) => stringify(item)).join(" ").slice(0, 300)); return undefined; }),
    }), true);
    for (const [name, ns] of Object.entries(this.options.host ?? {})) {
      const entries: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(ns)) {
        if (BLOCKED_KEYS.has(key)) continue;
        entries[key] = typeof value === "function"
          ? this.native(key, (args) => fromJson(jsonSafe(value(...args.map((arg) => toJson(arg, 0) ?? null)))))
          : value;
      }
      g.declare(name, this.namespace(entries), true);
    }
  }

  private checkString(value: string) {
    if (value.length > SANDBOX_LIMITS.stringLength) throw new SandboxError("Text grew too large", "runtime");
  }
  private checkArray(value: unknown[]) {
    if (value.length > SANDBOX_LIMITS.arrayLength) throw new SandboxError("List grew too large", "runtime");
  }

  // ------------------------------------------------------------ statements

  private hoist(body: Node[], scope: Scope) {
    for (const stmt of body) if (stmt.t === "FuncDecl") scope.declare(stmt.name, new Closure(stmt.fn, scope, stmt.name), false);
  }

  private execBody(body: Node[], scope: Scope): unknown {
    for (const stmt of body) {
      const signal = this.exec(stmt, scope);
      if (signal !== undefined) return signal;
    }
    return undefined;
  }

  private exec(node: Node, scope: Scope): unknown {
    this.tick();
    switch (node.t) {
      case "Empty": case "FuncDecl": return undefined;
      case "Expr": this.eval(node.expr, scope); return undefined;
      case "Var":
        for (const decl of node.decls as { target: Node; init: Node | null }[]) {
          this.bind(decl.target, decl.init ? this.eval(decl.init, scope) : undefined, scope, node.kind === "const");
        }
        return undefined;
      case "Return": return new ReturnSignal(node.arg ? this.eval(node.arg, scope) : undefined);
      case "If":
        if (truthy(this.eval(node.test, scope))) return this.exec(node.then, new Scope(scope));
        return node.otherwise ? this.exec(node.otherwise, new Scope(scope)) : undefined;
      case "Block": { const inner = new Scope(scope); this.hoist(node.body, inner); return this.execBody(node.body, inner); }
      case "While":
        while (truthy(this.eval(node.test, scope))) {
          const signal = this.exec(node.body, new Scope(scope));
          if (signal === BREAK) break;
          if (signal === CONTINUE) continue;
          if (signal !== undefined) return signal;
        }
        return undefined;
      case "For": {
        const loop = new Scope(scope);
        if (node.init) this.exec(node.init, loop);
        while (!node.test || truthy(this.eval(node.test, loop))) {
          const signal = this.exec(node.body, new Scope(loop));
          if (signal === BREAK) break;
          if (signal !== undefined && signal !== CONTINUE) return signal;
          if (node.update) this.eval(node.update, loop);
        }
        return undefined;
      }
      case "ForOf": {
        const iterable = this.eval(node.iterable, scope);
        const items = Array.isArray(iterable) ? iterable.slice() : typeof iterable === "string" ? Array.from(iterable) : null;
        if (!items) throw new SandboxError("for...of needs a list or text", "runtime");
        for (const item of items) {
          const inner = new Scope(scope);
          this.bind(node.target, item, inner, node.kind === "const");
          const signal = this.exec(node.body, inner);
          if (signal === BREAK) break;
          if (signal !== undefined && signal !== CONTINUE) return signal;
        }
        return undefined;
      }
      case "Break": return BREAK;
      case "Continue": return CONTINUE;
      default: throw new SandboxError("Unsupported statement " + node.t, "syntax");
    }
  }

  private bind(target: Node, value: unknown, scope: Scope, constant: boolean) {
    if (target.t === "Id") { scope.declare(target.name, value, constant); return; }
    if (target.t === "ArrPat") {
      const list = Array.isArray(value) ? value : typeof value === "string" ? Array.from(value) : null;
      if (!list) throw new SandboxError("Cannot destructure that value as a list", "runtime");
      (target.elems as (Node | null)[]).forEach((elem, index) => {
        if (!elem) return;
        let item = list[index];
        if (item === undefined && elem.dflt) item = this.eval(elem.dflt, scope);
        this.bind(elem.target, item, scope, constant);
      });
      return;
    }
    if (target.t === "ObjPat") {
      if (value === null || value === undefined) throw new SandboxError("Cannot destructure an empty value", "runtime");
      for (const prop of target.props as { key: string; target: Node; dflt: Node | null }[]) {
        let item = this.getMember(value, prop.key);
        if (item === undefined && prop.dflt) item = this.eval(prop.dflt, scope);
        this.bind(prop.target, item, scope, constant);
      }
      return;
    }
    throw new SandboxError("Bad binding", "syntax");
  }

  // ------------------------------------------------------------ functions

  private invoke(fn: Closure, args: unknown[]): unknown {
    this.depth++;
    if (this.depth > SANDBOX_LIMITS.callDepth) { this.depth = 0; throw new SandboxError("Too much recursion", "budget"); }
    try {
      const scope = new Scope(fn.scope);
      (fn.fn.params as Node[]).forEach((param, index) => {
        if (param.t === "Rest") { this.bind(param.target, args.slice(index), scope, false); return; }
        let value = args[index];
        if (value === undefined && param.dflt) value = this.eval(param.dflt, scope);
        this.bind(param.target, value, scope, false);
      });
      if (fn.fn.expr) return this.eval(fn.fn.body, scope);
      this.hoist(fn.fn.body.body, scope);
      const signal = this.execBody(fn.fn.body.body, scope);
      return signal instanceof ReturnSignal ? signal.value : undefined;
    } finally {
      this.depth--;
    }
  }

  private callValue(callee: unknown, args: unknown[]): unknown {
    this.tick();
    if (callee instanceof Closure) return this.invoke(callee, args);
    if (callee instanceof NativeFn) return callee.call(args);
    throw new SandboxError("That is not a function", "runtime");
  }

  // ------------------------------------------------------------ expressions

  private eval(node: Node, scope: Scope): unknown {
    this.tick();
    switch (node.t) {
      case "Num": return node.v;
      case "Str": return node.v;
      case "Bool": return node.v;
      case "Null": return null;
      case "Undef": return undefined;
      case "Tmpl": {
        let out = node.parts[0] as string;
        (node.exprs as Node[]).forEach((expr, index) => { out += stringify(this.eval(expr, scope)) + node.parts[index + 1]; });
        this.checkString(out);
        return out;
      }
      case "Id": {
        const slot = scope.lookup(node.name);
        if (!slot) throw new SandboxError(node.name + " is not defined", "runtime");
        return slot.value;
      }
      case "Arr": {
        const out: unknown[] = [];
        for (const elem of node.elems as Node[]) {
          if (elem.t === "Spread") { const src = this.eval(elem.arg, scope); out.push(...spreadable(src)); }
          else out.push(this.eval(elem, scope));
        }
        this.checkArray(out);
        return out;
      }
      case "Obj": {
        const out = record();
        for (const prop of node.props as Node[]) {
          if (prop.t === "SpreadProp") { const src = this.eval(prop.arg, scope); if (src !== null && src !== undefined) for (const key of ownKeys(src)) setProp(out, key, getOwn(src, key)); continue; }
          const key = stringify(this.eval(prop.key, scope));
          const value = prop.value.t === "Func" ? new Closure(prop.value, scope, key) : this.eval(prop.value, scope);
          setProp(out, key, value);
        }
        return out;
      }
      case "Func": return new Closure(node, scope, node.name ?? "anonymous");
      case "Seq": { let last: unknown; for (const item of node.list as Node[]) last = this.eval(item, scope); return last; }
      case "Unary": {
        if (node.op === "typeof") {
          if (node.arg.t === "Id" && !scope.lookup(node.arg.name)) return "undefined";
          return typeOf(this.eval(node.arg, scope));
        }
        const value = this.eval(node.arg, scope);
        if (node.op === "!") return !truthy(value);
        if (node.op === "-") return -toNumber(value);
        return toNumber(value);
      }
      case "Update": {
        const old = toNumber(this.eval(node.arg, scope));
        const next = node.op === "++" ? old + 1 : old - 1;
        this.assign(node.arg, next, scope);
        return node.prefix ? next : old;
      }
      case "Logical": {
        const left = this.eval(node.left, scope);
        if (node.op === "&&") return truthy(left) ? this.eval(node.right, scope) : left;
        if (node.op === "||") return truthy(left) ? left : this.eval(node.right, scope);
        return left === null || left === undefined ? this.eval(node.right, scope) : left;
      }
      case "Binary": return this.binary(node.op, this.eval(node.left, scope), this.eval(node.right, scope));
      case "Cond": return truthy(this.eval(node.test, scope)) ? this.eval(node.then, scope) : this.eval(node.otherwise, scope);
      case "Assign": {
        if (node.op === "=") { const value = this.eval(node.value, scope); this.assign(node.target, value, scope); return value; }
        const current = this.eval(node.target, scope);
        if (node.op === "&&=") { if (!truthy(current)) return current; const v = this.eval(node.value, scope); this.assign(node.target, v, scope); return v; }
        if (node.op === "||=") { if (truthy(current)) return current; const v = this.eval(node.value, scope); this.assign(node.target, v, scope); return v; }
        if (node.op === "??=") { if (current !== null && current !== undefined) return current; const v = this.eval(node.value, scope); this.assign(node.target, v, scope); return v; }
        const value = this.binary((node.op as string).slice(0, -1), current, this.eval(node.value, scope));
        this.assign(node.target, value, scope);
        return value;
      }
      case "Member": {
        const obj = this.eval(node.obj, scope);
        if ((obj === null || obj === undefined) && node.optional) return undefined;
        return this.getMember(obj, stringify(this.eval(node.prop, scope)));
      }
      case "Call": {
        let callee: unknown;
        if (node.callee.t === "Member") {
          const obj = this.eval(node.callee.obj, scope);
          if ((obj === null || obj === undefined) && node.callee.optional) return undefined;
          callee = this.getMember(obj, stringify(this.eval(node.callee.prop, scope)));
        } else callee = this.eval(node.callee, scope);
        if ((callee === null || callee === undefined) && node.optional) return undefined;
        const args: unknown[] = [];
        for (const arg of node.args as Node[]) {
          if (arg.t === "Spread") args.push(...spreadable(this.eval(arg.arg, scope)));
          else args.push(this.eval(arg, scope));
        }
        return this.callValue(callee, args);
      }
      case "Spread": throw new SandboxError("Unexpected ...", "syntax");
      default: throw new SandboxError("Unsupported expression " + node.t, "syntax");
    }
  }

  private binary(op: string, left: unknown, right: unknown): unknown {
    switch (op) {
      case "+": {
        if (typeof left === "string" || typeof right === "string") {
          const out = stringify(left) + stringify(right);
          this.checkString(out);
          return out;
        }
        return toNumber(left) + toNumber(right);
      }
      case "-": return toNumber(left) - toNumber(right);
      case "*": return toNumber(left) * toNumber(right);
      case "/": return toNumber(left) / toNumber(right);
      case "%": return toNumber(left) % toNumber(right);
      case "**": return toNumber(left) ** toNumber(right);
      // Equality is always strict: == behaves like === in mini-apps.
      case "===": case "==": return left === right || (Number.isNaN(left) && Number.isNaN(right) ? false : false);
      case "!==": case "!=": return left !== right;
      case "<": return compare(left, right) < 0;
      case ">": return compare(left, right) > 0;
      case "<=": { const c = compare(left, right); return c <= 0 && !Number.isNaN(c); }
      case ">=": { const c = compare(left, right); return c >= 0 && !Number.isNaN(c); }
      default: throw new SandboxError("Unsupported operator " + op, "syntax");
    }
  }

  private assign(target: Node, value: unknown, scope: Scope) {
    if (target.t === "Id") {
      const slot = scope.lookup(target.name);
      if (!slot) throw new SandboxError(target.name + " is not defined", "runtime");
      if (slot.constant) throw new SandboxError("Cannot change constant " + target.name, "runtime");
      slot.value = value;
      return;
    }
    if (target.t === "Member") {
      const obj = this.eval(target.obj, scope);
      const key = stringify(this.eval(target.prop, scope));
      if (BLOCKED_KEYS.has(key)) throw new SandboxError("That property is not available", "forbidden");
      if (Array.isArray(obj)) {
        if (key === "length") { const length = toNumber(value); if (!Number.isInteger(length) || length < 0 || length > SANDBOX_LIMITS.arrayLength) throw new SandboxError("Bad length", "runtime"); obj.length = length; return; }
        const index = Number(key);
        if (!Number.isInteger(index) || index < 0 || index >= SANDBOX_LIMITS.arrayLength) throw new SandboxError("Bad list index", "runtime");
        obj[index] = value;
        return;
      }
      if (isRec(obj) && !FROZEN.has(obj)) { setProp(obj, key, value); return; }
      throw new SandboxError("Cannot set " + key + " here", "runtime");
    }
    throw new SandboxError("Bad assignment", "syntax");
  }

  private getMember(obj: unknown, key: string): unknown {
    if (BLOCKED_KEYS.has(key)) throw new SandboxError("That property is not available", "forbidden");
    if (obj === null || obj === undefined) throw new SandboxError("Cannot read " + key + " of " + String(obj), "runtime");
    if (typeof obj === "string") {
      if (key === "length") return obj.length;
      if (/^\d+$/.test(key)) return obj[Number(key)];
      if (STRING_METHODS.has(key)) return this.stringMethod(obj, key);
      return undefined;
    }
    if (typeof obj === "number") return NUMBER_METHODS.has(key) ? this.native(key, (a) => key === "toFixed" ? obj.toFixed(Math.max(0, Math.min(20, toNumber(a[0] ?? 0)))) : String(obj)) : undefined;
    if (Array.isArray(obj)) {
      if (key === "length") return obj.length;
      if (/^\d+$/.test(key)) return obj[Number(key)];
      if (ARRAY_METHODS.has(key)) return this.arrayMethod(obj, key);
      return undefined;
    }
    if (isRec(obj)) return getOwn(obj, key);
    return undefined;
  }

  private stringMethod(s: string, key: string): NativeFn {
    return this.native(key, (a) => {
      const str = (i: number) => stringify(a[i]);
      switch (key) {
        case "toUpperCase": return s.toUpperCase();
        case "toLowerCase": return s.toLowerCase();
        case "trim": return s.trim();
        case "trimStart": return s.trimStart();
        case "trimEnd": return s.trimEnd();
        case "split": { const out = a[0] === undefined ? [s] : s.split(str(0)); this.checkArray(out); return out; }
        case "slice": return s.slice(optNum(a[0]), optNum(a[1]));
        case "substring": return s.substring(toNumber(a[0] ?? 0), optNum(a[1]));
        case "includes": return s.includes(str(0));
        case "indexOf": return s.indexOf(str(0));
        case "lastIndexOf": return s.lastIndexOf(str(0));
        case "startsWith": return s.startsWith(str(0));
        case "endsWith": return s.endsWith(str(0));
        case "padStart": case "padEnd": {
          const length = Math.min(toNumber(a[0]), 1000);
          return key === "padStart" ? s.padStart(length, a[1] === undefined ? " " : str(1)) : s.padEnd(length, a[1] === undefined ? " " : str(1));
        }
        case "repeat": { const count = toNumber(a[0]); if (!(count >= 0) || s.length * count > SANDBOX_LIMITS.stringLength) throw new SandboxError("Text grew too large", "runtime"); return s.repeat(count); }
        case "replace": return s.replace(str(0), () => str(1));
        case "replaceAll": { const out = s.split(str(0)).join(str(1)); this.checkString(out); return out; }
        case "charAt": return s.charAt(toNumber(a[0] ?? 0));
        case "concat": { const out = s + a.map((item) => stringify(item)).join(""); this.checkString(out); return out; }
        case "at": return s.at(toNumber(a[0] ?? 0));
        default: return s;
      }
    });
  }

  private arrayMethod(arr: unknown[], key: string): NativeFn {
    return this.native(key, (a) => {
      const fn = a[0];
      const each = (cb: (item: unknown, index: number) => boolean | void) => {
        const snapshot = arr.slice();
        for (let index = 0; index < snapshot.length; index++) { this.tick(); if (cb(snapshot[index], index) === true) return; }
      };
      switch (key) {
        case "push": arr.push(...a); this.checkArray(arr); return arr.length;
        case "pop": return arr.pop();
        case "shift": return arr.shift();
        case "unshift": arr.unshift(...a); this.checkArray(arr); return arr.length;
        case "slice": return arr.slice(optNum(a[0]), optNum(a[1]));
        case "splice": { const out = arr.splice(toNumber(a[0] ?? 0), a[1] === undefined ? arr.length : toNumber(a[1]), ...a.slice(2)); this.checkArray(arr); return out; }
        case "concat": { const out = arr.concat(...a.map((item) => Array.isArray(item) ? item : [item])); this.checkArray(out); return out; }
        case "join": { const out = arr.map((item) => item === null || item === undefined ? "" : stringify(item)).join(a[0] === undefined ? "," : stringify(a[0])); this.checkString(out); return out; }
        case "indexOf": return arr.indexOf(a[0]);
        case "lastIndexOf": return arr.lastIndexOf(a[0]);
        case "includes": return arr.includes(a[0]);
        case "reverse": return arr.reverse();
        case "at": return arr.at(toNumber(a[0] ?? 0));
        case "fill": { arr.fill(a[0]); return arr; }
        case "flat": { const out = arr.flat(1); this.checkArray(out); return out; }
        case "map": { const out: unknown[] = []; each((item, index) => { out.push(this.callValue(fn, [item, index, arr])); }); return out; }
        case "filter": { const out: unknown[] = []; each((item, index) => { if (truthy(this.callValue(fn, [item, index, arr]))) out.push(item); }); return out; }
        case "forEach": each((item, index) => { this.callValue(fn, [item, index, arr]); }); return undefined;
        case "find": { let found: unknown; each((item, index) => { if (truthy(this.callValue(fn, [item, index, arr]))) { found = item; return true; } }); return found; }
        case "findIndex": { let found = -1; each((item, index) => { if (truthy(this.callValue(fn, [item, index, arr]))) { found = index; return true; } }); return found; }
        case "some": { let hit = false; each((item, index) => { if (truthy(this.callValue(fn, [item, index, arr]))) { hit = true; return true; } }); return hit; }
        case "every": { let all = true; each((item, index) => { if (!truthy(this.callValue(fn, [item, index, arr]))) { all = false; return true; } }); return all; }
        case "reduce": {
          let index = 0; let acc: unknown;
          if (a.length >= 2) acc = a[1];
          else { if (!arr.length) throw new SandboxError("reduce of an empty list needs a start value", "runtime"); acc = arr[0]; index = 1; }
          for (; index < arr.length; index++) { this.tick(); acc = this.callValue(fn, [acc, arr[index], index, arr]); }
          return acc;
        }
        case "sort": {
          // Insertion-free merge sort so the comparator runs inside the step budget.
          const cmp = fn === undefined ? (x: unknown, y: unknown) => (stringify(x) < stringify(y) ? -1 : stringify(x) > stringify(y) ? 1 : 0) : (x: unknown, y: unknown) => toNumber(this.callValue(fn, [x, y]));
          const sorted = mergeSort(arr.slice(), (x, y) => { this.tick(); return cmp(x, y); });
          for (let i = 0; i < sorted.length; i++) arr[i] = sorted[i];
          return arr;
        }
        default: return undefined;
      }
    });
  }
}

function mergeSort(items: unknown[], cmp: (a: unknown, b: unknown) => number): unknown[] {
  if (items.length < 2) return items;
  const mid = items.length >> 1;
  const left = mergeSort(items.slice(0, mid), cmp);
  const right = mergeSort(items.slice(mid), cmp);
  const out: unknown[] = [];
  let i = 0; let j = 0;
  while (i < left.length && j < right.length) out.push(cmp(left[i], right[j]) <= 0 ? left[i++] : right[j++]);
  while (i < left.length) out.push(left[i++]);
  while (j < right.length) out.push(right[j++]);
  return out;
}

function isRec(value: unknown): value is Rec {
  return typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Closure) && !(value instanceof NativeFn);
}
function ownKeys(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((_, index) => String(index));
  if (typeof value === "string") return Array.from(value, (_, index) => String(index));
  if (!isRec(value)) return [];
  return Object.keys(value).filter((key) => !BLOCKED_KEYS.has(key));
}
function getOwn(value: unknown, key: string): unknown {
  if (BLOCKED_KEYS.has(key)) return undefined;
  if (Array.isArray(value) || typeof value === "string") return (value as ArrayLike<unknown>)[Number(key)];
  if (!isRec(value)) return undefined;
  return Object.prototype.hasOwnProperty.call(value, key) ? value[key] : undefined;
}
function setProp(target: Rec, key: string, value: unknown) {
  if (BLOCKED_KEYS.has(key)) throw new SandboxError("That property is not available", "forbidden");
  if (!Object.prototype.hasOwnProperty.call(target, key) && Object.keys(target).length >= SANDBOX_LIMITS.arrayLength) throw new SandboxError("Object grew too large", "runtime");
  Object.defineProperty(target, key, { value, writable: true, enumerable: true, configurable: true });
}
function spreadable(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") return Array.from(value);
  throw new SandboxError("Only lists and text can be spread", "runtime");
}
function truthy(value: unknown) { return Boolean(value); }
function optNum(value: unknown) { return value === undefined ? undefined : toNumber(value); }
function toNumber(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value === null) return 0;
  if (typeof value === "string") { const trimmed = value.trim(); return trimmed === "" ? 0 : Number(trimmed); }
  return NaN;
}
function compare(left: unknown, right: unknown): number {
  if (typeof left === "string" && typeof right === "string") return left < right ? -1 : left > right ? 1 : 0;
  const a = toNumber(left); const b = toNumber(right);
  if (Number.isNaN(a) || Number.isNaN(b)) return NaN;
  return a - b;
}
function typeOf(value: unknown) {
  if (value instanceof Closure || value instanceof NativeFn) return "function";
  if (value === null) return "object";
  return typeof value;
}
function stringify(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === undefined) return "undefined";
  if (value === null) return "null";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map((item) => item === null || item === undefined ? "" : stringify(item)).join(",");
  if (value instanceof Closure || value instanceof NativeFn) return "function";
  return "[object Object]";
}

function jsonSafe(value: unknown): JsonValue {
  try { return value === undefined ? null : JSON.parse(JSON.stringify(value)) as JsonValue; } catch { return null; }
}

/** Convert a host JSON value into sandbox values (prototype-less objects). */
function fromJson(value: JsonValue | undefined, depth = 0): unknown {
  if (depth > SANDBOX_LIMITS.jsonDepth) throw new SandboxError("Data is nested too deeply", "runtime");
  if (value === null || value === undefined) return value ?? undefined;
  if (Array.isArray(value)) return value.map((item) => fromJson(item, depth + 1));
  if (typeof value === "object") {
    const out = record();
    for (const key of Object.keys(value)) if (!BLOCKED_KEYS.has(key)) setProp(out, key, fromJson(value[key], depth + 1));
    return out;
  }
  return value;
}

/** Convert a sandbox value into plain JSON for the host. Functions become undefined. */
export function toJson(value: unknown, depth: number): JsonValue | undefined {
  if (depth > SANDBOX_LIMITS.jsonDepth) throw new SandboxError("Data is nested too deeply", "runtime");
  if (value === undefined || value instanceof Closure || value instanceof NativeFn) return undefined;
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (Array.isArray(value)) return value.map((item) => toJson(item, depth + 1) ?? null);
  if (isRec(value)) {
    const out: { [key: string]: JsonValue } = {};
    for (const key of ownKeys(value)) { const item = toJson(value[key], depth + 1); if (item !== undefined) out[key] = item; }
    return out;
  }
  return undefined;
}

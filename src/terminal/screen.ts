// A small filter language for the screener: rsi < 30 and turnover > 5 and close > sma200
// Parsed by hand so that typed text is never run as code.

type Value = number | string | boolean;
export type Predicate = (row: Record<string, unknown>) => boolean;
type Node = (row: Record<string, unknown>) => Value;

const TOKEN = /\s*(?:(\d+(?:\.\d+)?)|"([^"]*)"|'([^']*)'|([A-Za-z_][A-Za-z0-9_]*)|(<=|>=|!=|==|[<>=~+\-*/()]))/y;

interface Token { kind: "num" | "str" | "word" | "op"; text: string }

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  TOKEN.lastIndex = 0;
  const text = src.trim();
  while (TOKEN.lastIndex < text.length) {
    const at = TOKEN.lastIndex;
    const m = TOKEN.exec(text);
    if (!m) throw new Error(`Cannot read the filter from "${text.slice(at)}"`);
    if (m[1] !== undefined) out.push({ kind: "num", text: m[1] });
    else if (m[2] !== undefined || m[3] !== undefined) out.push({ kind: "str", text: m[2] ?? m[3] });
    else if (m[4] !== undefined) out.push({ kind: "word", text: m[4].toLowerCase() });
    else out.push({ kind: "op", text: m[5] });
  }
  return out;
}

export function compileFilter(src: string, fields: readonly string[]): Predicate {
  const tokens = tokenize(src);
  if (!tokens.length) throw new Error("The filter is empty");
  let i = 0;
  const is = (text: string) => tokens[i] && tokens[i].kind !== "str" && tokens[i].text === text;
  const eat = (text: string) => (is(text) ? (i++, true) : false);

  const or = (): Node => {
    let left = and();
    while (eat("or")) { const a = left, b = and(); left = (r) => Boolean(a(r)) || Boolean(b(r)); }
    return left;
  };
  const and = (): Node => {
    let left = not();
    while (eat("and")) { const a = left, b = not(); left = (r) => Boolean(a(r)) && Boolean(b(r)); }
    return left;
  };
  const not = (): Node => {
    if (eat("not")) { const a = not(); return (r) => !a(r); }
    return compare();
  };
  const compare = (): Node => {
    const a = sum();
    const op = tokens[i]?.kind === "op" && /^(<|>|<=|>=|=|==|!=|~)$/.test(tokens[i].text) ? tokens[i++].text : null;
    if (!op) return a;
    const b = sum();
    return (r) => {
      const x = a(r), y = b(r);
      if (op === "~") return String(x).toLowerCase().includes(String(y).toLowerCase());
      if (op === "=" || op === "==") return typeof x === "string" ? x.toLowerCase() === String(y).toLowerCase() : x === y;
      if (op === "!=") return typeof x === "string" ? x.toLowerCase() !== String(y).toLowerCase() : x !== y;
      const n = Number(x), m = Number(y);
      return op === "<" ? n < m : op === ">" ? n > m : op === "<=" ? n <= m : n >= m;
    };
  };
  const sum = (): Node => {
    let left = product();
    while (is("+") || is("-")) {
      const op = tokens[i++].text, a = left, b = product();
      left = op === "+" ? (r) => Number(a(r)) + Number(b(r)) : (r) => Number(a(r)) - Number(b(r));
    }
    return left;
  };
  const product = (): Node => {
    let left = atom();
    while (is("*") || is("/")) {
      const op = tokens[i++].text, a = left, b = atom();
      left = op === "*" ? (r) => Number(a(r)) * Number(b(r)) : (r) => Number(a(r)) / Number(b(r));
    }
    return left;
  };
  const atom = (): Node => {
    const t = tokens[i];
    if (!t) throw new Error("The filter stops too early");
    if (eat("(")) {
      const inner = or();
      if (!eat(")")) throw new Error("A bracket is not closed");
      return inner;
    }
    if (eat("-")) { const a = atom(); return (r) => -Number(a(r)); }
    i++;
    if (t.kind === "num") { const n = Number(t.text); return () => n; }
    if (t.kind === "str") return () => t.text;
    if (t.kind === "word") {
      if (!fields.includes(t.text)) throw new Error(`Unknown field "${t.text}". Fields: ${fields.join(", ")}`);
      return (r) => r[t.text] as Value;
    }
    throw new Error(`Unexpected "${t.text}"`);
  };

  const root = or();
  if (i < tokens.length) throw new Error(`Unexpected "${tokens[i].text}"`);
  return (row) => Boolean(root(row));
}

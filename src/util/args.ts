export interface ParsedArgs {
  cmd: string;
  positional: string[];
  flags: Record<string, string | true>;
  /** repeated --param k=v */
  params: Record<string, string>;
}

export function parseArgs(argv: string[]): ParsedArgs {
  const [cmd = "help", ...rest] = argv;
  const flags: Record<string, string | true> = {};
  const params: Record<string, string> = {};
  const positional: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const eq = key.indexOf("=");
      if (eq >= 0) {
        flags[key.slice(0, eq)] = key.slice(eq + 1);
      } else if (rest[i + 1] !== undefined && !rest[i + 1].startsWith("--")) {
        if (key === "param" || key === "p") {
          const [k, v] = rest[++i].split("=");
          params[k] = v;
        } else flags[key] = rest[++i];
      } else flags[key] = true;
    } else if (a.includes("=") && /^[A-Za-z_]\w*=/.test(a)) {
      const [k, v] = a.split("=");
      params[k] = v;
    } else positional.push(a);
  }
  return { cmd, positional, flags, params };
}

export function coerce(v: string): number | boolean | string {
  if (v === "true") return true;
  if (v === "false") return false;
  const n = Number(v);
  return v.trim() !== "" && Number.isFinite(n) ? n : v;
}

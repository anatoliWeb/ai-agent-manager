export const GLOBAL_SPEC = { values: ["root"], booleans: ["json", "help"] };

export function parseArgs(argv, spec = {}) {
  const values = new Set([...GLOBAL_SPEC.values, ...(spec.values ?? [])]);
  const booleans = new Set([...GLOBAL_SPEC.booleans, ...(spec.booleans ?? [])]);
  const flags = {};
  const positionals = [];
  const errors = [];
  let rest = [];
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--") {
      rest = argv.slice(i + 1);
      break;
    }
    if (token === "-h") {
      flags.help = true;
    } else if (token.startsWith("--")) {
      const eq = token.indexOf("=");
      const name = eq === -1 ? token.slice(2) : token.slice(2, eq);
      if (values.has(name)) {
        const value = eq === -1 ? argv[(i += 1)] : token.slice(eq + 1);
        if (value === undefined || value === "") errors.push(`option --${name} needs a value`);
        else flags[name] = value;
      } else if (booleans.has(name)) {
        if (eq === -1) flags[name] = true;
        else if (/^(true|1|yes)$/i.test(token.slice(eq + 1))) flags[name] = true;
        else if (/^(false|0|no)$/i.test(token.slice(eq + 1))) flags[name] = false;
        else errors.push(`option --${name} takes true or false`);
      } else {
        errors.push(`unknown option --${name}`);
      }
    } else {
      positionals.push(token);
    }
  }
  return { flags, positionals, rest, errors };
}

export function splitCommand(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--") break;
    if (token === "--root") {
      i += 1;
      continue;
    }
    if (token.startsWith("-")) continue;
    return { command: token, args: [...argv.slice(0, i), ...argv.slice(i + 1)] };
  }
  return { command: null, args: argv };
}

export function parsePositiveInt(raw, name) {
  if (raw === undefined) return { value: undefined };
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    return { error: `option --${name} needs a positive integer` };
  }
  return { value };
}

import { existsSync, readFileSync, rmSync } from "node:fs";
import { DEFAULT_ADAPTER } from "./adapter/index.mjs";
import { writeFileAtomic } from "./fsutil.mjs";

export const MARKER = "ai-agent-manager:generated";

export function buildOpenCodeConfig({ registry, settings, resolution, adapter = DEFAULT_ADAPTER }) {
  return adapter.buildConfig({ registry, settings, resolution });
}

export function renderJsonc(config, note) {
  const header = [
    `// ${MARKER} - do not edit by hand.`,
    `// ${note}`,
    "// Regenerate with: ai-agent apply",
  ].join("\n");
  return `${header}\n${JSON.stringify(config, null, 2)}\n`;
}

const MARKER_LINE = new RegExp(`^\\s*// ${MARKER} - do not edit by hand\\.`);

export function isManaged(path) {
  if (!existsSync(path)) return null;
  return MARKER_LINE.test(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
}

export function writeManaged(path, config, note) {
  const managed = isManaged(path);
  if (managed === false)
    return { written: false, reason: "foreign file without the manager marker" };
  const text = renderJsonc(config, note);
  if (managed === true && readFileSync(path, "utf8") === text)
    return { written: false, reason: "unchanged" };
  writeFileAtomic(path, text);
  return { written: true };
}

export function removeManaged(path) {
  if (isManaged(path) === true) {
    rmSync(path, { force: true });
    return true;
  }
  return false;
}

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const root = resolve(process.argv[2] ?? ".");
const skip = new Set(["node_modules", ".git", "history"]);

function markdown(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (skip.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...markdown(path));
    else if (name.endsWith(".md")) out.push(path);
  }
  return out;
}

const slug = (heading) =>
  heading
    .toLowerCase()
    .replace(/[`*_]/g, "")
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .trim()
    .replace(/\s/g, "-");

function anchors(file) {
  const text = readFileSync(file, "utf8").replace(/```[\s\S]*?```/g, "");
  return new Set([...text.matchAll(/^#{1,6}\s+(.+)$/gm)].map((match) => slug(match[1])));
}

let broken = 0;
for (const file of markdown(root)) {
  const text = readFileSync(file, "utf8").replace(/```[\s\S]*?```/g, "");
  for (const match of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    const [target, anchor] = match[1].split("#");
    if (/^[a-z]+:/i.test(match[1])) continue;
    const path = target ? resolve(dirname(file), decodeURI(target)) : file;
    const problem = !existsSync(path)
      ? "missing file"
      : anchor && path.endsWith(".md") && !anchors(path).has(anchor)
        ? "missing anchor"
        : null;
    if (problem) {
      broken += 1;
      console.log(`${file.slice(root.length + 1)}: ${match[1]} (${problem})`);
    }
  }
}
console.log(broken === 0 ? "links ok" : `${broken} broken link(s)`);
process.exit(broken === 0 ? 0 : 1);

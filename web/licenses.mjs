// Writes the licenses of everything inside the ready-made program: node web/licenses.mjs > LICENSES.txt
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const root = join(import.meta.dirname, "..");
const target = execFileSync("rustc", ["-vV"]).toString().match(/host: (\S+)/)[1];
const { packages, resolve, workspace_members } = JSON.parse(
  execFileSync("cargo", ["metadata", "--format-version", "1", "--locked", "--filter-platform", target], { cwd: root, maxBuffer: 1e9 }),
);
const used = new Set(resolve.nodes.map((n) => n.id));
const parts = packages.filter((p) => used.has(p.id) && !workspace_members.includes(p.id)).map((p) => ({ ...p, folder: dirname(p.manifest_path) }));

const seen = new Set();
const add = (name) => {
  if (seen.has(name)) return;
  seen.add(name);
  const folder = join(root, "web/node_modules", name);
  const about = JSON.parse(readFileSync(join(folder, "package.json")));
  parts.push({ ...about, folder });
  Object.keys(about.dependencies ?? {}).forEach(add);
};
Object.keys(JSON.parse(readFileSync(join(root, "web/package.json"))).dependencies).forEach(add);

for (const { name, version, license, authors, repository, folder } of parts) {
  const files = readdirSync(folder, { withFileTypes: true }).filter((f) => f.isFile() && /^(licen[cs]e|copying|notice|unlicense)/i.test(f.name));
  console.log(`${"=".repeat(80)}\n${name} ${version}\nLicense: ${license}`);
  // A few packages name their license but don't bring its text.
  if (!files.length) console.log(`By: ${(authors ?? []).join(", ")}\n${repository?.url ?? repository ?? ""}`);
  for (const { name } of files) console.log(`\n${readFileSync(join(folder, name), "utf8").trim()}`);
  console.log();
}

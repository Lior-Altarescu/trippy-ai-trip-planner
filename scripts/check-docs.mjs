// Check repository-relative inline links and GitHub-style section anchors offline.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, normalize, sep } from "node:path";

const files = new Set(
  execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
    .split("\0")
    .filter(Boolean),
);
const read = (path) =>
  readFileSync(path, "utf8").replace(/^```[^]*?^```[ \t]*$/gm, "");
const anchors = new Map();
function headings(path) {
  if (!anchors.has(path)) {
    const slugs = new Set();
    for (const [, title] of read(path).matchAll(/^#{1,6} (.+)$/gm)) {
      const base = title
        .trim()
        .toLowerCase()
        .replace(/[^\p{L}\p{N}_ -]/gu, "")
        .replaceAll(" ", "-");
      let slug = base;
      for (let i = 1; slugs.has(slug); i++) slug = base + "-" + i;
      slugs.add(slug);
    }
    anchors.set(path, slugs);
  }
  return anchors.get(path);
}
let count = 0;
for (const file of files) {
  if (!file.endsWith(".md")) continue;
  for (const [, link] of read(file).matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^(?:[a-z]+:|\/\/)/i.test(link)) continue;
    const [raw, anchor] = decodeURIComponent(link).split("#");
    const path = raw
      ? normalize(join(dirname(file), raw.split("?")[0]))
          .split(sep)
          .join("/")
      : file;
    const exists =
      files.has(path) ||
      [...files].some((f) => f.startsWith(path.replace(/\/$/, "") + "/"));
    if (
      !exists ||
      (anchor && path.endsWith(".md") && !headings(path).has(anchor))
    ) {
      console.error(file, "→", link);
      process.exitCode = 1;
    }
    count++;
  }
}
console.log("Checked", count, "local Markdown links.");

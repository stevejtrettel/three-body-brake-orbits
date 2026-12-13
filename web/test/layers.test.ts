// The import arrows of docs/decisions/2026-12-01-layout-and-arrows.md, enforced.
//
// Every .ts file in the checked folders is read; each relative import (static, dynamic,
// re-export, or `new URL(…, import.meta.url)` for workers) is resolved to the top-level folder
// it points into, and checked against ALLOWED. Files in src/ may not import packages at all
// (no three.js, no node:…), so the library runs unchanged in a page, a worker or Node.
//
// To change an arrow, change the decision first, then ALLOWED.

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Which top-level folders each folder may import from (itself always included). */
const ALLOWED: Record<string, readonly string[]> = {
  src: ["src"],
  viz: ["viz", "src"],
  pages: ["pages", "viz", "src", "data"], // a page may bundle its data files (Vite ?url imports)
  scripts: ["scripts", "src"],
  test: ["test", "src", "viz", "pages", "scripts"],
  ".": ["."], // vite.config.ts
};

/**
 * Imports allowed to break a rule, as "file -> specifier", each with its reason. Each allows
 * that one import only. Delete an entry when it is fixed.
 */
const EXCEPTIONS: Record<string, string> = {};

const IMPORT = [
  /\bfrom\s*["']([^"']+)["']/g, //                  import … from "x", export … from "x"
  /\bimport\s*["']([^"']+)["']/g, //                import "x"
  /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g, //      import("x")
  /new\s+URL\s*\(\s*["']([^"']+\.ts)["']\s*,\s*import\.meta\.url/g, // workers
];

function tsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...tsFiles(path));
    else if (name.endsWith(".ts")) out.push(path);
  }
  return out;
}

/** The import specifiers of a file, ignoring comments. */
function imports(path: string): string[] {
  const text = readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  return IMPORT.flatMap((re) => [...text.matchAll(re)].map((m) => m[1]!));
}

/** The top-level folder of a path inside the repo ("." for files at the root). */
const folderOf = (path: string): string => {
  const parts = relative(ROOT, path).split(sep);
  return parts.length === 1 ? "." : parts[0]!;
};

const files = [
  ...Object.keys(ALLOWED).filter((d) => d !== ".").flatMap((d) => tsFiles(join(ROOT, d))),
  join(ROOT, "vite.config.ts"),
];

test("imports follow the layout decision's arrows", () => {
  const violations: string[] = [];
  for (const file of files) {
    const name = relative(ROOT, file).split(sep).join("/");
    const from = folderOf(file);
    for (const spec of imports(file)) {
      if (`${name} -> ${spec}` in EXCEPTIONS) continue;
      if (spec.startsWith(".")) {
        const to = folderOf(resolve(dirname(file), spec));
        if (!ALLOWED[from]!.includes(to)) violations.push(`${name}: imports "${spec}" (${from}/ may not import ${to}/)`);
      } else if (from === "src") {
        violations.push(`${name}: imports package "${spec}" (src/ imports no packages: no DOM, no Node)`);
      }
    }
  }
  assert.deepEqual(violations, [], `\n${violations.join("\n")}\n`);
});

test("every exception is still needed", () => {
  for (const key of Object.keys(EXCEPTIONS)) {
    const [name, spec] = key.split(" -> ") as [string, string];
    const file = join(ROOT, name);
    assert.ok(files.includes(file) && imports(file).includes(spec), `stale exception, delete it: ${key}`);
  }
});

import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// Every folder pages/<name>/ with an index.html is a page; pages/index.html lists them.
// Adding a page means adding a folder. Paths in the built site are relative (base "./"),
// so it works at any address, including https://<user>.github.io/<repository>/.
export default defineConfig(() => {
  const abs = fileURLToPath(new URL("./pages/", import.meta.url));
  const pages: Record<string, string> = { index: `${abs}index.html` };
  for (const name of readdirSync(abs)) {
    const html = `${abs}${name}/index.html`;
    if (existsSync(html)) pages[name] = html;
  }
  return {
    root: "pages",
    base: "./",
    publicDir: "../public", // served as is: the census map's tiles, at census/
    build: { outDir: "../dist", emptyOutDir: true, rollupOptions: { input: pages } },
  };
});

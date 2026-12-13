// The main page: one card per pages/<name>/meta.json.

import "../viz/viz.css";
import "../viz/page.css";
import "./gallery.css";

interface Meta { title: string; description: string; order?: number }

const metas = import.meta.glob<Meta>("./*/meta.json", { eager: true, import: "default" });
const cards = Object.entries(metas)
  .map(([path, meta]) => ({ name: path.split("/")[1]!, ...meta }))
  .sort((a, b) => (a.order ?? 99) - (b.order ?? 99) || a.title.localeCompare(b.title));

const list = document.getElementById("cards")!;
for (const c of cards) {
  const li = document.createElement("li"), a = document.createElement("a");
  li.className = "card";
  a.href = `./${c.name}/`;
  const h = document.createElement("h2"), p = document.createElement("p");
  h.textContent = c.title;
  p.textContent = c.description;
  a.append(h, p);
  li.append(a);
  list.append(li);
}

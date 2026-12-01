"use strict";

const COLUMNS = [
  { status: "doing", title: "Pooleli" },
  { status: "next", title: "Järgmisena" },
  { status: "later", title: "Hiljem" },
];
const DONE_VISIBLE = 5;
const CHECK_EVERY_MS = 60_000;
const CHECK_TIMEOUT_MS = 4_000;

const $ = (sel) => document.querySelector(sel);

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else node.setAttribute(key, value);
  }
  for (const child of children.flat()) {
    if (child) node.append(child);
  }
  return node;
}

async function loadYaml(path) {
  const res = await fetch(path, { cache: "no-cache" });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return jsyaml.load(await res.text());
}

/* Clock and date */

function tick() {
  const now = new Date();
  const hour = now.getHours();
  let greeting = "Tere õhtust";
  if (hour < 5) greeting = "Head ööd";
  else if (hour < 11) greeting = "Tere hommikust";
  else if (hour < 18) greeting = "Tere päevast";

  $("#greeting").textContent = greeting;
  $("#date").textContent = now.toLocaleDateString("et-EE", {
    weekday: "long", day: "numeric", month: "long",
  });
  $("#clock").textContent = now.toLocaleTimeString("et-EE", {
    hour: "2-digit", minute: "2-digit",
  });
}

/* Links */

let allLinks = [];
let searchUrl = "https://www.google.com/search?q=";

function renderLinks(data) {
  if (data.search) searchUrl = data.search;
  const root = $("#links");
  root.replaceChildren();

  for (const group of data.groups || []) {
    const items = (group.links || []).map((link) => {
      const dot = el("span", { class: link.check ? "dot" : "dot none", "aria-hidden": "true" });
      const anchor = el("a", { class: "link", href: link.url, title: link.url },
        dot,
        el("span", { class: "name", text: link.name }),
        link.note && el("span", { class: "note", text: link.note }),
        link.key && el("kbd", { text: link.key }),
      );
      allLinks.push({ ...link, anchor, dot, haystack: `${link.name} ${link.note || ""} ${link.url}`.toLowerCase() });
      return el("li", {}, anchor);
    });
    root.append(el("div", { class: "group" }, el("h2", { text: group.name }), el("ul", {}, items)));
  }
}

async function check(link) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), CHECK_TIMEOUT_MS);
  try {
    // An opaque no-cors response is enough: it only resolves if DNS, TLS and HTTP worked.
    await fetch(link.url, { mode: "no-cors", cache: "no-store", signal: ctrl.signal });
    link.dot.className = "dot up";
    link.dot.title = "vastab";
  } catch {
    link.dot.className = "dot down";
    link.dot.title = "ei vasta";
  } finally {
    clearTimeout(timer);
  }
}

function checkAll() {
  if (document.hidden) return;
  allLinks.filter((l) => l.check).forEach(check);
}

/* Search and keys */

function matches(query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return allLinks.filter((l) => words.every((w) => l.haystack.includes(w)));
}

function onSearchInput() {
  const query = $("#q").value.trim();
  const root = $("#links");
  const found = query ? matches(query) : [];
  root.classList.toggle("filtering", query !== "");
  for (const link of allLinks) {
    link.anchor.classList.toggle("match", found.includes(link));
    link.anchor.classList.toggle("first", link === found[0]);
  }
}

function onSearchSubmit(event) {
  event.preventDefault();
  const query = $("#q").value.trim();
  if (!query) return;
  const found = matches(query);
  window.location.href = found.length ? found[0].url : searchUrl + encodeURIComponent(query);
}

function onKey(event) {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const input = $("#q");
  const typing = document.activeElement === input;

  if (event.key === "Escape" && typing) {
    input.value = "";
    onSearchInput();
    input.blur();
    return;
  }
  if (typing || event.target.closest("input, textarea")) return;

  if (event.key === "/") {
    event.preventDefault();
    input.focus();
    return;
  }
  const link = allLinks.find((l) => l.key && l.key === event.key);
  if (link) {
    event.preventDefault();
    window.location.href = link.url;
  }
}

/* Goals */

function parseStep(step) {
  const m = String(step).match(/^\s*\[( |x|X)\]\s*(.*)$/);
  return m ? { done: m[1] !== " ", text: m[2] } : { done: false, text: String(step) };
}

function formatDate(value) {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  const opts = { day: "numeric", month: "short", timeZone: "UTC" };
  if (date.getUTCFullYear() !== new Date().getFullYear()) opts.year = "numeric";
  return date.toLocaleDateString("et-EE", opts);
}

function card(goal) {
  const steps = (goal.steps || []).map(parseStep);
  const finished = steps.filter((s) => s.done).length;
  return el("article", { class: "card" },
    el("div", { class: "row" },
      el("h4", { class: "title", text: goal.title }),
      goal.area && el("span", { class: "area", text: goal.area }),
    ),
    goal.note && el("p", { class: "note", text: goal.note }),
    steps.length > 0 && el("div", {
      class: "progress",
      role: "progressbar",
      "aria-valuemin": "0",
      "aria-valuemax": String(steps.length),
      "aria-valuenow": String(finished),
      title: `${finished} / ${steps.length}`,
    }, el("i", { style: `width: ${(finished / steps.length) * 100}%` })),
    steps.length > 0 && el("ul", { class: "steps" },
      steps.map((s) => el("li", { class: s.done ? "ok" : "", text: s.text })),
    ),
  );
}

function renderGoals(data) {
  const goals = data.goals || [];
  const board = $("#board");
  board.replaceChildren();

  for (const col of COLUMNS) {
    const items = goals.filter((g) => g.status === col.status);
    board.append(el("div", { class: `column ${col.status}` },
      el("h3", {}, col.title, el("span", { text: String(items.length) })),
      items.length ? items.map(card) : el("p", { class: "empty", text: "Tühi" }),
    ));
  }

  const done = goals
    .filter((g) => g.status === "done")
    .sort((a, b) => new Date(b.done || 0) - new Date(a.done || 0));
  const doneRoot = $("#done");
  doneRoot.replaceChildren();

  if (done.length) {
    const rows = done.map((g, i) => {
      const li = el("li", {},
        el("time", { text: formatDate(g.done) }),
        el("span", { class: "what" }, g.title, g.note && el("span", { text: ` · ${g.note}` })),
        g.area && el("span", { class: "area", text: g.area }),
      );
      if (i >= DONE_VISIBLE) li.hidden = true;
      return li;
    });
    doneRoot.append(el("h3", { text: "Tehtud" }), el("ol", {}, rows));

    if (done.length > DONE_VISIBLE) {
      const button = el("button", { class: "more", type: "button", text: `Näita kõiki (${done.length})` });
      button.addEventListener("click", () => {
        rows.forEach((r) => { r.hidden = false; });
        button.remove();
      });
      doneRoot.append(button);
    }
  }

  const doing = goals.filter((g) => g.status === "doing").length;
  $("#goals-summary").textContent = `${doing} pooleli, ${done.length} tehtud`;
}

/* Start */

function showError(err) {
  const box = $("#error");
  box.hidden = false;
  box.textContent += `${err.message}\n`;
}

async function main() {
  tick();
  setInterval(tick, 1000);

  $("#q").addEventListener("input", onSearchInput);
  $("#search").addEventListener("submit", onSearchSubmit);
  document.addEventListener("keydown", onKey);

  const [links, goals] = await Promise.allSettled([loadYaml("links.yml"), loadYaml("goals.yml")]);

  if (links.status === "fulfilled") {
    renderLinks(links.value);
    checkAll();
    setInterval(checkAll, CHECK_EVERY_MS);
    document.addEventListener("visibilitychange", checkAll);
  } else {
    showError(links.reason);
  }

  if (goals.status === "fulfilled") renderGoals(goals.value);
  else showError(goals.reason);
}

main();

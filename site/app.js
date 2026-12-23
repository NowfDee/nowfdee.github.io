// Page behaviour: search, list filters, route tabs, rule filters, stars and the late-data notice.
const base = document.documentElement.dataset.base;
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

// ── Search ──────────────────────────────────────────────────────────────────
let index;
const loadIndex = () => (index ??= fetch(`${base}search.json`).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
  .catch((e) => { index = null; throw e; })); // forget a failed download, so the next key press tries again
const plain = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const FILLER = /\b(limited|ltd|private|pvt|and|the)\b/g; // written differently everywhere, so not compared

function find(list, text) {
  const q = plain(text), words = (plain(q.replace(FILLER, " ")) || q).split(" "), joined = words.join("");
  return list.map((c) => {
    const name = plain(c[1]), code = plain(c[0]), cut = c[1].length >= 30 && name.split(" ").at(-1); // BSE cuts names at 30 letters
    const has = (w) => name.includes(w) || code.includes(w) || (cut && cut.length > 2 && w.startsWith(cut));
    const score = code === q ? 0 : code.startsWith(q) ? 1 : name.startsWith(q) ? 2
      : words.every(has) || name.replaceAll(" ", "").includes(joined) ? 3 : 9;
    return [score, c];
  }).filter(([s]) => s < 9).sort((a, b) => a[0] - b[0] || a[1][1].localeCompare(b[1][1])).slice(0, 30).map(([, c]) => c);
}

// Letters to add, remove or change before `typed` is the start of `word`.
function slips(typed, word) {
  let row = [...Array(word.length + 1).keys()];
  for (const [i, t] of [...typed].entries()) {
    const next = [i + 1];
    for (let j = 1; j <= word.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (t === word[j - 1] ? 0 : 1));
    row = next;
  }
  return Math.min(...row);
}

// Used only when nothing matches: one or two wrong letters in a longer word are forgiven.
function findClose(list, text) {
  const words = plain(plain(text).replace(FILLER, " ")).split(" ").filter(Boolean);
  if (!words.some((w) => w.length > 3)) return [];
  return list.map((c) => {
    const parts = [...plain(c[1]).split(" "), plain(c[0])];
    const each = words.map((w) => [Math.min(...parts.map((p) => slips(w, p))), w.length < 4 ? 0 : w.length < 8 ? 1 : 2]);
    return [each.every(([n, most]) => n <= most) ? each.reduce((sum, [n]) => sum + n, 0) : 99, c];
  }).filter(([s]) => s < 99).sort((a, b) => a[0] - b[0] || a[1][1].localeCompare(b[1][1])).slice(0, 6).map(([, c]) => c);
}
const link = ([code, , ex]) => ex === "N" ? `${base}company/${encodeURIComponent(code)}/` : `${base}bse-check/?code=${encodeURIComponent(code)}`;

for (const box of $$(".search")) {
  const input = $("input", box), hits = $(".hits", box), said = $('[role="status"]', box);
  let on = -1;
  const options = () => $$('[role="option"]', hits);
  const close = () => { hits.hidden = true; on = -1; said.textContent = ""; input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant"); };
  const choose = (i) => { // the row that Enter opens
    on = i;
    options().forEach((li, k) => { li.classList.toggle("on", k === i); li.setAttribute("aria-selected", k === i); });
    if (i < 0) input.removeAttribute("aria-activedescendant"); else input.setAttribute("aria-activedescendant", `hit${i}`);
  };
  const line = (text) => { const li = document.createElement("li"); li.className = "line"; li.setAttribute("role", "presentation"); li.textContent = text; return li; };
  const show = async () => {
    const text = input.value;
    if (!plain(text)) return close();
    let list = [], found = [], guess = false, note = "";
    try {
      list = await loadIndex();
      found = find(list, text);
      if (!found.length) { found = findClose(list, text); guess = found.length > 0; }
      note = guess ? "No exact match. Did you mean:" : found.length ? ""
        : "No SME company found. Check the spelling or type fewer letters. Companies already on a main board are not listed here.";
    } catch { note = "The list of companies could not be loaded. Check your internet connection and type again."; }
    if (input.value !== text) return;
    hits.replaceChildren(...(note ? [line(note)] : []), ...found.map((c, i) => {
      const li = document.createElement("li"), a = document.createElement("a"), s = document.createElement("span");
      li.id = `hit${i}`;
      li.setAttribute("role", "option");
      a.href = link(c);
      a.tabIndex = -1;
      s.textContent = `${c[2] === "N" ? "NSE SME" : "BSE SME"} ${c[0]}`;
      a.append(c[1], " ", s);
      li.append(a);
      return li;
    }));
    hits.hidden = false;
    hits.scrollTop = 0;
    input.setAttribute("aria-expanded", "true");
    said.textContent = note || `${found.length} ${found.length === 1 ? "company" : "companies"} found`;
    choose(found.length && !guess ? 0 : -1); // a guess is never opened without choosing it
  };
  input.addEventListener("focus", () => { loadIndex().catch(() => {}); if (input.value) show(); });
  input.addEventListener("input", show);
  input.addEventListener("keydown", async (e) => {
    if (e.key === "Escape") close();
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (hits.hidden) return show();
      const all = options();
      if (!all.length) return;
      choose(Math.max(0, Math.min(all.length - 1, on + (e.key === "ArrowDown" ? 1 : -1))));
      all[on].scrollIntoView({ block: "nearest" });
    }
    if (e.key === "Enter") {
      e.preventDefault();
      if (hits.hidden || on < 0) await show(); // typed faster than the list loaded
      if (on >= 0) $("a", options()[on]).click();
    }
  });
  box.addEventListener("focusout", (e) => { if (e.relatedTarget && !box.contains(e.relatedTarget)) close(); });
  document.addEventListener("click", (e) => { if (!box.contains(e.target)) close(); });
}
// With a mouse and keyboard, typing can start at once. On phones the keyboard would hide the page.
if (matchMedia("(hover: hover) and (min-width: 681px)").matches) $(".search.big input")?.focus({ preventScroll: true });

// ── List of companies ───────────────────────────────────────────────────────
const table = $(".list");
if (table) {
  const rows = $$("tbody tr", table), filter = $("#filter"), sort = $("#sort"), more = $(".more"), count = $("#count");
  const STEP = 50, MORE = 100;
  // Kept in the browser's history, so coming back from a company page shows the same list.
  const kept = history.state?.limit ? history.state : { limit: STEP, show: "all", by: "best" };
  let limit = kept.limit;
  filter.value = kept.show;
  sort.value = kept.by;
  const name = (r) => $("a", r).textContent;
  const order = { best: null, bse: (a, b) => a.dataset.bse - b.dataset.bse, name: (a, b) => name(a).localeCompare(name(b)),
    size: (a, b) => b.dataset.size - a.dataset.size, age: (a, b) => a.dataset.listed.localeCompare(b.dataset.listed) };
  const draw = () => {
    const f = filter.value, cmp = order[sort.value];
    const list = rows.filter((r) => f === "all" || (f === "nse" && r.dataset.nse === "0") || (f === "bse" && r.dataset.bse === "0") || (f === "age" && "old" in r.dataset));
    if (cmp) list.sort(cmp);
    const shown = Math.min(limit, list.length), left = list.length - shown;
    $("tbody", table).replaceChildren(...list.slice(0, shown));
    table.hidden = !shown;
    count.textContent = !shown ? "No company matches this choice today." : left ? `Showing ${shown} of ${list.length} companies` : `${shown} ${shown === 1 ? "company" : "companies"}`;
    more.hidden = !left;
    more.textContent = `Show ${Math.min(MORE, left)} more companies`;
    history.replaceState({ limit, show: filter.value, by: sort.value }, "");
  };
  for (const el of [filter, sort]) el.addEventListener("change", () => { limit = STEP; draw(); });
  more.addEventListener("click", () => {
    const from = limit;
    limit += MORE;
    draw();
    $$("tbody a", table)[from]?.focus({ preventScroll: true }); // the keyboard goes on from the first new row
  });
  draw();
}

// ── Route tabs, rule filters and stars (also used after the BSE page draws a result) ──
const readStars = () => { try { return new Set(JSON.parse(localStorage.getItem("stars") || "[]")); } catch { return new Set(); } };
const saveStars = (s) => { try { localStorage.setItem("stars", JSON.stringify([...s])); } catch { /* private window */ } };

function drawStars() {
  const stars = readStars();
  for (const b of $$(".star")) {
    const on = stars.has(b.dataset.star);
    b.textContent = on ? "★" : "☆";
    b.setAttribute("aria-pressed", on);
  }
  for (const t of $$(".rules:not(.inner)")) {
    const bodies = $$(":scope > tbody", t);
    bodies.forEach((b, i) => { b.dataset.at ??= i; });
    bodies.sort((a, b) => stars.has(b.dataset.rule) - stars.has(a.dataset.rule) || a.dataset.at - b.dataset.at).forEach((b) => t.append(b));
  }
}

function openRoute(tab, remember) {
  for (const t of $$('.routes [role="tab"]')) {
    const on = t === tab;
    t.setAttribute("aria-selected", on);
    t.tabIndex = on ? 0 : -1;
    document.getElementById(t.getAttribute("aria-controls")).hidden = !on;
  }
  if (remember) history.replaceState(null, "", `#${tab.dataset.route}`);
}

document.addEventListener("click", (e) => {
  const star = e.target.closest(".star"), show = e.target.closest("[data-show]"), tab = e.target.closest('.routes [role="tab"]');
  if (star) {
    const s = readStars();
    s.has(star.dataset.star) ? s.delete(star.dataset.star) : s.add(star.dataset.star);
    saveStars(s);
    drawStars();
  }
  if (show) {
    const panel = show.closest(".panel"), want = show.dataset.show;
    $$("[data-show]", panel).forEach((b) => b.classList.toggle("on", b === show));
    $$("tbody[data-status]", panel).forEach((b) => { b.hidden = Boolean(want) && b.dataset.status !== want; });
    $$(".block", panel).forEach((b) => { b.hidden = $$("tbody[data-status]", b).every((x) => x.hidden); });
  }
  if (tab) openRoute(tab, true);
});
document.addEventListener("keydown", (e) => {
  const tab = e.target.closest?.('.routes [role="tab"]');
  if (tab && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
    const other = $$('.routes [role="tab"]').find((t) => t !== tab);
    openRoute(other, true);
    other.focus();
  }
});
const wanted = $$('.routes [role="tab"]').find((t) => `#${t.dataset.route}` === location.hash);
if (wanted) openRoute(wanted);
drawStars();
document.addEventListener("drawn", drawStars);

// ── Say so when the daily update has not run ────────────────────────────────
const until = document.documentElement.dataset.until;
if (until) {
  const days = Math.floor((Date.now() - Date.parse(`${until}T18:00:00+05:30`)) / 864e5);
  if (days > 6) {
    const p = document.createElement("p");
    p.className = "late";
    p.textContent = `The daily update is late: these figures are ${days} days old.`;
    $("main").prepend(p);
  }
}

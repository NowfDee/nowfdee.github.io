// Page behaviour: search, list filters, route tabs, rule filters, stars and the late-data notice.
const base = document.documentElement.dataset.base;
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

// ── Search ──────────────────────────────────────────────────────────────────
let index;
const loadIndex = () => (index ??= fetch(`${base}search.json`).then((r) => r.json()));
const plain = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function find(list, text) {
  const q = plain(text), words = q.split(" ");
  if (!q) return [];
  return list.map((c) => {
    const name = plain(c[1]), code = c[0].toLowerCase();
    const score = code === q ? 0 : code.startsWith(q) ? 1 : name.startsWith(q) ? 2
      : words.every((w) => name.includes(w) || code.includes(w)) ? 3 : 9;
    return [score, c];
  }).filter(([s]) => s < 9).sort((a, b) => a[0] - b[0] || a[1][1].localeCompare(b[1][1])).slice(0, 12).map(([, c]) => c);
}
const link = ([code, , ex]) => ex === "N" ? `${base}company/${encodeURIComponent(code)}/` : `${base}bse-check/?code=${encodeURIComponent(code)}`;

for (const box of $$(".search")) {
  const input = $("input", box), hits = $(".hits", box);
  let on = -1, found = [];
  const close = () => { hits.hidden = true; on = -1; input.setAttribute("aria-expanded", "false"); };
  const show = async () => {
    const text = input.value;
    if (!plain(text)) return close();
    try { found = find(await loadIndex(), text); } catch { return; }
    if (input.value !== text) return;
    hits.replaceChildren(...found.map((c, i) => {
      const li = document.createElement("li"), a = document.createElement("a"), s = document.createElement("span");
      li.className = i === on ? "on" : "";
      a.href = link(c);
      a.append(c[1]);
      s.textContent = `${c[2] === "N" ? "NSE SME" : "BSE SME"} ${c[0]}`;
      a.append(s);
      li.append(a);
      return li;
    }));
    if (!found.length) {
      const p = document.createElement("p");
      p.textContent = "No SME company with this name. Companies already on a main board are not listed here.";
      hits.replaceChildren(p);
    }
    hits.hidden = false;
    input.setAttribute("aria-expanded", "true");
  };
  input.addEventListener("focus", () => { loadIndex().catch(() => {}); if (input.value) show(); });
  input.addEventListener("input", () => { on = -1; show(); });
  input.addEventListener("keydown", async (e) => {
    if (e.key === "Escape") close();
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      on = Math.max(0, Math.min(found.length - 1, on + (e.key === "ArrowDown" ? 1 : -1)));
      $$("li", hits).forEach((li, i) => { li.className = i === on ? "on" : ""; if (i === on) li.scrollIntoView({ block: "nearest" }); });
    }
    if (e.key === "Enter") {
      e.preventDefault();
      if (!plain(input.value)) return;
      found = find(await loadIndex(), input.value);
      if (found.length) location.href = link(found[Math.max(on, 0)]); else show();
    }
  });
  document.addEventListener("click", (e) => { if (!box.contains(e.target)) close(); });
}

// ── List of companies ───────────────────────────────────────────────────────
const table = $(".list");
if (table) {
  const rows = $$("tbody tr", table), filter = $("#filter"), sort = $("#sort"), more = $(".more"), count = $("#count");
  const STEP = 50;
  let limit = STEP;
  const order = { best: null, name: (a, b) => a.dataset.name.localeCompare(b.dataset.name), size: (a, b) => b.dataset.size - a.dataset.size,
    age: (a, b) => a.dataset.listed.localeCompare(b.dataset.listed) };
  const draw = () => {
    const f = filter.value, cmp = order[sort.value];
    const list = rows.filter((r) => f === "all" || (f === "nse" && r.dataset.nse === "0") || (f === "bse" && r.dataset.bse === "0") || (f === "age" && r.dataset.old === "1"));
    if (cmp) list.sort(cmp);
    $("tbody", table).replaceChildren(...list.slice(0, limit));
    count.textContent = `${list.length} ${list.length === 1 ? "company" : "companies"}`;
    more.hidden = list.length <= limit;
  };
  for (const el of [filter, sort]) el.addEventListener("change", () => { limit = STEP; draw(); });
  more.addEventListener("click", () => { limit += 100; draw(); });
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

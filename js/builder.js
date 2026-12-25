/* Build your own dashboard. State is a small object that is saved in the browser and can travel in a link. */
(function () {
  "use strict";
  const App = window.App, { h, clear, Charts } = App;
  const KEY = "brum-dashboard-1";
  const KINDS = {
    number: { t: "Number", ok: () => true },
    trend: { t: "Trend", ok: (m, lv) => m.levels[lv].p.length > 1 },
    map: { t: "Map", ok: () => true },
    bars: { t: "Ranking", ok: () => true },
    strip: { t: "Spread", ok: (m, lv) => lv !== "la" },
    scatter: { t: "Two measures", ok: (m, lv) => lv !== "la" },
    table: { t: "Table", ok: () => true },
  };
  const T = (k, m, l, w, x) => Object.assign({ k, m, l, w, a: [] }, x);
  App.TEMPLATES = [
    { id: "homes", name: "Housing pressure", blurb: "Prices, overcrowding and temporary accommodation", make: () => [T("number", "price", "la", 1), T("number", "ta", "la", 1), T("number", "crowd", "la", 1), T("map", "price", "msoa", 2), T("trend", "ta", "la", 1), T("bars", "crowd", "ward", 1), T("scatter", "crowd", "ward", 2, { m2: "childpov" })] },
    { id: "health", name: "The health gap", blurb: "Life expectancy, obesity and the wards furthest apart", make: () => [T("strip", "lem", "ward", 3), T("map", "prevent", "ward", 1), T("scatter", "lem", "ward", 2, { m2: "imdscore" }), T("trend", "infant", "la", 2), T("bars", "obese6", "ward", 1)] },
    { id: "learn", name: "Schools and skills", blurb: "Results at 11, 16 and 19, set against poverty", make: () => [T("number", "ks2", "la", 1), T("number", "gcse5", "la", 1), T("number", "l3", "la", 1), T("trend", "gcse5", "la", 2), T("bars", "a8", "ward", 1), T("scatter", "a8", "ward", 2, { m2: "childpov" }), T("map", "degree", "ward", 1)] },
    { id: "safe", name: "Safety", blurb: "Crime across the region and street by street", make: () => [T("trend", "offences", "la", 2), T("number", "robbery", "la", 1), T("map", "crimen", "lsoa", 2), T("bars", "crime", "ward", 1), T("strip", "burglary", "ward", 3)] },
  ];
  const wardStart = (c) => [T("number", "childpov", "ward", 1, { a: [c] }), T("number", "lem", "ward", 1, { a: [c] }), T("number", "claim", "ward", 1, { a: [c] }), T("trend", "childpov", "ward", 2, { a: [c] }), T("map", "imdscore", "ward", 1, { a: [c] }), T("trend", "crime", "ward", 2, { a: [c] }), T("strip", "own", "ward", 1, { a: [c] }), T("scatter", "degree", "ward", 2, { a: [c], m2: "childpov" }), T("bars", "fuel", "ward", 1, { a: [c] })];

  /* Links and storage can hold anything, so rebuild the state from known values only. */
  function tidy(raw) {
    if (!raw || typeof raw !== "object" || !Array.isArray(raw.p)) return null;
    const p = raw.p.slice(0, 40).map((x) => {
      const m = x && App.metric(x.m);
      if (!m) return null;
      const l = m.levels[x.l] ? x.l : App.levelsOf(m)[0], a = (Array.isArray(x.a) ? x.a : []).filter((c) => App.indexOf(l, c) >= 0).slice(0, 2);
      let k = KINDS[x.k] && KINDS[x.k].ok(m, l) ? x.k : "map", m2 = App.metric(x.m2);
      if (k === "scatter" && !(m2 && m2 !== m && m2.levels[l])) { m2 = App.metrics.find((q) => q !== m && q.levels[l]); if (!m2) k = "map"; }
      return { k, m: m.id, l, a, w: [1, 2, 3].includes(x.w) ? x.w : 1, ...(k === "scatter" ? { m2: m2.id } : {}) };
    }).filter(Boolean);
    return { t: typeof raw.t === "string" ? raw.t.slice(0, 90) : "My dashboard", p };
  }
  const enc = (o) => btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(o)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const dec = (s) => { try { return tidy(JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0))))); } catch (e) { return null; } };
  const load = () => { try { return tidy(JSON.parse(localStorage.getItem(KEY))); } catch (e) { return null; } };
  const save = (st) => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) { /* private browsing: the link still works */ } };

  const starter = () => ({ t: "My dashboard", p: [] });
  App.Builder = {
    tidy, enc, dec,
    quickAdd(tile) {
      const st = load() || starter();
      st.p.push(tile);
      save(tidy(st));
      App.toast("Added to your dashboard");
    },
  };

  /* ---------- One tile ---------- */
  function draw(box, x) {
    const m = App.metric(x.m), L = m.levels[x.l], v = App.latest(m, x.l), names = x.a.map(App.nameOf);
    const span = x.w, ht = span === 1 ? 250 : 320;
    const open = (c) => App.go(`#/explore/${m.id}/${x.l}/${c}`);
    if (x.k === "number") {
      const i = x.a.length ? App.indexOf(x.l, x.a[0]) : -1, val = i >= 0 ? v[i] : App.comp(m, x.l, "B"), who = i >= 0 ? names[0] : L.cl.B || "Birmingham";
      const lines = [];
      if (x.a[1]) lines.push(["p1", names[1], v[App.indexOf(x.l, x.a[1])]]);
      for (const k of "BWE") { const c = App.comp(m, x.l, k); if (c != null && !(i < 0 && k === "B") && !(x.a[0] === App.BHAM && k === "B")) lines.push([k, L.cl[k], c]); }
      box.append(h("div", { class: "num" }, h("b", null, App.fmt(m, val)), h("span", null, App.unitText(m)), h("p", null, who)),
        h("dl", { class: "num-c" }, lines.map(([k, n, c]) => { const s = val == null ? 0 : App.verdict(m, val, c); return h("div", null, h("dt", null, h("i", { class: "mk " + k }), n), h("dd", null, App.fmt(m, c), s !== 0 && h("em", { class: s > 0 ? "good" : "bad" }, s > 0 ? "✓ better here" : "✗ worse here"))); })));
    } else if (x.k === "trend") Charts.trend(box, { m, periods: L.p, series: Charts.seriesFor(m, x.l, x.a), height: ht });
    else if (x.k === "map") Charts.map(box, { m, lv: x.l, values: v, sel: x.a, height: span === 1 ? 280 : 420, onPick: open });
    else if (x.k === "bars") Charts.bars(box, { m, lv: x.l, values: v, sel: x.a, limit: 13, onPick: open });
    else if (x.k === "strip") {
      Charts.strip(box, { m, lv: x.l, values: v, sel: x.a, height: x.l === "lsoa" ? 190 : 130, onPick: open });
      const s = App.sorted(v), hi = s[0], lo = s[s.length - 1];
      box.append(h("p", { class: "fine" }, `Highest: ${App.areaName(x.l, hi[1])}, ${App.fmt(m, hi[0])}. Lowest: ${App.areaName(x.l, lo[1])}, ${App.fmt(m, lo[0])}.`));
    } else if (x.k === "scatter") {
      const f = Charts.scatter(box, { mx: App.metric(x.m2), my: m, lv: x.l, sel: x.a, height: ht + 20, onPick: open });
      if (f) box.append(h("p", { class: "fine" }, `${App.describeR(f.r)} (r = ${App.num(f.r, 2)})`));
    } else if (x.k === "table") box.append(Charts.table(m, x.l, { periods: span === 1 ? 2 : 6 }));
  }
  function caption(x) {
    const m = App.metric(x.m), L = m.levels[x.l], kids = [];
    if (x.k !== "number") x.a.forEach((c, k) => kids.push(h("li", null, h("i", { class: `mk ${x.l === "la" && c === App.BHAM ? "B" : "p" + k}` }), App.nameOf(c))));
    if (x.k === "strip") for (const k of "BWE") if (App.comp(m, x.l, k) != null) kids.push(h("li", null, h("i", { class: "mk " + k }), L.cl[k]));
    return kids.length ? h("ul", { class: "legend" }, kids) : null;
  }
  const titleOf = (x) => { const m = App.metric(x.m); return x.k === "scatter" ? `${m.name} and ${App.lower(App.metric(x.m2).name)}` : m.name; };
  const subOf = (x) => {
    const m = App.metric(x.m), L = m.levels[x.l], one = x.k === "trend" ? `${L.p[0]} to ${L.p[L.p.length - 1]}` : L.p[L.p.length - 1], u = App.unitText(m);
    return `${App.LEVELS[x.l].label}, ${one}${u && x.k !== "number" ? `. Unit: ${u}` : ""}`;
  };

  /* ---------- The page ---------- */
  App.Views.build = (root, [arg]) => {
    document.title = "Build your own: Brum in Relief";
    let st = null, shared = false;
    if (arg && arg.startsWith("start-")) {
      const id = arg.slice(6), tpl = App.TEMPLATES.find((t) => t.id === id), had = load();
      if (id.startsWith("place-") && App.levelOf(id.slice(6)) === "ward") st = { t: App.nameOf(id.slice(6)), p: wardStart(id.slice(6)) };
      else st = tpl ? { t: tpl.name, p: tpl.make() } : starter();
      st = tidy(st);
      if (had && had.p.length) { App.toast.undo = had; }
      save(st);
      history.replaceState(null, "", "#/build");
      if (had && had.p.length) undoBar(had);
    } else if (arg) { st = dec(arg); shared = !!st; if (!st) App.toast("That link is incomplete, so your own dashboard is shown instead"); }
    st = st || load() || tidy({ t: "Birmingham at a glance", p: [T("number", "childpov", "la", 1), T("number", "emp", "la", 1), T("number", "gcse5", "la", 1), T("map", "imdall", "lsoa", 2), T("bars", "childpov", "ward", 1), T("trend", "price", "la", 2), T("strip", "lem", "ward", 1)] });
    let edit = -1, dragging = -1;

    function undoBar(old) {
      const bar = h("div", { class: "notice", role: "status" }, "This replaced the dashboard you had before. ", h("button", { type: "button", onclick: () => { st = old; keep(); bar.remove(); paint(); } }, "Bring it back"));
      root.append(bar);
    }
    if (shared) {
      const bar = h("div", { class: "notice" }, "You are looking at a shared dashboard. Changes are not saved until you keep a copy. ", h("button", { type: "button", onclick: () => { shared = false; keep(); history.replaceState(null, "", "#/build"); bar.remove(); App.toast("Saved as your dashboard"); } }, "Keep a copy"));
      root.append(bar);
    }
    const keep = () => { if (!shared) save(st); };

    const name = h("input", { class: "dash-name", value: st.t, maxlength: 90, "aria-label": "Dashboard name", oninput: () => { st.t = name.value; keep(); } });
    const everywhere = App.select("Highlight one ward everywhere", [{ v: "", t: "None" }, ...App.wardOptions()], "", (c) => {
      let n = 0;
      st.p.forEach((x) => { if (x.l === "ward") { x.a = c ? [c] : []; n++; } });
      keep(); paint();
      App.toast(n ? (c ? `${App.nameOf(c)} highlighted in ${n} ${n === 1 ? "chart" : "charts"}` : "Highlights removed") : "None of these charts show wards yet");
    });
    const grid = h("div", { class: "dash" });
    const copy = async () => {
      const url = location.href.split("#")[0] + "#/build/" + enc(st);
      try { await navigator.clipboard.writeText(url); App.toast("Link copied"); } catch (e) { prompt("Copy this link", url); }
    };
    root.append(h("section", { class: "wrap build" }, h("div", { class: "build-head" }, name, h("div", { class: "bar" }, everywhere,
      h("button", { type: "button", class: "main", onclick: () => add() }, "Add a chart"), h("button", { type: "button", onclick: copy }, "Copy link"), h("button", { type: "button", onclick: () => print() }, "Print or save as PDF"),
      h("button", { type: "button", onclick: () => { if (st.p.length && !confirm("Remove every chart from this dashboard?")) return; st.p = []; edit = -1; keep(); paint(); } }, "Clear"))), grid,
      h("div", { class: "more" }, h("h2", null, "Or start from one of these"), h("div", { class: "starts" }, App.TEMPLATES.map((t) => h("a", { href: `#/build/start-${t.id}` }, h("b", null, t.name), h("span", null, t.blurb)))))));

    function add() {
      App.pickMetric("What do you want to show?", null, () => true, (id) => {
        const m = App.metric(id), lvs = App.levelsOf(m), l = lvs.includes("ward") ? "ward" : lvs[0];
        st.p.push({ k: l === "la" ? (KINDS.trend.ok(m, l) ? "trend" : "bars") : "map", m: id, l, a: [], w: l === "la" ? 2 : 1 });
        edit = st.p.length - 1;
        keep(); paint();
        grid.children[edit].scrollIntoView({ block: "center", behavior: "smooth" });
      });
    }
    const move = (a, b) => { if (b < 0 || b >= st.p.length || a === b) return; const [x] = st.p.splice(a, 1); st.p.splice(b, 0, x); if (edit === a) edit = b; else edit = -1; keep(); paint(); };

    function editor(x, i) {
      const m = App.metric(x.m), set = (patch) => { const next = tidy({ t: "", p: [Object.assign({}, x, patch)] }).p[0]; st.p[i] = next; keep(); repaint(i); };
      const kinds = Object.keys(KINDS).filter((k) => KINDS[k].ok(m, x.l) && (k !== "scatter" || App.metrics.some((q) => q !== m && q.levels[x.l])));
      const place = (k) => App.select(k ? "And another" : `Highlight ${App.LEVELS[x.l].a}`, [{ v: "", t: "None" }, ...App.areaOptions(x.l)], x.a[k] || "", (c) => { const a = x.a.slice(); if (c) a[k] = c; else a.splice(k, 1); set({ a: [...new Set(a.filter(Boolean))] }); });
      return h("div", { class: "editor" },
        h("div", { class: "field" }, h("span", { class: "lab" }, "Measure"), h("button", { type: "button", onclick: () => App.pickMetric("Choose a measure", m.id, () => true, (id) => { const q = App.metric(id); set({ m: id, l: q.levels[x.l] ? x.l : App.levelsOf(q)[0] }); }) }, m.name)),
        x.k === "scatter" && h("div", { class: "field" }, h("span", { class: "lab" }, "Against"), h("button", { type: "button", onclick: () => App.pickMetric("Compare with", x.m2, (q) => q !== m && !!q.levels[x.l], (id) => set({ m2: id })) }, App.metric(x.m2).name)),
        h("div", { class: "field" }, h("span", { class: "lab" }, "Area size"), App.segmented("Area size", App.levelsOf(m).map((l) => ({ v: l, t: App.LEVELS[l].label, title: App.LEVELS[l].full })), x.l, (l) => set({ l, a: [] }))),
        h("div", { class: "field" }, h("span", { class: "lab" }, "Chart"), App.segmented("Chart", kinds.map((k) => ({ v: k, t: KINDS[k].t })), x.k, (k) => set({ k }))),
        x.k !== "table" && place(0), x.k !== "table" && x.a.length > 0 && place(1),
        h("div", { class: "field wide-only" }, h("span", { class: "lab" }, "Width"), App.segmented("Width", [{ v: 1, t: "Third" }, { v: 2, t: "Two thirds" }, { v: 3, t: "Full" }], x.w, (w) => set({ w: +w }))),
        h("button", { type: "button", class: "main", onclick: () => { edit = -1; repaint(i); } }, "Done"));
    }

    function tile(x, i) {
      const body = h("div", { class: "tile-body" }), btn = (t, label, fn, off) => h("button", { type: "button", class: "quiet", "aria-label": `${label}: ${titleOf(x)}`, title: label, disabled: off, onclick: fn }, t);
      const el = h("article", { class: `tile w${x.w}${edit === i ? " editing" : ""}` },
        h("header", { draggable: "true" }, h("div", null, h("h2", null, h("a", { href: `#/explore/${x.m}/${x.l}` }, titleOf(x))), h("p", null, subOf(x))),
          h("div", { class: "tile-tools" }, btn("←", "Move earlier", () => move(i, i - 1), i === 0), btn("→", "Move later", () => move(i, i + 1), i === st.p.length - 1), btn(edit === i ? "Close" : "Edit", edit === i ? "Close editor" : "Edit", () => { const was = edit; edit = edit === i ? -1 : i; if (was >= 0 && was !== i && st.p[was]) repaint(was); repaint(i); }), btn("CSV", "Download CSV", () => App.metricCsv(App.metric(x.m), x.l)), btn("Remove", "Remove", () => { const gone = st.p.splice(i, 1)[0]; edit = -1; keep(); paint(); App.toast(`Removed ${App.metric(gone.m).short}`); }))),
        edit === i && editor(x, i), caption(x), body);
      const bar = el.querySelector("header");
      bar.addEventListener("dragstart", (e) => { dragging = i; el.classList.add("lift"); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(i)); });
      bar.addEventListener("dragend", () => { dragging = -1; el.classList.remove("lift"); grid.querySelectorAll(".drop").forEach((n) => n.classList.remove("drop")); });
      el.addEventListener("dragover", (e) => { if (dragging >= 0 && dragging !== i) { e.preventDefault(); el.classList.add("drop"); } });
      el.addEventListener("dragleave", () => el.classList.remove("drop"));
      el.addEventListener("drop", (e) => { e.preventDefault(); if (dragging >= 0) move(dragging, i); });
      draw(body, x);
      return el;
    }
    const repaint = (i) => { const old = grid.children[i]; if (old) old.replaceWith(tile(st.p[i], i)); };
    function paint() {
      clear(grid);
      name.value = st.t;
      if (!st.p.length) return grid.append(h("div", { class: "empty" }, h("p", null, "Nothing here yet. Add a chart, or start from one of the examples below."), h("button", { type: "button", class: "main", onclick: () => add() }, "Add a chart")));
      st.p.forEach((x, i) => grid.append(tile(x, i)));
    }
    paint();
  };
})();

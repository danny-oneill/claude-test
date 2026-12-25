/* The city, Explore and Places pages. */
(function () {
  "use strict";
  const App = window.App, { h, clear, Charts } = App;
  const Views = (App.Views = {});
  const go = (hash) => { location.hash = hash; };
  App.go = go;
  const last = (a) => a[a.length - 1];

  /* ---------- Shared controls ---------- */
  App.segmented = (label, items, value, onPick) => {
    const box = h("div", { class: "seg", role: "group", "aria-label": label });
    const paint = (v) => { for (const b of box.children) b.setAttribute("aria-pressed", String(b.dataset.v === String(v))); };
    for (const it of items) box.append(h("button", { type: "button", "data-v": it.v, title: it.title, onclick: () => { paint(it.v); onPick(it.v); } }, it.t));
    paint(value);
    return box;
  };

  App.select = (label, options, value, onChange, hideLabel) => {
    const id = App.uid("sel"), el = h("select", { id, onchange: (e) => onChange(e.target.value) });
    for (const o of options) el.append(o.group ? h("optgroup", { label: o.group }, o.items.map((i) => h("option", { value: i.v, selected: i.v === value }, i.t))) : h("option", { value: o.v, selected: o.v === value }, o.t));
    return h("div", { class: "field" }, h("label", { for: id, class: hideLabel ? "sr" : null }, label), el);
  };
  App.wardOptions = () => App.areas.ward.c.map((c, i) => ({ v: c, t: App.areas.ward.n[i] }));
  App.areaOptions = (lv) => {
    if (lv === "la" || lv === "ward") return App.areas[lv].c.map((c, i) => ({ v: c, t: App.areas[lv].n[i] }));
    const by = new Map();
    App.areas[lv].c.forEach((c, i) => { const w = App.areas.ward.n[App.wardOf(lv, i)]; if (!by.has(w)) by.set(w, []); by.get(w).push({ v: c, t: App.areaName(lv, i) }); });
    return [...by.keys()].sort().map((w) => ({ group: w, items: by.get(w) }));
  };

  /* Metric chooser: one searchable dialog, reused everywhere. */
  App.pickMetric = (title, current, allow, onPick) => {
    const dlg = document.getElementById("picker"), list = h("div", { class: "pick-list" });
    const box = h("input", { type: "search", placeholder: "Search measures", "aria-label": "Search measures", oninput: () => fill() });
    const fill = () => {
      const words = box.value.toLowerCase().split(/\s+/).filter(Boolean);
      clear(list);
      for (const th of App.themes) {
        const ms = App.metrics.filter((m) => m.theme === th && allow(m) && words.every((w) => `${m.name} ${m.short} ${m.theme} ${m.desc}`.toLowerCase().includes(w)));
        if (ms.length) list.append(h("section", null, h("h3", null, th), h("ul", null, ms.map((m) => h("li", null, h("button", { type: "button", "aria-current": m.id === current ? "true" : null, onclick: () => { dlg.close(); onPick(m.id); } }, m.name, h("small", null, App.levelsOf(m).map((l) => App.LEVELS[l].label).join(", "))))))));
      }
      if (!list.children.length) list.append(h("p", { class: "none" }, `Nothing matches “${box.value}”. Try a shorter word, such as “school” or “crime”.`));
    };
    clear(dlg).append(h("div", { class: "pick-head" }, h("h2", null, title), h("button", { type: "button", class: "quiet", onclick: () => dlg.close() }, "Close")), box, list);
    fill();
    dlg.showModal();
    box.focus();
  };

  App.postcodeForm = (onFound) => {
    const id = App.uid("pc"), msg = h("p", { class: "msg", role: "alert" });
    const input = h("input", { id, name: "postcode", autocomplete: "postal-code", placeholder: "e.g. B14 7QH", maxlength: 9, spellcheck: "false" }), btn = h("button", { type: "submit" }, "Find");
    return h("form", { class: "postcode", onsubmit: async (e) => {
      e.preventDefault();
      msg.textContent = "";
      btn.disabled = true;
      btn.textContent = "Finding…";
      try { onFound(await App.findPostcode(input.value)); } catch (err) { msg.textContent = err.message; }
      btn.disabled = false;
      btn.textContent = "Find";
    } }, h("label", { for: id }, "Find a Birmingham postcode"), h("div", { class: "join" }, input, btn), msg);
  };

  const legend = (items) => h("ul", { class: "legend" }, items.map(([cls, t]) => h("li", null, h("i", { class: "mk " + cls }), t)));
  const compLegend = (m, lv, extra) => legend([...(extra || []), ...[..."BWE"].filter((k) => m.levels[lv].c[k] && !(lv === "la" && k === "B")).map((k) => [k, m.levels[lv].cl[k]])]);

  /* ================================================== The city */
  const QUESTIONS = [
    { q: "Where are the most children growing up poor?", t: "Child poverty", m: "childpov", lv: "ward" },
    { q: "Where is life hardest?", t: "Deprivation", m: "imdall", lv: "lsoa" },
    { q: "Where do men live longest?", t: "Life expectancy", m: "lem", lv: "ward" },
    { q: "What does a home cost?", t: "House prices", m: "price", lv: "msoa" },
    { q: "Where does crime gather?", t: "Crime", m: "crimen", lv: "lsoa" },
    { q: "Whose homes hold the heat?", t: "Energy ratings", m: "epc", lv: "lsoa" },
    { q: "Where were the babies born?", t: "Births", m: "birthsn", lv: "lsoa" },
  ];
  let heroPick = 0, heroLevel = null, follow = null;

  /* Heights are the only thing exaggerated: lowest area at the bottom, highest at the top. */
  function relief(m, lv, dark) {
    const v = App.latest(m, lv), dom = App.domain(v), f = App.colorFor(v, { dark }), n = v.length;
    const heights = new Float32Array(n), colors = new Uint8Array(n * 4), top = lv === "la" ? 9000 : 5200, none = App.rampAt(0, dark);
    let capped = false;
    v.forEach((x, i) => {
      const k = x == null ? 0 : Math.max(0, (x - dom[0]) / (dom[1] - dom[0]));
      if (k > 1.25) capped = true;
      heights[i] = 260 + top * (k > 1 ? 1 + 0.42 * Math.log2(k) : k); /* squeeze outliers, but keep them in order */
      colors.set([...(x == null ? none : f(x)), 255], i * 4);
    });
    return { heights, colors, f, capped };
  }

  Views.city = (root) => {
    document.title = "Brum in Relief: Birmingham's data as a landscape";
    const stage = h("div", { class: "stage" }), copy = h("div", { class: "hero-copy" });
    const hero = h("section", { class: "hero", "data-tone": "deep", "aria-label": "Relief map of Birmingham" }, stage, copy);
    root.append(hero);
    const title = h("h1"), answer = h("p", { class: "answer", "aria-live": "polite" }), figs = h("dl", { class: "figs" }), levels = h("div"), keyBox = h("div", { class: "scale" }), note = h("p", { class: "fine" });
    const chips = h("div", { class: "chips", role: "group", "aria-label": "Choose a question" }, QUESTIONS.map((q, i) => h("button", { type: "button", onclick: () => { heroPick = i; heroLevel = null; paint(); } }, q.t)));
    const open = h("a", { class: "button" }, "Explore this measure");
    copy.append(title, chips, answer, figs, h("div", { class: "hero-row" }, levels, open));
    const tools = h("div", { class: "tools" });
    hero.append(h("div", { class: "hero-foot" }, h("div", null, keyBox, note), App.postcodeForm((r) => { App.toast(`${r.postcode} found`); go(`#/place/${r.lsoa}`); }), tools));

    const wide = () => stage.clientWidth > 940;
    let map = null, m, lv;
    try {
      map = App.Relief(stage, {
        gold: [255, 190, 40], line: [36, 16, 74], shade: [14, 4, 34],
        offset: () => (wide() ? { x: 0.36, y: 0.06, w: 0.62, h: 0.92 } : { x: 0, y: 0.02, w: 0.92, h: 0.86 }),
        onHover: (i, e) => { if (i < 0) return App.tip.hide(); const v = App.latest(m, lv); App.tip.show(e.clientX, e.clientY, App.areaName(lv, i), Charts.tipRows(m, lv, i, v[i], v), lv === "la" || lv === "msoa" ? null : e.pointerType === "mouse" ? "Click to open this place" : "Tap again to open this place"); },
        onPick: (i) => { if (lv === "ward" || lv === "lsoa") go(`#/place/${App.areas[lv].c[i]}`); },
      });
    } catch (e) { console.warn("Relief map unavailable:", e); clear(stage); }
    if (map) {
      const flat = h("button", { type: "button", "aria-pressed": "false", onclick: () => { const on = flat.getAttribute("aria-pressed") !== "true"; flat.setAttribute("aria-pressed", String(on)); map.flat(on); } }, "Flatten");
      tools.append(h("button", { type: "button", "aria-label": "Turn left", onclick: () => map.turn(-0.6) }, "⟲"), h("button", { type: "button", "aria-label": "Turn right", onclick: () => map.turn(0.6) }, "⟳"), h("button", { type: "button", "aria-label": "Zoom in", onclick: () => map.zoom(1.25) }, "+"), h("button", { type: "button", "aria-label": "Zoom out", onclick: () => map.zoom(0.8) }, "−"), flat);
    }
    function paint() {
      const Q = QUESTIONS[heroPick];
      m = App.metric(Q.m);
      lv = heroLevel && m.levels[heroLevel] ? heroLevel : m.levels[Q.lv] ? Q.lv : App.levelsOf(m)[0];
      [...chips.children].forEach((b, i) => b.setAttribute("aria-pressed", String(i === heroPick)));
      title.textContent = Q.q;
      const v = App.latest(m, lv), s = App.sorted(v), hi = s[0], lo = last(s), L = m.levels[lv];
      clear(answer).append(h("b", null, App.areaName(lv, hi[1])), ` stands highest: ${App.fmtLong(m, hi[0])}. `, h("b", null, App.areaName(lv, lo[1])), ` lies lowest: ${App.fmtLong(m, lo[0])}.`);
      clear(figs);
      for (const k of "BWE") { const c = App.comp(m, lv, k); if (c != null) figs.append(h("div", null, h("dt", null, h("i", { class: "mk " + k }), L.cl[k]), h("dd", null, App.fmt(m, c)))); }
      const lvs = App.levelsOf(m);
      clear(levels).append(lvs.length > 1 ? App.segmented("Area size", lvs.map((x) => ({ v: x, t: App.LEVELS[x].label, title: App.LEVELS[x].full })), lv, (x) => { heroLevel = x; paint(); }) : h("span", { class: "fine" }, App.LEVELS[lv].full));
      open.href = `#/explore/${m.id}/${lv}`;
      const R = relief(m, lv, true);
      Charts.key(clear(keyBox), m, R.f);
      note.textContent = !map ? `Colour shows ${App.lower(m.name)}, ${last(L.p)}.` : `Height and colour both show ${App.lower(m.name)}, ${last(L.p)}. The ground is the lowest area, not zero.` + (R.capped ? " Blocks above the top of the colour scale are squeezed to fit." : "");
      const name = (i) => (lv === "lsoa" || lv === "msoa" ? App.areas.ward.n[App.wardOf(lv, i)] : App.areaName(lv, i));
      if (map) map.set({ level: lv, heights: R.heights, colors: R.colors, sel: -1, label: `Relief map of ${m.name} by ${App.LEVELS[lv].one}. ${answer.textContent} Use the arrow keys to turn it.`, tags: [{ i: hi[1], title: name(hi[1]), value: App.fmt(m, hi[0]) }, { i: lo[1], title: name(lo[1]), value: App.fmt(m, lo[0]), low: true }] });
      else { clear(stage).append(h("div", { class: "flat-hero" })); Charts.map(stage.firstChild, { m, lv, values: v, height: 620, key: false, dark: true, onPick: lv === "ward" || lv === "lsoa" ? (c) => go(`#/place/${c}`) : null }); }
    }
    paint();

    root.append(scoreboard(), gaps(), moving(), liveGrid(), h("section", { class: "wrap cta" },
      h("h2", null, "Build a dashboard of your own"),
      h("p", null, `Pick from ${App.metrics.length} measures, choose councils, wards or neighbourhoods, and arrange the charts how you like. Your dashboard is saved in this browser, and one link shares it.`),
      h("div", { class: "starts" }, App.TEMPLATES.map((t) => h("a", { href: `#/build/start-${t.id}` }, h("b", null, t.name), h("span", null, t.blurb))), h("a", { href: "#/build/start-blank" }, h("b", null, "Blank page"), h("span", null, "Start with nothing and add your own.")))));
  };

  /* Birmingham against England, sorted by how far apart they are */
  function scoreboard() {
    const ids = ["gcse5", "l3", "births", "newhomes", "co2", "waste", "teen", "rail15", "childpov", "infant", "ta", "robbery", "offences", "emp", "unemp", "pay", "recycle", "mmr", "lem", "crowd", "surv3"];
    const rows = ids.map(App.metric).filter((m) => m && m.levels.la && m.good && App.comp(m, "la", "E") != null && App.comp(m, "la", "B") != null).map((m) => {
      const b = App.comp(m, "la", "B"), e = App.comp(m, "la", "E");
      return { m, b, e, win: App.verdict(m, b, e), rel: Math.abs(b - e) / Math.abs(e) };
    }).filter((r) => r.win).sort((a, b) => b.rel - a.rel);
    const good = rows.filter((r) => r.win > 0), bad = rows.filter((r) => r.win < 0);
    const row = (r) => {
      const cell = h("div", { class: "vs-strip" });
      Charts.versus(cell, r.m);
      return h("li", null, h("a", { href: `#/explore/${r.m.id}/la` }, r.m.name), cell, h("span", { class: "vs-b" }, App.fmt(r.m, r.b)), h("span", { class: "vs-e" }, App.fmt(r.m, r.e)), h("span", { class: "vs-u" }, App.unitText(r.m)));
    };
    const block = (t, list) => h("div", { class: "vs" }, h("h3", null, t), h("div", { class: "vs-head", "aria-hidden": "true" }, h("span"), h("span", null, h("i", null, "Worse"), h("i", null, "Better")), h("span", null, "Birmingham"), h("span", null, "England")), h("ul", null, list.map(row)));
    const gcse = App.metric("gcse5"), pov = App.metric("childpov");
    let head = `Birmingham beats the England average on ${good.length} of these ${rows.length} measures`, sub = "";
    if (gcse && pov && App.verdict(gcse, App.comp(gcse, "la", "B"), App.comp(gcse, "la", "E")) > 0) {
      const x = App.comp(pov, "la", "B") / App.comp(pov, "la", "E");
      if (x > 1.5) { head = "More than its share of poverty, better than average grades"; sub = `Child poverty here is ${App.num(x, 1)} times the England average, yet more pupils get a strong pass in English and maths GCSE. `; }
    }
    return h("section", { class: "wrap" }, h("h2", null, head),
      h("p", { class: "lede" }, sub + "Each line runs from the worst council on the left to the best on the right, among the seven in the West Midlands Combined Authority (WMCA)."),
      legend([["B", "Birmingham"], ["dotk", "Other WMCA councils"], ["W", "WMCA average"], ["E", "England average"]]),
      h("div", { class: "vs-pair" }, block("Where Birmingham does better than England", good), block("Where it trails", bad)),
      h("p", { class: "fine" }, "Averages are simple averages of councils, as published by the Observatory. Measures were chosen to cover each theme and are sorted by the size of the gap."));
  }

  /* One ward, followed across every strip */
  function gaps() {
    const ids = ["lem", "childpov", "own", "degree", "crime", "abroad", "over65", "fuel"].filter((i) => App.metric(i) && App.metric(i).levels.ward), charts = [];
    const lem = App.metric("lem"), s = App.sorted(App.latest(lem, "ward")), gap = s[0][0] - last(s)[0];
    follow = follow || App.areas.ward.c[last(s)[1]];
    const outs = [];
    const choose = (c) => { follow = c; pick.querySelector("select").value = c; charts.forEach((x) => x.select([c])); say(c); link.href = `#/place/${c}`; link.textContent = `See everything about ${App.nameOf(c)}`; };
    const say = (c) => { const i = App.indexOf("ward", c); outs.forEach(([m, el]) => { const v = App.latest(m, "ward"); clear(el).append(h("b", null, App.fmt(m, v[i])), ` ${App.rankText(v, i)}`); }); };
    const pick = App.select("Follow a ward", App.wardOptions(), follow, choose), link = h("a", { class: "button" });
    const grid = h("div", { class: "strips" });
    for (const id of ids) {
      const m = App.metric(id), el = h("div"), out = h("span", { class: "read" });
      outs.push([m, out]);
      grid.append(h("div", { class: "strip-row" }, h("div", { class: "strip-t" }, h("a", { href: `#/explore/${id}/ward` }, m.name), out), el));
      charts.push(Charts.strip(el, { m, lv: "ward", values: App.latest(m, "ward"), sel: [follow], height: 84, onPick: choose, onHover: (c) => { charts.forEach((x) => x.hot(c)); say(c || follow); } }));
    }
    const sec = h("section", { class: "wrap" }, h("h2", null, `${App.num(gap, 0)} years of life lie between two Birmingham wards`),
      h("p", { class: "lede" }, `At recent death rates, a boy born in ${App.areaName("ward", s[0][1])} can expect to live to ${App.num(s[0][0], 0)}. In ${App.areaName("ward", last(s)[1])}, it is ${App.num(last(s)[0], 0)}. Each dot below is one of the 69 wards. Point at any dot to pick out the same ward on every line.`),
      h("div", { class: "bar" }, pick, link), legend([["p0", "The ward you are following"], ["dotk", "Other wards"], ["B", "Birmingham"], ["W", "WMCA average"], ["E", "England average"]]), grid);
    choose(follow);
    return sec;
  }

  function moving() {
    const grid = h("div", { class: "multiples" });
    for (const id of ["childpov", "ta", "price", "emp", "robbery", "gcse5"]) {
      const m = App.metric(id);
      if (!m || !m.levels.la) continue;
      const L = m.levels.la, b = L.c.B, a = b.findIndex((v) => v != null), d = last(b) - b[a], box = h("div");
      const how = m.unit === "£" || m.unit === "per 10,000 people" || m.unit === "per 1,000 people" ? `${App.num(Math.abs(d / b[a]) * 100, 0)}%` : App.fmtDiff(m, d);
      grid.append(h("figure", null, h("figcaption", null, h("a", { href: `#/explore/${id}/la` }, m.name), h("span", null, d === 0 ? `No change since ${L.p[a]}` : `${d > 0 ? "Up" : "Down"} ${how} in Birmingham since ${L.p[a]}`, App.unitText(m) && h("small", null, App.unitText(m)))), box));
      Charts.trend(box, { m, periods: L.p, series: Charts.seriesFor(m, "la", []), height: 190, labels: false });
    }
    return h("section", { class: "wrap" }, h("h2", null, "Which way things are moving"), h("p", { class: "lede" }, "Six measures over the longest run the Observatory holds. Point at a chart to read any date."),
      legend([["B line", "Birmingham"], ["W line", "WMCA"], ["E line", "England average"]]), grid);
  }

  /* Read straight from the Observatory each time the page opens */
  function liveGrid() {
    const sec = h("section", { class: "wrap live", hidden: true });
    const url = "https://cityobservatory.birmingham.gov.uk/api/explore/v2.1/catalog/datasets/carbon-intensity-forecast-and-power-generation-mix-national/records?" + new URLSearchParams({ where: 'region="West Midlands"', select: "from,to,intensity_forecast,intensity_index,fuel,percentage", limit: 30 });
    fetch(url).then((r) => (r.ok ? r.json() : Promise.reject())).then(({ results: r }) => {
      if (!r || !r.length || !sec.isConnected) return;
      const mix = r.filter((x) => x.percentage > 0).sort((a, b) => b.percentage - a.percentage), clock = (d) => new Date(d).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });
      const age = (Date.now() - new Date(r[0].to)) / 36e5, day = new Date(r[0].from).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "Europe/London" });
      const top = mix[0];
      sec.append(h("h2", null, `${age < 3 ? "Right now, the" : "The"} biggest source of West Midlands electricity ${age < 3 ? "is" : "was"} ${top.fuel.toLowerCase()}`),
        h("p", { class: "lede" }, `This comes live from the Observatory each time the page opens. Forecast for ${clock(r[0].from)} to ${clock(r[0].to)} on ${day}: ${r[0].intensity_forecast} grams of CO₂ for each kilowatt-hour, rated ${r[0].intensity_index.toLowerCase()}.`),
        h("ul", { class: "shares fuel" }, mix.map((x) => h("li", null, h("span", { class: "n" }, x.fuel), h("span", { class: "track" }, h("i", { style: `width:${(x.percentage / top.percentage) * 100}%` })), h("span", { class: "v" }, App.num(x.percentage, 1) + "%")))),
        h("p", { class: "fine" }, h("a", { href: App.datasetUrl("carbon-intensity-forecast-and-power-generation-mix-national") }, "Carbon intensity dataset"), " on the City Observatory."));
      sec.hidden = false;
    }).catch(() => {});
    return sec;
  }

  /* ================================================== Explore */
  Views.explore = (root, [id, level, code]) => {
    const m = App.metric(id) || App.metric("childpov"), lvs = App.levelsOf(m), lv = lvs.includes(level) ? level : lvs[lvs.length > 1 ? 1 : 0];
    const L = m.levels[lv], sel = code && App.indexOf(lv, code) >= 0 ? [code] : [];
    document.title = `${m.name}: Brum in Relief`;
    let t = L.p.length - 1, mode = "value";
    const at = (c) => go(`#/explore/${m.id}/${lv}${c ? "/" + c : ""}`);

    const rail = h("nav", { class: "rail", "aria-label": "Measures" }), find = h("input", { type: "search", placeholder: "Search measures", "aria-label": "Search measures", oninput: () => fill() }), list = h("div");
    const fill = () => {
      const words = find.value.toLowerCase().split(/\s+/).filter(Boolean);
      clear(list);
      for (const th of App.themes) {
        const ms = App.metrics.filter((x) => x.theme === th && words.every((w) => `${x.name} ${x.short} ${x.desc}`.toLowerCase().includes(w)));
        if (ms.length) list.append(h("details", { open: words.length > 0 || th === m.theme }, h("summary", null, th, h("small", null, ms.length)), h("ul", null, ms.map((x) => h("li", null, h("a", { href: `#/explore/${x.id}`, "aria-current": x === m ? "page" : null }, x.short))))));
      }
      if (!list.children.length) list.append(h("p", { class: "none" }, "No match. Try a shorter word."));
    };
    fill();
    rail.append(find, list);

    const head = h("header", { class: "ex-head" }, h("button", { type: "button", class: "quiet swap", onclick: () => App.pickMetric("Choose a measure", m.id, () => true, (x) => go(`#/explore/${x}`)) }, "Change measure"),
      h("h1", null, m.name), h("p", { class: "lede" }, m.desc));

    /* headline figures */
    const big = h("dl", { class: "big" }), card = (k, name, v, extra) => h("div", null, h("dt", null, h("i", { class: "mk " + k }), name), h("dd", null, App.fmt(m, v)), extra && h("dd", { class: "sub" }, extra));
    const b = App.comp(m, lv, "B");
    if (sel.length) { const i = App.indexOf(lv, sel[0]), v = App.latest(m, lv); if (!(lv === "la" && sel[0] === App.BHAM)) big.append(card("p0", App.areaName(lv, i), v[i], v[i] == null ? "" : `${App.rankText(v, i)} of ${App.present(v).length}`)); }
    for (const k of "BWE") {
      const v = App.comp(m, lv, k);
      if (v == null) continue;
      let extra = "";
      if (k !== "B" && b != null && L.cl.B === "Birmingham") extra = b === v ? "Same as Birmingham" : `Birmingham is ${App.fmtDiff(m, b - v)} ${b > v ? "higher" : "lower"}`;
      big.append(card(k, L.cl[k], v, extra));
    }

    /* map and ranking */
    const mapBox = h("div", { class: "panel map-panel" }), rankBox = h("div", { class: "panel" }), when = h("output"), T = L.p.length;
    const dom = App.domain(L.v.flat()), mid = () => (mode === "gap" ? App.comp(m, lv, "B", t) ?? App.comp(m, lv, "E", t) : null);
    const map = Charts.map(mapBox, { m, lv, values: L.v[t], period: L.p[t], height: 470, sel, onPick: (c) => at(sel[0] === c ? "" : c) });
    let playing = 0;
    const slider = h("input", { type: "range", min: 0, max: T - 1, value: t, "aria-label": "Period", oninput: (e) => show(+e.target.value) });
    const play = h("button", { type: "button", class: "quiet", onclick: () => (playing ? stop() : start()) }, "Play");
    const stop = () => { clearInterval(playing); playing = 0; play.textContent = "Play"; };
    const start = () => { if (t === T - 1) show(0); play.textContent = "Pause"; playing = setInterval(() => { if (!mapBox.isConnected || t >= T - 1) return stop(); show(t + 1); }, Math.max(120, Math.min(700, 7000 / T))); };
    const rank = () => { clear(rankBox).append(h("h2", null, `${App.LEVELS[lv].label} in order, ${L.p[t]}`)); Charts.bars(rankBox, { m, lv, values: L.v[t], t, sel, onPick: (c) => at(sel[0] === c ? "" : c), limit: lv === "lsoa" ? 20 : null }); if (lv === "lsoa") rankBox.append(h("p", { class: "fine" }, "Showing the highest and lowest. Download the CSV for all 659.")); };
    function show(x) { t = x; slider.value = x; when.textContent = L.p[x]; map.scale(x === T - 1 && !playing ? null : dom, mid()); map.update(L.v[x], L.p[x]); rank(); }
    const controls = h("div", { class: "bar" },
      lvs.length > 1 ? App.segmented("Area size", lvs.map((x) => ({ v: x, t: App.LEVELS[x].label, title: App.LEVELS[x].full })), lv, (x) => go(`#/explore/${m.id}/${x}`)) : h("span", { class: "only" }, `Available for ${App.LEVELS[lv].full}`),
      App.select(`Highlight ${App.LEVELS[lv].a}`, [{ v: "", t: "None" }, ...App.areaOptions(lv)], sel[0] || "", at),
      mid() !== undefined && L.c.B && App.segmented("Map colours", [{ v: "value", t: "Value" }, { v: "gap", t: lv === "la" ? "Against Birmingham" : "Against average" }], mode, (x) => { mode = x; map.scale(null, mid()); }));
    if (T > 1) mapBox.prepend(h("div", { class: "time" }, play, slider, when));
    show(t);

    const main = h("div", { class: "ex-main" }, head, big, controls, h("div", { class: "split" }, mapBox, rankBox));

    if (T > 1) {
      const p = h("div", { class: "panel" }, h("h2", null, "Over time"), L.pn && h("p", { class: "fine" }, L.pn)), box = h("div");
      p.append(box);
      Charts.trend(box, { m, periods: L.p, series: Charts.seriesFor(m, lv, sel), height: 300 });
      if (!sel.length) p.append(h("p", { class: "fine" }, `Highlight ${App.LEVELS[lv].a} to add its line.`));
      main.append(p);
    }
    if (lv !== "la") main.append(related(m, lv, sel));
    const srcs = [...new Set(lvs.flatMap((x) => m.levels[x].ds))];
    main.append(h("details", { class: "panel tbl" }, h("summary", null, "Show the figures as a table"), Charts.table(m, lv)),
      h("div", { class: "panel source" }, h("h2", null, "Where this comes from"), L.note && h("p", null, L.note), h("ul", null, srcs.map((d) => h("li", null, h("a", { href: App.datasetUrl(d) }, d.replace(/-/g, " "))))), h("p", { class: "fine" }, "Open Government Licence v3.0, by way of the Birmingham City Observatory. Some measures are worked out from these datasets; the description above says when."),
        h("div", { class: "bar" }, h("button", { type: "button", onclick: () => App.metricCsv(m, lv) }, "Download CSV"), h("button", { type: "button", onclick: () => { App.Builder.quickAdd({ k: lv === "la" || T > 1 ? "trend" : "map", m: m.id, l: lv, a: sel, w: 2 }); } }, "Add to my dashboard"))));
    root.append(h("div", { class: "explore" }, rail, main));
  };

  function related(m, lv, sel) {
    const mine = App.latest(m, lv);
    const list = App.metrics.filter((x) => x !== m && x.levels[lv]).map((x) => ({ x, c: App.correlation(mine, App.latest(x, lv)) })).filter((r) => r.c).sort((a, b) => Math.abs(b.c.r) - Math.abs(a.c.r));
    const box = h("div", { class: "panel" }), plot = h("div"), said = h("p", { class: "said" });
    if (!list.length) return box;
    const draw = (x) => {
      clear(plot);
      const f = Charts.scatter(plot, { mx: App.metric(x), my: m, lv, sel, onPick: (c) => go(`#/explore/${m.id}/${lv}/${c}`) });
      clear(said).append(h("b", null, `${App.metric(x).name}. `), App.describeR(f.r), ` (r = ${App.num(f.r, 2)})`);
      for (const b of ul.querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.id === x));
    };
    const ul = h("ul", { class: "links" }, list.slice(0, 7).map((r) => h("li", null, h("button", { type: "button", "data-id": r.x.id, onclick: () => draw(r.x.id) }, h("span", null, r.x.name), h("small", null, `${r.c.r > 0 ? "Moves with" : "Moves against"}, r = ${App.num(r.c.r, 2)}`)))));
    box.append(h("h2", null, `What else follows this pattern?`), h("p", { class: "lede" }, `Measures that line up most closely with this one across ${App.LEVELS[lv].many}. Moving together does not mean that one causes the other.`),
      h("div", { class: "split rev" }, h("div", null, ul, h("button", { type: "button", class: "quiet", onclick: () => App.pickMetric("Compare with", null, (x) => x !== m && !!x.levels[lv], draw) }, "Choose another measure")), h("div", null, said, plot)));
    draw(list[0].x.id);
    return box;
  }

  /* ================================================== Places */
  Views.place = (root, [code, other]) => {
    let lv = App.levelOf(code);
    if (lv !== "ward" && lv !== "lsoa") return chooser(root);
    const i = App.indexOf(lv, code), w = App.wardOf(lv, i), wcode = App.areas.ward.c[w], name = App.areaName(lv, i);
    const j = other && App.levelOf(other) === lv && other !== code ? App.indexOf(lv, other) : -1, sel = j >= 0 ? [code, other] : [code];
    document.title = `${name}: Brum in Relief`;
    const mets = App.metrics.filter((m) => m.levels[lv] && App.latest(m, lv)[i] != null), n = App.areas[lv].c.length;
    const pop = App.metric("pop"), pv = lv === "ward" && pop ? App.latest(pop, "ward")[i] : null;
    const locate = h("div", { class: "locate" });
    Charts.map(locate, { m: App.metric(lv === "ward" ? "imdscore" : "imdall") || mets[0], lv, values: App.latest(App.metric(lv === "ward" ? "imdscore" : "imdall") || mets[0], lv), sel, height: 330, onPick: (c) => go(`#/place/${c}`) });
    locate.append(h("p", { class: "fine" }, `The map shows ${lv === "ward" ? "deprivation score: higher is more deprived" : "deprivation"}. Click any area to go there.`));

    const intro = lv === "ward"
      ? `Home to about ${App.num(Math.round(pv / 100) * 100, 0)} people, and one of Birmingham's 69 wards.`
      : `One of 659 LSOAs in Birmingham: small areas of about 1,500 people, used for statistics. This one is mostly in ${App.areas.ward.n[w]} ward.`;
    root.append(h("section", { class: "wrap place-head" }, h("div", null,
      h("h1", null, name), h("p", { class: "lede" }, intro),
      lv === "lsoa" && h("p", null, h("a", { href: `#/place/${wcode}` }, `Go up to ${App.areas.ward.n[w]} ward`)),
      h("div", { class: "bar" }, App.select("Ward", App.wardOptions(), wcode, (c) => go(`#/place/${c}`)),
        App.select("Compare with", [{ v: "", t: "Birmingham only" }, ...(lv === "ward" ? App.wardOptions() : App.areaOptions("lsoa"))], j >= 0 ? other : "", (c) => go(`#/place/${code}${c ? "/" + c : ""}`))),
      App.postcodeForm((r) => { App.toast(`${r.postcode} found`); go(`#/place/${r.lsoa}`); })), locate));

    /* what makes it different */
    const odd = mets.filter((m) => m.id !== "pop").map((m) => {
      const v = App.latest(m, lv), all = App.present(v), mean = all.reduce((a, b) => a + b, 0) / all.length, sd = Math.sqrt(all.reduce((a, b) => a + (b - mean) ** 2, 0) / all.length) || 1;
      return { m, v: v[i], z: (v[i] - mean) / sd, up: App.rank(v, i), down: 1 + all.filter((x) => x < v[i]).length };
    }).sort((a, b) => Math.min(a.up, a.down) - Math.min(b.up, b.down) || Math.abs(b.z) - Math.abs(a.z));
    const seen = {}, picks = odd.filter((o) => (seen[o.m.theme] = (seen[o.m.theme] || 0) + 1) <= 2).slice(0, 6);
    root.append(h("section", { class: "wrap" }, h("h2", null, `What sets ${name} apart`), h("ul", { class: "facts" }, picks.map((o) => {
      const hi = o.up <= o.down, r = hi ? o.up : o.down, c = App.comp(o.m, lv, "B");
      return h("li", null, h("a", { href: `#/explore/${o.m.id}/${lv}/${code}` }, h("b", null, App.fmt(o.m, o.v)), h("span", null, o.m.name), h("small", null, `${r === 1 ? "" : App.ordinal(r) + " "}${r === 1 ? (hi ? "Highest" : "Lowest") : hi ? "highest" : "lowest"} of ${n} ${App.LEVELS[lv].many}` + (c != null ? `. ${o.m.levels[lv].cl.B}: ${App.fmt(o.m, c)}` : ""))));
    }))));

    /* who lives here */
    if (lv === "ward") {
      const grid = h("div", { class: "census" });
      for (const k of ["age", "eth", "religion", "birth", "tenure", "qual", "job", "health"]) { const t = App.census[k], f = h("figure", null, h("figcaption", null, t.t)); Charts.shares(f, t, i, j); grid.append(f); }
      root.append(h("section", { class: "wrap" }, h("h2", null, "Who lives here"), h("p", { class: "lede" }, "Shares of residents or households from the 2021 Census."), legend([["p0", name], ["tickk", j >= 0 ? App.nameOf(other) : "Birmingham"]]), grid));
    }

    /* everything, by theme */
    const all = h("div");
    for (const th of App.themes) {
      const ms = mets.filter((m) => m.theme === th);
      if (!ms.length) continue;
      all.append(h("details", { class: "fold", open: !all.children.length }, h("summary", null, th, h("small", null, `${ms.length} ${ms.length === 1 ? "measure" : "measures"}`)), h("ul", { class: "ledger" }, ms.map((m) => {
        const v = App.latest(m, lv), s = h("div", { class: "mini" }), c = App.comp(m, lv, "B");
        Charts.strip(s, { m, lv, values: v, sel, height: lv === "lsoa" ? 76 : 70 });
        return h("li", null, h("div", null, h("a", { href: `#/explore/${m.id}/${lv}/${code}` }, m.name), h("small", null, `${App.rankText(v, i)} of ${App.present(v).length}, ${last(m.levels[lv].p)}`)),
          h("div", { class: "vals" }, h("span", null, h("i", { class: "mk p0" }), h("b", null, App.fmt(m, v[i]))), j >= 0 ? h("span", null, h("i", { class: "mk p1" }), App.fmt(m, v[j])) : c != null && h("span", { title: m.levels[lv].cl.B }, h("i", { class: "mk B" }), App.fmt(m, c)), App.unitText(m) && h("small", null, App.unitText(m))), s);
      }))));
    }
    root.append(h("section", { class: "wrap" }, h("h2", null, "Every measure"), h("p", { class: "lede" }, `Open a theme to see where ${name} falls among all ${n} ${App.LEVELS[lv].many}. Each dot is one of them.`),
      legend([["p0", name], ...(j >= 0 ? [["p1", App.nameOf(other)]] : []), ["dotk", `Other ${App.LEVELS[lv].many}`], ["B", "Birmingham, or its middle " + App.LEVELS[lv].one], ["W", "WMCA"], ["E", "England"]]), all));

    /* the neighbourhoods inside a ward */
    if (lv === "ward") {
      const inside = App.areas.lsoa.c.filter((_, k) => App.wardOf("lsoa", k) === i), ms = App.metrics.filter((m) => m.levels.lsoa), box = h("div"), side = h("div");
      const draw = (id) => {
        const m = App.metric(id), v = App.latest(m, "lsoa");
        Charts.map(clear(box), { m, lv: "lsoa", codes: inside, values: v, height: 380, onPick: (c) => go(`#/place/${c}`) });
        clear(side).append(h("div", { class: "table-wrap tall", tabindex: 0, role: "region", "aria-label": "Neighbourhood figures" }, h("table", null, h("thead", null, h("tr", null, h("th", { scope: "col" }, "LSOA"), h("th", { scope: "col" }, m.short))), h("tbody", null, inside.map((c) => [c, v[App.indexOf("lsoa", c)]]).sort((a, b) => (b[1] ?? -1e9) - (a[1] ?? -1e9)).map(([c, x]) => h("tr", null, h("th", { scope: "row" }, h("a", { href: `#/place/${c}` }, App.areas.lsoa.n[App.indexOf("lsoa", c)])), h("td", null, App.fmt(m, x))))))), h("p", { class: "fine" }, `Colours use the same scale across all of Birmingham. ${m.desc}`));
      };
      root.append(h("section", { class: "wrap" }, h("h2", null, `The ${inside.length} neighbourhoods inside ${name}`), h("p", { class: "lede" }, "These are LSOAs, matched to the ward that holds most of each one. Click one to open it."),
        h("div", { class: "bar" }, App.select("Colour by", App.themes.map((th) => ({ group: th, items: ms.filter((m) => m.theme === th).map((m) => ({ v: m.id, t: m.name })) })).filter((g) => g.items.length), "imdall", draw)), h("div", { class: "split" }, h("div", { class: "panel" }, box), side)));
      draw("imdall");
    }
    root.append(h("section", { class: "wrap" }, h("button", { type: "button", class: "main start", onclick: () => go(`#/build/start-place-${wcode}`) }, `Build a dashboard about ${App.areas.ward.n[w]}`)));
  };

  function chooser(root) {
    document.title = "Places: Brum in Relief";
    const m = App.metric("imdscore"), box = h("div", { class: "panel" });
    Charts.map(box, { m, lv: "ward", values: App.latest(m, "ward"), height: 560, onPick: (c) => go(`#/place/${c}`) });
    root.append(h("section", { class: "wrap place-head" }, h("div", null, h("h1", null, "Find a place"), h("p", { class: "lede" }, "See how any ward or neighbourhood compares with the rest of Birmingham, the West Midlands and England."),
      App.postcodeForm((r) => { App.toast(`${r.postcode} found`); go(`#/place/${r.lsoa}`); }),
      App.select("Or choose a ward", [{ v: "", t: "Choose…" }, ...App.wardOptions()], "", (c) => c && go(`#/place/${c}`)),
      h("p", { class: "fine" }, "Postcodes are looked up on the Observatory and are not stored. The map shows the deprivation score for each ward: higher is more deprived.")), box));
  }

  /* ================================================== About */
  Views.about = (root) => {
    document.title = "About the data: Brum in Relief";
    const srcs = new Map();
    for (const m of App.metrics) for (const lv of App.levelsOf(m)) for (const d of m.levels[lv].ds) { if (!srcs.has(d)) srcs.set(d, new Set()); srcs.get(d).add(m.name); }
    for (const k in App.census) { const d = App.census[k].ds; if (!srcs.has(d)) srcs.set(d, new Set()); srcs.get(d).add(`${App.census[k].t} (ward pages)`); }
    root.append(h("article", { class: "wrap prose" }, h("h1", null, "About the data"),
      h("p", { class: "lede" }, `Everything here comes from open data published on the `, h("a", { href: "https://cityobservatory.birmingham.gov.uk" }, "Birmingham City Observatory"), `: ${App.metrics.length} measures from ${srcs.size} datasets. The figures on this page were last collected on ${new Date(App.built).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}.`),
      h("p", null, "This is an independent personal project. It is not made or endorsed by Birmingham City Council."),
      h("h2", null, "Reading the comparisons"),
      h("p", null, "Most WMCA and England figures are simple averages of councils: every council counts the same, whatever its size. They are good for judging whether Birmingham is typical, but they are not the official England or regional figures. Where the Observatory publishes a true England figure, such as for vaccinations, that is used and labelled “England”."),
      h("p", null, "Some datasets have no city-wide figure to compare with. There, the comparison is the middle area when all of them are put in order, and it is labelled that way."),
      h("h2", null, "Sizes of area"),
      h("ul", null, h("li", null, h("b", null, "Councils: "), "the seven in the West Midlands Combined Authority (WMCA)."), h("li", null, h("b", null, "Wards: "), "the 69 areas that elect Birmingham's councillors."), h("li", null, h("b", null, "MSOAs: "), "132 areas of about 8,000 people, used for statistics."), h("li", null, h("b", null, "LSOAs: "), "659 areas of about 1,500 people. MSOAs and LSOAs are named here after the ward that holds most of them.")),
      h("h2", null, "Things to keep in mind"),
      h("ul", null, h("li", null, "Ward and council figures for the same measure sometimes come from different sources or years. Do not subtract one from the other."),
        h("li", null, "Crime rates divide by the number of residents, so places with many visitors, above all the city centre, look much higher."),
        h("li", null, "Police move crime locations to a nearby point to protect privacy."),
        h("li", null, "Energy ratings only cover homes that have a certificate, which is needed when a home is built, sold or rented."),
        h("li", null, "Two measures that move together across wards may both be driven by something else."),
        h("li", null, "Maps trim the most extreme 2% at each end of the colour scale, so that one unusual area does not hide the rest.")),
      h("h2", null, "What was worked out here"),
      h("p", null, "Claimant rate, families in temporary accommodation per 10,000 people, street-level crime rates, energy rating shares and home sizes were calculated for this site from the datasets listed below. The code is in the project's scripts folder."),
      h("h2", null, "Datasets"),
      h("p", null, "Contains public sector information licensed under the Open Government Licence v3.0. Boundaries contain Ordnance Survey and Office for National Statistics data."),
      h("ul", { class: "datasets" }, [...srcs].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([d, use]) => h("li", null, h("a", { href: App.datasetUrl(d) }, d.replace(/-/g, " ")), h("small", null, [...use].slice(0, 4).join(", ") + (use.size > 4 ? ` and ${use.size - 4} more` : "")))))));
  };
})();

/* Shared pieces: data access, number formatting, small DOM helpers. Everything hangs off window.App. */
(function () {
  "use strict";
  const D = window.BRUM, G = window.BRUM_GEO;
  const App = (window.App = {});

  /* ---------- DOM helpers ---------- */
  function build(node, attrs, kids) {
    for (const k in attrs || {}) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
      else if (k === "class") node.setAttribute("class", v);
      else if (k === "value") node.value = v;
      else node.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids.flat(3)) {
      if (kid == null || kid === false) continue;
      node.append(kid.nodeType ? kid : document.createTextNode(kid));
    }
    return node;
  }
  App.h = (tag, attrs, ...kids) => build(document.createElement(tag), attrs, kids);
  App.s = (tag, attrs, ...kids) => build(document.createElementNS("http://www.w3.org/2000/svg", tag), attrs, kids);
  App.clear = (el) => { el.replaceChildren(); return el; };
  App.uid = (() => { let n = 0; return (p) => `${p || "id"}-${++n}`; })();

  /* ---------- Levels and areas ---------- */
  App.LEVELS = {
    la: { one: "council", a: "a council", many: "councils", label: "Councils", full: "7 WMCA councils" },
    ward: { one: "ward", a: "a ward", many: "wards", label: "Wards", full: "69 Birmingham wards" },
    msoa: { one: "MSOA", a: "an MSOA", many: "MSOAs", label: "MSOAs", full: "132 MSOAs, about 8,000 people each" },
    lsoa: { one: "LSOA", a: "an LSOA", many: "LSOAs", label: "LSOAs", full: "659 LSOAs, about 1,500 people each" },
  };
  App.ORDER = ["la", "ward", "msoa", "lsoa"];
  App.BHAM = "E08000025";
  App.areas = D.areas;
  App.built = D.built;
  App.census = D.census;
  App.geo = G;
  const index = {};
  for (const lv of App.ORDER) index[lv] = new Map(D.areas[lv].c.map((c, i) => [c, i]));
  App.levelOf = (code) => App.ORDER.find((lv) => index[lv].has(code)) || null;
  App.indexOf = (lv, code) => (index[lv].has(code) ? index[lv].get(code) : -1);
  App.wardOf = (lv, i) => (lv === "ward" ? i : lv === "lsoa" ? D.lsoaWard[i] : lv === "msoa" ? D.msoaWard[i] : -1);
  /* "Birmingham 067A" means little on its own, so small areas borrow their ward's name. */
  App.areaName = (lv, i) => {
    const n = D.areas[lv].n[i];
    return lv === "msoa" || lv === "lsoa" ? `${D.areas.ward.n[App.wardOf(lv, i)]} ${n.replace("Birmingham ", "")}` : n;
  };
  App.nameOf = (code) => { const lv = App.levelOf(code); return lv ? App.areaName(lv, App.indexOf(lv, code)) : code; };

  /* ---------- Metrics ---------- */
  App.metrics = D.metrics;
  const byId = new Map(D.metrics.map((m) => [m.id, m]));
  App.metric = (id) => byId.get(id);
  App.themes = [...new Set(D.metrics.map((m) => m.theme))];
  App.levelsOf = (m) => App.ORDER.filter((lv) => m.levels[lv]);
  App.latest = (m, lv) => m.levels[lv].v[m.levels[lv].v.length - 1];
  App.comp = (m, lv, k, t) => {
    const L = m.levels[lv];
    if (!L || !L.c[k]) return null;
    return L.c[k][t == null ? L.p.length - 1 : t];
  };
  App.datasetUrl = (id) => `https://cityobservatory.birmingham.gov.uk/explore/assets/${id}/`;

  /* ---------- Numbers ---------- */
  const nf = {};
  const num = (v, dp) => (nf[dp] = nf[dp] || new Intl.NumberFormat("en-GB", { minimumFractionDigits: dp, maximumFractionDigits: dp })).format(v);
  App.num = num;
  App.fmt = (m, v) => {
    if (v == null) return "No data";
    if (m.unit === "£") return "£" + num(v, m.dp);
    if (m.unit === "%") return num(v, m.dp) + "%";
    if (m.unit === "°C") return num(v, m.dp) + "°C";
    return num(v, m.dp);
  };
  App.fmtAxis = (m, v) => {
    if (m.unit === "£" && Math.abs(v) >= 1000) return "£" + num(v / 1000, v % 1000 ? 1 : 0) + "k";
    if (Math.abs(v) >= 10000) return num(v / 1000, v % 1000 ? 1 : 0) + "k";
    const t = num(v, Number.isInteger(v) ? 0 : Math.min(2, String(+v.toFixed(2)).split(".")[1]?.length || 0));
    return m.unit === "£" ? "£" + t : m.unit === "%" ? t + "%" : t;
  };
  App.unitText = (m) => (["£", "%", "°C"].includes(m.unit) ? "" : m.unit === "percentile" ? "% of England is less deprived" : m.unit);
  App.fmtLong = (m, v) => {
    if (v == null) return "No data";
    if (m.unit === "percentile") return `more deprived than ${num(v, 0)}% of England`;
    const u = App.unitText(m);
    return App.fmt(m, v) + (u ? " " + (v === 1 && /^(births|crimes|fires)$/.test(u) ? u.slice(0, -1) : u) : "");
  };
  /* Absolute difference, in the metric's own terms: "4.1 points", "£4,401" */
  App.fmtDiff = (m, d) => {
    d = Math.abs(d);
    if (m.unit === "£") return "£" + num(d, m.dp);
    if (m.unit === "%" || m.unit === "percentile") return num(d, m.dp) + (+d.toFixed(m.dp) === 1 ? " point" : " points");
    return num(d, m.dp) + (m.unit === "years" || m.unit === "°C" ? (m.unit === "years" ? " years" : "°C") : "");
  };
  App.ordinal = (n) => { const s = ["th", "st", "nd", "rd"], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
  App.lower = (t) => (/^(GCSE|MMR|EV|NEET|UC|CO₂|GP)/.test(t) ? t : t[0].toLowerCase() + t.slice(1));

  /* +1 better, -1 worse, 0 same or no direction */
  App.verdict = (m, a, b) => {
    if (!m.good || a == null || b == null || a === b) return 0;
    return (a > b) === (m.good === "high") ? 1 : -1;
  };

  /* ---------- Statistics ---------- */
  App.present = (arr) => arr.filter((v) => v != null);
  App.quantile = (sorted, q) => {
    const p = (sorted.length - 1) * q, i = Math.floor(p);
    return sorted[i] + ((sorted[i + 1] ?? sorted[i]) - sorted[i]) * (p - i);
  };
  /* Rank 1 is the highest value. Ties share the better rank. */
  App.rank = (arr, i) => (arr[i] == null ? null : 1 + arr.filter((v) => v != null && v > arr[i]).length);
  /* "3rd highest" or "3rd lowest", whichever is nearer; "Highest" and "Lowest" at the ends. */
  App.rankText = (arr, i) => {
    if (arr[i] == null) return "no data";
    const up = App.rank(arr, i), down = 1 + arr.filter((v) => v != null && v < arr[i]).length, hi = up <= down, r = hi ? up : down;
    return (r === 1 ? "" : App.ordinal(r) + " ") + (hi ? "highest" : "lowest");
  };
  App.sorted = (arr) => arr.map((v, i) => [v, i]).filter((d) => d[0] != null).sort((a, b) => b[0] - a[0]);
  App.correlation = (xs, ys) => {
    const pts = xs.map((x, i) => [x, ys[i]]).filter((p) => p[0] != null && p[1] != null);
    const n = pts.length;
    if (n < 10) return null;
    let sx = 0, sy = 0;
    for (const p of pts) { sx += p[0]; sy += p[1]; }
    const mx = sx / n, my = sy / n;
    let a = 0, b = 0, c = 0;
    for (const p of pts) { const dx = p[0] - mx, dy = p[1] - my; a += dx * dy; b += dx * dx; c += dy * dy; }
    if (!b || !c) return null;
    const slope = a / b;
    return { r: a / Math.sqrt(b * c), slope, icept: my - slope * mx, n };
  };
  App.describeR = (r) => {
    const a = Math.abs(r), dir = r > 0 ? "rise together" : "move in opposite directions";
    if (a < 0.3) return "Little or no link between the two.";
    return `${a < 0.5 ? "A weak link" : a < 0.7 ? "A moderate link" : "A strong link"}: they tend to ${dir}.`;
  };

  /* ---------- Colour ---------- */
  const RAMP = {
    light: ["#e4daf4", "#cbb6ea", "#ae8edb", "#8f65ca", "#7042b2", "#53298f", "#351365"],
    dark: ["#3d2a63", "#523985", "#6b4dab", "#8867cc", "#a889e4", "#c9b3f3", "#efe6ff"],
  };
  const DIVERGE = {
    light: { lo: "#c26a00", mid: "#e8e4ec", hi: "#5b2a9d" },
    dark: { lo: "#eca13c", mid: "#3a3148", hi: "#b592f5" },
  };
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
  App.rgb = rgb;
  App.css = (c) => `rgb(${c[0]},${c[1]},${c[2]})`;
  App.isDark = () => document.documentElement.dataset.theme === "dark";
  App.rampStops = (dark) => RAMP[dark ? "dark" : "light"];
  App.rampAt = (t, dark) => {
    const r = RAMP[dark ? "dark" : "light"], p = Math.max(0, Math.min(1, t)) * (r.length - 1), i = Math.min(r.length - 2, Math.floor(p));
    return mix(rgb(r[i]), rgb(r[i + 1]), p - i);
  };
  /* Trim the most extreme 2% so that one outlier does not wash out the rest. */
  App.domain = (values) => {
    const s = App.present(values).sort((a, b) => a - b);
    if (!s.length) return [0, 1];
    let lo = s[0], hi = s[s.length - 1];
    if (s.length > 30) { lo = App.quantile(s, 0.02); hi = App.quantile(s, 0.98); }
    return lo === hi ? [lo - 1, hi + 1] : [lo, hi];
  };
  App.colorFor = (values, opts) => {
    const o = opts || {}, dark = o.dark ?? App.isDark(), dom = o.domain || App.domain(values);
    if (o.mid != null) {
      const span = Math.max(Math.abs(dom[0] - o.mid), Math.abs(dom[1] - o.mid)) || 1, P = DIVERGE[dark ? "dark" : "light"];
      const f = (v) => { const t = Math.max(-1, Math.min(1, (v - o.mid) / span)); return mix(rgb(P.mid), rgb(t < 0 ? P.lo : P.hi), Math.abs(t)); };
      f.domain = [o.mid - span, o.mid + span];
      f.mid = o.mid;
      return f;
    }
    const f = (v) => App.rampAt((v - dom[0]) / (dom[1] - dom[0]), dark);
    f.domain = dom;
    return f;
  };

  /* ---------- Tooltip ---------- */
  const tip = App.h("div", { class: "tip", role: "status", "aria-live": "off", hidden: true });
  document.body.append(tip);
  App.tip = {
    show(x, y, title, rows, foot) {
      App.clear(tip).append(App.h("div", { class: "tip-title" }, title));
      for (const r of rows || [])
        tip.append(App.h("div", { class: "tip-row" }, r.color && App.h("i", { style: `background:${r.color}` }), App.h("b", null, r.value), App.h("span", null, r.label)));
      if (foot) tip.append(App.h("div", { class: "tip-foot" }, foot));
      tip.hidden = false;
      const w = tip.offsetWidth, h = tip.offsetHeight, W = document.documentElement.clientWidth;
      let left = x + 16, top = y - h - 12;
      if (left + w > W - 8) left = x - w - 16;
      if (left < 8) left = Math.max(8, Math.min(W - w - 8, x - w / 2));
      if (top < 8) top = y + 20;
      tip.style.transform = `translate(${Math.round(left)}px,${Math.round(top)}px)`;
    },
    hide() { tip.hidden = true; },
  };
  addEventListener("scroll", () => App.tip.hide(), { passive: true });

  /* ---------- Small announcements ---------- */
  App.toast = (text) => {
    const box = document.getElementById("toast");
    box.textContent = text;
    box.classList.add("on");
    clearTimeout(App.toast.t);
    App.toast.t = setTimeout(() => box.classList.remove("on"), 3200);
  };

  /* ---------- Downloads ---------- */
  const cell = (v) => {
    if (v == null) return "";
    let t = String(v);
    if (typeof v === "string" && /^[=+\-@\t\r]/.test(t)) t = "'" + t;
    return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  App.downloadCsv = (name, rows) => {
    const url = URL.createObjectURL(new Blob(["\ufeff" + rows.map((r) => r.map(cell).join(",")).join("\r\n")], { type: "text/csv" }));
    App.h("a", { href: url, download: name + ".csv" }).click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };
  App.metricCsv = (m, lv) => {
    const L = m.levels[lv], A = D.areas[lv], rows = [["code", "area", "level", "metric", "unit", "period", "value"]];
    L.p.forEach((p, t) => {
      A.c.forEach((c, i) => rows.push([c, App.areaName(lv, i), App.LEVELS[lv].one, m.name, m.unit, p, L.v[t][i]]));
      for (const k of "BWE") if (L.c[k]) rows.push(["", L.cl[k], "comparison", m.name, m.unit, p, L.c[k][t]]);
    });
    App.downloadCsv(`${m.id}-${lv}`, rows);
    App.toast("CSV downloaded");
  };

  /* ---------- Postcode lookup, live from the Observatory ---------- */
  App.findPostcode = async (text) => {
    const raw = text.toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!/^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$/.test(raw)) throw new Error("Enter a full postcode, such as B1 1BB.");
    const pc = raw.slice(0, -3) + " " + raw.slice(-3);
    const url = "https://cityobservatory.birmingham.gov.uk/api/explore/v2.1/catalog/datasets/postcodes-latest-wmca/records?" +
      new URLSearchParams({ select: "postcode,oslaua,local_authority_name,osward,lsoa21", where: `postcode="${pc}"`, limit: 1 });
    let json;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout ? AbortSignal.timeout(12000) : undefined });
      if (!res.ok) throw new Error();
      json = await res.json();
    } catch (e) {
      throw new Error("The postcode service did not respond. Choose a ward from the list instead.");
    }
    const r = json.results && json.results[0];
    if (!r) throw new Error(`${pc} was not found in the West Midlands Combined Authority area.`);
    if (r.oslaua !== App.BHAM) throw new Error(`${pc} is in ${r.local_authority_name}. This page only goes below council level for Birmingham.`);
    return { postcode: pc, ward: r.osward, lsoa: r.lsoa21 };
  };

  /* Re-run a draw function when its box changes width or the theme changes. */
  App.live = (el, draw) => {
    let w = 0, frame = 0;
    const run = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => el.isConnected && el.clientWidth && draw(el.clientWidth)); };
    new ResizeObserver(() => { if (Math.abs(el.clientWidth - w) > 1) { w = el.clientWidth; run(); } }).observe(el);
    const onTheme = () => (el.isConnected ? run() : removeEventListener("themechange", onTheme));
    addEventListener("themechange", onTheme);
    return run;
  };
})();

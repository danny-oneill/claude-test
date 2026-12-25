/* Charts, drawn as SVG or HTML. Each takes a host element and redraws itself when resized. */
(function () {
  "use strict";
  const App = window.App, { h, s, clear } = App;
  const Charts = (App.Charts = {});
  const C = (Charts.color = { B: "var(--bham)", W: "var(--wmca)", E: "var(--eng)", p0: "var(--gold)", p1: "var(--sky)" });

  function ticks(lo, hi, n) {
    const span = hi - lo || 1, raw = span / n, mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((v) => v >= raw * 0.999), out = [];
    for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-6; v += step) out.push(+v.toFixed(10));
    return out;
  }
  Charts.ticks = ticks;
  const at = (e) => (e.clientX != null ? [e.clientX, e.clientY] : [0, 0]);
  const svg = (w, ht, label) => s("svg", { width: w, height: ht, viewBox: `0 0 ${w} ${ht}`, role: "img", "aria-label": label });

  /* Push labels apart so that none overlap, keeping them near their targets. */
  function spread(items, gap, lo, hi) {
    items.sort((a, b) => a.y - b.y);
    for (let k = 0; k < 40; k++) {
      let moved = false;
      for (let i = 1; i < items.length; i++) {
        const d = gap - (items[i].y - items[i - 1].y);
        if (d > 0.1) { items[i].y += d / 2; items[i - 1].y -= d / 2; moved = true; }
      }
      if (items.length) { items[0].y = Math.max(items[0].y, lo); items[items.length - 1].y = Math.min(items[items.length - 1].y, hi); }
      if (!moved) break;
    }
    return items;
  }

  /* The lines to draw for a metric: up to two places, then the comparisons. */
  Charts.seriesFor = (m, lv, codes, which) => {
    const L = m.levels[lv], out = [];
    (codes || []).forEach((code, k) => {
      const i = App.indexOf(lv, code);
      if (i >= 0 && !(lv === "la" && code === App.BHAM)) out.push({ name: App.areaName(lv, i), values: L.v.map((r) => r[i]), color: k ? C.p1 : C.p0, strong: true, dash: k ? "6 3" : null });
    });
    for (const k of which || "BWE") if (L.c[k]) out.push({ key: k, name: L.cl[k], values: L.c[k], color: C[k], strong: k === "B" && !out.length, dash: k === "E" ? "3 3" : null });
    return out;
  };

  /* ---------- Trend ---------- */
  Charts.trend = (host, o) => {
    const { m, periods, series } = o, ht = o.height || 260;
    const draw = App.live(host, (w) => {
      const vals = App.present(series.flatMap((x) => x.values));
      clear(host);
      if (!vals.length || periods.length < 2) return host.append(h("p", { class: "none" }, "Only one period is available, so there is no trend to show."));
      const small = w < 420, room = o.labels === false ? 14 : Math.min(small ? 104 : 168, w * 0.32);
      const pad = { t: 12, r: room, b: 26, l: 46 };
      let lo = Math.min(...vals), hi = Math.max(...vals);
      const zero = m.unit === "%" ? lo < (hi - lo) * 1.6 : lo >= 0 && lo < (hi - lo) * 0.8;
      if (zero) lo = 0; else { const g = (hi - lo) * 0.12 || 1; lo -= g; }
      hi += (hi - lo) * 0.06;
      const tk = ticks(lo, hi, Math.max(3, Math.round(ht / 62)));
      const X = (t) => pad.l + ((w - pad.l - pad.r) * t) / (periods.length - 1), Y = (v) => ht - pad.b - ((v - lo) / (hi - lo)) * (ht - pad.t - pad.b);
      const root = svg(w, ht, `${m.name}, ${periods[0]} to ${periods[periods.length - 1]}. ` + series.map((x) => `${x.name}: ${App.fmt(m, x.values[x.values.length - 1])}`).join("; "));
      for (const v of tk) root.append(s("line", { x1: pad.l, x2: w - pad.r, y1: Y(v), y2: Y(v), class: v === 0 ? "axis" : "grid" }), s("text", { x: pad.l - 8, y: Y(v) + 4, class: "tick", "text-anchor": "end" }, App.fmtAxis(m, v)));
      const every = Math.ceil(periods.length / Math.max(2, Math.floor((w - pad.l - pad.r) / 74)));
      for (let t = periods.length - 1; t >= 0; t -= every) if (t === periods.length - 1 || (X(t) > pad.l + 4 && X(periods.length - 1) - X(t) > (room < 40 ? 104 : 66))) root.append(s("text", { x: X(t), y: ht - 7, class: "tick", "text-anchor": t === 0 ? "start" : t === periods.length - 1 && room < 40 ? "end" : "middle" }, periods[t]));
      const ends = [];
      [...series].reverse().forEach((x) => {
        let d = "", pen = false, last = null;
        x.values.forEach((v, t) => { if (v == null) { pen = false; return; } d += (pen ? "L" : "M") + X(t).toFixed(1) + " " + Y(v).toFixed(1); pen = true; last = [t, v]; });
        root.append(s("path", { d, fill: "none", stroke: x.color, "stroke-width": x.strong ? 3 : 2, "stroke-dasharray": x.dash, "stroke-linejoin": "round", "stroke-linecap": x.dash ? "butt" : "round" }));
        if (last) { root.append(s("circle", { cx: X(last[0]), cy: Y(last[1]), r: x.strong ? 5 : 4, fill: x.color, stroke: "var(--surface)", "stroke-width": 2 })); ends.push({ y: Y(last[1]), y0: Y(last[1]), x, v: last[1], x0: X(last[0]) }); }
      });
      if (o.labels !== false)
        for (const e of spread(ends, small ? 29 : 16, pad.t + 4, ht - pad.b)) {
          const x0 = w - pad.r + 12, name = e.x.name, max = Math.floor((room - 56) / 6.6), cut = name.length > max ? name.slice(0, max - 1).trim() + "…" : name;
          if (Math.abs(e.y - e.y0) > 5 || e.x0 < w - pad.r - 4) root.append(s("line", { x1: Math.max(e.x0 + 6, w - pad.r + 1), y1: e.y0, x2: x0 - 2, y2: e.y, class: "leader" }));
          root.append(small
            ? s("text", { x: x0, y: e.y - 2, class: "end" }, s("tspan", { class: "strong" }, App.fmt(m, e.v)), s("tspan", { x: x0, dy: 12 }, name.length > 14 ? name.slice(0, 13).trim() + "…" : name))
            : s("text", { x: x0, y: e.y + 4, class: "end" }, s("tspan", { class: "strong" }, App.fmt(m, e.v)), " " + cut));
        }
      const hair = s("line", { y1: pad.t, y2: ht - pad.b, class: "hair", visibility: "hidden" }), dots = s("g");
      const hit = s("rect", { x: pad.l - 8, y: 0, width: w - pad.l - pad.r + 16, height: ht, fill: "transparent" });
      const move = (e) => {
        const b = root.getBoundingClientRect(), t = Math.max(0, Math.min(periods.length - 1, Math.round(((e.clientX - b.left - pad.l) / (w - pad.l - pad.r)) * (periods.length - 1))));
        hair.setAttribute("x1", X(t)); hair.setAttribute("x2", X(t)); hair.setAttribute("visibility", "visible");
        dots.replaceChildren(...series.filter((x) => x.values[t] != null).map((x) => s("circle", { cx: X(t), cy: Y(x.values[t]), r: 4, fill: x.color, stroke: "var(--surface)", "stroke-width": 2 })));
        App.tip.show(...at(e), periods[t], series.map((x) => ({ color: x.color, value: App.fmt(m, x.values[t]), label: x.name })));
      };
      hit.addEventListener("pointermove", move);
      hit.addEventListener("pointerdown", move);
      hit.addEventListener("pointerleave", () => { hair.setAttribute("visibility", "hidden"); dots.replaceChildren(); App.tip.hide(); });
      root.append(hair, dots, hit);
      host.append(root);
    });
    draw();
  };

  /* ---------- Flat map ---------- */
  const paths = {};
  function path(lv, code) {
    const key = lv + code;
    return paths[key] || (paths[key] = App.geo[lv][code].p.map((p) => p.map((r) => { let d = ""; for (let i = 0; i < r.length; i += 2) d += (i ? "L" : "M") + r[i] + " " + -r[i + 1]; return d + "Z"; }).join("")).join(""));
  }
  function bounds(lv, codes) {
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (const c of codes) for (const p of App.geo[lv][c].p) for (let i = 0; i < p[0].length; i += 2) { x0 = Math.min(x0, p[0][i]); x1 = Math.max(x1, p[0][i]); y0 = Math.min(y0, -p[0][i + 1]); y1 = Math.max(y1, -p[0][i + 1]); }
    return [x0, y0, x1 - x0, y1 - y0];
  }
  /* o: {m, lv, values, codes?, mid?, sel?: [codes], onPick?, height, domain?} returns {update(values), select(codes)} */
  Charts.map = (host, o) => {
    const { lv } = o, fine = lv === "lsoa" && !o.codes, all = App.areas[lv].c, codes = o.codes || all, [bx, by, bw, bh] = bounds(lv, codes), pad = Math.max(bw, bh) * 0.02;
    const root = s("svg", { class: "map", viewBox: `${bx - pad} ${by - pad} ${bw + 2 * pad} ${bh + 2 * pad}`, role: "img", preserveAspectRatio: "xMidYMid meet", style: `height:${o.height || 420}px` });
    const base = s("g", { "stroke-width": fine ? 0.3 : 0.7 }), over = s("g", { "pointer-events": "none" }), nodes = new Map();
    let vals = o.values, period = o.period, chosen = o.sel || [];
    for (const c of codes) {
      const i = App.indexOf(lv, c), p = s("path", { d: path(lv, c), "vector-effect": "non-scaling-stroke", class: o.onPick ? "area can" : "area" });
      p.addEventListener("pointermove", (e) => { hover(c); App.tip.show(...at(e), App.areaName(lv, i), Charts.tipRows(o.m, lv, i, vals[i], vals, o), o.onPick && e.pointerType === "mouse" ? "Click to choose" : null); });
      p.addEventListener("pointerleave", () => { hover(null); App.tip.hide(); });
      if (o.onPick) p.addEventListener("click", () => { App.tip.hide(); o.onPick(c, i); });
      nodes.set(c, p);
      base.append(p);
    }
    const ring = (c, cls) => s("path", { d: path(lv, c), class: cls, "vector-effect": "non-scaling-stroke" });
    let hot = null;
    const hover = (c) => { if (c !== hot) { hot = c; marks(); } };
    const marks = () => over.replaceChildren(...chosen.filter((c) => nodes.has(c)).flatMap((c, k) => [ring(c, "ring back"), ring(c, k ? "ring second" : o.mid != null ? "ring plain" : "ring")]), ...(hot ? [ring(hot, "ring hot")] : []));
    const key = h("div", { class: "scale" });
    const paint = () => {
      const f = App.colorFor(o.domain || vals, { mid: o.mid, dark: o.dark ?? App.isDark() });
      for (const [c, p] of nodes) { const v = vals[App.indexOf(lv, c)]; p.setAttribute("fill", v == null ? "var(--void)" : App.css(f(v))); }
      root.setAttribute("aria-label", `Map of ${o.m.name} by ${App.LEVELS[lv].one}${period ? ", " + period : ""}`);
      Charts.key(clear(key), o.m, f);
      marks();
    };
    root.append(base, over);
    host.append(root);
    if (o.key !== false) host.append(key);
    paint();
    const again = () => (root.isConnected ? paint() : removeEventListener("themechange", again));
    addEventListener("themechange", again);
    return { update(v, p) { vals = v; period = p; paint(); }, select(c) { chosen = c; marks(); }, scale(d, x) { o.domain = d; o.mid = x; paint(); } };
  };
  Charts.key = (el, m, f) => {
    const [a, b] = f.domain, stops = [0, 0.25, 0.5, 0.75, 1].map((t) => App.css(f(a + (b - a) * t))).join(",");
    if (m.unit === "percentile" && f.mid == null) return el.append(h("span", null, "Less deprived"), h("i", { style: `background:linear-gradient(90deg,${stops})` }), h("span", null, "More deprived"));
    el.append(h("span", null, App.fmt(m, +a.toFixed(m.dp))), h("i", { style: `background:linear-gradient(90deg,${stops})` }), h("span", null, App.fmt(m, +b.toFixed(m.dp))), f.mid != null ? h("small", null, `Centre: ${App.fmt(m, f.mid)}`) : "");
  };
  Charts.tipRows = (m, lv, i, v, vals, o) => {
    const rows = [{ value: App.fmt(m, v), label: App.unitText(m) || m.short }];
    if (v != null && vals.length > 7) { const [a, b] = App.rankText(vals, i).split(/ (?=\S+$)/); rows.push({ value: b ? a : a[0].toUpperCase() + a.slice(1), label: `${b ? b + " " : ""}of ${App.present(vals).length}` }); }
    const L = m.levels[lv], t = o && o.t != null ? o.t : L ? L.p.length - 1 : 0;
    if (L) for (const k of "BWE") if (L.c[k] && L.c[k][t] != null && !(lv === "la" && k === "B")) rows.push({ color: C[k], value: App.fmt(m, L.c[k][t]), label: L.cl[k] });
    return rows;
  };

  /* ---------- Strip: every area as a dot on one line ---------- */
  /* o: {m, lv, values, sel:[codes], onHover(code), onPick(code), comps:true, height} */
  Charts.strip = (host, o) => {
    const { m, lv, values } = o, codes = App.areas[lv].c, ht = o.height || 86;
    let sel = o.sel || [], hot = null, pos = [], root, top;
    const mark = () => {
      if (!top) return;
      const items = [...sel.map((c, k) => [c, k ? "dot second" : "dot chosen"]), ...(hot && !sel.includes(hot) ? [[hot, "dot hot"]] : [])];
      top.replaceChildren(...items.map(([c, cls]) => { const p = pos[App.indexOf(lv, c)]; return p && s("circle", { cx: p[0], cy: p[1], r: 7.5, class: cls }); }).filter(Boolean));
    };
    const draw = App.live(host, (w) => {
      clear(host);
      const pad = 12, base = ht - 34, r = values.length > 200 ? 2.6 : values.length > 100 ? 3.4 : 4.4;
      const comps = o.comps === false ? [] : [..."BWE"].map((k) => [k, App.comp(m, lv, k, o.t)]).filter((c) => c[1] != null && !(lv === "la" && c[0] === "B"));
      const all = App.present(values).concat(comps.map((c) => c[1]));
      let lo = Math.min(...all), hi = Math.max(...all);
      if (lo === hi) { lo -= 1; hi += 1; }
      const X = (v) => pad + ((v - lo) / (hi - lo)) * (w - 2 * pad);
      root = svg(w, ht, `${m.name}: ${App.present(values).length} ${App.LEVELS[lv].many} from ${App.fmt(m, lo)} to ${App.fmt(m, hi)}`);
      const placed = [];
      pos = [];
      App.sorted(values).reverse().forEach(([v, i]) => {
        const x = X(v), near = placed.filter((p) => Math.abs(p[0] - x) < 2 * r + 0.6);
        let y = base - r - 1, tries = 0;
        while (near.some((p) => Math.hypot(p[0] - x, p[1] - y) < 2 * r + 0.4) && tries++ < 400) y -= 1;
        placed.push([x, y]);
        pos[i] = [x, y];
      });
      /* If the tallest pile will not fit, squash all piles by the same amount. */
      const tallest = base - r - 1 - Math.min(...placed.map((p) => p[1])), space = base - 2 * r - 2;
      if (tallest > space) pos.forEach((p) => { p[1] = base - r - 1 - (base - r - 1 - p[1]) * (space / tallest); });
      root.append(s("line", { x1: pad, x2: w - pad, y1: base, y2: base, class: "axis" }));
      pos.forEach((p) => root.append(s("circle", { cx: p[0], cy: p[1], r, class: "dot" })));
      for (const [k, v] of comps) {
        const x = X(v);
        root.append(k === "B" ? s("path", { d: `M${x} ${base + 2}l5 8h-10z`, fill: C.B }) : k === "W" ? s("rect", { x: x - 4, y: base + 3, width: 8, height: 8, fill: C.W }) : s("path", { d: `M${x} ${base + 2}l5 5-5 5-5-5z`, fill: C.E }));
      }
      root.append(s("text", { x: pad, y: ht - 6, class: "tick" }, App.fmt(m, lo)), s("text", { x: w - pad, y: ht - 6, class: "tick", "text-anchor": "end" }, App.fmt(m, hi)));
      top = s("g", { "pointer-events": "none" });
      const hit = s("rect", { width: w, height: ht, fill: "transparent", class: o.onPick ? "can" : "" });
      const near = (e) => {
        const b = root.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
        let best = -1, d = 900;
        pos.forEach((p, i) => { const q = (p[0] - x) ** 2 + ((p[1] - y) * 0.6) ** 2; if (q < d) { d = q; best = i; } });
        return best;
      };
      const move = (e) => {
        const i = near(e);
        hot = i < 0 ? null : codes[i];
        mark();
        if (o.onHover) o.onHover(hot);
        if (i < 0) App.tip.hide(); else App.tip.show(...at(e), App.areaName(lv, i), Charts.tipRows(m, lv, i, values[i], values, o));
      };
      hit.addEventListener("pointermove", move);
      hit.addEventListener("pointerdown", move);
      hit.addEventListener("pointerleave", () => { hot = null; mark(); if (o.onHover) o.onHover(null); App.tip.hide(); });
      hit.addEventListener("click", (e) => { const i = near(e); if (i >= 0 && o.onPick) o.onPick(codes[i]); });
      root.append(top, hit);
      host.append(root);
      mark();
    });
    draw();
    return { select(c) { sel = c; mark(); }, hot(c) { hot = c; mark(); } };
  };

  /* ---------- Ranked bars ---------- */
  /* o: {m, lv, values, t, sel, onPick, limit} */
  Charts.bars = (host, o) => {
    const { m, lv, values } = o, sel = o.sel || [];
    const rows = App.sorted(values).map(([v, i], k) => ({ v, i, code: App.areas[lv].c[i], rank: App.rank(values, i), name: App.areaName(lv, i), k }));
    if (m.good === "high" && o.worstFirst) rows.reverse();
    const comps = lv === "la" ? ["W", "E"] : ["B", "W", "E"];
    for (const k of comps) { const v = App.comp(m, lv, k, o.t); if (v != null) rows.push({ v, comp: k, name: m.levels[lv].cl[k] }); }
    rows.sort((a, b) => b.v - a.v);
    const all = rows.map((r) => r.v), hi = Math.max(...all, 0), lo = Math.min(...all), from = lo > hi * 0.6 ? lo - (hi - lo) * 0.25 : Math.min(0, lo);
    let show = rows;
    if (o.limit && rows.length > o.limit) {
      const keep = new Set(rows.filter((r) => r.comp || sel.includes(r.code)));
      const spare = o.limit - keep.size, half = Math.ceil(spare / 2), plain = rows.filter((r) => !keep.has(r));
      plain.slice(0, half).forEach((r) => keep.add(r));
      plain.slice(-(spare - half)).forEach((r) => keep.add(r));
      show = rows.filter((r) => keep.has(r));
    }
    const list = h("ol", { class: "bars" + (o.limit ? "" : " scroll"), tabindex: o.limit ? null : 0, "aria-label": `${m.name}, ranked` });
    let prev = null;
    for (const r of show) {
      if (o.limit && prev && rows.indexOf(r) - rows.indexOf(prev) > 1) list.append(h("li", { class: "gap", "aria-hidden": "true" }));
      prev = r;
      const pct = Math.max(0.5, ((r.v - from) / (hi - from || 1)) * 100), k = sel.indexOf(r.code), mine = lv === "la" && r.code === App.BHAM;
      const color = r.comp ? C[r.comp] : k >= 0 && !mine ? (k ? C.p1 : C.p0) : mine ? C.B : "var(--bar)";
      const inside = [h("span", { class: "n" }, r.comp ? h("i", { class: "chip", style: `background:${color}` }) : h("em", null, r.rank), h("span", null, r.name)), h("span", { class: "track" }, h("i", { style: `width:${pct}%;background:${color}` })), h("span", { class: "v" }, App.fmt(m, r.v))];
      list.append(h("li", { class: (r.comp ? "comp" : "") + (k >= 0 || mine ? " on" : "") }, r.comp || !o.onPick ? h("div", { class: "row" }, inside) : h("button", { class: "row", type: "button", onclick: () => o.onPick(r.code, r.i) }, inside)));
    }
    host.append(list);
    if (from > 0) host.append(h("p", { class: "fine" }, `Bars start at ${App.fmt(m, from)}, not zero, so that differences are visible.`));
    const on = list.querySelector(".on");
    if (on && !o.limit) requestAnimationFrame(() => { list.scrollTop = on.offsetTop - list.clientHeight / 2; });
  };

  /* ---------- Scatter ---------- */
  /* o: {mx, my, lv, sel, onPick, height} */
  Charts.scatter = (host, o) => {
    const { mx, my, lv } = o, xs = App.latest(mx, lv), ys = App.latest(my, lv), fit = App.correlation(xs, ys), ht = o.height || 380, sel = o.sel || [];
    const draw = App.live(host, (w) => {
      clear(host);
      const pad = { t: 14, r: 14, b: 44, l: 52 }, dom = (a) => { const v = App.present(a), lo = Math.min(...v), hi = Math.max(...v), g = (hi - lo) * 0.05 || 1; return [lo - g, hi + g]; };
      const [x0, x1] = dom(xs), [y0, y1] = dom(ys), X = (v) => pad.l + ((v - x0) / (x1 - x0)) * (w - pad.l - pad.r), Y = (v) => ht - pad.b - ((v - y0) / (y1 - y0)) * (ht - pad.t - pad.b);
      const root = svg(w, ht, `${my.name} against ${mx.name} for ${App.LEVELS[lv].many}. ${fit ? App.describeR(fit.r) : ""}`);
      for (const v of ticks(y0, y1, 5)) root.append(s("line", { x1: pad.l, x2: w - pad.r, y1: Y(v), y2: Y(v), class: "grid" }), s("text", { x: pad.l - 8, y: Y(v) + 4, class: "tick", "text-anchor": "end" }, App.fmtAxis(my, v)));
      for (const v of ticks(x0, x1, Math.max(3, Math.floor(w / 110)))) root.append(s("line", { y1: pad.t, y2: ht - pad.b, x1: X(v), x2: X(v), class: "grid" }), s("text", { x: X(v), y: ht - pad.b + 17, class: "tick", "text-anchor": "middle" }, App.fmtAxis(mx, v)));
      root.append(s("text", { x: w - pad.r, y: ht - 6, class: "axis-name", "text-anchor": "end" }, mx.short + (App.unitText(mx) && mx.unit !== "score" ? `, ${App.unitText(mx)}` : "")));
      if (fit && Math.abs(fit.r) >= 0.3) {
        const clipY = (x) => Math.max(y0, Math.min(y1, fit.icept + fit.slope * x));
        root.append(s("line", { x1: X(x0), x2: X(x1), y1: Y(clipY(x0)), y2: Y(clipY(x1)), class: "fit" }));
      }
      const pts = xs.map((x, i) => (x == null || ys[i] == null ? null : [X(x), Y(ys[i]), i])).filter(Boolean), r = pts.length > 200 ? 3 : 5;
      for (const p of pts) root.append(s("circle", { cx: p[0], cy: p[1], r, class: "pt" }));
      sel.forEach((c, k) => { const p = pts.find((q) => q[2] === App.indexOf(lv, c)); if (p) root.append(s("circle", { cx: p[0], cy: p[1], r: 8, class: k ? "dot second" : "dot chosen" })); });
      const hot = s("circle", { r: 8, class: "dot hot", visibility: "hidden" }), hit = s("rect", { width: w, height: ht, fill: "transparent", class: o.onPick ? "can" : "" });
      const near = (e) => { const b = root.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top; let best = null, d = 1200; for (const p of pts) { const q = (p[0] - x) ** 2 + (p[1] - y) ** 2; if (q < d) { d = q; best = p; } } return best; };
      const move = (e) => {
        const p = near(e);
        hot.setAttribute("visibility", p ? "visible" : "hidden");
        if (!p) return App.tip.hide();
        hot.setAttribute("cx", p[0]); hot.setAttribute("cy", p[1]);
        App.tip.show(...at(e), App.areaName(lv, p[2]), [{ value: App.fmt(my, ys[p[2]]), label: my.short }, { value: App.fmt(mx, xs[p[2]]), label: mx.short }]);
      };
      hit.addEventListener("pointermove", move);
      hit.addEventListener("pointerdown", move);
      hit.addEventListener("pointerleave", () => { hot.setAttribute("visibility", "hidden"); App.tip.hide(); });
      hit.addEventListener("click", (e) => { const p = near(e); if (p && o.onPick) o.onPick(App.areas[lv].c[p[2]]); });
      root.append(hot, hit);
      host.append(h("div", { class: "yname" }, my.short + (App.unitText(my) && my.unit !== "score" ? `, ${App.unitText(my)}` : "")), root);
    });
    draw();
    return fit;
  };

  /* ---------- Council strip used on the front page ---------- */
  Charts.versus = (host, m) => {
    const L = m.levels.la, vals = App.latest(m, "la"), e = App.comp(m, "la", "E"), wm = App.comp(m, "la", "W"), b = App.comp(m, "la", "B");
    const draw = App.live(host, (w) => {
      clear(host);
      const ht = 34, pad = 12, all = App.present(vals).concat([e, wm]);
      let lo = Math.min(...all), hi = Math.max(...all);
      const flip = m.good === "low", X = (v) => { const t = (v - lo) / (hi - lo || 1); return pad + (flip ? 1 - t : t) * (w - 2 * pad); }, y = ht / 2;
      const root = svg(w, ht, `${m.name}: Birmingham ${App.fmt(m, b)}, WMCA average ${App.fmt(m, wm)}, England average ${App.fmt(m, e)}`);
      root.append(s("line", { x1: pad, x2: w - pad, y1: y, y2: y, class: "grid" }), s("line", { x1: X(b), x2: X(e), y1: y, y2: y, class: "span" }));
      vals.forEach((v, i) => { if (App.areas.la.c[i] !== App.BHAM && v != null) root.append(s("circle", { cx: X(v), cy: y, r: 3.5, class: "dot" })); });
      root.append(s("rect", { x: X(wm) - 4.5, y: y - 4.5, width: 9, height: 9, fill: C.W, stroke: "var(--surface)", "stroke-width": 1.5 }), s("path", { d: `M${X(e)} ${y - 8}l8 8-8 8-8-8z`, fill: C.E, stroke: "var(--surface)", "stroke-width": 1.5 }), s("circle", { cx: X(b), cy: y, r: 8, fill: C.B, stroke: "var(--surface)", "stroke-width": 2 }));
      const hit = s("rect", { width: w, height: ht, fill: "transparent" });
      hit.addEventListener("pointermove", (ev) => App.tip.show(ev.clientX, ev.clientY, `${m.name}, ${L.p[L.p.length - 1]}`, App.sorted(vals).map(([v, i]) => ({ color: App.areas.la.c[i] === App.BHAM ? C.B : "var(--bar)", value: App.fmt(m, v), label: App.areas.la.n[i] })).concat([{ color: C.W, value: App.fmt(m, wm), label: L.cl.W }, { color: C.E, value: App.fmt(m, e), label: L.cl.E }])));
      hit.addEventListener("pointerleave", App.tip.hide);
      root.append(hit);
      host.append(root);
    });
    draw();
  };

  /* ---------- Shares: a place's make-up beside Birmingham's ---------- */
  Charts.shares = (host, table, i, j) => {
    const max = Math.max(...table.v.map((r) => r[i]), ...table.b, ...(j >= 0 ? table.v.map((r) => r[j]) : [0]));
    host.append(h("ul", { class: "shares" }, table.k.map((k, r) => {
      const v = table.v[r][i], b = j >= 0 ? table.v[r][j] : table.b[r];
      return h("li", { title: `${k}: ${App.num(v, 1)}%, compared with ${App.num(b, 1)}%` }, h("span", { class: "n" }, k), h("span", { class: "track" }, h("i", { style: `width:${(v / max) * 100}%` }), h("u", { style: `left:${(b / max) * 100}%` })), h("span", { class: "v" }, App.num(v, v < 10 ? 1 : 0) + "%"));
    })));
  };

  /* ---------- Data table ---------- */
  Charts.table = (m, lv, opts) => {
    const L = m.levels[lv], o = opts || {}, T = L.p.length, take = Math.min(T, o.periods || 6), from = T - take;
    const rows = [];
    for (const k of "BWE") if (L.c[k]) rows.push([L.cl[k], L.c[k].slice(from), "comp"]);
    let list = App.sorted(L.v[T - 1]).map(([, i]) => i);
    if (o.codes) list = list.filter((i) => o.codes.includes(App.areas[lv].c[i]));
    for (const i of list) rows.push([App.areaName(lv, i), L.v.slice(from).map((r) => r[i]), ""]);
    return h("div", { class: "table-wrap", tabindex: 0, role: "region", "aria-label": `Table of ${m.name}` }, h("table", null,
      h("thead", null, h("tr", null, h("th", { scope: "col" }, App.LEVELS[lv].one === "council" ? "Council" : App.LEVELS[lv].one[0].toUpperCase() + App.LEVELS[lv].one.slice(1)), L.p.slice(from).map((p) => h("th", { scope: "col" }, p)))),
      h("tbody", null, rows.map(([n, v, c]) => h("tr", { class: c }, h("th", { scope: "row" }, n), v.map((x) => h("td", null, x == null ? "n/a" : App.fmt(m, x))))))));
  };
})();

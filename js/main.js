/* Routing, theme and page start-up. */
(function () {
  "use strict";
  const App = window.App, root = document.getElementById("app"), nav = document.querySelectorAll("nav.top a");
  const setTheme = (t) => { document.documentElement.dataset.theme = t; btn.textContent = t === "dark" ? "Light" : "Dark"; btn.setAttribute("aria-label", `Switch to ${t === "dark" ? "light" : "dark"} colours`); dispatchEvent(new Event("themechange")); };
  const btn = document.getElementById("theme");
  btn.addEventListener("click", () => { const t = App.isDark() ? "light" : "dark"; try { localStorage.setItem("brum-theme", t); } catch (e) { /* not saved */ } setTheme(t); });
  setTheme(document.documentElement.dataset.theme);

  let first = true, before = "";
  function route() {
    const [view, ...args] = location.hash.replace(/^#\/?/, "").split("/").map((x) => { try { return decodeURIComponent(x); } catch (e) { return x; } });
    const name = App.Views[view] ? view : "city";
    /* Staying on the same page (say, highlighting a ward) should not throw the reader back to the top. */
    const key = name === "explore" ? name + args[0] : name === "place" ? name + args[0] : name, stay = key === before, y = scrollY;
    before = key;
    App.tip.hide();
    App.clear(root).className = "view-" + name;
    try { App.Views[name](root, args); } catch (e) {
      console.error(e);
      root.append(App.h("section", { class: "wrap" }, App.h("h1", null, "This page could not be drawn"), App.h("p", null, "Go back to the "), App.h("a", { href: "#/" }, "front page"), " or reload."));
    }
    nav.forEach((a) => { if (a.dataset.v === name) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
    scrollTo(0, stay ? y : 0);
    if (!first && !stay) root.focus({ preventScroll: true });
    first = false;
  }
  addEventListener("hashchange", route);
  document.getElementById("built").textContent = new Date(App.built).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  document.getElementById("picker").addEventListener("click", (e) => { if (e.target.id === "picker") e.target.close(); });
  route();
})();

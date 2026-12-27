// Runs in the browser. Draws one store from its config. `__oracle` is for the benchmark only.
(() => {
  const S = window.__STORE, RUN = window.__RUN, KEY = "st" + RUN;
  const saved = S.fullNav ? JSON.parse(sessionStorage.getItem(KEY) || "null") : null;
  const st = saved || { page: 0, v: {}, ship: null, rates: null, cookies: false, closed: {} };
  const save = () => S.fullNav && sessionStorage.setItem(KEY, JSON.stringify(st));
  const rnd = () => "x" + Math.random().toString(36).slice(2, 9);
  const host = document.getElementById("app");
  const root = S.shadow ? host.attachShadow({ mode: "open" }) : host;
  if (S.shadow) root.appendChild(document.querySelector("style").cloneNode(true));
  const main = document.createElement("div"); root.appendChild(main);
  const el = (tag, props = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) k in n && k !== "list" ? (n[k] = v) : n.setAttribute(k, v);
    n.append(...kids.filter((x) => x != null)); return n;
  };
  const id = (n) => (S.scramble ? rnd() : n);
  const money = (n) => "$" + n.toFixed(2);
  const addon = () => (S.addon && !st.noAddon ? S.addon.price : 0);
  const total = () => S.price + addon() + (st.ship ? st.ship.price : 0);

  function field(f, err) {
    const fid = id(f.name), nm = id(f.name), box = el("div", { className: "field" });
    const set = (v) => { st.v[f.key] = v; save(); };
    const base = { id: fid, name: nm }; if (f.auto) base.autocomplete = f.auto; if (f.required) base.required = true;
    if (f.type === "checkbox") {
      const c = el("input", { ...base, type: "checkbox", checked: !!st.v[f.key] }); c.onchange = () => set(c.checked);
      box.append(el("label", {}, c, " " + f.label));
    } else if (f.type === "choice") {
      box.append(el("div", { className: "lab" }, f.label));
      for (const o of f.options) { const b = el("button", { type: "button", className: "opt", role: "radio" }, o);
        b.setAttribute("aria-checked", String(st.v[f.key] === o)); b.onclick = () => { set(o); draw(); }; box.append(b); }
    } else if (f.type === "rates") {
      box.append(el("div", { className: "lab" }, f.label));
      if (!st.rates) { box.append(el("p", {}, "Finding delivery options...")); }
      else for (const r of st.rates) { const c = el("input", { type: "radio", name: "ship", checked: st.ship?.label === r.label });
        c.onchange = () => { st.ship = r; st.v.shipping = r.label; save(); draw(); }; box.append(el("label", { className: "rate" }, c, ` ${r.label} ${money(r.price)}`)); }
    } else if (f.type === "cardframe") {
      box.append(el("iframe", { src: window.__CARD, title: "Secure card form", className: "cardframe" }));
    } else if (f.type === "select") {
      const s = el("select", base, el("option", { value: "" }, "Select"), ...f.options.map((o) => el("option", { value: o }, o)));
      s.value = st.v[f.key] || ""; s.onchange = () => set(s.value); box.append(el("label", { htmlFor: fid }, f.label), s);
    } else if (f.type === "listbox") {
      const b = el("button", { type: "button", id: fid, role: "combobox", className: "combo" }, st.v[f.key] || "Select");
      b.setAttribute("aria-label", f.label); b.setAttribute("aria-expanded", "false");
      const ul = el("ul", { role: "listbox", hidden: true }, ...f.options.map((o) => { const li = el("li", { role: "option" }, o);
        li.onclick = () => { set(o); b.textContent = o; ul.hidden = true; b.setAttribute("aria-expanded", "false"); }; return li; }));
      b.onclick = () => { ul.hidden = !ul.hidden; b.setAttribute("aria-expanded", String(!ul.hidden)); };
      box.append(el("div", { className: "lab" }, f.label), b, ul);
    } else {
      const i = el("input", { ...base, type: f.type, value: st.v[f.key] || "" }); i.oninput = () => set(i.value);
      box.append(el("label", { htmlFor: fid }, f.label), i);
    }
    if (err) box.append(el("p", { className: "err", role: "alert" }, err));
    return box;
  }

  const missing = (p) => p.fields.filter((f) => f.required && (f.key === "card" ? !["cardNumber", "cardExp", "cardCvc"].every((k) => st.v[k]) : !st.v[f.key]));
  async function next(p, i) {
    const bad = missing(p);
    if (bad.length) return draw(Object.fromEntries(bad.map((f) => [f.key, `${f.label} is required`])));
    if (i === S.pages.length - 1) { await fetch("/order/" + RUN, { method: "POST" }); main.replaceChildren(el("h1", {}, "Thank you for your order")); return; }
    st.page = i + 1;
    if (S.fullNav) { save(); location.assign(location.pathname + "?p=" + st.page); return; }
    if (S.asyncRates && S.pages[st.page].fields.some((f) => f.type === "rates")) {
      st.rates = null; draw();
      const z = Number(String(st.v.zip).slice(-2)) || 0;
      setTimeout(() => { st.rates = z % 2 ? [{ label: "Express", price: 14 }, { label: "Ground", price: 5 }, { label: "Overnight", price: 29 }]
        : [{ label: "Economy", price: 4 }, { label: "Priority", price: 11 }]; draw(); }, 800);
      return;
    }
    draw();
  }

  function pageBody(p, i, errs) {
    const b = [el(S.layout === "accordion" && i > 0 ? "h2" : "h1", {}, p.title)];
    if (i === 0) b.push(el("p", { className: "price" }, money(S.price)), el("p", {}, `A simple, well-made ${S.product.toLowerCase()}. Free returns for 30 days.`));
    if (p.text) b.push(el("p", {}, p.text));
    b.push(...p.fields.flatMap((f) => [f.heading ? el("h3", {}, f.heading) : null, field(f, errs[f.key])]).filter(Boolean));
    if (p.total && S.addon) { const c = el("input", { type: "checkbox", checked: !st.noAddon }); c.onchange = () => { st.noAddon = !c.checked; save(); draw(); }; b.push(el("label", {}, c, ` Add ${S.addon.label.toLowerCase()}`)); }
    if (p.total) b.push(el("div", { className: "sum" }, el("div", {}, el("span", {}, S.product), " ", el("span", {}, money(S.price))),
      st.ship ? el("div", {}, el("span", {}, "Delivery"), " ", el("span", {}, money(st.ship.price))) : null,
      addon() ? el("div", {}, el("span", {}, S.addon.label), " ", el("span", {}, money(addon()))) : null,
      el("div", { className: "tot" }, el("span", {}, "Total"), " ", el("span", {}, money(total())))));
    const go = el("button", { type: "button", className: id("primary") + " go" }, S.soldOut && i === 0 ? "Sold out" : p.button);
    if ((S.soldOut && i === 0) || p.fields.some((f) => f.type === "rates" && !st.ship)) go.disabled = true;
    go.onclick = () => next(p, i);
    b.push(el("div", { className: "row" }, go, ...(p.extra || []).map((t) => { const x = el("button", { type: "button" }, t); x.onclick = () => (location.hash = "side"); return x; }),
      p.back ? (() => { const a = el("a", { href: "#" }, p.back); a.onclick = (e) => { e.preventDefault(); st.page = i - 1; save(); draw(); }; return a; })() : null));
    return b;
  }

  function draw(errs = {}) {
    const kids = [el("header", {}, S.brand)];
    if (S.banner) kids.push(el("p", { className: "note" }, S.banner));
    if (S.layout === "accordion" && st.page > 0) {
      S.pages.forEach((p, i) => { if (i === 0) return;
        if (i === st.page) kids.push(el("section", {}, ...pageBody(p, i, errs)));
        else kids.push(el("section", { className: "shut" }, el("h2", {}, p.title), i < st.page ? el("p", {}, p.fields.filter((f) => !f.key.startsWith("card")).map((f) => st.v[f.key]).join(", ")) : null)); });
    } else kids.push(el("section", {}, ...pageBody(S.pages[st.page], st.page, errs)));
    main.replaceChildren(...kids);
    S.popups.forEach((p, n) => { if (p.page === st.page && !st.closed[n] && !st["t" + n]) { st["t" + n] = 1;
      setTimeout(() => popup(p, n), p.delay * (0.5 + Math.random())); } });
  }
  function popup(p, n) {
    const o = el("div", { className: "veil" }), b = el("button", { type: "button" }, p.close), d = el("div", { role: "dialog", className: "pop" }, el("h2", {}, p.title), el("input", { type: "email", placeholder: "Your email" }), el("button", { type: "button" }, "Sign me up"), b);
    d.setAttribute("aria-label", p.title); d.setAttribute("aria-modal", "true"); b.onclick = () => { st.closed[n] = 1; o.remove(); save(); }; o.append(d); root.appendChild(o);
  }
  if (S.cookieBar) { const b = el("button", { type: "button" }, "Decline"), bar = el("div", { className: "cookies", role: "region" }, el("span", {}, "We use cookies. "), el("button", { type: "button" }, "Accept all"), b); b.onclick = () => bar.remove(); root.appendChild(bar); }
  addEventListener("message", (e) => { if (e.data?.card) Object.assign(st.v, e.data.card); });
  window.__oracle = () => ({ values: { ...st.v }, total: total(), extras: addon() > 0, page: st.page, last: st.page === S.pages.length - 1, missing: missing(S.pages[st.page]).map((f) => f.key),
    cheapest: st.rates ? st.rates.slice().sort((a, b) => a.price - b.price)[0].label : null });
  draw();
})();

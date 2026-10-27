// Sift — page extractor.
// Injected on demand into the current tab. Finds the product name and the
// ingredient (INCI) list using several strategies, and reports which one worked
// so the panel can show where the data came from. Returns a plain object.
(() => {
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
  const LABEL_RE = /\b(ingredients?|inci|composition|what'?s in it|full ingredients? list)\b/i;
  const INCI_HINT_RE = /\b(aqua|water|eau|glycerin|glycerine|alcohol|acid|extract|oil|sodium|butylene glycol|propanediol|phenoxyethanol|parfum|fragrance|tocopherol|dimethicone|niacinamide|panthenol|citric|carbomer|xanthan|caprylic|squalane|cetearyl|stearate|hyaluronate)\b/i;
  const DISCLAIMER_RE = /(please (be aware|note)|ingredients? (lists? )?(may|can|are subject to|might) (change|vary|differ)|always (check|read|refer)|for the most (accurate|up[- ]to[- ]date|current)|refer to (the )?(product )?packaging|information (is )?correct at|may vary|we recommend|\bdisclaimer\b)/i;

  const visible = (el) => {
    if (!el || !(el instanceof Element)) return false;
    const cs = getComputedStyle(el);
    return cs.display !== "none" && cs.visibility !== "hidden";
  };

  // ---------- product name ----------
  const ldProducts = [];
  for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const j = JSON.parse(s.textContent);
      const arr = Array.isArray(j) ? j : j && j["@graph"] ? j["@graph"] : [j];
      for (const x of arr) {
        const t = x && x["@type"];
        if (t === "Product" || (Array.isArray(t) && t.includes("Product"))) ldProducts.push(x);
      }
    } catch (e) { /* ignore malformed JSON-LD */ }
  }
  const slug = decodeURIComponent(location.pathname).toLowerCase();
  const slugMatch = (name) => {
    const words = name.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 2);
    if (!words.length) return 0;
    return words.filter((w) => slug.includes(w)).length / words.length;
  };
  const h1 = clean(document.querySelector("h1")?.textContent);
  const og = clean(document.querySelector('meta[property="og:title"]')?.content);
  const title = clean(document.title).split(/\s[|–—-]\s/)[0];
  const ldName = clean(ldProducts[0]?.name);
  const candidates = [
    [h1, "page heading"],
    [ldName, "structured product data"],
    [og, "page metadata"],
    [title, "page title"]
  ].filter((c) => c[0] && c[0].length <= 160);
  // Prefer the candidate that best matches the URL; on a tie, keep the heading first.
  candidates.sort((a, b) => slugMatch(b[0]) - slugMatch(a[0]));
  const name = candidates[0]?.[0] || "";
  const nameSource = candidates[0]?.[1] || "";
  const brandRaw = ldProducts[0]?.brand;
  const brand = clean(typeof brandRaw === "string" ? brandRaw : brandRaw?.name) ||
    clean(document.querySelector('meta[property="product:brand"]')?.content) || "";

  // ---------- ingredient list ----------
  const looksLikeInci = (t) => {
    const parts = t.split(/,|•|\|/).filter((p) => p.trim().length);
    return parts.length >= 5 && INCI_HINT_RE.test(t) && t.length < 6000;
  };
  const trimList = (t) => {
    let s = clean(t);
    s = s.replace(/^.*?\b(ingredients?|inci|composition)\s*[:\-–—]?\s*/i, (m) => (m.length < 60 ? "" : m));
    const d = s.search(DISCLAIMER_RE);
    if (d > 20) s = s.slice(0, d);
    return s.replace(/[.\s]+$/, "").trim();
  };

  let ingredientsText = "";
  let ingredientsSource = "";

  // 1. Structured data that happens to carry ingredients.
  for (const p of ldProducts) {
    const direct = typeof p.ingredients === "string" ? p.ingredients : "";
    const extra = (p.additionalProperty || []).find((a) => LABEL_RE.test(a?.name || ""))?.value;
    const v = clean(direct || (typeof extra === "string" ? extra : ""));
    if (v && looksLikeInci(v)) { ingredientsText = trimList(v); ingredientsSource = "structured product data"; break; }
  }

  // 2. A labelled "Ingredients" section: a short label followed by a list.
  if (!ingredientsText) {
    const labels = [...document.querySelectorAll("h1,h2,h3,h4,h5,h6,dt,strong,b,span,button,summary,p,div,label,th,td")]
      .filter((el) => { const t = clean(el.textContent); return t.length <= 40 && LABEL_RE.test(t); });
    const after = (el) => {
      const out = [];
      if (el.getAttribute("aria-controls")) { const c = document.getElementById(el.getAttribute("aria-controls")); if (c) out.push(c); }
      let n = el.nextElementSibling; for (let i = 0; i < 3 && n; i++, n = n.nextElementSibling) out.push(n);
      let p = el.parentElement; for (let i = 0; i < 3 && p; i++, p = p.parentElement) {
        let s = p.nextElementSibling; for (let j = 0; j < 2 && s; j++, s = s.nextElementSibling) out.push(s);
        if (p.tagName === "DETAILS" || p.tagName === "DD" || p.tagName === "TR") out.push(p);
      }
      return out;
    };
    outer: for (const label of labels) {
      for (const el of after(label)) {
        const t = clean(el.textContent);
        if (t && looksLikeInci(t) && !(t.length <= 40 && LABEL_RE.test(t))) {
          ingredientsText = trimList(t); ingredientsSource = "labelled ingredients section"; break outer;
        }
      }
    }
  }

  // 3. Any innermost block that reads like an INCI list, scored by how list-like it is.
  if (!ingredientsText) {
    const blocks = [...document.querySelectorAll("p,div,span,li,dd,td,section,article")]
      .filter((el) => { const t = el.textContent || ""; return t.length >= 40 && looksLikeInci(clean(t)); });
    const innermost = blocks.filter((el) => !blocks.some((o) => o !== el && el.contains(o)));
    let best = null, bestScore = -Infinity;
    for (const el of innermost) {
      const t = clean(el.textContent);
      const parts = t.split(",").length;
      let score = parts * 2 - t.length / 400;
      if (/^(ingredients?|inci)\b/i.test(t)) score += 20;
      if (/^(aqua|water|eau)\b/i.test(t.replace(/^.*?:\s*/, ""))) score += 12;
      if (!visible(el)) score -= 30;
      const prev = el.previousElementSibling; if (prev && clean(prev.textContent).length <= 40 && LABEL_RE.test(prev.textContent)) score += 15;
      if (score > bestScore) { best = el; bestScore = score; }
    }
    if (best) { ingredientsText = trimList(best.textContent); ingredientsSource = "page text"; }
  }

  // 4. Meta description as a last resort.
  if (!ingredientsText) {
    const d = clean(document.querySelector('meta[name="description"]')?.content);
    if (d && looksLikeInci(d)) { ingredientsText = trimList(d); ingredientsSource = "page metadata"; }
  }

  return { name, nameSource, brand, ingredientsText, ingredientsSource, url: location.href, pageTitle: clean(document.title) };
})();

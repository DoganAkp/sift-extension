// Sift — ingredient list parsing.
// Turns messy text copied from a retailer page into a clean list of INCI names.

export const DISCLAIMER_RE = /(please (be aware|note)|ingredients? (lists? )?(may|can|are subject to|might) (change|vary|differ)|always (check|read|refer)|for the most (accurate|up[- ]to[- ]date|current)|refer to (the )?(product )?packaging|information (is )?correct at|we recommend|\bdisclaimer\b)/i;

export function parseIngredients(raw) {
  let s = (raw || "").replace(/\s+/g, " ").trim();
  if (!s) return [];
  // Drop a leading "Ingredients:" style label.
  s = s.replace(/^\s*(full\s+)?(ingredients?|inci|composition)(\s+list)?\s*[:\-–—]?\s*/i, "");
  // Cut retailer disclaimers that follow the list.
  const d = s.search(DISCLAIMER_RE);
  if (d > 20) s = s.slice(0, d);
  // "May contain" sections hold optional colourants; keep them but mark them.
  let mayContain = "";
  const mc = s.search(/\b(may contain|peut contenir|\+\/-)\s*[:(]?/i);
  if (mc > 0) { mayContain = s.slice(mc).replace(/^[^a-z0-9]*(may contain|peut contenir)?[^a-z0-9]*/i, ""); s = s.slice(0, mc); }

  const split = (t) => t
    .split(/,|•|·|\||;|\n/) // commas, bullets, pipes, semicolons, newlines ("Aqua / Water" stays as one item)
    .map((x) => x.replace(/[.\s]+$/, "").replace(/^[\s\-–—*]+/, "").trim())
    .map((x) => x.replace(/\s*\[[^\]]*\]\s*/g, " ").replace(/\s+/g, " ").trim()) // [nano] tags
    .filter((x) => x.length >= 2 && x.length <= 80)
    .filter((x) => !/^(and|or|etc)$/i.test(x))
    .filter((x) => (x.match(/\s/g) || []).length <= 8); // a real ingredient is rarely a sentence

  const seen = new Set();
  const out = [];
  const push = (name, optional) => {
    const key = name.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push(optional ? { name, optional: true } : { name });
  };
  split(s).forEach((n) => push(n, false));
  split(mayContain).forEach((n) => push(n.replace(/^\+\/-\s*/, ""), true));
  return out;
}

export function normaliseKey(list) {
  return list.map((i) => i.name.toLowerCase().replace(/[^a-z0-9]/g, "")).sort().join("|");
}

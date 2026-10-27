// Sift — side panel controller.
import { parseIngredients, normaliseKey } from "./parser.js";
import { analyse, buildPrompt, listModels, pickDefaultModel, DEFAULT_MODEL } from "./gemini.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const SHORT = { balanced: "balanced", dry: "dry", oily: "oily", combination: "combination", sensitive: "sensitive", acne: "acne-prone" };
const state = { settings: { apiKey: "", model: DEFAULT_MODEL, profile: "balanced", notes: "" }, current: null };

// ---------------- storage helpers ----------------
async function loadSettings() {
  const { settings } = await chrome.storage.local.get("settings");
  Object.assign(state.settings, settings || {});
}
async function saveSettings(patch) {
  Object.assign(state.settings, patch);
  await chrome.storage.local.set({ settings: state.settings });
}
async function sha256(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function cacheKey(ingredients, profile, notes, model) {
  return "cache:" + (await sha256([model, profile, notes.trim().toLowerCase(), normaliseKey(ingredients)].join("\n")));
}
async function pushRecent(entry) {
  const { recent = [] } = await chrome.storage.local.get("recent");
  const next = [entry, ...recent.filter((r) => r.key !== entry.key)].slice(0, 12);
  await chrome.storage.local.set({ recent: next });
}

// ---------------- views ----------------
function showView(name) {
  $("homeView").hidden = name !== "home";
  $("settingsView").hidden = name !== "settings";
  if (name === "settings") fillSettingsForm();
}
function setStatus(text, kind = "") {
  const el = $("status");
  el.hidden = !text;
  el.textContent = text || "";
  el.className = "status" + (kind ? " " + kind : "");
}
function scoreClass(n) { return n >= 75 ? "good" : n >= 50 ? "mid" : "low"; }
function relTime(ts) {
  const d = Date.now() - ts, m = Math.round(d / 60000), h = Math.round(m / 60), day = Math.round(h / 24);
  if (m < 2) return "just now"; if (m < 60) return `${m} min ago`; if (h < 24) return `${h} h ago`; if (day < 14) return `${day} d ago`;
  return new Date(ts).toLocaleDateString("en-GB");
}

async function renderRecent() {
  const { recent = [] } = await chrome.storage.local.get("recent");
  const hasResult = !$("result").hidden;
  $("recent").hidden = hasResult || recent.length === 0;
  $("welcome").hidden = hasResult || recent.length > 0;
  $("recentList").innerHTML = recent.map((r, i) => `
    <li><button type="button" data-i="${i}">
      <span><span class="r-name">${esc(r.name)}</span><span class="r-sub">${esc(SHORT[r.profile] || r.profile)} skin · ${relTime(r.at)}</span></span>
      <span class="r-score ${scoreClass(r.score)}">${r.score}</span>
    </button></li>`).join("");
  $("recentList").querySelectorAll("button").forEach((b) => b.addEventListener("click", async () => {
    const r = recent[Number(b.dataset.i)];
    const stored = (await chrome.storage.local.get(r.key))[r.key];
    if (!stored) { setStatus("That result is no longer cached. Analyse it again from the product page.", "error"); return; }
    renderResult(stored, { fromCache: true });
  }));
}

const DIMS = [
  ["hydration", "Hydration", false],
  ["barrier_support", "Barrier support", false],
  ["active_strength", "Active strength", false],
  ["acne_compatibility", "Acne compatibility", false],
  ["irritation_risk", "Irritation risk", true],
  ["fragrance_allergen_load", "Fragrance / allergens", true]
];

function renderResult(stored, { fromCache }) {
  const { product, profile, model, at, result: r, ingredients } = stored;
  state.current = stored;
  $("productName").textContent = product.name || "Unnamed product";
  const metaBits = [];
  if (product.brand) metaBits.push(product.brand);
  if (r.product_type) metaBits.push(r.product_type);
  if (product.source) metaBits.push(`read from ${product.source}`);
  $("productMeta").textContent = metaBits.join(" · ");
  $("verdict").textContent = r.verdict;
  const num = $("fitScore"); num.textContent = r.fit_score; num.className = "score-num " + scoreClass(r.fit_score);
  $("fitLabel").textContent = `fit for ${SHORT[profile] || "your"} skin`;
  const cb = $("confBadge"); cb.textContent = `${r.confidence} confidence`; cb.className = "conf-badge " + r.confidence;
  $("confWhy").textContent = r.confidence_reason;
  $("highlights").innerHTML = r.highlights.map((h) => `<li>${esc(h)}</li>`).join("");
  $("dims").innerHTML = DIMS.map(([k, label, concern]) => {
    const v = r.dimensions[k];
    const cls = "dim" + (concern ? " concern" : "") + (concern && v >= 60 ? " hot" : "");
    return `<div class="${cls}"><span class="name">${label}</span><span class="bar"><span class="fill" style="width:${v}%"></span></span><span class="val">${v}</span></div>`;
  }).join("");

  // Merge AI verdicts with the parsed list so nothing the page had goes missing.
  const byKey = new Map(r.ingredients.map((i) => [i.name.toLowerCase().replace(/[^a-z0-9]/g, ""), i]));
  const rows = ingredients.map((p) => {
    const ai = byKey.get(p.name.toLowerCase().replace(/[^a-z0-9]/g, "")) || { verdict: "unknown", function: "", note: "" };
    return { ...ai, name: p.name, optional: p.optional };
  });
  $("ingCount").textContent = `(${rows.length})`;
  $("ingList").innerHTML = rows.map((i, n) => `
    <li class="ing">
      <button type="button" aria-expanded="false" data-n="${n}">
        <i class="dot ${i.verdict}" aria-label="${i.verdict}"></i>
        <span>${esc(i.name)}${i.optional ? ' <span class="opt">(may contain)</span>' : ""}</span>
        <span class="fn">${esc(i.function)}</span>
      </button>
      ${i.note ? `<p class="note" hidden>${esc(i.note)}</p>` : ""}
    </li>`).join("");
  $("ingList").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => {
    const note = b.nextElementSibling; if (!note) return;
    note.hidden = !note.hidden; b.setAttribute("aria-expanded", String(!note.hidden));
  }));

  $("cautionsWrap").hidden = r.cautions.length === 0;
  $("cautions").innerHTML = r.cautions.map((c) => `<li>${esc(c)}</li>`).join("");
  $("tip").hidden = !r.routine_tip; $("tip").textContent = r.routine_tip;
  $("proCheck").hidden = !r.needs_professional_check;
  $("resultMeta").textContent = `${model} · ${fromCache ? "cached " : ""}${relTime(at)}`;

  $("result").hidden = false;
  $("recent").hidden = true; $("welcome").hidden = true;
  setStatus("");
  $("result").scrollIntoView({ behavior: "smooth", block: "start" });
}

// ---------------- analysis pipeline ----------------
async function runAnalysis(product, rawIngredients, { force = false } = {}) {
  const { apiKey, model } = state.settings;
  if (!apiKey) { setStatus("Add your Gemini API key in Settings first.", "error"); showView("settings"); return; }
  const ingredients = parseIngredients(rawIngredients);
  if (ingredients.length < 3) { setStatus("That doesn't look like an ingredient list. Try pasting it instead.", "error"); return; }
  const profile = document.querySelector('input[name="profile"]:checked')?.value || "balanced";
  const notes = $("notes").value.trim();
  await saveSettings({ profile, notes });

  const key = await cacheKey(ingredients, profile, notes, model);
  if (!force) {
    const hit = (await chrome.storage.local.get(key))[key];
    if (hit) { renderResult(hit, { fromCache: true }); return; }
  }

  setStatus(`Asking Gemini about ${ingredients.length} ingredients…`, "busy");
  $("analysePage").disabled = true; $("analysePaste").disabled = true;
  try {
    const prompt = buildPrompt({ productName: product.name, brand: product.brand, ingredients, profile, notes });
    const result = await analyse({ apiKey, model, prompt, onRetry: (n) => setStatus(`Gemini is busy, retrying (${n} of 2)…`, "busy") });
    const stored = { key, product, profile, notes, model, at: Date.now(), ingredients, result };
    await chrome.storage.local.set({ [key]: stored });
    await pushRecent({ key, name: product.name || "Unnamed product", score: result.fit_score, profile, at: stored.at });
    renderResult(stored, { fromCache: false });
  } catch (e) {
    setStatus(e.message || "Something went wrong.", "error");
    if (e.kind === "key" || e.kind === "model") setTimeout(() => showView("settings"), 900);
  } finally {
    $("analysePage").disabled = false; $("analysePaste").disabled = false;
  }
}

async function analyseCurrentPage() {
  setStatus("Reading the page…", "busy");
  let tab;
  try {
    [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab?.id) throw new Error("Couldn't find the current tab. Click on the product page, then try again.");
    if (tab.url && !/^https?:/.test(tab.url)) throw new Error("This tab is a browser page, not a website. Switch to the product page and try again.");
    let result;
    try {
      [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
    } catch (e) {
      throw new Error("Sift isn't allowed to read this page (" + (tab.url ? new URL(tab.url).hostname : "it") + "). Paste the ingredients instead.");
    }
    if (!result?.ingredientsText) {
      setStatus("No ingredient list found on this page. Scroll to the ingredients, highlight them, right-click and choose Sift, or paste them below.", "error");
      $("pasteBox").hidden = false; $("togglePaste").setAttribute("aria-expanded", "true");
      if (result?.name) $("manualName").value = result.name;
      return;
    }
    await runAnalysis({ name: result.name, brand: result.brand, source: result.ingredientsSource, url: result.url }, result.ingredientsText);
  } catch (e) {
    setStatus(e.message, "error");
    $("pasteBox").hidden = false; $("togglePaste").setAttribute("aria-expanded", "true");
  }
}

async function analysePasted() {
  const name = $("manualName").value.trim();
  const text = $("manualIngredients").value.trim();
  if (!text) { setStatus("Paste the ingredient list first.", "error"); return; }
  await runAnalysis({ name, brand: "", source: "pasted text", url: "" }, text);
}

async function takePendingSelection() {
  const { pendingSelection } = await chrome.storage.session.get("pendingSelection");
  if (!pendingSelection) return;
  await chrome.storage.session.remove("pendingSelection");
  const name = (pendingSelection.pageTitle || "").split(/\s[|–—-]\s/)[0].trim();
  $("manualName").value = name; $("manualIngredients").value = pendingSelection.text;
  await runAnalysis({ name, brand: "", source: "highlighted text", url: pendingSelection.url }, pendingSelection.text);
}

// ---------------- settings ----------------
function fillSettingsForm() {
  $("apiKey").value = state.settings.apiKey;
  ensureModelOption(state.settings.model);
  $("model").value = state.settings.model;
  chrome.storage.local.get(null).then((all) => {
    const n = Object.keys(all).filter((k) => k.startsWith("cache:")).length;
    $("cacheCount").textContent = n ? `${n} stored.` : "Nothing stored yet.";
  });
}
function ensureModelOption(id) {
  if (!id) return;
  const sel = $("model");
  if (![...sel.options].some((o) => o.value === id)) {
    const o = document.createElement("option"); o.value = id; o.textContent = id; sel.appendChild(o);
  }
}
function setSettingsStatus(text, kind = "") {
  const el = $("settingsStatus"); el.hidden = !text; el.textContent = text; el.className = "status" + (kind ? " " + kind : "");
}
async function refreshModels({ silent = false } = {}) {
  const key = $("apiKey").value.trim();
  if (!key) { if (!silent) setSettingsStatus("Enter an API key first.", "error"); return; }
  if (!silent) setSettingsStatus("Loading models…", "busy");
  try {
    const models = await listModels(key);
    const sel = $("model"); const current = sel.value;
    sel.innerHTML = "";
    models.forEach((m) => { const o = document.createElement("option"); o.value = m.id; o.textContent = `${m.id}`; sel.appendChild(o); });
    const keep = models.some((m) => m.id === current) ? current : pickDefaultModel(models);
    ensureModelOption(keep); sel.value = keep; modelsLoadedFor = key;
    $("modelHelp").textContent = `${models.length} models available to this key. Sift suggests ${keep}.`;
    if (!silent) setSettingsStatus("");
  } catch (e) { setSettingsStatus(e.message, "error"); }
}
let modelsLoadedFor = "";
async function saveFromForm() {
  const apiKey = $("apiKey").value.trim();
  if (apiKey && modelsLoadedFor !== apiKey) { await refreshModels({ silent: true }); }
  const model = $("model").value.trim() || DEFAULT_MODEL;
  await saveSettings({ apiKey, model });
  setSettingsStatus(`Saved. Using ${model}.`);
  setTimeout(() => setSettingsStatus(""), 2500);
}
async function testConnection() {
  await saveFromForm();
  const { apiKey, model } = state.settings;
  if (!apiKey) { setSettingsStatus("Enter an API key first.", "error"); return; }
  setSettingsStatus("Testing…", "busy");
  try {
    const ingredients = parseIngredients("Aqua, Glycerin, Niacinamide, Phenoxyethanol");
    const r = await analyse({ apiKey, model, prompt: buildPrompt({ productName: "Connection test", brand: "", ingredients, profile: "balanced", notes: "" }) });
    setSettingsStatus(`Connected. ${model} replied with a score of ${r.fit_score}.`);
  } catch (e) { setSettingsStatus(e.message, "error"); }
}

// ---------------- wiring ----------------
async function init() {
  await loadSettings();
  const pr = document.querySelector(`input[name="profile"][value="${state.settings.profile}"]`); if (pr) pr.checked = true;
  $("notes").value = state.settings.notes || "";
  if (state.settings.notes) document.querySelector("details.notes").open = true;

  $("analysePage").addEventListener("click", analyseCurrentPage);
  $("analysePaste").addEventListener("click", analysePasted);
  $("togglePaste").addEventListener("click", () => {
    const open = $("pasteBox").hidden; $("pasteBox").hidden = !open; $("togglePaste").setAttribute("aria-expanded", String(open));
    if (open) $("manualIngredients").focus();
  });
  $("reanalyse").addEventListener("click", () => {
    const c = state.current; if (!c) return;
    runAnalysis(c.product, c.ingredients.map((i) => i.name + (i.optional ? " (may contain)" : "")).join(", "), { force: true });
  });
  $("settingsBtn").addEventListener("click", () => showView($("settingsView").hidden ? "settings" : "home"));
  $("brandLink").addEventListener("click", (e) => { e.preventDefault(); showView("home"); });
  $("showKey").addEventListener("click", () => { const i = $("apiKey"); i.type = i.type === "password" ? "text" : "password"; });
  $("refreshModels").addEventListener("click", () => refreshModels());
  $("saveSettings").addEventListener("click", saveFromForm);
  $("testSettings").addEventListener("click", testConnection);
  $("apiKey").addEventListener("change", () => refreshModels({ silent: true }));
  $("clearCache").addEventListener("click", async () => {
    const all = await chrome.storage.local.get(null);
    await chrome.storage.local.remove(Object.keys(all).filter((k) => k.startsWith("cache:")).concat("recent"));
    fillSettingsForm(); setSettingsStatus("Cached results cleared."); setTimeout(() => setSettingsStatus(""), 1500);
    $("result").hidden = true; renderRecent();
  });
  chrome.runtime.onMessage.addListener((msg) => { if (msg?.type === "sift:selection") takePendingSelection(); });

  showView(location.hash === "#settings" || !state.settings.apiKey ? "settings" : "home");
  if (!state.settings.apiKey && location.hash !== "#settings") setSettingsStatus("Welcome. Paste a Gemini API key to get started.");
  await renderRecent();
  await takePendingSelection();
}
init();

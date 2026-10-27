# Sift — skincare ingredient checker

A Chrome / Brave / Edge extension that reads the ingredient list on any skincare product page and explains, in plain English, how well the formula is likely to suit your skin. The assessment is produced by Google's Gemini API from the printed INCI list and your chosen skin profile, with every ingredient classified and explained.

![Manifest V3](https://img.shields.io/badge/Manifest-V3-4285F4?logo=googlechrome&logoColor=white)
![Gemini API](https://img.shields.io/badge/Gemini_API-structured_output-8E75B2?logo=google&logoColor=white)
![No build step](https://img.shields.io/badge/build-none_required-brightgreen)

<!-- Add a screenshot: save one to docs/sift-panel.png and remove the comment markers -->
<!-- ![Sift side panel showing a product assessment](docs/sift-panel.png) -->

## What it does

1. **Finds the ingredients for you.** Press one button on a product page and Sift locates the product name and INCI list using several strategies: the visible heading matched against the URL, labelled "Ingredients" sections (including accordions), structured product data, and a scored scan of the page text. Retailer disclaimers ("ingredients may change…") are trimmed automatically. The panel tells you which source it used.
2. **Asks Gemini, with guard-rails.** The ingredient list and your skin profile go to Gemini with a cosmetic-science system prompt and a strict JSON response schema. The prompt forbids invented studies, explains that an INCI list doesn't reveal concentrations, and treats fragrance and preservatives as considerations rather than "toxins".
3. **Shows a readable result.** A one-sentence verdict, a fit score for your profile, a confidence rating with its reason, a six-dimension formula profile (hydration, barrier support, active strength, acne compatibility, irritation risk, fragrance/allergen load), and every ingredient on the list with its function, a verdict and a tap-to-expand note.
4. **Caches and remembers.** Results are stored locally so re-opening a product costs no API quota, and a Recent list lets you compare products.

You can also highlight any ingredient list, right-click, and choose **Analyse selected ingredients with Sift**, or paste a list in manually.

## Skin profiles

Balanced · Dry · Oily · Combination · Sensitive · Acne-prone, plus a free-text box for anything else (allergies, actives you already use, pregnancy, conditions). When those extra details matter, Sift flags that a pharmacist, GP or dermatologist should confirm suitability.

## Install

1. Download or clone this repository.
2. Open `chrome://extensions` (or `brave://extensions`), turn on **Developer mode**, click **Load unpacked** and select the `sift` folder (the one containing `manifest.json`).
3. Click the Sift icon in the toolbar to open the side panel. On first launch it opens Settings.
4. Create a free API key at [aistudio.google.com/apikey](https://aistudio.google.com/apikey), paste it in, press **Load list** to see the models your key can use, then **Save** and **Test connection**.

The key is stored in `chrome.storage.local` on your machine and is only ever sent to `generativelanguage.googleapis.com`. Nothing in this repository contains a key.

## How the pieces fit

```
Product page ──▶ content.js ──▶ parser.js ──▶ gemini.js ──▶ sidepanel.js
               (extract name     (clean &      (prompt +      (render, cache,
                + INCI text)      split list)   JSON schema)    history, settings)
```

| File | Role |
|---|---|
| `manifest.json` | Manifest V3 definition: side panel, context menu, storage, scripting |
| `background.js` | Service worker: opens the panel, handles the right-click menu |
| `content.js` | Injected on demand; extracts product name and ingredient text with source attribution |
| `parser.js` | Splits INCI text into clean items, handles "may contain" colourants and disclaimers |
| `gemini.js` | API client, system prompt, response schema, model discovery, error translation |
| `sidepanel.html/css/js` | The interface: analysis flow, result rendering, caching, recent list, settings |

### Design decisions

- **Deterministic extraction, AI interpretation.** The extension does the page parsing itself and only asks the model to interpret a clean list. That keeps results reproducible and keeps the model from "reading" unrelated page content.
- **Structured output over free text.** Gemini's `responseSchema` forces a fixed JSON shape, so the UI never has to parse prose, and every field is validated and clamped before rendering.
- **Honest scoring.** The score is a suitability estimate for the chosen profile, not a safety percentage. Confidence is reported separately, with a reason, and unrecognised ingredients are shown as unknown rather than silently ignored.
- **No backend.** Everything runs in the browser against the user's own key, so there is nothing to host and nothing collected.

## Limitations

- Retailer pages are inconsistent; some will need the right-click or paste fallback.
- An ingredient list cannot reveal concentrations, so strength and irritation estimates are inherently approximate.
- Free-tier Gemini keys are rate-limited (a handful of requests per minute). Sift caches results to stay well within that.
- This is a consumer-information tool, not medical advice. Patch test new products.

## Roadmap

- Site adapters for major UK retailers (Boots, LookFantastic, Cult Beauty)
- Side-by-side comparison of two products
- Export a result as an image to share
- Optional second provider (Claude / OpenAI) behind the same interface

## Licence

MIT

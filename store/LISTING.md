# Chrome Web Store submission: copy-paste sheet

Everything you need to fill in the Developer Dashboard, in the order the tabs appear.
Upload file: `readback.zip` (make it with `npm run package`).

---

## Before you submit

- [ ] Pay the one-time $5 developer fee and turn on 2-step verification on the Google account.
- [ ] Host the privacy policy (`store/privacy-policy.html`) and paste its URL in the Privacy tab. See "Hosting the privacy policy" at the end.
- [ ] Put your contact email in `store/privacy-policy.html` (search for `YOUR-EMAIL`).
- [ ] Run `npm run package` and upload `readback.zip`.

---

## Tab 1: Package

Upload `readback.zip`. The dashboard reads the name, version (0.1.0), icon and permissions from the manifest.

---

## Tab 2: Store listing

### Name

**ReadBack: AI Search for Everything You've Read** (46/75 characters)

It comes from the manifest (`name` in `public/manifest.json`). The short name shown under the toolbar icon is **ReadBack**.

### Summary (from the manifest, max 132 characters)

```
Search everything you've read by meaning, not keywords. 100% on-device AI: no servers, no API keys, no tracking.
```

### Description

```
Ever read a great article, then couldn't find it again because you only remembered what it was ABOUT, not what it was called?

ReadBack quietly remembers the pages you actually read and lets you search them by meaning. Type "that post about why databases don't lock rows when reading" and it finds the PostgreSQL article, even if those words never appear in it.

Everything runs on your own computer. No account, no servers, no API keys, no tracking. It works offline.

━━━━━━━━━━━━━━━━━━━━
WHAT IT DOES
━━━━━━━━━━━━━━━━━━━━

🔍 SEARCH BY MEANING
Describe what you remember in your own words. A small AI model built into the extension understands meaning, not just keywords, and finds the right page in milliseconds. Click a result to jump straight back to it.

💬 ASK YOUR HISTORY
Ask a question like "how long does a sourdough starter take to double?" and get the answer pulled from pages you've read, with links to the sources.
• On computers that support Chrome's built-in AI (Gemini Nano), you get a written answer with citations.
• On every other computer, you get the most relevant sentences from your pages. It works on any hardware.

📚 YOUR LIBRARY
See every page that has been remembered, newest first, and remove any of them with one click.

━━━━━━━━━━━━━━━━━━━━
PRIVATE BY DESIGN
━━━━━━━━━━━━━━━━━━━━

• Nothing ever leaves your computer. Pages and search data are stored only in your browser.
• The AI model is packed inside the extension, so it makes no network requests at all.
• Only pages you actually read are saved: a tab must be open and visible for a few seconds.
• Never saved: incognito tabs, pages with password or credit-card fields, and any site on your block list (Gmail, Outlook and others are blocked by default).
• Pause it any time, delete any page or everything, or export your data as JSON.
• Uninstalling the extension deletes all of its data.

━━━━━━━━━━━━━━━━━━━━
HOW TO USE
━━━━━━━━━━━━━━━━━━━━

1. Browse normally. A small "+" on the icon means a page was saved.
2. Click the toolbar icon or press Alt+Shift+B to open the side panel.
3. Search, ask, or browse your library.

Works in Chrome 138 or newer.
```

### Category

**Productivity** (alternative: *Search tools*)

### Language

English

### Graphic assets

| Asset | File | Size |
|---|---|---|
| Store icon | `public/icons/icon128.png` | 128×128 |
| Screenshot 1: Search | `store/screenshots/1-search.png` | 1280×800 |
| Screenshot 2: Ask | `store/screenshots/2-ask.png` | 1280×800 |
| Screenshot 3: Library | `store/screenshots/3-library.png` | 1280×800 |
| Screenshot 4: Privacy settings | `store/screenshots/4-settings.png` | 1280×800 |
| Small promo tile | `store/promo-small-440x280.png` | 440×280 |

### Additional fields

- **Homepage URL:** your GitHub repository (optional, but useful for a CV link).
- **Support URL:** the repository's Issues page (optional).

---

## Tab 3: Privacy practices

### Single purpose description

```
ReadBack lets users search, by meaning, the web pages they have read, and ask questions answered from those pages. All processing and storage happen locally in the browser.
```

### Permission justifications

**Host permission: content script on all http:// and https:// pages**
```
To make a page searchable later, the extension must read the main text of articles the user reads. It runs on all sites because users read articles on any website. It only reads a page after the tab has been visible for several seconds, never reads incognito tabs or pages with password or payment fields, and skips sites on the user's block list. The text is processed and stored only on the user's device and is never transmitted.
```

**storage**
```
Saves the user's settings (pause switch, reading time, blocked sites) locally.
```

**unlimitedStorage**
```
The searchable index of pages the user has read (text passages and their AI embeddings) is stored locally in IndexedDB and can grow beyond the default quota for heavy readers. Nothing is stored remotely.
```

**offscreen**
```
Runs the bundled on-device AI embedding model (ONNX/WebAssembly) in an offscreen document, because Manifest V3 service workers cannot run it reliably. The offscreen document has no UI and makes no network requests.
```

**sidePanel**
```
The extension's interface (search, ask, library, settings) is shown in Chrome's side panel next to the page the user is reading.
```

**tabs**
```
When the user clicks a search result, the extension switches to the tab where that page is already open instead of opening a duplicate, and otherwise opens it in a new tab.
```

**favicon**
```
Shows each website's icon next to search results and library entries, using Chrome's local favicon cache.
```

### Remote code

**No, I am not using remote code.**
```
All JavaScript and WebAssembly (including the ONNX Runtime and the AI model weights) are bundled in the package. The extension makes no network requests.
```

### Data usage

Under "What user data do you plan to collect from users now or in the future?", tick **Website content** and **Web history**.

The dashboard's form treats data the extension *handles* as collected, even though here it never leaves the device. Ticking these honestly matches what the extension does and avoids a rejection for undisclosed data handling. Leave all other categories unticked.

Then tick all three certifications:
- [x] I do not sell or transfer user data to third parties, outside of the approved use cases
- [x] I do not use or transfer user data for purposes that are unrelated to my item's single purpose
- [x] I do not use or transfer user data to determine creditworthiness or for lending purposes

### Privacy policy URL

The URL where you host `store/privacy-policy.html` (see below).

---

## Tab 4: Distribution

- **Visibility:** *Public* to appear in search, or *Unlisted* so only people with the link can install it (good for sharing on a CV before promoting it).
- **Regions:** all regions.
- **Pricing:** free.

---

## Note for reviewers (if the dashboard asks for test instructions)

```
No account or setup is needed. Browse 2–3 article pages (for example Wikipedia articles) for about 10 seconds each, then click the toolbar icon to open the side panel and search for one of them by describing its topic in your own words. The extension makes no network requests; all AI runs locally (bundled MiniLM embedding model via ONNX Runtime WebAssembly).
```

---

## Hosting the privacy policy (free, about 5 minutes)

**Option A: GitHub Pages**
1. Push this project to a public GitHub repository.
2. Repository → Settings → Pages → Source: *Deploy from a branch*, branch `main`, folder `/ (root)`.
3. Your URL will be `https://<username>.github.io/<repo>/store/privacy-policy.html`.

**Option B: GitHub Gist**
Paste the contents of `PRIVACY.md` into a public gist and use its URL.

---

## Releasing updates later

1. Raise `version` in `public/manifest.json` (for example `0.1.0` → `0.1.1`).
2. `npm run package`
3. Dashboard → your item → **Package** → *Upload new package* → **Submit for review**.

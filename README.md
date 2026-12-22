# Comic Reader (PWA)

A personal comic reader (CBZ + PDF) that runs in Safari on iPad and installs to the Home Screen.
Hosted free on GitHub Pages. Everything stays on your device — your comics are never uploaded anywhere.

**Status:** v1 complete — installable shell, import + covers, home screen, reader, polish.

## One-time setup

### 1. Install Git (you have Node already)
Download "Git for Windows" from https://git-scm.com/download/win and install with the default options.
Then **close and reopen** your terminal and check: `git --version`.

### 2. Create a GitHub account and repository
1. Sign up at https://github.com (free).
2. Click **+ → New repository**. Name it e.g. `comic-reader`. Choose **Public** (free GitHub Pages on a free
   account requires public). Do **not** tick "Add a README". Click **Create repository**.
   Your comics are never in the repo — they live only on your iPad.

### 3. Push the code
In a terminal **inside this project folder** (replace `YOURNAME` and the repo name):

```powershell
git init -b main
git add .
git commit -m "First version"
git remote add origin https://github.com/YOURNAME/comic-reader.git
git push -u origin main
```
The first push opens a browser window to sign in to GitHub.
(If `git add .` prints warnings about `AppData` or `.claude`, you're in the wrong folder — stop and `cd` into the project.)

### 4. Turn on GitHub Pages
Repo page → **Settings → Pages → Build and deployment → Source: GitHub Actions**.
Then open the repo's **Actions** tab: a "Deploy to GitHub Pages" run starts (about 1 minute). If it ran *before* you
enabled Pages and failed, click it → **Re-run all jobs**.

### 5. Find your URL
`https://YOURNAME.github.io/comic-reader/` (also shown in the finished deploy job and on Settings → Pages).

### 6. Install on iPad
1. Open the URL in **Safari** (must be Safari).
2. Tap the **Share** button → **Add to Home Screen** → **Add**.
3. Open it once from the new icon **while online**, wait ~10 seconds, then it works offline.

## Using the app
- **Add comics:** pick CBZ or PDF files from the Files picker (many at once is fine). Each shows a spinner tile while its cover is made.
- **Home screen:** Continue Reading, Up Next, Finished. Tap to read. Press-and-hold a cover (or tap **⋯**) for
  Mark as finished / unread / Remove.
- **Reader gestures:** swipe or tap the left/right edges to turn pages; tap the middle for controls; pinch to zoom,
  drag to pan, double-tap to zoom in and out.
- **Controls bar:** page slider, **Two pages** (landscape spreads; the cover is always alone), **Right to left**
  (manga; remembered per comic) and **Finished / Remove** (deletes the comic and its cover from the app, with confirmation).
- **Progress** is saved as you read. Reaching the last page marks the comic finished. Reopening a finished comic starts at page 1.
- **Settings (⚙︎):** library size and storage used, whether storage is protected from automatic clean-up (with a
  button to retry), **Check for updates** / **Reload app**, and the **error log** (use **Copy** and send it to me
  if something goes wrong).
- **Offline:** once opened online, the whole app — including the PDF engine — works in airplane mode.

## Pushing updates later
```powershell
git add .
git commit -m "Describe the change"
git push
```
GitHub rebuilds and deploys automatically (check the Actions tab for a green tick).

### How the iPad picks up updates
The app checks for a new version each time you open it or return to it. When one is found it downloads in the
background and an **"A new version is available — Update"** banner appears. Tap **Update** and it reloads on the
new version. Settings shows the build time so you can confirm which version you have.
If you ever seem stuck on an old version: open **Settings → Check for updates**, or fully close the app (swipe it
away in the app switcher) and reopen it twice. Last resort: delete the Home Screen icon and re-add it —
**this erases your stored comics**.

Tip: if you're mid-comic when a new version arrives, the banner appears when you go back to the library.

## Memory notes (why it stays fast on iPad)
- A CBZ is never fully loaded: only its file list is read, then single pages are pulled out on demand.
- Pages are drawn at your screen's resolution, not the original size, and only the previous, current and next two
  pages are kept in memory; everything else is released immediately.
- Imports run one file at a time.

## Local development (optional)
```powershell
npm install
npm run dev        # http://localhost:5173
npm run build      # type-check + production build into dist/
```
## Changing the icon
The artwork lives in `design/icon.svg` (keep the drawing inside the middle ~75% so iOS's rounded corners don't clip it).
The PNGs the app actually uses are in `public/icons/` (`apple-touch-icon.png` 180px, `icon-192.png`,
`icon-512.png`, `icon-maskable-512.png`). To change the icon, edit the SVG and ask me to re-render the PNGs, or
export 180/192/512 px PNGs from any image editor over those files. After pushing, **remove and re-add the Home Screen
icon** — iOS only reads the icon when an app is added.

## How the base path works
`vite.config.ts` reads the repo name from GitHub Actions (`GITHUB_REPOSITORY`) and sets Vite's `base` to
`/<repo>/`; the manifest `start_url`/`scope` and service worker use the same value. Renaming the repo needs no
code changes.

## Dependencies
- Runtime: `idb` (IndexedDB), `fflate` (unzipping CBZ), `pdfjs-dist` (PDFs)
- Dev: `vite`, `typescript` (pinned to v5 — v7's native compiler crashed on Windows), `vite-plugin-pwa`, `@types/node`

## Known limitations (v1)
- CBR and EPUB are not supported.
- PDF pages are rendered at screen resolution, so very deep zoom on a PDF is slightly soft.
- Very large PDFs (hundreds of MB) are loaded whole into memory while open.
- Double-page artwork inside a comic is not detected, so it can shift the two-page pairing by one.

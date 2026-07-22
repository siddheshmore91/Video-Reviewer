# Video QA Reviewer — Web

A browser-based companion to the [Video QA Reviewer Pro](../VideoQAReviewer)
Windows desktop app. Same idea — play two videos side by side, log
timestamped QA comments, export a report — rebuilt as a static site so you
can run it straight from GitHub Pages, no install, no build step.

**This is a different, simpler build from the desktop app**, not a port —
see [How this differs from the desktop app](#how-this-differs-from-the-desktop-app)
below before relying on it for anything the desktop version specifically covers.

## Run it

**Locally:** just open `index.html` in a browser. Everything is plain
HTML/CSS/JS — no build tools, no `npm install`, no server required (though a
local server avoids occasional `file://` autoplay quirks in some browsers;
`python3 -m http.server` works fine if you want one).

**On GitHub Pages:**
1. Push this folder to a GitHub repo (as the repo root, or a subfolder).
2. Repo → **Settings → Pages** → Source: **Deploy from a branch** → pick
   `main` and `/ (root)` (or `/webapp` if you kept it as a subfolder) → **Save**.
3. GitHub gives you a URL like `https://<username>.github.io/<repo>/` within
   a minute or two. That's it — no CI, no Actions workflow needed for a
   static site like this.

## What it does

- **Open Source / Open Target** — pick a local video file (or drag one onto
  either panel). Nothing ever uploads anywhere; the browser plays the file
  straight off your disk via a local object URL.
- **Load from a link** — paste a video URL into the "Source link"/"Target
  link" field and click Load (or press Enter). Recognizes and
  auto-converts common share-link shapes into their direct-playback form:
  OneDrive personal, OneDrive for Business/SharePoint, Google Drive, and
  Dropbox; anything else is used as given (any already-direct URL just
  works). See [Loading video from OneDrive/Drive/Dropbox links](#loading-video-from-onedrivedrivedropbox-links)
  below for what "direct" needs to mean and what this can't guarantee.
- **Synced playback** — play/pause/stop/restart, frame-step (±1 frame, using
  an assumed frame rate set in Settings), 7 speed presets. Source is the
  sync reference clock; a background check re-aligns Target if it drifts
  more than ~150ms, with a live `Sync: Δ Nms` readout.
- **Comments** — press `M` or click "+ Add comment" to log a category,
  severity, and note at the current timestamp/frame. Search, filter by
  category/severity, double-click a card (or click its timeline pin) to jump
  back to that moment, delete with the ✕.
- **Timeline** — a scrubber with comment pins colored by severity.
- **Capture frame** — saves the current Source/Target frame as PNG(s), plus
  a combined side-by-side PNG when both are loaded.
- **Export CSV / Export JSON** — the full comment log, with the same fields
  as the desktop app's export (timestamp, frame, category, severity,
  comment, reviewer).
- **Persistence** — comments, project name, reviewer name, and the assumed
  frame rate are saved to the browser's `localStorage` automatically, so
  they survive a page reload.

## Loading video from OneDrive/Drive/Dropbox links

A cloud-drive "share" link almost never points straight at the video file —
it points at an HTML preview page, and a browser's `<video>` tag needs the
actual media bytes. The "Load from a link" field auto-converts the common
share-link shapes it recognizes:

| Service | What you paste | What it's converted to |
|---|---|---|
| OneDrive (personal) | A share link with `resid=`/`id=` (+ `authkey=`) | `onedrive.live.com/download?resid=...` |
| OneDrive (`1drv.ms` short links) | Used as-is | The browser follows the redirect itself |
| OneDrive for Business / SharePoint | A `.../:v:/...` link | Same link + `download=1` |
| Google Drive | `drive.google.com/file/d/FILE_ID/view` | `drive.google.com/uc?export=download&id=FILE_ID` |
| Dropbox | A link ending `?dl=0` | Same link with `dl=1` |
| Anything else | — | Used exactly as given (works for any link that's already direct) |

**For this to work at all**, the file needs to be shared as "Anyone with the
link" (not restricted to specific people) — a link that requires signing in
to view won't load in a plain `<video>` tag, since there's no browser
session for it to use. For OneDrive specifically: open the file, choose
**Share → Anyone with the link**, copy that link, and paste it in.

**On "real time without lag":** standard HTML5 video already streams and
seeks progressively via HTTP range requests — the same mechanism a native
OneDrive preview player uses — so this isn't a workaround, it's how browser
video normally works. That said, **how smooth it actually is depends on
your internet connection and how fast the host (OneDrive, Drive, Dropbox)
serves the file** — that's outside anything a static web page can control,
so this can't promise zero lag on every connection, only that it isn't
doing anything less efficient than a normal video link would.

**One real tradeoff:** "Capture frame" needs to read pixel data back out of
the video, which a browser blocks for cross-origin content unless that
specific host sends CORS headers (most cloud-drive direct links don't).
Playback is unaffected either way — capture just isn't available for a
URL-loaded video, and the app tells you that plainly rather than failing
silently. Local files opened via "Open Source/Target" always support
capture, since there's no cross-origin restriction on your own disk.

Google Drive specifically shows an interstitial "can't scan this file for
viruses" warning page instead of the video for larger files, which will
fail to load here — download the file and use "Open Source/Target" instead
in that case.

## How this differs from the desktop app

A browser sandbox can't do everything the WPF/LibVLC desktop app does. Known
gaps, so nothing here is a surprise:

- **Video files aren't remembered across a reload.** Browsers have no
  persistent handle to a local file chosen via a file picker or drag-drop —
  only comments/settings are saved. You'll need to re-open the same source
  and target files after refreshing the page (their timestamps in your
  comments will still line up correctly once you do).
- **No SQLite / `.projectqa` file** — this is `localStorage` only, scoped to
  one browser on one device. There's no "Save Project" file to move between
  machines; use Export instead to hand off the comment log itself.
- **Frame stepping is approximate.** The desktop app reads each video's real
  frame rate from its container; a browser's `<video>` element doesn't
  expose that, so this app uses an assumed frame rate (default 30fps,
  editable in Settings) to compute frame numbers and single-frame steps.
- **No zoom/pan, no Overlay/Split Slider/Heatmap difference views, no
  Screenshot default-folder setting, no Light theme, no installer.** All
  real desktop-app features, out of scope for a same-day static site.
- Format support depends on the browser's own `<video>` codec support
  (MP4/H.264 and WebM play everywhere; MOV/MKV/MXF are hit-or-miss depending
  on the browser and codec used inside the container) — the desktop app
  supports all of these natively via LibVLC.

## File structure

```
webapp/
├── index.html      Page structure
├── styles.css      Dark theme (same palette as the desktop app)
├── app.js          All app logic - no framework, no dependencies
└── assets/
    └── favicon.svg  App icon (vector, same design as the desktop app's)
```

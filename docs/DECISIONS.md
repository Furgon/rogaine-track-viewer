# Decisions

## 2026-12-05 — Own small tool instead of building on RogainingRoutes
RogainingRoutes is built around result protocols and does not read GPS tracks (its GPX input is control coordinates only).
Only its georeference model was useful; it is used as a test reference, not copied (GPL-3.0).

## 2026-12-05 — Vite + TypeScript + Leaflet, no React
The shared web-ts principle suggests React; the UI here is one sidebar and a map, so plain DOM keeps it small.
Leaflet CRS.Simple shows the raw image in pixel space; tracks are projected to UTM and mapped to pixels by the fit.
Revisit React if the UI grows (time slider, several panels).

## 2026-12-05 — Least-squares fit from tie points, Helmert default
Helmert (4 parameters) matches how maps are printed/scanned and needs 2 points; affine is offered for stretched scans.
Coordinates are centred before solving. Residuals per point expose wrong clicks.

## 2026-12-05 — Browser smoke via playwright-core with local Chrome
No browser download; the check runs against the production build.

## 2026-12-05 — Map library in IndexedDB
Maps (image blob + georeference + controls) and tracks are stored in the browser; no backend.
Tracks keep raw GPX text and are re-parsed on load. Tracks are saved per map explicitly (💾), the georeference is saved with
«Сохранить изменения» — nothing is written silently. Map deletion uses an in-page two-step confirm, not `confirm()`.

## 2026-12-05 — Published maps as files in the repository, site on GitHub Pages
One public repository holds the app and all published maps (`public/data/maps/<slug>/`). Tracks are added by committing
GPX files (GitHub web upload works from a phone); the index is generated at build, so nothing has to be edited by hand.
The site never writes to GitHub: that would need a token stored in the browser. The IndexedDB library stays for drafts.

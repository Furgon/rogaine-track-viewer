# Status

Updated: 2026-12-05

## Current stage goal
v0.1: georeference a map image and overlay several GPX tracks. Time features come in v0.2.

## Works
- Helmert and affine least-squares fit, residuals, RMS — unit tests; recovers the PN26 RogainingRoutes georeference exactly.
- Georeference by controls (CSV UTM / CSV lat,lon / GPX waypoints) and by free points with typed coordinates; draggable points.
- Predicted control circles over the map for visual check.
- Multiple GPX tracks: colour, show/hide, length, duration.
- Save/load georeference JSON; ESRI world file export.
- Verified by `npm run smoke` in Chrome 2026-12-05: 9/9 checks, fit 4.156 m/px, 0.56°, RMS 1.5 m on 10 clicked controls.
- Tracks used so far are synthetic (`scripts/make-sample-gpx.mjs`); no real GPX tested yet.

- Map library in IndexedDB: save/open/rename/delete maps, save/delete tracks per map, unsaved-change marker — see smoke.
- PNG export at native size with visible tracks; smoke checks size and that only ~0.4% pixels (the track) differ from the source.
- Published maps: `public/data/maps/*` → generated index → list on the site, `?map=` deep link, «Экспорт для сайта» zip — smoke 30/30 on 2026-12-05.
- GitHub Pages workflow written; first deploy pending (Pages source must be set to GitHub Actions).
- Real Strava GPX (PN26, 17 830 points) renders correctly on the PN26 map.

## Not done / known issues
- Library has no export/backup yet: clearing browser data or switching address loses it.
- `.jgw` export not yet opened in QGIS.
- Smoke test needs `samples/` locally: `map.jpg` and `coords_PN26_utm29n.csv` from
  https://github.com/Furgon/Rogaine-de-Proen-a-Nova-2026 (`pedestre/map.jpg`, `_tools/coords_PN26_utm29n.csv`),
  then `node scripts/make-sample-gpx.mjs samples/coords_PN26_utm29n.csv samples`.

## Next step
- Library export/import (one file per map) as a backup.
- v0.2: time — slider / replay, colour by pace, time at controls.
- Optional: auto-detect magenta control circles; import `.jgw`; GitHub Pages deploy.

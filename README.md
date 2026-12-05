# Rogaine Track Viewer

Browser tool: georeference a rogaine/orienteering map image and overlay GPX tracks on it to review route choices.
Runs fully in the browser; files never leave the computer.

Site: https://furgon.github.io/rogaine-track-viewer/ — a map opens directly with `?map=<folder>`.

## Published maps (the site's data)
Each map is a folder in `public/data/maps/<slug>/`:
```
map.json        name, date, georeference, controls, optional track names/colours
map.jpg         the map image (name given in map.json)
tracks/*.gpx    tracks; any GPX dropped here is picked up automatically
```
On every push to `main`, GitHub Actions regenerates `data/index.json`, builds and deploys the site (1–2 min).

- **Add a track:** on GitHub open `public/data/maps/<slug>/tracks/` → Add file → Upload files → drop the GPX → Commit.
  Name and colour come from the GPX and the palette; set them in `map.json` → `tracks` if needed.
- **Add a map:** georeference it in the app, add tracks, press «Экспорт для сайта (zip)», unpack the zip into
  `public/data/maps/` and commit (or upload the folder on GitHub).
- Everything here is public: maps and GPS tracks (place and time). Publish other people's tracks only with their consent.

0. **Мои карты** — a georeferenced map can be saved to the browser library (name + «Сохранить карту»).
   Saved maps are listed at the top; click one to open it with its georeference and saved tracks.
   Tracks are saved per map with 💾 (unsaved tracks are temporary); × removes a track, × → «Удалить?» deletes a map with its tracks.
   The library lives in this browser for this address (`localhost:5173` and a deployed site have separate libraries).
1. **Map** — load the map image (JPG/PNG).
2. **Georeference** — load control coordinates (CSV `code,easting,northing` in UTM or `code,lat,lon`; or GPX waypoints),
   set the UTM zone (e.g. `29N`; filled automatically for lat/lon data), pick a control in the list and click its centre on the map.
   The next unplaced control is selected automatically. Points can be dragged.
   Without control coordinates use **+ Своя точка**: click a recognisable feature, type its `lat, lon` or `easting northing`.
   Minimum: Helmert 2 points, affine 3; use 6–10 spread over the map. Residuals per point and RMS are shown; outliers in red.
   Magenta circles show where every control lands with the current fit — they must sit on the printed circles.
3. **Tracks** — load one or more GPX files: own colour, show/hide, length and duration.
   **Скачать картинку с треками** saves a PNG at the map's native size with the visible tracks drawn on top (map pixels are not re-compressed).
4. **Save** the georeference (`*.calibration.json`) to reuse it with the same image; **Экспорт .jgw** writes an ESRI world file
   for QGIS (CRS: WGS 84 / UTM, EPSG:326zz north, 327zz south).

Files can be dropped onto the window: image → map, `.csv` → controls, `.json` → georeference, `.gpx` → track.

## Develop
```
npm install
npm run dev      # local server
npm test         # core unit tests (vitest)
npm run lint     # oxlint
npm run build    # type check + production build into dist/
npm run smoke    # browser smoke test on dist/ with local Google Chrome (needs samples/, see docs/STATUS.md)
```

## Credits
The georeference model is checked against the one used by [sembruk/RogainingRoutes](https://github.com/sembruk/RogainingRoutes)
(start pixel + metres per pixel + rotation); no code is taken from it.

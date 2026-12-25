# Brum in Relief

An interactive look at Birmingham, using open data from the
[Birmingham City Observatory](https://cityobservatory.birmingham.gov.uk).
It compares the city with the West Midlands Combined Authority (WMCA) and
England, and goes down to wards and neighbourhoods (LSOAs).

This is an independent personal project. It is not made or endorsed by
Birmingham City Council.

## See it

Download the project (green **Code** button, then **Download ZIP**), unzip it
and double-click `index.html`. Nothing needs installing.

To put it online with GitHub Pages: **Settings > Pages > Deploy from a branch**,
choose this branch and the `/ (root)` folder. On a free GitHub plan the
repository must be public first.

## What is in it

- **The city**: a 3D map you can turn, Birmingham against England, and the gaps between wards
- **Explore**: every measure, with maps, rankings, trends and related measures
- **Places**: a profile for every ward and LSOA, or search by postcode
- **Build your own**: choose measures, places and charts, then share the result as a link

## How it is put together

| Path | What it does |
|---|---|
| `index.html` | The page shell |
| `css/style.css` | All colours, type and layout |
| `js/core.js` | Shared helpers: formatting, colours, areas |
| `js/relief.js` | The 3D map |
| `js/charts.js` | Every other chart |
| `js/views.js` | The city, Explore, Places and About pages |
| `js/builder.js` | Build your own, including the starter dashboards |
| `js/main.js` | Moves between pages, and light and dark colours |
| `data/` | Figures and boundaries, made by the scripts |
| `scripts/build_data.py` | Collects the figures from the Observatory |
| `scripts/build_geo.py` | Collects and simplifies the boundaries (rarely needed) |

## Keeping it up to date

GitHub collects fresh figures every Monday (`.github/workflows/refresh-data.yml`).
To do it by hand, open **Actions > Refresh data > Run workflow**, or run
`python3 scripts/build_data.py`. To stop it, disable the workflow on the same page.

To add a measure, copy one of the entries in `scripts/build_data.py` and change
the dataset. The pages pick it up on their own.

## Licences

- Data: [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/). Boundaries contain OS and ONS data © Crown copyright and database right.
- Fonts: SIL Open Font License 1.1 (see `fonts/README.md`)
- `js/vendor/earcut.min.js`: [earcut](https://github.com/mapbox/earcut) by Mapbox, ISC licence

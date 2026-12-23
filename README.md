# SME Migration

Checks every NSE SME company against the rules for moving to the NSE or BSE main board, and helps check BSE SME companies.

- `collect/collect.py` downloads new files from NSE and BSE into `data/`
- `collect/compute.py` works out the figures (`build/facts.json`)
- `site/rules.js` holds every rule; `site/build.mjs` writes the pages into `dist/`
- `.github/workflows/update.yml` runs all of it every trading day and publishes the site

Only Python and Node are needed; there are no packages to install or update.

    python collect/collect.py
    python collect/compute.py
    node site/build.mjs
    python tests/check_site.py

Other tests: `tests/test_figures.py` (figures with known answers), `tests/test_collect.py` (NSE down or half down), `tests/parity.py` (rules against the desktop app). `tests/check_fresh.py` turns the daily run red when a source has not answered for 10 days.

When a circular changes a limit, edit `site/rules.js`.

`server/` is a small Vercel function (project smemigration-api). It fetches one company from Screener.in when its page is opened and has gaps; `site/api.json` holds its address, and an empty address switches it off. After a change, upload the folder's files again to the same Vercel project.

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

When a circular changes a limit, edit `site/rules.js`.

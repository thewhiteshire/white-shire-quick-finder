# The White Shire Quick Finder

Live: https://the-white-shire-quick-finder.pages.dev/ (Cloudflare Pages project, deployed by ZIP upload).

This repository is the master copy of the live code, starting from v59 (28 Nov 2026, "cafes").
- `_worker.js` reads Wix CMS (FinderCurated, IndependentCoffeeShops, town-directory, FreePlacesYorkshire, WhatsOnMaster) read-only.
- The Wix key is a Cloudflare environment secret (WIX_API_KEY). It is never stored in this repository.
- Changes: test on the `qf-review` preview first; nothing goes to main/Production without the owner's approval.

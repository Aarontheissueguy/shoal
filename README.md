# Shoal

A web app for [Mastodon](https://joinmastodon.org) with a feed you control. Shoal is a fork of
[Phanpy](https://github.com/cheeaun/phanpy) by [Chee Aun](https://github.com/cheeaun): nearly
everything you see is Phanpy, and it does the hard work. Shoal adds:

- **For You:** posts ranked on your device, with a reason on each and a slider for every signal.
  See [ALGORITHM.md](ALGORITHM.md).
- **Groups:** Lemmy and PieFed communities, to read, join and post in.
- **Watch:** short videos from Mastodon and Loops, one at a time.

There is no Shoal server and no tracking.

**Try it:** <https://aarontheissueguy.github.io/shoal/>

## Run it

You need [Node.js](https://nodejs.org) 22.19 or newer, with npm older than 11.5.

```sh
npm install
npm run dev      # development server
npm run build    # the finished site, in dist/
npm run preview  # look at the finished site
```

`dist/` is a static site: any web server can host it. Phanpy's
[self-hosting notes](https://github.com/cheeaun/phanpy#self-hosting) and settings apply here too.
Every push to `main` publishes the site on GitHub Pages (`.github/workflows/pages.yml`).

## Where Shoal's parts are

- `src/shoal/`: the pages and components. `foryou/`, `groups/`, `watch/` and `intro/` are one
  feature each, `components/` and `utils/` are shared.
- `engine/`: gathers and ranks posts. It has no user interface.
- Small changes in Phanpy's files, marked with a `Shoal` comment. To see them all:
  `git diff dd70dc08 -- . ':!src/shoal' ':!engine'`

## Update from Phanpy

Based on Phanpy commit `dd70dc08` (2026-12-29).

```sh
git remote add upstream https://github.com/cheeaun/phanpy.git  # once
git restore src/locales/en.po  # the build rewrites it; Shoal never commits it
git fetch upstream
git merge upstream/main
npm install && npm run build
```

If a file conflicts, keep Phanpy's version and put the part marked `Shoal` back in. Keep Shoal's
`README.md`. Then change the commit named above, here and in the `git diff` line.

## License

MIT, like Phanpy. See [LICENSE](LICENSE) and [THIRD_PARTY.md](THIRD_PARTY.md).

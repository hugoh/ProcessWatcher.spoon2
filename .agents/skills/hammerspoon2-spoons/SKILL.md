---
name: hammerspoon2-spoons
description: Write, change, review or document the Hammerspoon 2 Spoon in this repository (spoon.json and init.js), and use its test, lint, docs and release tooling. Use for any work on its code, settings, hotkeys, tests or documentation.
---

# Hammerspoon 2 Spoon: ProcessWatcher

This repository holds one Spoon for [Hammerspoon 2](https://github.com/Hammerspoon/Hammerspoon2), a macOS automation
app that runs JavaScript in JavaScriptCore.

## Read the guide first

How Spoons work (`spoon.json`, `init.js`, `hs.spoons.load()` and `use()`, the lifecycle, settings, `bindings` and
`defaultHotkeys`) is in the **Spoons guide**. Read it before writing or reviewing code, rather than working from memory
or from Hammerspoon 1's Lua Spoons, which differ in many ways:

- Spoons guide: <https://www.hammerspoon.org/2/main/js/spoons-guide.html>
- Getting started (object lifecycle, `require()`, hotkeys, timers): <https://www.hammerspoon.org/2/main/js/getting-started.html>
- API reference: <https://www.hammerspoon.org/2/main/js/>

The guide is the authority. If anything here seems to disagree with it, follow the guide, and say so.

For exact API signatures, read the declarations in `node_modules/hs2-mock/types/` (run `npm install` first). Check every
`hs.*` API you use against them: names that look plausible often don't exist.

## Conventions

1. **`init.js` sets `module.exports` once, at the top level, to an object**, tagged `@namespace ProcessWatcher` in its
   overview comment so the docs list each member. Every export has a `/** */` comment.
2. **Settings are properties of the exported object**, set to their defaults, and read from the object each time they
   are used, never copied into variables: users change them after loading (`hs.spoons.use(..., { config })` just
   assigns them). `init()` runs before `config` is applied, so it only sees defaults.
3. **Nothing starts at the top level**: timers, watchers, hotkeys and UI belong in `start()`, which `stop()` undoes.
   Both are safe to call twice. Hammerspoon 2 stops timers and watchers itself when the config reloads, so
   `shutdown(reason)` is only for what would outlast the config (a system setting changed, a helper process launched
   outside `hs.task`, state to save).
4. **Hotkeys are the user's choice**: export `bindings` (and optionally `defaultHotkeys`, which `hotkeys: "default"`
   binds), and never bind keys yourself, unless binding keys is the Spoon's purpose.
5. **Don't export `name`, `author`, `description` or `version`**: `hs.spoons.load()` sets them from `spoon.json`.
6. **Set `minimumHSVersion`** in `spoon.json` to the Hammerspoon 2 release that added the newest API you use.
7. **`version` in `spoon.json` stays `0.0.0`**: the release workflow stamps the real one into the zip.
8. **`lib/vendor/hs2-kit.js`** is the shared runtime (logging, timers that survive a throw, the menu bar item). It is
   copied by `npm install` and git-ignored. To change it, change @hugoha/hs2-tools.

## Commands

| Command                    | Does                                                                              |
| -------------------------- | --------------------------------------------------------------------------------- |
| `npm install`              | Installs the dev tools and copies the shared runtime into `lib/vendor/`           |
| `mise run test`            | Type-checks, builds the docs and runs the tests (this is what CI runs)            |
| `npx hs2-spoon lint`       | Checks `spoon.json` and that `init.js` follows the conventions above              |
| `npx hs2-spoon docs`       | Builds the API docs into `docs/`                                                  |
| `hk check` / `hk fix`      | Runs the linters and formatters                                                   |

Tests load the Spoon into [hs2-mock](https://github.com/hugoh/hs2-mock) with `loadSpoon()`. You can't run Hammerspoon 2
from a Linux session: say which behaviour you couldn't test, so the user can try it with
`hs.spoons.use("ProcessWatcher", { path: "~/Code/hugoh/ProcessWatcher.spoon2" })`.

Commits follow Conventional Commits (a `fix:` or `feat:` releases; `chore:` doesn't).

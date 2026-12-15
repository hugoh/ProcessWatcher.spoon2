# AGENTS.md

This repository is ProcessWatcher, a Spoon (plugin) for Hammerspoon 2, a macOS automation app scripted in JavaScript. It is
one Spoon per repository, made with `hs2-spoon new` from [@hugoha/hs2-tools](https://github.com/hugoh/hs2-tools).

Before changing the Spoon, read the skill in
[`.agents/skills/hammerspoon2-spoons/SKILL.md`](.agents/skills/hammerspoon2-spoons/SKILL.md). It points to the
Hammerspoon 2 Spoons guide, which explains how Spoons work, and lists this repository's conventions and commands.

The short version:

- `init.js` and `spoon.json` are the Spoon. `lib/vendor/` is a generated copy of the shared runtime: never edit or commit it.
- Settings are properties of the exported object, read when used. Hotkeys are the user's choice: export `bindings`.
- Nothing starts when `init.js` loads: timers, watchers and UI belong in `start()`.
- Check every `hs.*` call against `node_modules/hs2-mock/types/`. Hammerspoon 2's API is not Hammerspoon 1's.
- Run `mise run test` and `npx hs2-spoon lint` before finishing.

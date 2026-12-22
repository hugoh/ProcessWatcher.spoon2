# ProcessWatcher

A [Hammerspoon 2](https://github.com/Hammerspoon/Hammerspoon2) Spoon. Watches for processes with sustained high
CPU or memory use, notifies you, and shows status in the menu bar. The Hammerspoon 1 version is
[ProcessWatcher.spoon](https://github.com/hugoh/ProcessWatcher.spoon).

- Usage is summed **by process name**, so an app that stays heavy through a changing cast of helper processes is
  still caught.
- A process must stay over threshold for a while; a brief dip doesn't wipe out its progress.
- Click the notification to terminate or ignore the process, or use the menu bar item.

## Install

Add this to your Hammerspoon 2 config:

```js
hs.spoons.use("ProcessWatcher", {
  source:
    "https://github.com/hugoh/ProcessWatcher.spoon2/releases/latest/download/ProcessWatcher.spoon2.zip",
  start: true,
});
```

The first time it runs, it downloads and installs the Spoon in the background, with a notification when it is ready.
After that it loads the installed copy.

- **Update**: run `hs.spoons.update("ProcessWatcher")` in the console, then reload your config.
- **Pin a version**: use a [release](https://github.com/hugoh/ProcessWatcher.spoon2/releases)'s own zip URL as `source`, and
  its SHA-256, shown on the release page, as `sha256`.
- **Install by hand**: download `ProcessWatcher.spoon2.zip` from the
  [latest release](https://github.com/hugoh/ProcessWatcher.spoon2/releases/latest), unzip it, and double-click
  `ProcessWatcher.spoon2`. `source` is then not needed, but `hs.spoons.update()` can't update it.

Use the release zip, not `source: "hugoh/ProcessWatcher.spoon2"`: the repository is not a ready-to-run Spoon.

## Configure

The examples below leave out `source`: add their options to the `hs.spoons.use()` call above rather than calling it twice.

Settings are properties of the Spoon, set with `use()`'s `config` option. Each is shown with its default, except `allowlist` and `overrides`, which default to none:

```js
hs.spoons.use("ProcessWatcher", {
  config: {
    interval: 30, // seconds between samples
    cpuThreshold: 90, // percent of one core, averaged between samples; may exceed 100
    memThreshold: 25, // percent of physical RAM
    sustainSeconds: 600, // time over threshold before alerting
    snoozeHours: 2, // how long "Ignore" suppresses alerts
    terminateGraceSeconds: 20, // wait between SIGTERM and SIGKILL
    wakeGraceSeconds: 60, // no new progress for this long after wake; 0 disables
    topCount: 5, // processes listed per "Top" section
    notify: true,
    allowlist: ["Xcode", "ffmpeg"], // never flagged
    overrides: [{ pattern: "Teams", cpuThreshold: 200, sustainSeconds: 600 }],
  },
  start: true,
});
```

`interval` must be less than `sustainSeconds`. `start()` checks the settings and throws if one is invalid, leaving a
running ProcessWatcher as it was. To apply a change, set the property and call `start()` again; that restarts
sampling and forgets the progress toward a flag.

### Moving from the config file

Earlier versions read `~/.config/ProcessWatcher/config.json`, and had `configure()`, `reloadConfig()`, `openConfig()`
and `processwatcher reload`. All are gone: copy the file's keys into `config`, as above, and delete the file.

### Overrides

`pattern` is a **JavaScript regular expression** (Hammerspoon 1 used Lua patterns) tested against the process
name; the first match wins, and unset thresholds fall back to the global ones. `"Teams"` matches any name
containing it, `"^Teams$"` only that name. Escape metacharacters with a backslash, doubled in JSON:
`"^Teams Helper \\(GPU\\)$"` (not Lua's `%(`). An invalid pattern is reported and skipped.

Process names are sampled in the C locale, so non-ASCII characters show up escaped (`é` as `M-CM-)`). Use the
name as `status()` shows it in `allowlist` and `overrides`.

## Notifications and menu

A notification has **Ignore** and **Terminate** buttons. Clicking its body instead opens a dialog with **Cancel**,
**Ignore** and **Terminate**; the click alone does nothing to the process. Hammerspoon 2 can't withdraw these
notifications, so using an old one may only report that the process is no longer flagged. Clicks on notifications
from before a reload do nothing.

The 🌡️ menu bar item (🌡️! while something is flagged) lists flagged processes, each with **Terminate** and
**Ignore**, processes building up towards a flag, and the top CPU and memory users.

Terminating sends SIGTERM, then SIGKILL after `terminateGraceSeconds`. Before each signal the PID's start time
and name are checked, so a reused PID is left alone. Only your own processes can be terminated.

## Command line

`bin/processwatcher` in this repository is not part of the release zip; copy or link it somewhere on your
`PATH`. It needs Hammerspoon 2's `hs2` tool: add `hs.ipc.start()` to your config, and run
`hs.ipc.installBinary("/opt/homebrew/bin")` once in the console.

```sh
processwatcher status           # flagged, trending and top processes
processwatcher kill <name|pid>  # terminate
processwatcher config           # current settings
```

## Develop

`mise run test` type-checks and tests against [hs2-mock](https://github.com/hugoh/hs2-mock). To run the
working copy: `hs.spoons.load("ProcessWatcher", { path: "~/Code/hugoh/ProcessWatcher.spoon2" })`.

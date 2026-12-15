# ProcessWatcher

A [Hammerspoon 2](https://github.com/Hammerspoon/Hammerspoon2) Spoon. Watches for processes with sustained high
CPU or memory use, notifies you, and shows status in the menu bar. The Hammerspoon 1 version is
[ProcessWatcher.spoon](https://github.com/hugoh/ProcessWatcher.spoon).

- Usage is summed **by process name**, so an app that stays heavy through a changing cast of helper processes is
  still caught.
- A process must stay over threshold for a while; a brief dip doesn't wipe out its progress.
- Click the notification to terminate or ignore the process, or use the menu bar item.

## Install

Download `ProcessWatcher.spoon2.zip` from the
[latest release](https://github.com/hugoh/ProcessWatcher.spoon2/releases/latest), unzip it, and double-click
`ProcessWatcher.spoon2`.

## Configure

```js
hs.spoons.use("ProcessWatcher", { start: true });
```

Settings live in `~/.config/ProcessWatcher/config.json`, which ProcessWatcher reads but never writes. The same
keys can be passed to `configure()`, from `use()`'s `fn` option; those win over the file, and `allowlist` and `overrides`
combine both. (`config` is not used here: it only assigns properties, and these have to be merged with the file's.)

```js
hs.spoons.use("ProcessWatcher", {
  fn: (processWatcher) =>
    processWatcher.configure({
      interval: 30, // seconds between samples
      cpuThreshold: 90, // percent of one core; may exceed 100
      memThreshold: 25, // percent of physical RAM
      sustainSeconds: 600, // time over threshold before alerting
      snoozeHours: 2, // how long "Ignore" suppresses alerts
      terminateGraceSeconds: 20, // wait between SIGTERM and SIGKILL
      wakeGraceSeconds: 60, // no new progress for this long after wake; 0 disables
      topCount: 5, // processes listed per "Top" section
      notify: true,
      allowlist: ["Xcode", "ffmpeg"], // never flagged
      overrides: [{ pattern: "Teams", cpuThreshold: 200, sustainSeconds: 600 }],
    }),
  start: true,
});
```

`interval` must be less than `sustainSeconds`. An invalid config throws and leaves the current one in place.

After editing the file, run `hs.spoons.ProcessWatcher.reloadConfig()` or `processwatcher reload`.

### Overrides

`pattern` is a **JavaScript regular expression** (Hammerspoon 1 used Lua patterns) tested against the process
name; the first match wins, and unset thresholds fall back to the global ones. `"Teams"` matches any name
containing it, `"^Teams$"` only that name. Escape metacharacters with a backslash, doubled in JSON:
`"^Teams Helper \\(GPU\\)$"` (not Lua's `%(`). An invalid pattern is reported and skipped.

Process names are sampled in the C locale, so non-ASCII characters show up escaped (`é` as `M-CM-)`). Use the
name as `status()` shows it in `allowlist` and `overrides`.

## Notifications and menu

Clicking a notification opens a dialog with **Cancel**, **Ignore** and **Terminate**; the click alone does
nothing to the process. Hammerspoon 2 can't withdraw these notifications, so clicking an old one may only report
that the process is no longer flagged. Clicks on notifications from before a reload do nothing.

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
processwatcher reload           # reread config.json
```

## Develop

`mise run test` type-checks and tests against [hs2-mock](https://github.com/hugoh/hs2-mock). To run the
working copy: `hs.spoons.load("ProcessWatcher", { path: "~/Code/hugoh/ProcessWatcher.spoon2" })`.

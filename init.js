// @ts-check

const configuration = require("./lib/config.js");
const ps = require("./lib/ps.js");
const { name } = require("./spoon.json");
const { createLog, guard } = require("./lib/vendor/hs2-kit.js");

/** @type {Metric[]} */
const METRICS = ["cpu", "mem"];
const LABELS = { cpu: "CPU", mem: "Mem" };
const TOP_TITLES = { cpu: "Top CPU", mem: "Top Memory" };
const TICK_BAR_WIDTH = 5;

const { info, warn, error } = createLog(name);

/** @type {Config | null} */
let config = null;

/** @type {HSTimer | null} */
let timer = null;
/** @type {HSMenuBarItem | null} */
let menubar = null;
/** @type {HSImage | null} */
let icon = null;

/** Leaky-bucket counters by process name. */
const counters = {
  cpu: /** @type {Map<string, number>} */ (new Map()),
  mem: /** @type {Map<string, number>} */ (new Map()),
};
/** @type {Map<string, Flag>} */
const flags = new Map();
/** @type {Map<string, number>} when each snooze ends */
const snoozes = new Map();
/** @type {Map<string, Usage>} */
let lastSample = new Map();
/** @type {{cpuTimes: Map<string, number>, at: number} | null} */
let previous = null;
/** @type {Map<string, HSUIDialog>} */
const dialogs = new Map();

let graceUntil = 0;
/** @type {number | null} */
let sleepStartedAt = null;

/** @type {{task: HSTask, startedAt: number} | null} */
let sampling = null;
// Bumped to disown a ps whose result must not be used.
let generation = 0;

const now = () => hs.timer.secondsSinceEpoch();

/**
 * The settings as `start()` checked them, or as they are now when not started.
 * @returns {Config}
 */
function settings() {
  return config ?? readSettings();
}

/**
 * Checks the settings the Spoon holds. Throws if one is invalid.
 * @returns {Config}
 */
function readSettings() {
  return configuration.resolve(ProcessWatcher, warnInvalidPattern);
}

/** @param {number} sustainSeconds */
const ticksFor = (sustainSeconds) =>
  Math.max(1, Math.floor(sustainSeconds / settings().interval));

/** @param {string} processName */
function thresholdsFor(processName) {
  const { cpuThreshold, memThreshold, sustainSeconds, overrides } = settings();
  const match = overrides.find(({ matcher }) => matcher?.test(processName));
  return {
    cpu: match?.cpuThreshold ?? cpuThreshold,
    mem: match?.memThreshold ?? memThreshold,
    sustainSeconds: match?.sustainSeconds ?? sustainSeconds,
  };
}

/**
 * @param {string} pattern
 * @param {unknown} cause
 */
function warnInvalidPattern(pattern, cause) {
  warn(`Invalid override pattern "${pattern}": ${cause}`);
}

/** @param {string} processName */
function closeDialog(processName) {
  dialogs.get(processName)?.close();
  dialogs.delete(processName);
}

/**
 * @param {string} processName
 * @param {Metric} metric
 */
function unflag(processName, metric) {
  const flag = flags.get(processName);
  if (!flag) return;
  delete flag[metric];
  if (flag.cpu === undefined && flag.mem === undefined) clearFlag(processName);
}

/** @param {string} processName */
function clearFlag(processName) {
  flags.delete(processName);
  closeDialog(processName);
}

/** @param {string} processName */
function forget(processName) {
  for (const metric of METRICS) counters[metric].delete(processName);
  clearFlag(processName);
}

/** @param {string} processName */
function showDialog(processName) {
  const flag = flags.get(processName);
  if (!flag) {
    hs.ui.alert(`${processName} is no longer flagged`).show();
    return;
  }
  closeDialog(processName);
  const dialog = hs.ui
    .dialog(`${processName} is using too much`)
    .informativeText(
      `${flaggedParts(processName).join(", ")} (pid ${flag.pids.join(",")})`,
    )
    .style("warning")
    .buttons([
      "Cancel",
      `Ignore for ${settings().snoozeHours.toFixed(0)}h`,
      "Terminate",
    ])
    .onButton((index) => {
      dialogs.delete(processName);
      if (index === 1) ProcessWatcher.ignore(processName);
      if (index === 2) ProcessWatcher.kill(processName);
    });
  dialogs.set(processName, dialog);
  dialog.show();
}

/**
 * @param {string} processName
 * @param {Metric} metric
 * @param {number} value
 * @param {number} sustainSeconds
 */
function sendNotification(processName, metric, value, sustainSeconds) {
  const label = metric === "cpu" ? "CPU" : "Memory";
  const notification = hs.notify.create({
    title: `${name}: high ${label} usage`,
    body: `${processName} has used ${value.toFixed(0)}% ${label} for ${sustainSeconds.toFixed(0)}s+.`,
    actions: [
      {
        identifier: "IGNORE",
        title: `Ignore for ${settings().snoozeHours.toFixed(0)}h`,
      },
      { identifier: "TERMINATE", title: "Terminate", destructive: true },
    ],
    callback: (response) => {
      if (timer) answerNotification(processName, response.actionIdentifier);
    },
  });
  if (!notification) {
    warn(`Cannot create the notification about ${processName}`);
    return;
  }
  notification.send();
}

/**
 * @param {string} processName
 * @param {string} actionIdentifier
 */
function answerNotification(processName, actionIdentifier) {
  if (!flags.has(processName)) {
    hs.ui.alert(`${processName} is no longer flagged`).show();
    return;
  }
  if (actionIdentifier === "IGNORE") ProcessWatcher.ignore(processName);
  else if (actionIdentifier === "TERMINATE") ProcessWatcher.kill(processName);
  else if (actionIdentifier === "DEFAULT") showDialog(processName);
}

/**
 * Leaky bucket: a sample over threshold adds a tick, one under removes one, so
 * the brief dips of a runaway process don't wipe its progress.
 * @param {Usage} usage
 * @param {Metric} metric
 * @param {number} threshold
 * @param {number} sustainSeconds
 */
function evaluateMetric(usage, metric, threshold, sustainSeconds) {
  const ticks = ticksFor(sustainSeconds);
  const value = usage[metric];
  let count = counters[metric].get(usage.name) ?? 0;
  if (value < threshold) count = Math.max(0, count - 1);
  else if (now() >= graceUntil) count = Math.min(ticks, count + 1);
  counters[metric].set(usage.name, count);

  if (count === 0) unflag(usage.name, metric);
  if (count < ticks) return;
  const flag = flags.get(usage.name) ?? { since: now(), pids: [] };
  flags.set(usage.name, flag);
  const wasFlagged = flag[metric] !== undefined;
  flag[metric] = value;
  flag.pids = usage.processes.map((p) => p.pid);
  if (wasFlagged) return;
  info(`Flagged ${usage.name}: ${metric}=${value.toFixed(1)}`);
  if (settings().notify)
    sendNotification(usage.name, metric, value, sustainSeconds);
}

/** @param {Map<string, Usage>} sample */
function evaluate(sample) {
  for (const metric of METRICS) {
    for (const processName of counters[metric].keys()) {
      if (sample.has(processName)) continue;
      counters[metric].delete(processName);
      unflag(processName, metric);
    }
  }
  for (const usage of sample.values()) {
    const snoozedUntil = snoozes.get(usage.name) ?? 0;
    if (settings().allowlist.includes(usage.name) || snoozedUntil > now()) {
      forget(usage.name);
      continue;
    }
    snoozes.delete(usage.name);
    const thresholds = thresholdsFor(usage.name);
    for (const metric of METRICS)
      evaluateMetric(
        usage,
        metric,
        thresholds[metric],
        thresholds.sustainSeconds,
      );
  }
}

function abandonSample() {
  generation++;
  sampling?.task.terminate();
  sampling = null;
}

function sample() {
  if (sampling) {
    if (now() - sampling.startedAt <= settings().interval * 2) return;
    warn("ps did not finish in time; abandoning it");
    abandonSample();
  }
  const mine = generation;
  const startedAt = now();
  let output = "";
  const task = hs.task.create(
    "/bin/ps",
    ps.SAMPLE_ARGS,
    (exitCode) => {
      if (mine !== generation) return;
      sampling = null;
      if (exitCode !== 0 || !output) {
        warn("ps returned no output");
        return;
      }
      const { usage, cpuTimes } = ps.parse(
        output,
        (line) => warn(`Skipping unparsable ps line: ${line}`),
        previous && {
          cpuTimes: previous.cpuTimes,
          elapsed: startedAt - previous.at,
        },
      );
      lastSample = usage;
      previous = { cpuTimes, at: startedAt };
      evaluate(lastSample);
      updateMenu();
    },
    ps.ENVIRONMENT,
    (stream, data) => {
      if (stream === "stdout") output += data;
    },
  );
  sampling = { task, startedAt };
  task.start();
}

// A repeating hs.timer stops when its callback throws.
const safeSample = guard(sample, (cause) => error(`Sample failed: ${cause}`));

/**
 * @callback OnSignalled
 * @param {string} start the process's start time
 * @param {string} comm its name
 */

/**
 * @param {"TERM" | "KILL"} signal
 * @param {number} pid
 * @param {string} start expected start time, or "" for any
 * @param {string} comm expected name, or "" for any
 * @param {OnSignalled} sent
 */
function signalProcess(signal, pid, start, comm, sent) {
  let output = "";
  hs.task
    .create(
      "/bin/sh",
      ["-c", ps.SIGNAL_SCRIPT, "sh", signal, String(pid), start, comm],
      (exitCode) => {
        if (exitCode !== 0) {
          if (signal === "TERM")
            warn(
              `Left pid ${pid} alone: it is gone, is now another process, or can't be signalled`,
            );
          return;
        }
        const [actualStart, actualComm] = output.split("\n");
        info(`Sent SIG${signal} to pid ${pid}`);
        sent(actualStart, actualComm);
      },
      ps.ENVIRONMENT,
      (stream, data) => {
        if (stream === "stdout") output += data;
      },
    )
    .start();
}

/**
 * @param {number} pid
 * @param {string} start
 * @param {string} comm
 */
function terminate(pid, start, comm) {
  signalProcess("TERM", pid, start, comm, (actualStart, actualComm) => {
    // Without both there is no telling whether the PID was reused.
    if (!actualStart || !actualComm) return;
    hs.timer.doAfter(settings().terminateGraceSeconds, () =>
      signalProcess("KILL", pid, actualStart, actualComm, () => {}),
    );
  });
}

/**
 * @param {number} count
 * @param {number} ticks
 */
function tickBar(count, ticks) {
  const filled = Math.min(
    TICK_BAR_WIDTH,
    Math.round((count / ticks) * TICK_BAR_WIDTH),
  );
  return "●".repeat(filled) + "○".repeat(TICK_BAR_WIDTH - filled);
}

/** @param {string} processName */
function flaggedParts(processName) {
  const flag = /** @type {Flag} */ (flags.get(processName));
  const ticks = ticksFor(thresholdsFor(processName).sustainSeconds);
  return METRICS.flatMap((metric) => {
    const value = flag[metric];
    if (value === undefined) return [];
    const count = counters[metric].get(processName) ?? 0;
    return `${LABELS[metric]} ${value.toFixed(0)}% ${tickBar(count, ticks)} ${count}/${ticks} ticks to clear`;
  });
}

/** Processes accumulating ticks but not yet flagged, closest to it first. */
function trackingLines() {
  const names = new Set([...counters.cpu.keys(), ...counters.mem.keys()]);
  return [...names]
    .filter((processName) => !flags.has(processName))
    .map((processName) => {
      const ticks = ticksFor(thresholdsFor(processName).sustainSeconds);
      let ratio = 0;
      const parts = METRICS.flatMap((metric) => {
        const count = counters[metric].get(processName) ?? 0;
        if (count === 0) return [];
        ratio = Math.max(ratio, count / ticks);
        const value = lastSample.get(processName)?.[metric] ?? 0;
        return `${LABELS[metric]} ${tickBar(count, ticks)} ${count}/${ticks} ticks (${value.toFixed(0)}%)`;
      });
      return { processName, ratio, parts };
    })
    .filter(({ parts }) => parts.length > 0)
    .sort(
      (a, b) => b.ratio - a.ratio || a.processName.localeCompare(b.processName),
    )
    .map(({ processName, parts }) => `  ${processName}: ${parts.join(", ")}`);
}

/** @param {Metric} metric */
const top = (metric) =>
  [...lastSample.values()]
    .sort((a, b) => b[metric] - a[metric])
    .slice(0, settings().topCount);

function updateMenu() {
  if (!menubar) return;
  const names = [...flags.keys()].sort();
  /** @type {HSMenuItem[]} */
  const menu = [];
  const separator = { title: "-" };
  if (names.length > 0) {
    menu.push({ title: "Flagged", disabled: true });
    for (const processName of names) {
      menu.push({
        title: `  ${processName} (${flaggedParts(processName).join(", ")})`,
        menu: [
          {
            title: "Terminate",
            fn: () => {
              ProcessWatcher.kill(processName);
            },
          },
          {
            title: `Ignore for ${settings().snoozeHours.toFixed(0)}h`,
            fn: () => {
              ProcessWatcher.ignore(processName);
            },
          },
        ],
      });
    }
    menu.push(separator);
  }
  const tracking = trackingLines();
  if (tracking.length > 0) {
    menu.push({ title: "Tracking", disabled: true });
    menu.push(...tracking.map((title) => ({ title })), separator);
  }
  for (const metric of METRICS) {
    menu.push({ title: TOP_TITLES[metric], disabled: true });
    menu.push(
      ...top(metric).map((usage) => ({
        title: `  ${usage.name} — ${usage[metric].toFixed(0)}%`,
      })),
    );
  }
  menubar.setMenu(menu);
  const alerting = names.length > 0;
  menubar.setIcon(alerting ? null : icon);
  // "" and not null: HS2 shows a null title as the text "null".
  menubar.title = alerting ? "🌡️!" : "";
}

// Timers don't fire during sleep, which would leave counters frozen mid-flight.
function onSleep() {
  sleepStartedAt = now();
}

// Counts the sleep as that many calm samples (all of them if its start was
// missed), then ignores the catch-up burst of background daemons for a while.
function onWake() {
  const { interval, wakeGraceSeconds } = settings();
  const unknown = sleepStartedAt === null;
  const missed =
    sleepStartedAt === null
      ? Number.POSITIVE_INFINITY
      : Math.floor((now() - sleepStartedAt) / interval);
  sleepStartedAt = null;
  for (const metric of METRICS) {
    for (const [processName, count] of counters[metric]) {
      if (count > missed) {
        counters[metric].set(processName, count - missed);
      } else {
        counters[metric].delete(processName);
        unflag(processName, metric);
      }
    }
  }
  info(
    unknown
      ? "System woke after an unknown time; sustain counters cleared"
      : `System woke; decayed sustain counters by ${missed} ticks`,
  );
  if (wakeGraceSeconds > 0) graceUntil = now() + wakeGraceSeconds;
  updateMenu();
}

/**
 * Watches for processes with sustained high CPU or memory use, notifies about
 * them and shows status in the menu bar. Usage is summed by process name.
 * @namespace ProcessWatcher
 */
const ProcessWatcher = {
  /**
   * Seconds between samples. Must be less than `sustainSeconds`.
   * @type {number}
   */
  interval: 30,

  /**
   * Percent of one core a process must average between samples, summed by name, to be flagged.
   * It may exceed 100.
   * @type {number}
   */
  cpuThreshold: 90,

  /**
   * Percent of physical RAM a process must stay over, summed by name, to be flagged.
   * @type {number}
   */
  memThreshold: 25,

  /**
   * Seconds over a threshold before alerting.
   * @type {number}
   */
  sustainSeconds: 600,

  /**
   * Hours that "Ignore" suppresses alerts for a process.
   * @type {number}
   */
  snoozeHours: 2,

  /**
   * Seconds between SIGTERM and SIGKILL when terminating a process.
   * @type {number}
   */
  terminateGraceSeconds: 20,

  /**
   * Seconds after wake with no new progress toward a flag; 0 disables.
   * @type {number}
   */
  wakeGraceSeconds: 60,

  /**
   * Processes listed in each "Top" section.
   * @type {number}
   */
  topCount: 5,

  /**
   * Whether to send a notification when a process is flagged.
   * @type {boolean}
   */
  notify: true,

  /**
   * Process names that are never flagged.
   * @type {string[]}
   */
  allowlist: [],

  /**
   * Thresholds for processes whose name matches `pattern`, a JavaScript regular
   * expression; the first match wins, and unset fields fall back to the global ones.
   * @type {{ pattern?: string, cpuThreshold?: number, memThreshold?: number, sustainSeconds?: number }[]}
   */
  overrides: [],

  /** Starts sampling and shows the menu bar item. Throws if a setting is invalid; call it again to apply changes. */
  start() {
    // Checked first, so invalid settings leave a running Spoon as it is.
    const next = readSettings();
    ProcessWatcher.stop();
    config = next;
    const { interval, notify } = config;
    icon = HSImage.fromSymbol("thermometer.medium");
    if (icon) icon.template = true;
    menubar = hs.menubar.create(false, name);
    updateMenu();
    hs.power.on("systemWillSleep", onSleep);
    hs.power.on("systemDidWake", onWake);
    if (notify) {
      hs.permissions
        .requestNotifications()
        .then((granted) => {
          if (!granted) warn("Notification permission is missing");
        })
        .catch((cause) =>
          warn(`Notification permission request failed: ${cause}`),
        );
    }
    timer = hs.timer.doEvery(interval, safeSample);
    safeSample();
    info(`Started: ${ProcessWatcher.configSummary()}`);
    return ProcessWatcher;
  },

  /** Stops sampling, removes the menu bar item and forgets flags and progress toward them. */
  stop() {
    config = null;
    abandonSample();
    previous = null;
    if (!timer) return ProcessWatcher;
    timer.stop();
    timer = null;
    hs.power.off("systemWillSleep", onSleep);
    hs.power.off("systemDidWake", onWake);
    menubar?.destroy();
    menubar = null;
    for (const processName of [...dialogs.keys()]) closeDialog(processName);
    for (const metric of METRICS) counters[metric].clear();
    flags.clear();
    info("Stopped");
    return ProcessWatcher;
  },

  /**
   * Sends SIGTERM to a PID, or to every process of a name in the last sample,
   * then SIGKILL if it survives `terminateGraceSeconds`. A PID that has since
   * been reused is left alone.
   * @param {string | number} nameOrPid
   * @returns {boolean} whether anything was targeted
   */
  kill(nameOrPid) {
    const key = String(nameOrPid);
    // "kill 0" signals the caller's process group.
    const targets = /^\d+$/.test(key)
      ? [{ pid: Number(key), start: "", comm: "" }].filter((p) => p.pid > 0)
      : (lastSample.get(key)?.processes ?? []).map((p) => ({
          ...p,
          comm: key,
        }));
    if (targets.length === 0) {
      warn(`No matching process found for ${key}`);
      return false;
    }
    for (const { pid, start, comm } of targets) terminate(pid, start, comm);
    forget(key);
    updateMenu();
    return true;
  },

  /**
   * Suppresses alerts for a process name for `snoozeHours`.
   * @param {string} processName
   */
  ignore(processName) {
    const { snoozeHours } = settings();
    snoozes.set(processName, now() + snoozeHours * 3600);
    forget(processName);
    info(`Snoozing alerts for ${processName} for ${snoozeHours}h`);
    updateMenu();
    return ProcessWatcher;
  },

  /**
   * Flagged processes, those accumulating toward a flag, and the top CPU and
   * memory users.
   * @returns {string}
   */
  status() {
    const lines = [];
    const names = [...flags.keys()].sort();
    lines.push(names.length > 0 ? "Flagged:" : "No flagged processes.");
    for (const processName of names) {
      const { since, pids } = /** @type {Flag} */ (flags.get(processName));
      lines.push(
        `  ${processName}: ${flaggedParts(processName).join(", ")} (flagged ${Math.floor(now() - since)}s ago, pid=${pids.join(",")})`,
      );
    }
    const grace = Math.ceil(graceUntil - now());
    if (grace > 0)
      lines.push(
        `Post-wake grace: ${grace}s remaining (new sustain ticks suppressed)`,
      );
    const tracking = trackingLines();
    if (tracking.length > 0)
      lines.push("Tracking (not yet flagged):", ...tracking);
    if (lastSample.size > 0) {
      for (const metric of METRICS) {
        lines.push(`${TOP_TITLES[metric]}:`);
        for (const usage of top(metric)) {
          const pids = usage.processes.map((p) => p.pid).join(",");
          lines.push(
            `  ${usage.name} (pid=${pids}) — ${usage[metric].toFixed(0)}%`,
          );
        }
      }
    }
    return lines.join("\n");
  },

  /** One line describing the effective config. */
  configSummary() {
    return configuration.summary(settings());
  },
};

module.exports = ProcessWatcher;

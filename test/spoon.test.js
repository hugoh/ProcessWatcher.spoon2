const test = require("node:test");
const assert = require("node:assert/strict");
const { setup, START } = require("./helpers.js");

const hog = (extra) => ({ pid: 1, name: "Hog", cpu: 95, ...extra });
const calm = () => hog({ cpu: 0 });
const flagged = (spoon, name = "Hog") =>
  new RegExp(`Flagged:[\\s\\S]*  ${name}:[^\\n]*flagged`).test(spoon.status());
/** One tick is enough to flag with this. */
const instant = { interval: 2, sustainSeconds: 3, cpuThreshold: 90 };
const three = { interval: 1, sustainSeconds: 3, cpuThreshold: 90 };

test("has defaults for every setting", (t) => {
  const { spoon } = setup(t);
  assert.equal(
    spoon.configSummary(),
    "interval=30s cpuThreshold=90% memThreshold=25% sustainSeconds=600s snoozeHours=2 wakeGraceSeconds=60s allowlist=[] overrides=[]",
  );
  assert.equal(spoon.notify, true);
  assert.equal(spoon.topCount, 5);
  assert.equal(spoon.terminateGraceSeconds, 20);
});

test("has no config file: settings are properties", (t) => {
  const { spoon } = setup(t);
  for (const gone of [
    "configPath",
    "loadConfig",
    "reloadConfig",
    "openConfig",
    "configure",
  ])
    assert.equal(gone in spoon, false, gone);
});

test("settings are read when the spoon starts", async (t) => {
  const { spoon, start, ctl } = setup(t);
  Object.assign(spoon, { ...instant, notify: false });
  await start(hog());
  assert.ok(flagged(spoon));
  assert.equal(ctl.notifications.length, 0);
});

test("start() again applies changed settings and restarts a running spoon", async (t) => {
  const { spoon, start, ctl } = setup(t);
  await start();
  Object.assign(spoon, { cpuThreshold: 42 });
  assert.match(spoon.configSummary(), /cpuThreshold=90%/);
  spoon.start();
  assert.match(spoon.configSummary(), /cpuThreshold=42%/);
  assert.deepEqual(
    ctl.menubarItems.map((i) => i.destroyed),
    [true, false],
  );
});

test("invalid settings make start() throw, and leave a running spoon as it is", async (t) => {
  const { spoon, start, ctl } = setup(t, {
    config: { interval: 60, sustainSeconds: 600 },
  });
  await start();
  const before = spoon.configSummary();
  const good = { interval: 60, sustainSeconds: 600, wakeGraceSeconds: 60 };
  for (const bad of [
    { interval: 600, sustainSeconds: 600 },
    { interval: 600, sustainSeconds: 60 },
    { interval: 0 },
    { sustainSeconds: 0 },
    { wakeGraceSeconds: -1 },
    { interval: "5" },
  ]) {
    Object.assign(spoon, good, bad);
    assert.throws(() => spoon.start(), /invalid settings/);
    assert.equal(spoon.configSummary(), before);
    assert.equal(ctl.menubarItems.length, 1);
    assert.equal(ctl.menubarItems[0].destroyed, false);
  }
  assert.equal(ctl.menubarItems[0].autosaveName, "ProcessWatcher");
});

for (const [bad, field] of [
  [{ cpuThreshold: "90" }, "cpuThreshold"],
  [{ cpuThreshold: 0 }, "cpuThreshold"],
  [{ memThreshold: "25" }, "memThreshold"],
  [{ memThreshold: -1 }, "memThreshold"],
  [{ snoozeHours: "2" }, "snoozeHours"],
  [{ snoozeHours: 0 }, "snoozeHours"],
  [{ terminateGraceSeconds: -1 }, "terminateGraceSeconds"],
  [{ terminateGraceSeconds: "20" }, "terminateGraceSeconds"],
  [{ topCount: 2.5 }, "topCount"],
  [{ topCount: -1 }, "topCount"],
  [{ notify: "false" }, "notify"],
  [{ allowlist: "Finder" }, "allowlist"],
  [{ allowlist: [1] }, "allowlist"],
  [{ overrides: {} }, "overrides"],
  [{ overrides: ["Teams"] }, "overrides"],
  [{ overrides: [{ pattern: 5 }] }, "overrides"],
  [{ overrides: [{ cpuThreshold: "5" }] }, "overrides"],
  [{ overrides: [{ sustainSeconds: 0 }] }, "overrides"],
]) {
  test(`start() rejects ${JSON.stringify(bad)}`, (t) => {
    const { spoon } = setup(t);
    Object.assign(spoon, bad);
    assert.throws(
      () => spoon.start(),
      new RegExp(`invalid settings.*${field}`),
    );
  });
}

test("accepts a topCount of 0 and overrides with only some fields", (t) => {
  const { spoon } = setup(t);
  Object.assign(spoon, {
    topCount: 0,
    overrides: [{}, { pattern: "x" }, { memThreshold: 50 }],
  });
  assert.match(spoon.configSummary(), /overrides=\[/);
});

test("accepts wakeGraceSeconds of 0 and fractional values", (t) => {
  const { spoon } = setup(t);
  Object.assign(spoon, {
    wakeGraceSeconds: 0,
    interval: 2,
    sustainSeconds: 2.5,
    cpuThreshold: 87.5,
    snoozeHours: 1.5,
  });
  assert.match(spoon.configSummary(), /wakeGraceSeconds=0s/);
});

test("an override's thresholds and an allowlist show in the summary", (t) => {
  const { spoon } = setup(t, {
    config: {
      allowlist: ["Xcode"],
      overrides: [{ pattern: "Teams", cpuThreshold: 200, memThreshold: 10 }],
    },
  });
  assert.match(spoon.configSummary(), /allowlist=\[Xcode\]/);
  assert.match(
    spoon.configSummary(),
    /overrides=\[Teams\(cpu=200%,mem=10%,sustain=-\)\]/,
  );
});

test("aggregates CPU and memory over processes sharing a name", async (t) => {
  const { spoon, start } = setup(t);
  await start(
    { pid: 222, name: "Google Chrome Helper", cpu: 60, mem: 3 },
    { pid: 111, name: "Google Chrome Helper", cpu: 50, mem: 2 },
    { pid: 333, name: "Finder", cpu: 10, mem: 1 },
  );
  const status = spoon.status();
  assert.match(
    status,
    /Top CPU:\n {2}Google Chrome Helper \(pid=111,222\) — 110%/,
  );
  assert.match(
    status,
    /Top Memory:\n {2}Google Chrome Helper \(pid=111,222\) — 5%/,
  );
  assert.match(status, /Finder \(pid=333\) — 10%/);
});

test("samples ps in the C locale, whose output is ASCII", async (t) => {
  const { start, ctl } = setup(t);
  await start();
  const [task] = ctl.tasks;
  assert.equal(task.launchPath, "/bin/ps");
  assert.deepEqual(task.environment, { LC_ALL: "C" });
});

test("joins output chunks and skips unparsable lines", async (t) => {
  const { spoon, ctl, logs, start } = setup(t);
  ctl.respondToTasks(() => ({
    stdout: [
      "junk\n  111  50.0 0:01.00  2.0 Sat Nov  8 10:0",
      "0:00 2026     Finder\n",
    ],
  }));
  await start();
  assert.match(spoon.status(), /Finder \(pid=111\) — 50%/);
  assert.equal(logs.warn.filter((w) => w.includes("junk")).length, 1);
});

test("flags only after the sustained number of samples, once", async (t) => {
  const { spoon, start, sample, ctl } = setup(t, { config: three });
  await start(hog());
  await sample([hog()]);
  assert.ok(!flagged(spoon));
  await sample([hog()], 3);
  assert.ok(flagged(spoon));
  assert.equal(ctl.notifications.length, 1);
});

test("does not flag a process whose brief bursts coincide with the samples", async (t) => {
  const { spoon, start, sample, ctl } = setup(t, { config: three });
  const bursty = { pid: 1, name: "launchd", cpu: 4, burst: 97 };
  await start(bursty);
  await sample([bursty], 5);
  assert.ok(!flagged(spoon, "launchd"));
  assert.match(spoon.status(), /launchd \(pid=1\) — 4%/);
  assert.equal(ctl.notifications.length, 0);
});

test("flags a busy process that ps catches at idle instants", async (t) => {
  const { spoon, start, sample } = setup(t, { config: three });
  const busy = hog({ burst: 0 });
  await start(busy);
  await sample([busy], 3);
  assert.ok(flagged(spoon));
});

test("a reused PID does not inherit the CPU time of the process before it", async (t) => {
  const { spoon, start, sample } = setup(t, { config: three });
  await start(hog());
  await sample([hog()]);
  await sample([hog({ start: "Sat Nov 28 11:11:11 2026", cpu: 0, burst: 7 })]);
  assert.match(spoon.status(), /Hog \(pid=1\) — 7%/);
});

test("a dip costs one tick instead of resetting", async (t) => {
  const { spoon, start, sample } = setup(t, { config: three });
  await start(hog());
  await sample([hog()]);
  await sample([calm()]);
  await sample([hog()], 2);
  assert.ok(flagged(spoon));
});

test("unflags once the counter decays to 0", async (t) => {
  const { spoon, start, sample } = setup(t, { config: three });
  await start(hog());
  await sample([hog()], 2);
  await sample([calm()], 2);
  assert.ok(flagged(spoon));
  await sample([calm()]);
  assert.ok(!flagged(spoon));
});

test("forgets a process that disappears", async (t) => {
  const { spoon, start, sample } = setup(t, { config: three });
  await start(hog());
  await sample([hog()], 2);
  await sample([{ pid: 2, name: "Other" }]);
  assert.match(spoon.status(), /^No flagged processes\.\nTop CPU/);
  assert.doesNotMatch(spoon.status(), /Tracking/);
});

for (const [label, overrides, rows, expected] of [
  [
    "raises the threshold for matching names",
    [{ pattern: "Teams", cpuThreshold: 200 }],
    [{ pid: 1, name: "Teams Helper (GPU)", cpu: 150 }],
    false,
  ],
  [
    "flags above the raised threshold",
    [{ pattern: "Teams", cpuThreshold: 200 }],
    [{ pid: 1, name: "Teams", cpu: 250 }],
    true,
  ],
  [
    "leaves unset fields to the global config",
    [{ pattern: "Teams", cpuThreshold: 200 }],
    [{ pid: 1, name: "Teams", mem: 30 }],
    true,
  ],
  [
    "uses the first match",
    [
      { pattern: "Teams", cpuThreshold: 200 },
      { pattern: "Helper", cpuThreshold: 10 },
    ],
    [{ pid: 1, name: "Teams Helper", cpu: 150 }],
    false,
  ],
  [
    "honours anchors",
    [{ pattern: "^Teams$", cpuThreshold: 200 }],
    [{ pid: 1, name: "Teams Helper", cpu: 95 }],
    true,
  ],
  [
    "treats the pattern as a regular expression",
    [{ pattern: "Teams|Slack", cpuThreshold: 200 }],
    [{ pid: 1, name: "Slack", cpu: 150 }],
    false,
  ],
]) {
  test(`override ${label}`, async (t) => {
    const { spoon, start } = setup(t, { config: { ...instant, overrides } });
    await start(...rows);
    assert.equal(flagged(spoon, ".*"), expected);
  });
}

test("an invalid pattern is reported and ignored", async (t) => {
  const { spoon, start, logs } = setup(t, {
    config: {
      ...instant,
      overrides: [{ pattern: "[", cpuThreshold: 200 }],
    },
  });
  await start(hog());
  assert.ok(flagged(spoon));
  assert.match(logs.warn[0], /Invalid override pattern/);
});

const crowd = () =>
  Array.from({ length: 10 }, (_, i) => ({ pid: i + 1, name: `Proc${i}` }));

test("an invalid pattern is reported once, however many samples and processes", async (t) => {
  const { start, sample, logs } = setup(t, {
    config: {
      ...instant,
      overrides: [{ pattern: "[", cpuThreshold: 200 }],
    },
  });
  await start(...crowd());
  await sample(crowd(), 5);
  const reports = logs.warn.filter((line) =>
    /Invalid override pattern/.test(line),
  );
  assert.equal(reports.length, 1);
});

test("an invalid pattern is reported when the spoon starts, before any sample", (t) => {
  const { spoon, logs } = setup(t, {
    config: { overrides: [{ pattern: "[" }] },
  });
  spoon.start();
  assert.match(logs.warn.join("\n"), /Invalid override pattern "\["/);
});

test("each pattern is compiled once, not per process per sample", async (t) => {
  const compiled = [];
  const Real = globalThis.RegExp;
  globalThis.RegExp = new Proxy(Real, {
    construct(target, args) {
      if (args[0] === "Teams") compiled.push(args[0]);
      return Reflect.construct(target, args);
    },
  });
  t.after(() => {
    globalThis.RegExp = Real;
  });
  const { start, sample } = setup(t, {
    config: {
      ...instant,
      overrides: [{ pattern: "Teams", cpuThreshold: 200 }],
    },
  });
  await start(...crowd());
  await sample(crowd(), 5);
  assert.ok(compiled.length <= 2, `compiled ${compiled.length} times`);
});

test("an override can shorten sustainSeconds, which the notification states", async (t) => {
  const { start, sample, ctl } = setup(t, {
    config: { ...three, overrides: [{ pattern: "Hog", sustainSeconds: 2 }] },
  });
  await start(hog());
  await sample([hog()]);
  assert.match(ctl.notifications[0].body, /Hog has used 95% CPU for 2s\+/);
});

test("never flags a process on the allowlist, even once already flagged", async (t) => {
  const { spoon, start, sample, ctl } = setup(t, { config: instant });
  await start(hog());
  assert.ok(flagged(spoon));
  Object.assign(spoon, { allowlist: ["Hog"] });
  spoon.start();
  await ctl.flush();
  await sample([hog()]);
  assert.ok(!flagged(spoon));
  assert.equal(ctl.notifications.length, 1);
});

test("ignore() snoozes for snoozeHours", async (t) => {
  const { hs, spoon, start, sample } = setup(t, {
    config: { ...instant, snoozeHours: 1 },
  });
  await start(hog());
  spoon.ignore("Hog");
  await sample([hog()]);
  assert.ok(!flagged(spoon));
  const now = hs.timer.secondsSinceEpoch;
  hs.timer.secondsSinceEpoch = () => now() + 3600;
  await sample([hog()]);
  assert.ok(flagged(spoon));
});

test("notifies with Ignore and Terminate buttons, and a click alone terminates nothing", async (t) => {
  const { start, ctl, signals } = setup(t, { config: instant });
  await start(hog());
  const [note] = ctl.notifications;
  assert.equal(note.title, "ProcessWatcher: high CPU usage");
  assert.deepEqual(
    note.options.actions.map(({ identifier, title }) => [identifier, title]),
    [
      ["IGNORE", "Ignore for 2h"],
      ["TERMINATE", "Terminate"],
    ],
  );
  note.click();
  await ctl.flush();
  const [dialog] = ctl.dialogs;
  assert.equal(dialog.open, true);
  assert.deepEqual(dialog.buttons, ["Cancel", "Ignore for 2h", "Terminate"]);
  dialog.press("Cancel");
  await ctl.flush();
  assert.deepEqual(signals, []);
});

test("the notification's Terminate button kills the process", async (t) => {
  const { start, ctl, signals } = setup(t, { config: instant });
  await start(hog());
  ctl.notifications[0].click("TERMINATE");
  await ctl.flush();
  assert.deepEqual(signals, ["TERM 1"]);
  assert.equal(ctl.dialogs.length, 0);
});

test("the notification's Ignore button snoozes the process", async (t) => {
  const { spoon, start, sample, ctl, signals } = setup(t, { config: instant });
  await start(hog());
  ctl.notifications[0].click("IGNORE");
  await sample([hog()]);
  assert.ok(!flagged(spoon));
  assert.deepEqual(signals, []);
});

test("a button on a notification for a resolved process only says so", async (t) => {
  const { start, sample, ctl, signals } = setup(t, { config: instant });
  await start(hog());
  await sample([calm()]);
  ctl.notifications[0].click("TERMINATE");
  await ctl.flush();
  assert.deepEqual(signals, []);
  assert.deepEqual(ctl.alerts, ["Hog is no longer flagged"]);
});

test("after stop(), notification buttons do nothing", async (t) => {
  const { spoon, start, ctl, signals } = setup(t, { config: instant });
  await start(hog());
  spoon.stop();
  ctl.notifications[0].click("TERMINATE");
  await ctl.flush();
  assert.deepEqual(signals, []);
});

test("the dialog's Terminate kills the process", async (t) => {
  const { start, ctl, signals } = setup(t, { config: instant });
  await start(hog());
  ctl.notifications[0].click();
  ctl.dialogs[0].press("Terminate");
  await ctl.flush();
  assert.deepEqual(signals, ["TERM 1"]);
});

test("the dialog's Ignore snoozes the process", async (t) => {
  const { spoon, start, sample, ctl, signals } = setup(t, { config: instant });
  await start(hog());
  ctl.notifications[0].click();
  ctl.dialogs[0].press("Ignore for 2h");
  await sample([hog()]);
  assert.ok(!flagged(spoon));
  assert.deepEqual(signals, []);
});

test("clicking a notification for a resolved process only says so", async (t) => {
  const { start, sample, ctl } = setup(t, { config: instant });
  await start(hog());
  await sample([calm()]);
  ctl.notifications[0].click();
  assert.equal(ctl.dialogs.length, 0);
  assert.deepEqual(ctl.alerts, ["Hog is no longer flagged"]);
});

test("an open dialog closes when its process recovers", async (t) => {
  const { start, sample, ctl } = setup(t, { config: instant });
  await start(hog());
  ctl.notifications[0].click();
  await sample([calm()]);
  assert.equal(ctl.dialogs[0].open, false);
});

test("a second click replaces the open dialog", async (t) => {
  const { start, ctl } = setup(t, { config: instant });
  await start(hog());
  ctl.notifications[0].click();
  ctl.notifications[0].click();
  assert.deepEqual(
    ctl.dialogs.map((d) => d.open),
    [false, true],
  );
});

test("after stop(), clicks do nothing and dialogs are closed", async (t) => {
  const { spoon, start, ctl } = setup(t, { config: instant });
  await start(hog());
  ctl.notifications[0].click();
  spoon.stop();
  ctl.notifications[0].click();
  assert.deepEqual(
    ctl.dialogs.map((d) => d.open),
    [false],
  );
  assert.deepEqual(ctl.alerts, []);
});

test("CPU and memory notify independently", async (t) => {
  const { spoon, start, sample, ctl } = setup(t, {
    config: { ...instant, memThreshold: 20 },
  });
  await start(hog({ mem: 50 }));
  assert.equal(ctl.notifications.length, 2);
  await sample([hog({ cpu: 0, mem: 50 })]);
  assert.match(spoon.status(), /Hog: Mem 50%/);
  assert.doesNotMatch(spoon.status(), /Hog: CPU/);
});

test("asks for notification permission, warning when denied", async (t) => {
  const { start, ctl, logs } = setup(t);
  ctl.notificationPermission = false;
  await start();
  assert.match(logs.warn[0], /Notification permission/);
});

test("a failed notification permission request is reported", async (t) => {
  const { hs, start, logs } = setup(t);
  hs.permissions.requestNotifications = () =>
    Promise.reject(new Error("no way"));
  await start();
  assert.ok(
    logs.warn.some((line) => /Notification permission.*no way/.test(line)),
  );
});

test("kill() sends SIGTERM to every process of a name", async (t) => {
  const { spoon, start, ctl, signals } = setup(t);
  await start({ pid: 111, name: "Foo" }, { pid: 222, name: "Foo" });
  assert.equal(spoon.kill("Foo"), true);
  await ctl.flush();
  assert.deepEqual(signals, ["TERM 111", "TERM 222"]);
});

test("kill() accepts a PID, and returns false for an unknown name", async (t) => {
  const { spoon, setTable, ctl, signals } = setup(t);
  setTable([{ pid: 999, name: "Foo" }]);
  assert.equal(spoon.kill(999), true);
  assert.equal(spoon.kill("NoSuchProcess"), false);
  await ctl.flush();
  assert.deepEqual(signals, ["TERM 999"]);
});

for (const [what, replacement] of [
  ["another program", { pid: 111, name: "Unrelated" }],
  [
    "a newer process of the same name",
    { pid: 111, name: "Foo", start: "Sat Nov 28 11:11:11 2026" },
  ],
]) {
  test(`kill() leaves a PID now used by ${what}`, async (t) => {
    const { spoon, start, setTable, ctl, signals, logs } = setup(t);
    await start({ pid: 111, name: "Foo" });
    setTable([replacement]);
    spoon.kill("Foo");
    await ctl.flush();
    assert.deepEqual(signals, []);
    assert.match(logs.warn[0], /pid 111/);
  });

  test(`no SIGKILL for a PID reused by ${what} during the grace period`, async (t) => {
    const { spoon, start, setTable, ctl, signals } = setup(t);
    await start({ pid: 111, name: "Foo", start: START });
    spoon.kill("Foo");
    await ctl.flush();
    setTable([replacement]);
    await ctl.advance(20);
    assert.deepEqual(signals, ["TERM 111"]);
  });
}

test("escalates to SIGKILL after the grace period, even if stopped", async (t) => {
  const { spoon, start, ctl, signals } = setup(t);
  await start({ pid: 111, name: "Foo" });
  spoon.kill("Foo");
  await ctl.flush();
  spoon.stop();
  await ctl.advance(19);
  assert.deepEqual(signals, ["TERM 111"]);
  await ctl.advance(1);
  assert.deepEqual(signals, ["TERM 111", "KILL 111"]);
});

test("does not escalate when the process is gone", async (t) => {
  const { spoon, start, setTable, ctl, signals } = setup(t);
  await start({ pid: 111, name: "Foo" });
  spoon.kill("Foo");
  await ctl.flush();
  setTable([]);
  await ctl.advance(20);
  assert.deepEqual(signals, ["TERM 111"]);
});

test("shows a template icon when nothing is flagged", async (t) => {
  const { start, ctl, titles } = setup(t);
  await start({ pid: 1, name: "Finder", cpu: 3 });
  const { item, icon } = ctl.menubarItems[0];
  assert.equal(item.title, "", "HS2 shows a null title as the text null");
  assert.equal(icon.template, true);
  assert.deepEqual(titles(), [
    "Top CPU",
    "  Finder — 3%",
    "Top Memory",
    "  Finder — 0%",
  ]);
});

test("the menu lists flagged processes with Terminate and Ignore", async (t) => {
  const { start, ctl, menu, signals } = setup(t, {
    config: { interval: 1, sustainSeconds: 5, cpuThreshold: 90 },
  });
  await start(hog());
  await ctl.advance(4);
  const { item, icon } = ctl.menubarItems[0];
  assert.equal(item.title, "🌡️!");
  assert.equal(icon, null);
  const [header, entry] = menu();
  assert.deepEqual(header, { title: "Flagged", disabled: true });
  assert.equal(entry.title, "  Hog (CPU 95% ●●●●● 5/5 ticks to clear)");
  assert.deepEqual(
    entry.menu.map((i) => i.title),
    ["Terminate", "Ignore for 2h"],
  );
  entry.menu[0].fn();
  await ctl.flush();
  assert.deepEqual(signals, ["TERM 1"]);
  assert.equal(item.title, "", "HS2 shows a null title as the text null");
});

test("the menu and status() show the same Tracking lines", async (t) => {
  const { spoon, start, titles } = setup(t, {
    config: {
      interval: 1,
      sustainSeconds: 5,
      cpuThreshold: 50,
      memThreshold: 50,
    },
  });
  await start({ pid: 1, name: "Chrome", cpu: 80, mem: 80 });
  const line = "  Chrome: CPU ●○○○○ 1/5 ticks (80%), Mem ●○○○○ 1/5 ticks (80%)";
  assert.ok(titles().includes(line));
  assert.ok(spoon.status().includes(`Tracking (not yet flagged):\n${line}`));
  assert.ok(!titles().includes("Edit Config…"));
});

test("Tracking is sorted by closeness to flagging", async (t) => {
  const { spoon, start, sample } = setup(t, {
    config: { interval: 1, sustainSeconds: 9, cpuThreshold: 50 },
  });
  const close = { pid: 1, name: "ZClose", cpu: 80 };
  await start(close);
  await sample([close], 2);
  await sample([close, { pid: 2, name: "AFar", cpu: 60 }]);
  assert.match(spoon.status(), /Tracking[^\n]*\n {2}ZClose:.*\n {2}AFar:/);
});

test("status() describes a flagged process", async (t) => {
  const { spoon, start, sample } = setup(t, { config: instant });
  assert.equal(spoon.status(), "No flagged processes.");
  await start(hog({ pid: 111 }), hog({ pid: 222, cpu: 4 }));
  await sample([hog({ pid: 111 }), hog({ pid: 222, cpu: 4 })], 2);
  assert.match(
    spoon.status(),
    /^Flagged:\n {2}Hog: CPU 99% ●●●●● 1\/1 ticks to clear \(flagged 4s ago, pid=111,222\)\n/,
  );
  assert.doesNotMatch(spoon.status(), /Tracking/);
});

test("does not start a second ps while one is running, and abandons a stuck one", async (t) => {
  const { ctl, start, logs } = setup(t);
  ctl.respondToTasks(() => undefined);
  await start();
  await ctl.advance(60);
  assert.equal(ctl.tasks.length, 1);
  await ctl.advance(30);
  assert.equal(ctl.tasks.length, 2);
  assert.equal(ctl.tasks[0].terminated, true);
  assert.match(logs.warn[0], /did not finish/);
});

test("ignores the result of an abandoned or stopped ps", async (t) => {
  const { spoon, ctl, start } = setup(t);
  ctl.respondToTasks(() => undefined);
  await start();
  spoon.stop();
  assert.equal(ctl.tasks[0].terminated, true);
  ctl.tasks[0].finish({
    stdout: "  1  1.0 0:01.00  1.0 Sat Nov 28 10:00:00 2026     Finder\n",
  });
  assert.equal(spoon.status(), "No flagged processes.");
});

test("keeps sampling after ps fails", async (t) => {
  const { ctl, start, logs } = setup(t);
  ctl.respondToTasks(() => ({ exitCode: 1 }));
  await start();
  await ctl.advance(30);
  assert.equal(ctl.tasks.length, 2);
  assert.match(logs.warn[0], /ps returned no output/);
});

test("a throwing sample does not stop the timer", async (t) => {
  const { hs, start, ctl, logs, answer } = setup(t);
  await start();
  const { create } = hs.task;
  hs.task.create = () => {
    throw new Error("boom");
  };
  await ctl.advance(30);
  assert.match(logs.error[0], /boom/);
  hs.task.create = create;
  ctl.respondToTasks(answer);
  await ctl.advance(30);
  assert.equal(ctl.tasks.length, 2);
});

test("start() and stop() return the spoon and are safe to call twice", async (t) => {
  const { spoon, ctl } = setup(t);
  assert.equal(spoon.start(), spoon);
  assert.equal(spoon.start(), spoon);
  assert.equal(spoon.stop(), spoon);
  assert.equal(spoon.stop(), spoon);
  assert.deepEqual(
    ctl.menubarItems.map((i) => i.destroyed),
    [true, true],
  );
  const started = ctl.tasks.length;
  await ctl.advance(120);
  ctl.power("systemDidWake");
  assert.equal(ctl.tasks.length, started);
  assert.doesNotMatch(spoon.status(), /grace/);
});

/** Moves the clock as a sleep does: without firing timers. */
function sleeper({ hs, ctl }) {
  const now = hs.timer.secondsSinceEpoch;
  let offset = 0;
  hs.timer.secondsSinceEpoch = () => now() + offset;
  return (seconds) => {
    ctl.power("systemWillSleep");
    offset += seconds;
    ctl.power("systemDidWake");
  };
}

async function tracking(t, extra) {
  const env = setup(t, {
    config: { interval: 30, sustainSeconds: 600, ...extra },
  });
  const sleep = sleeper(env);
  await env.start(hog());
  await env.sample([hog()], 14);
  assert.match(env.spoon.status(), /15\/20 ticks/);
  return { ...env, sleep };
}

test("sleep decays counters by the samples missed, then grants a grace period", async (t) => {
  const { spoon, sleep, sample } = await tracking(t);
  sleep(90);
  assert.match(spoon.status(), /12\/20 ticks/);
  assert.match(spoon.status(), /Post-wake grace: 60s remaining/);
  await sample([hog()]);
  assert.match(spoon.status(), /12\/20 ticks/);
  await sample([calm()]);
  assert.match(spoon.status(), /11\/20 ticks/);
  await sample([hog()]);
  assert.match(spoon.status(), /12\/20 ticks/);
  assert.doesNotMatch(spoon.status(), /grace/);
});

test("a long sleep clears counters and flags", async (t) => {
  const env = setup(t, { config: instant });
  const sleep = sleeper(env);
  await env.start(hog());
  sleep(1200);
  assert.ok(!flagged(env.spoon));
});

test("a wake without a recorded sleep clears counters", async (t) => {
  const { spoon, ctl } = await tracking(t);
  ctl.power("systemDidWake");
  assert.doesNotMatch(spoon.status(), /Tracking/);
  assert.match(spoon.status(), /grace/);
});

test("wakeGraceSeconds 0 disables the grace period but not the decay", async (t) => {
  const { spoon, sleep } = await tracking(t, { wakeGraceSeconds: 0 });
  sleep(90);
  assert.match(spoon.status(), /12\/20 ticks/);
  assert.doesNotMatch(spoon.status(), /grace/);
});

test("kill() refuses PID 0, which would signal Hammerspoon's process group", (t) => {
  const { spoon, ctl } = setup(t);
  for (const target of [0, "000"]) assert.equal(spoon.kill(target), false);
  assert.equal(ctl.tasks.length, 0);
});

test("a restart forgets flags and the progress toward them", async (t) => {
  const { spoon, start, sample, ctl } = setup(t, { config: three });
  await start(hog());
  await sample([hog()], 2);
  assert.ok(flagged(spoon));
  await start(hog());
  assert.ok(!flagged(spoon));
  await sample([hog()]);
  assert.ok(!flagged(spoon));
  await sample([hog()]);
  assert.ok(flagged(spoon));
  assert.equal(ctl.notifications.length, 2);
});

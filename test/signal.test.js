// Runs the real check-then-signal script, only ever against a process it spawns.
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn, spawnSync, execFileSync } = require("node:child_process");
const { SIGNAL_SCRIPT } = require("../lib/ps.js");

const env = { LC_ALL: "C" };
const run = (...args) =>
  spawnSync("/bin/sh", ["-c", SIGNAL_SCRIPT, "sh", ...args], {
    env,
    encoding: "utf8",
  });

test("signals only the process it was told about", {
  skip: process.platform !== "darwin",
}, async (t) => {
  const child = spawn("/bin/sleep", ["30"]);
  t.after(() => child.kill("SIGKILL"));
  await new Promise((resolve) => child.once("spawn", resolve));
  const pid = String(child.pid);
  const start = execFileSync("/bin/ps", ["-o", "lstart=", "-p", pid], {
    env,
    encoding: "utf8",
  })
    .trim()
    .replace(/\s+/g, " ");

  assert.equal(run("TERM", pid, start, "other").status, 1);
  assert.equal(run("TERM", pid, "Thu Jan 1 00:00:00 1970", "sleep").status, 1);
  assert.equal(child.exitCode, null);
  assert.equal(child.signalCode, null);

  const exited = new Promise((resolve) => child.once("exit", resolve));
  const result = run("TERM", pid, start, "sleep");
  assert.equal(result.stdout, `${start}\nsleep`);
  await exited;
  assert.equal(child.signalCode, "SIGTERM");
  assert.equal(run("KILL", pid, start, "sleep").status, 1);
});

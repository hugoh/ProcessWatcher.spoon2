// Runs bin/processwatcher with a fake hs2, then evaluates what it sent.
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const CLI = path.join(__dirname, "..", "bin", "processwatcher");

function cli(t, ...args) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "processwatcher-"));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  fs.writeFileSync(
    path.join(dir, "hs2"),
    '#!/bin/sh\necho "$@" >"$(dirname "$0")/args"\ncat >"$(dirname "$0")/stdin"\n',
    { mode: 0o755 },
  );
  const result = spawnSync("bash", [CLI, ...args], {
    env: { PATH: `${dir}:/usr/bin:/bin` },
    encoding: "utf8",
  });
  const read = (name) => {
    const file = path.join(dir, name);
    return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
  };
  return { ...result, args: read("args"), sent: read("stdin") };
}

function evaluate(sent, spoon) {
  assert.equal(
    sent.trimEnd().split("\n").length,
    1,
    "hs2 runs a line at a time",
  );
  return new Function("hs", `return ${sent}`)({
    spoons: { ProcessWatcher: spoon },
  });
}

const spoon = {
  status: () => "STATUS",
  configSummary: () => "SUMMARY",
  reloadConfig() {
    return this;
  },
  kill: (target) => target === 'we"ird\\ name\nx',
};

for (const [command, expected] of [
  ["status", "STATUS"],
  ["config", "SUMMARY"],
  ["reload", "reloaded: SUMMARY"],
]) {
  test(`${command} pipes one statement to hs2`, (t) => {
    const { status, args, sent } = cli(t, command);
    assert.equal(status, 0);
    assert.equal(args, "--no-prompt\n");
    assert.equal(evaluate(sent, spoon), expected);
  });
}

test("kill passes the target through as a string", (t) => {
  const { sent } = cli(t, "kill", 'we"ird\\ name\nx');
  assert.equal(evaluate(sent, spoon), "terminating");
  assert.equal(evaluate(cli(t, "kill", "other").sent, spoon), "not found");
});

test("bad usage sends nothing", (t) => {
  for (const args of [[], ["kill"], ["nope"]]) {
    const { status, sent } = cli(t, ...args);
    assert.equal(status, 1);
    assert.equal(sent, null);
  }
});

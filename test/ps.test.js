const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { ENVIRONMENT, SAMPLE_ARGS, parse } = require("../lib/ps.js");

const line = (time, pcpu = "50.0") =>
  `  1  ${pcpu} ${time}  1.0 Sat Nov 28 10:00:00 2026     Foo\n`;
const unexpected = (bad) => assert.fail(`unparsable: ${bad}`);

for (const [time, seconds] of [
  ["0:01.50", 1.5],
  ["2935:55.68", 176155.68],
  ["1:02:03.00", 3723],
  ["2-01:02:03", 176523],
]) {
  test(`reads the CPU time ${time}`, () => {
    const { cpuTimes } = parse(line(time), unexpected);
    assert.deepEqual([...cpuTimes.values()], [seconds]);
  });
}

test("averages CPU use since the previous sample", () => {
  const { cpuTimes } = parse(line("1:00.00"), unexpected);
  const { usage } = parse(line("1:15.00"), unexpected, {
    cpuTimes,
    elapsed: 30,
  });
  assert.equal(usage.get("Foo").cpu, 50);
});

test("uses ps's own figure without a usable previous sample", () => {
  const { usage, cpuTimes } = parse(line("1:00.00", "12.0"), unexpected);
  assert.equal(usage.get("Foo").cpu, 12);
  for (const elapsed of [0, -5]) {
    const next = parse(line("1:15.00", "12.0"), unexpected, {
      cpuTimes,
      elapsed,
    });
    assert.equal(next.usage.get("Foo").cpu, 12);
  }
});

test("reads every line of the real ps", {
  skip: process.platform !== "darwin",
}, () => {
  const output = execFileSync("/bin/ps", SAMPLE_ARGS, {
    env: ENVIRONMENT,
    encoding: "utf8",
  });
  const { usage } = parse(output, unexpected);
  assert.ok(usage.has("launchd"));
});

const path = require("node:path");
const { createHs, loadSpoon } = require("hs2-mock");

const START = "Sat Nov 28 10:00:00 2026";

/**
 * A spoon on a mock hs whose tasks are answered from a fake process table.
 * `table` rows are { pid, name, cpu, mem, start, burst }: `cpu` is the average
 * use since the last sample, `burst` what ps reports at the instant it runs.
 */
function setup(t, { config } = {}) {
  const logs = { info: [], warn: [], error: [] };
  for (const level of Object.keys(logs)) {
    t.mock.method(console, level, (...args) =>
      logs[level].push(args.join(" ")),
    );
  }
  const { hs, ctl } = createHs();
  const table = [];
  const signals = [];

  const cpuTimes = new Map();
  let sampledAt = hs.timer.secondsSinceEpoch();

  const psTime = (seconds) =>
    `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(2).padStart(5, "0")}`;

  function row(
    { pid, cpu = 0, mem = 0, start = START, burst = cpu, name },
    elapsed,
  ) {
    const key = `${pid} ${start}`;
    const time = (cpuTimes.get(key) ?? 0) + (cpu / 100) * elapsed;
    cpuTimes.set(key, time);
    return `${String(pid).padStart(5)}  ${burst.toFixed(1)} ${psTime(time)}  ${mem.toFixed(1)} ${start}     ${name}\n`;
  }

  function listProcesses() {
    const at = hs.timer.secondsSinceEpoch();
    const elapsed = at - sampledAt;
    sampledAt = at;
    return table.map((process) => row(process, elapsed));
  }

  // Mirrors the check-then-signal shell script; test/signal.test.js runs the real one.
  function signal([, , , name, pid, start, comm]) {
    const target = table.find((p) => String(p.pid) === pid);
    const actual = target && {
      start: target.start ?? START,
      comm: target.name,
    };
    if (
      !actual ||
      (start && start !== actual.start) ||
      (comm && comm !== actual.comm)
    )
      return { exitCode: 1 };
    signals.push(`${name} ${pid}`);
    return { stdout: `${actual.start}\n${actual.comm}` };
  }

  const answer = (task) => {
    if (task.launchPath === "/bin/ps") return { stdout: listProcesses() };
    return signal(task.args);
  };
  ctl.respondToTasks(answer);

  const spoon = loadSpoon(path.join(__dirname, ".."), hs);
  t.after(() => spoon.stop());
  if (config) Object.assign(spoon, config);

  const setTable = (rows) => table.splice(0, table.length, ...rows);
  /** Starts the spoon, which samples `rows` straight away. */
  async function start(...rows) {
    setTable(rows);
    spoon.start();
    await ctl.flush();
  }
  /** Lets `times` further samples of `rows` happen. */
  async function sample(rows, times = 1) {
    setTable(rows);
    await ctl.advance(JSON.parse(summaryValue("interval")) * times);
  }
  const summaryValue = (key) =>
    new RegExp(`${key}=([\\d.]+)`).exec(spoon.configSummary())[1];

  const menu = () => ctl.menubarItems.at(-1).menu;
  const titles = () => menu().map((item) => item.title);

  return {
    hs,
    ctl,
    spoon,
    logs,
    signals,
    table,
    answer,
    setTable,
    start,
    sample,
    menu,
    titles,
  };
}

module.exports = { setup, START };

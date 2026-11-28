const path = require("node:path");
const { createHs, loadSpoon } = require("hs2-mock");

const START = "Sat Nov 28 10:00:00 2026";

/**
 * A spoon on a mock hs whose tasks are answered from a fake process table.
 * `table` rows are { pid, name, cpu, mem, start }.
 */
function setup(t, { disk, config } = {}) {
  const logs = { info: [], warn: [], error: [] };
  for (const level of Object.keys(logs)) {
    t.mock.method(console, level, (...args) =>
      logs[level].push(args.join(" ")),
    );
  }
  const { hs, ctl } = createHs();
  const table = [];
  const signals = [];

  const row = ({ pid, cpu = 0, mem = 0, start = START, name }) =>
    `${String(pid).padStart(5)}  ${cpu.toFixed(1)}  ${mem.toFixed(1)} ${start}     ${name}\n`;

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
    if (task.launchPath === "/bin/ps") return { stdout: table.map(row) };
    return signal(task.args);
  };
  ctl.respondToTasks(answer);

  const spoon = loadSpoon(path.join(__dirname, ".."), hs);
  t.after(() => spoon.stop());
  const writeConfig = (content) =>
    ctl.files.set(
      spoon.configPath,
      typeof content === "string" ? content : JSON.stringify(content),
    );
  if (disk !== undefined) writeConfig(disk);
  if (config) spoon.configure(config);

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
    writeConfig,
    start,
    sample,
    menu,
    titles,
  };
}

module.exports = { setup, START };

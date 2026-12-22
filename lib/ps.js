// @ts-check

/**
 * @typedef {object} Process
 * @property {number} pid
 * @property {string} start start time, which tells a reused PID apart
 */

/**
 * @typedef {object} Usage
 * @property {string} name
 * @property {number} cpu
 * @property {number} mem
 * @property {Process[]} processes sorted by PID
 */

/**
 * @typedef {object} Baseline an earlier sample to measure CPU use against
 * @property {Map<string, number>} cpuTimes CPU seconds used, by process identity
 * @property {number} elapsed seconds since that sample
 */

// hs.task decodes each output chunk on its own and drops one that splits a UTF-8
// character. In the C locale ps escapes everything outside ASCII.
const ENVIRONMENT = { LC_ALL: "C" };

const SAMPLE_ARGS = ["-A", "-c", "-o", "pid=,pcpu=,time=,pmem=,lstart=,comm="];

const LINE =
  /^\s*(\d+)\s+([\d.]+)\s+([\d:.-]+)\s+([\d.]+)\s+(\S+\s+\S+\s+\S+\s+\S+\s+\S+)\s+(.+)$/;

// Arguments: signal, PID, expected start time, expected name; the last two may
// be empty. Signals only a matching process, then prints its start time and name.
const SIGNAL_SCRIPT = `
start=$(echo $(/bin/ps -o lstart= -p "$2"))
comm=$(/bin/ps -c -o comm= -p "$2")
[ -n "$start" ] && [ -n "$comm" ] || exit 1
[ -z "$3" ] || [ "$start" = "$3" ] || exit 1
[ -z "$4" ] || [ "$comm" = "$4" ] || exit 1
/bin/kill -"$1" "$2" || exit 1
printf '%s\\n%s' "$start" "$comm"
`;

/** @param {string} time `[[days-]hours:]minutes:seconds` */
function toSeconds(time) {
  const [clock, days = "0"] = time.split("-").reverse();
  const seconds = clock
    .split(":")
    .reduce((total, part) => total * 60 + Number(part), 0);
  return Number(days) * 86400 + seconds;
}

/**
 * Totals `ps` output by process name. CPU use is averaged since the baseline:
 * ps's own figure covers only an instant, so a process with brief bursts in step
 * with the samples would look busy all the time. That figure is the fallback for
 * a process the baseline lacks.
 * @param {string} output
 * @param {(line: string) => void} onBadLine
 * @param {Baseline | null} [baseline]
 * @returns {{ usage: Map<string, Usage>, cpuTimes: Map<string, number> }}
 */
function parse(output, onBadLine, baseline = null) {
  /** @type {Map<string, number>} */
  const cpuTimes = new Map();
  /** @type {Map<string, Usage>} */
  const byName = new Map();
  for (const line of output.split(/[\r\n]+/)) {
    if (!line) continue;
    const match = LINE.exec(line);
    if (!match) {
      onBadLine(line);
      continue;
    }
    const [, pid, instantCpu, time, mem, lstart, name] = match;
    const start = lstart.replace(/\s+/g, " ");
    const identity = `${pid} ${start}`;
    const cpuTime = toSeconds(time);
    cpuTimes.set(identity, cpuTime);
    const before = baseline?.cpuTimes.get(identity);
    const usage = byName.get(name) ?? { name, cpu: 0, mem: 0, processes: [] };
    byName.set(name, usage);
    usage.cpu +=
      baseline && baseline.elapsed > 0 && before !== undefined
        ? (Math.max(0, cpuTime - before) / baseline.elapsed) * 100
        : Number(instantCpu);
    usage.mem += Number(mem);
    usage.processes.push({ pid: Number(pid), start });
  }
  for (const { processes } of byName.values())
    processes.sort((a, b) => a.pid - b.pid);
  return { usage: byName, cpuTimes };
}

module.exports = { ENVIRONMENT, SAMPLE_ARGS, SIGNAL_SCRIPT, parse };

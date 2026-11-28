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

// hs.task decodes each output chunk on its own and drops one that splits a UTF-8
// character. In the C locale ps escapes everything outside ASCII.
const ENVIRONMENT = { LC_ALL: "C" };

const SAMPLE_ARGS = ["-A", "-c", "-o", "pid=,pcpu=,pmem=,lstart=,comm="];

const LINE =
  /^\s*(\d+)\s+([\d.]+)\s+([\d.]+)\s+(\S+\s+\S+\s+\S+\s+\S+\s+\S+)\s+(.+)$/;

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

/**
 * Totals `ps` output by process name.
 * @param {string} output
 * @param {(line: string) => void} onBadLine
 * @returns {Map<string, Usage>}
 */
function parse(output, onBadLine) {
  /** @type {Map<string, Usage>} */
  const byName = new Map();
  for (const line of output.split(/[\r\n]+/)) {
    if (!line) continue;
    const match = LINE.exec(line);
    if (!match) {
      onBadLine(line);
      continue;
    }
    const [, pid, cpu, mem, start, name] = match;
    const usage = byName.get(name) ?? { name, cpu: 0, mem: 0, processes: [] };
    byName.set(name, usage);
    usage.cpu += Number(cpu);
    usage.mem += Number(mem);
    usage.processes.push({
      pid: Number(pid),
      start: start.replace(/\s+/g, " "),
    });
  }
  for (const { processes } of byName.values())
    processes.sort((a, b) => a.pid - b.pid);
  return byName;
}

module.exports = { ENVIRONMENT, SAMPLE_ARGS, SIGNAL_SCRIPT, parse };

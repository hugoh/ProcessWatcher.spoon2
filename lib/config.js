// @ts-check

/**
 * @typedef {object} Override
 * @property {string} [pattern] regular expression matched against process names
 * @property {number} [cpuThreshold]
 * @property {number} [memThreshold]
 * @property {number} [sustainSeconds]
 * @property {RegExp | null} [matcher] `pattern` compiled by `resolve()`; null if it is not a valid expression
 */

/**
 * @typedef {object} Config
 * @property {number} interval seconds between samples
 * @property {number} cpuThreshold percent of one core; may exceed 100
 * @property {number} memThreshold percent of physical RAM
 * @property {number} sustainSeconds time over threshold before alerting
 * @property {number} snoozeHours how long "Ignore" suppresses alerts
 * @property {number} terminateGraceSeconds wait between SIGTERM and SIGKILL
 * @property {number} wakeGraceSeconds no new ticks for this long after wake; 0 disables
 * @property {number} topCount processes listed per "Top" section
 * @property {boolean} notify
 * @property {string[]} allowlist process names never flagged
 * @property {Override[]} overrides first match wins
 */

/** @type {Config} */
const DEFAULTS = {
  interval: 30,
  cpuThreshold: 90,
  memThreshold: 25,
  sustainSeconds: 600,
  snoozeHours: 2,
  terminateGraceSeconds: 20,
  wakeGraceSeconds: 60,
  topCount: 5,
  notify: true,
  allowlist: [],
  overrides: [],
};
const LISTS = ["allowlist", "overrides"];

/** @param {unknown} value */
const list = (value) => (Array.isArray(value) ? value : []);

/**
 * Scalars in `top` win; lists hold `top`'s entries, then `base`'s.
 * @param {Record<string, any>} base
 * @param {Record<string, any>} top
 * @returns {Record<string, any>}
 */
function merge(base, top) {
  /** @type {Record<string, any>} */
  const merged = {};
  for (const key of Object.keys(DEFAULTS)) {
    merged[key] = LISTS.includes(key)
      ? [...list(top[key]), ...list(base[key])]
      : (top[key] ?? base[key]);
  }
  return merged;
}

/** @param {unknown} value */
const positive = (value) => typeof value === "number" && value > 0;

/**
 * An interval >= sustainSeconds would leave one tick, and so no tolerance for
 * dips. Overrides may do that deliberately.
 * @param {Record<string, any>} config
 * @returns {string | null} what is wrong
 */
function problem({ interval, sustainSeconds, wakeGraceSeconds }) {
  if (!positive(interval)) return "interval must be a positive number";
  if (!positive(sustainSeconds))
    return "sustainSeconds must be a positive number";
  if (typeof wakeGraceSeconds !== "number" || wakeGraceSeconds < 0)
    return "wakeGraceSeconds must be a non-negative number";
  if (interval >= sustainSeconds)
    return `interval (${interval}) must be less than sustainSeconds (${sustainSeconds})`;
  return null;
}

/**
 * @param {string} path
 * @returns {{values: Record<string, any>, parseFailed: boolean}}
 */
function readFile(path) {
  if (!hs.fs.exists(path)) return { values: {}, parseFailed: false };
  try {
    const values = JSON.parse(hs.fs.read(path, 0, 0) ?? "");
    if (values && typeof values === "object" && !Array.isArray(values))
      return { values, parseFailed: false };
  } catch {}
  return { values: {}, parseFailed: true };
}

/**
 * Compiles each override's pattern once, so that matching a process does not.
 * A pattern that is not a valid expression matches nothing, and is reported.
 * @param {Override[]} overrides
 * @param {(pattern: string, cause: unknown) => void} onInvalid
 * @returns {Override[]}
 */
function compile(overrides, onInvalid) {
  return overrides.map((override) => {
    const { pattern } = override;
    if (!pattern) return { ...override, matcher: null };
    try {
      return { ...override, matcher: new RegExp(pattern) };
    } catch (cause) {
      onInvalid(pattern, cause);
      return { ...override, matcher: null };
    }
  });
}

/**
 * The effective config: defaults, then the file, then `overlay`. Never writes.
 * Throws if the result is invalid.
 * @param {string} path
 * @param {Record<string, any>} overlay
 * @param {(pattern: string, cause: unknown) => void} [onInvalidPattern]
 */
function resolve(path, overlay, onInvalidPattern = () => {}) {
  const { values, parseFailed } = readFile(path);
  const config = merge(merge(DEFAULTS, values), overlay);
  const error = problem(config);
  if (error) throw new Error(`invalid config at ${path}: ${error}`);
  config.overrides = compile(config.overrides, onInvalidPattern);
  return { config: /** @type {Config} */ (config), parseFailed };
}

/** @param {Config} config */
function summary(config) {
  const optional = (
    /** @type {number | undefined} */ v,
    /** @type {string} */ unit,
  ) => (v == null ? "-" : `${v}${unit}`);
  const overrides = config.overrides.map(
    (o) =>
      `${o.pattern}(cpu=${optional(o.cpuThreshold, "%")},mem=${optional(o.memThreshold, "%")},sustain=${optional(o.sustainSeconds, "s")})`,
  );
  const n = (/** @type {number} */ value) => value.toFixed(0);
  return [
    `interval=${n(config.interval)}s`,
    `cpuThreshold=${n(config.cpuThreshold)}%`,
    `memThreshold=${n(config.memThreshold)}%`,
    `sustainSeconds=${n(config.sustainSeconds)}s`,
    `snoozeHours=${n(config.snoozeHours)}`,
    `wakeGraceSeconds=${n(config.wakeGraceSeconds)}s`,
    `allowlist=[${config.allowlist.join(",")}]`,
    `overrides=[${overrides.join(";")}]`,
  ].join(" ");
}

module.exports = { merge, resolve, summary };

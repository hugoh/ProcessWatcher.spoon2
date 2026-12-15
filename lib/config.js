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

/** The settings, which are properties of the Spoon. */
const KEYS = [
  "interval",
  "cpuThreshold",
  "memThreshold",
  "sustainSeconds",
  "snoozeHours",
  "terminateGraceSeconds",
  "wakeGraceSeconds",
  "topCount",
  "notify",
  "allowlist",
  "overrides",
];

/** @param {unknown} value */
const positive = (value) => typeof value === "number" && value > 0;

/** @param {unknown} value */
const nonNegative = (value) => typeof value === "number" && value >= 0;

/**
 * What is wrong with the overrides, which may each set only some fields.
 * @param {unknown[]} overrides
 * @returns {string | null}
 */
function overridesProblem(overrides) {
  for (const [at, override] of overrides.entries()) {
    const where = `overrides[${at}]`;
    if (
      typeof override !== "object" ||
      override === null ||
      Array.isArray(override)
    )
      return `${where} must be an object`;
    const { pattern, cpuThreshold, memThreshold, sustainSeconds } =
      /** @type {Record<string, unknown>} */ (override);
    if (pattern !== undefined && typeof pattern !== "string")
      return `${where}.pattern must be a string`;
    for (const [field, value] of Object.entries({
      cpuThreshold,
      memThreshold,
      sustainSeconds,
    })) {
      if (value !== undefined && !positive(value))
        return `${where}.${field} must be a positive number`;
    }
  }
  return null;
}

/**
 * An interval >= sustainSeconds would leave one tick, and so no tolerance for
 * dips. Overrides may do that deliberately.
 * @param {Record<string, any>} config
 * @returns {string | null} what is wrong
 */
function problem(config) {
  const {
    interval,
    sustainSeconds,
    wakeGraceSeconds,
    terminateGraceSeconds,
    topCount,
    notify,
    allowlist,
    overrides,
  } = config;
  for (const field of [
    "interval",
    "sustainSeconds",
    "cpuThreshold",
    "memThreshold",
    "snoozeHours",
  ]) {
    if (!positive(config[field])) return `${field} must be a positive number`;
  }
  if (!nonNegative(wakeGraceSeconds))
    return "wakeGraceSeconds must be a non-negative number";
  if (!nonNegative(terminateGraceSeconds))
    return "terminateGraceSeconds must be a non-negative number";
  if (!Number.isInteger(topCount) || topCount < 0)
    return "topCount must be a non-negative whole number";
  if (typeof notify !== "boolean") return "notify must be true or false";
  if (
    !allowlist.every(
      (/** @type {unknown} */ entry) => typeof entry === "string",
    )
  )
    return "allowlist must hold only strings";
  const overridesError = overridesProblem(overrides);
  if (overridesError) return overridesError;
  if (interval >= sustainSeconds)
    return `interval (${interval}) must be less than sustainSeconds (${sustainSeconds})`;
  return null;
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
 * Checks the settings and compiles the overrides' patterns, leaving `values`
 * alone. Throws if a setting is invalid.
 * @param {Record<string, any>} values the Spoon, or anything holding its settings
 * @param {(pattern: string, cause: unknown) => void} [onInvalidPattern]
 * @returns {Config}
 */
function resolve(values, onInvalidPattern = () => {}) {
  /** @type {Record<string, any>} */
  const config = {};
  for (const key of KEYS) config[key] = values[key];
  for (const key of ["allowlist", "overrides"]) {
    config[key] ??= [];
    if (!Array.isArray(config[key]))
      throw new Error(`invalid settings: ${key} must be a list`);
    config[key] = [...config[key]];
  }
  const error = problem(config);
  if (error) throw new Error(`invalid settings: ${error}`);
  config.overrides = compile(config.overrides, onInvalidPattern);
  return /** @type {Config} */ (config);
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

module.exports = { resolve, summary };

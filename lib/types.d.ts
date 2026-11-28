// Names for init.js, whose docs generator can't read import() types.
type Config = import("./config.js").Config;
type Usage = import("./ps.js").Usage;
type Metric = "cpu" | "mem";
type Flag = { since: number; cpu?: number; mem?: number; pids: number[] };

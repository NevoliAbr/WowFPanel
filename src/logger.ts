const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 } as const;
type Level = keyof typeof LEVELS;

const envLevel = (process.env.LOG_LEVEL ?? "info").toLowerCase() as Level;
const threshold = LEVELS[envLevel] ?? LEVELS.info;

function ts(): string {
  return new Date().toISOString();
}

function emit(level: Level, msg: string, extra?: unknown): void {
  if (LEVELS[level] < threshold) return;
  const base = `${ts()} [${level.toUpperCase()}] ${msg}`;
  if (extra !== undefined) {
    const detail =
      extra instanceof Error
        ? `${extra.message}${extra.stack ? "\n" + extra.stack : ""}`
        : typeof extra === "string"
          ? extra
          : JSON.stringify(extra);
    console.log(`${base} ${detail}`);
  } else {
    console.log(base);
  }
}

export const log = {
  debug: (m: string, e?: unknown) => emit("debug", m, e),
  info: (m: string, e?: unknown) => emit("info", m, e),
  warn: (m: string, e?: unknown) => emit("warn", m, e),
  error: (m: string, e?: unknown) => emit("error", m, e),
};

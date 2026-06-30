/**
 * Logger padronizado para hooks git.
 * Extracao de scripts/src/utils/logger.js (legado) para independencia.
 */

const LEVELS = { debug: 0, info: 1, success: 1, warn: 2, error: 3 };

const COLORS = {
  reset: "\x1b[0m",
  dim: "\x1b[2m",
  blue: "\x1b[34m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  red: "\x1b[31m",
  cyan: "\x1b[36m",
};

function colorize(text, color) {
  if (process.env.NO_COLOR) return text;
  return `${COLORS[color] || ""}${text}${COLORS.reset}`;
}

class Logger {
  constructor(level = "info") {
    this.level = LEVELS[level] ?? LEVELS.info;
  }

  _log(level, prefix, message, color) {
    if (LEVELS[level] < this.level) return;
    const ts = colorize(new Date().toISOString().split("T")[1].split(".")[0], "dim");
    console.log(`${ts} ${colorize(prefix, color)} ${message}`);
  }

  debug(msg) { this._log("debug", "[DEBUG]", msg, "dim"); }
  info(msg) { this._log("info", "[INFO ]", msg, "blue"); }
  success(msg) { this._log("success", "[ OK  ]", msg, "green"); }
  warn(msg) { this._log("warn", "[WARN ]", msg, "yellow"); }
  error(msg) { this._log("error", "[ERROR]", msg, "red"); }

  static silent() { return new Logger("error"); }
}

const defaultLogger = new Logger();

module.exports = { Logger, defaultLogger };

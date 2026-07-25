// Stub for @utils/Logger — collects output instead of writing to the console.

export const __logs = [];

export class Logger {
    constructor(name) {
        this.name = name;
    }
    log(...args) { __logs.push(["log", ...args]); }
    info(...args) { __logs.push(["info", ...args]); }
    warn(...args) { __logs.push(["warn", ...args]); }
    error(...args) { __logs.push(["error", ...args]); }
    debug(...args) { __logs.push(["debug", ...args]); }
}

// Safe API errors (Phase 2.6, R2). Before this, many routes answered `res.status(500).json({ error: error.message })`, so a database
// failure sent text such as `relation "users" does not exist` (or a constraint name, a connection address, a file path) to the browser.
//
// What the browser now receives:
//   * 500 (an unexpected failure): always a generic message plus a reference number. Never the original text.
//   * Any other error status (400, 403, 404, 409, 502 ...): the route's own message is KEPT (validation messages, "not found",
//     deliberate "the AI is busy" notices) UNLESS it contains SQL / driver text, connection details, credentials, a stack trace or a
//     file path; then it is replaced by a plain message for that status.
//   * Fields that only ever hold internals (stack, sql, detail, hint, constraint ...) are removed from error bodies.
// What the server log keeps: one line per failure with the reference number, status, route and the message with secrets redacted.
import crypto from "node:crypto";

const PATTERNS = [
  // database engine text
  /\b(relation|table|column|constraint|index|sequence|function|schema|role|database|type) "[^"]*"/i,
  /\b(does not exist|already exists)\b.*\b(relation|column|table|database|role)\b|\b(relation|column|table|database|role)\b.*\b(does not exist|already exists)\b/i,
  /\bviolates (unique|foreign key|not-null|check|exclusion) constraint\b/i,
  /\bnull value in column\b/i,
  /\binvalid input syntax for (type )?\w+/i,
  /\bsyntax error at or near\b/i,
  /\bcurrent transaction is aborted\b|\bdeadlock detected\b|\bcould not serialize access\b|\bterminating connection\b|\bremaining connection slots\b|\bconnection terminated\b/i,
  /\bpassword authentication failed\b|\bno pg_hba\.conf entry\b|\bpermission denied for (table|relation|schema|database)\b/i,
  /\b(SELECT|INSERT INTO|UPDATE|DELETE FROM|ALTER TABLE|CREATE TABLE|DROP TABLE)\b[\s\S]{0,200}\b(FROM|SET|VALUES|WHERE|ADD|COLUMN)\b/,
  // connection details
  /\b(ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|EPIPE)\b/,
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s/@:]+:[^\s/@]*@/i,
  /\bpostgres(ql)?:\/\//i,
  /\b\d{1,3}(\.\d{1,3}){3}:\d{2,5}\b/,
  // credentials
  /\b(api[_-]?key|secret|token|passw(or)?d|authorization|private[_-]?key)\b\s*[=:]\s*\S+/i,
  /AIza[0-9A-Za-z_-]{20,}/,
  /\bsk-[A-Za-z0-9_-]{16,}/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/i,
  // stack traces and file paths
  /\n\s+at\s+\S+[^\n]*:\d+:\d+\)?/,
  /\bat\s+[^\s(]+\s+\([^)]*:\d+:\d+\)/,
  /(?:^|[\s"'(=])(?:\/(?:home|usr|var|opt|app|srv|root|etc|tmp|mnt|workspace|Users)\/[^\s"')]+|[A-Za-z]:\\[^\s"')]+|file:\/\/\/[^\s"')]+)/,
  /\bnode_modules\b/,
];

export const looksSensitive = (text) => typeof text === "string" && PATTERNS.some((p) => p.test(text));

// for the server log: keeps the message readable, removes the values that must never be written down
export function redactForLog(text, max = 400) {
  return String(text ?? "")
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"']+/gi, "[url-redacted]")
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, "[key-redacted]")
    .replace(/\bsk-[A-Za-z0-9_-]{16,}/g, "[key-redacted]")
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}(\.[A-Za-z0-9_-]*)?/g, "[token-redacted]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [redacted]")
    .replace(/\b(api[_-]?key|secret|token|passw(or)?d|authorization|private[_-]?key)(\s*[=:]\s*)\S+/gi, "$1$3[redacted]")
    .replace(/\b\d{1,3}(\.\d{1,3}){3}(:\d+)?\b/g, "[address-redacted]")
    .replace(/\n\s+at\s.*$/gms, " [stack omitted]")
    .slice(0, max);
}

const INTERNAL_FIELDS = ["stack", "sql", "internalQuery", "routine", "severity", "constraint", "where", "hint", "detail", "trace"];
export const genericServerMessage = (id) => `Something went wrong on our side. Please try again; if it keeps happening, quote reference ${id}.`;
const REPLACEMENTS = {
  400: "That request could not be processed. Please check what you entered and try again.",
  401: "Please log in to continue.",
  403: "You don't have access to do that.",
  404: "That could not be found.",
  409: "That conflicts with the current state. Please refresh and try again.",
  413: "That request is too large.",
};
const replacementFor = (status) => REPLACEMENTS[status] ?? (status >= 500 ? "A service this feature depends on is not available right now. Please try again in a minute." : "That request could not be completed.");

export function newRequestId() { return crypto.randomBytes(5).toString("hex"); }

// returns { body, original } where `original` is the unsafe text that was hidden (for the log), or null when nothing was hidden
export function sanitiseErrorBody(status, body, id) {
  if (status < 400 || body === null || typeof body !== "object" || Array.isArray(body)) return { body, original: null };
  let original = null;
  const next = { ...body };
  for (const key of INTERNAL_FIELDS) if (key in next) { original ??= String(next[key] ?? ""); delete next[key]; }
  for (const key of ["error", "message"]) {
    if (typeof next[key] !== "string") continue;
    if (status === 500) { original = next[key]; next[key] = genericServerMessage(id); }
    else if (looksSensitive(next[key])) { original = next[key]; next[key] = status >= 500 ? `${replacementFor(status)} (reference ${id})` : replacementFor(status); }
  }
  if (status >= 500 && original !== null) next.requestId = id;
  return { body: next, original };
}

// Middleware: gives every request a reference number and wraps res.json / res.send so error bodies are sanitised on the way out.
export function createErrorSanitiser({ log = defaultLog } = {}) {
  return function errorSanitiser(req, res, next) {
    const id = newRequestId();
    req.requestId = id;
    res.setHeader("X-Request-Id", id);
    const report = (status, original) => log({ requestId: id, status, method: req.method, path: String(req.originalUrl ?? req.url ?? "").split("?")[0].slice(0, 160), message: redactForLog(original) });
    const json = res.json.bind(res);
    res.json = (body) => {
      const { body: safe, original } = sanitiseErrorBody(res.statusCode, body, id);
      if (original !== null) report(res.statusCode, original);
      res.sanitised = true;
      return json(safe);
    };
    const send = res.send.bind(res);
    res.send = (body) => {
      if (res.sanitised || typeof body !== "string" || res.statusCode < 400) return send(body);
      const type = String(res.getHeader("Content-Type") ?? "");
      if (res.statusCode === 500) { report(500, body); return send(type.includes("html") ? "Something went wrong on our side. Please try again." : genericServerMessage(id)); }
      if (looksSensitive(body)) { report(res.statusCode, body); return send(replacementFor(res.statusCode)); }
      return send(body);
    };
    next();
  };
}

// Last in the chain: catches thrown errors (including async ones) and body-parser failures.
export function createErrorHandler({ log = defaultLog } = {}) {
  // eslint-disable-next-line no-unused-vars
  return function errorHandler(error, req, res, next) {
    const id = req.requestId ?? newRequestId();
    if (res.headersSent) { res.end(); return; }
    let status = Number(error?.status ?? error?.statusCode);
    if (!Number.isInteger(status) || status < 400 || status > 599) status = 500;
    log({ requestId: id, status, method: req.method, path: String(req.originalUrl ?? req.url ?? "").split("?")[0].slice(0, 160), name: error?.name, code: typeof error?.code === "string" ? error.code : undefined, message: redactForLog(error?.message) });
    res.setHeader("X-Request-Id", id);
    if (error?.type === "entity.parse.failed") { res.status(400).json({ error: "The request body is not valid JSON." }); return; }
    if (error?.type === "entity.too.large") { res.status(413).json({ error: "That request is too large." }); return; }
    if (status === 500) { res.status(500).json({ error: genericServerMessage(id), requestId: id }); return; }
    // a client-error status carries its own message only if it is safe to show
    const message = typeof error?.message === "string" && !looksSensitive(error.message) ? error.message : replacementFor(status);
    res.status(status).json({ error: message });
  };
}

function defaultLog(entry) {
  const { requestId, status, method, path, name, code, message } = entry;
  console.error(`[${requestId}] ${status} ${method} ${path}${name ? ` ${name}` : ""}${code ? ` (${code})` : ""}: ${message}`);
}

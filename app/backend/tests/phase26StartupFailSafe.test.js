// Phase 2.6 (R3): the REAL server refuses to start when its production configuration is missing or unsafe, before it opens a port
// or touches the database. (Each run starts server.js in a child process with a cleaned environment and watches it exit.)
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

function run(env) {
  return new Promise((resolve) => {
    const clean = { PATH: process.env.PATH, HOME: process.env.HOME, PORT: "0", ...env }; // no DATABASE_URL, no AI keys, nothing else inherited
    const child = spawn(process.execPath, ["server.js"], { cwd: dir, env: clean, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { out += d; });
    const timer = setTimeout(() => { child.kill("SIGKILL"); resolve({ code: "timeout", out }); }, 30000);
    child.on("exit", (code) => { clearTimeout(timer); resolve({ code, out }); });
  });
}

const CASES = [
  ["NODE_ENV not set and no FRONTEND_URL", {}, /NODE_ENV is not set/],
  ["NODE_ENV=production without FRONTEND_URL", { NODE_ENV: "production" }, /FRONTEND_URL is not set/],
  ["NODE_ENV misspelled", { NODE_ENV: "prod" }, /FRONTEND_URL is not set/],
  ["production with an http FRONTEND_URL", { NODE_ENV: "production", FRONTEND_URL: "http://app.example.test" }, /https/],
  ["production with a wildcard in TRUSTED_ORIGINS", { NODE_ENV: "production", FRONTEND_URL: "https://app.example.test", TRUSTED_ORIGINS: "*" }, /TRUSTED_ORIGINS/],
];

for (const [name, env, pattern] of CASES) {
  test(`the real server exits with an error and a clear message: ${name}`, async () => {
    const { code, out } = await run(env);
    assert.equal(code, 1, out.slice(-400));
    assert.match(out, /FilmyBase cannot start/);
    assert.match(out, pattern);
    assert.doesNotMatch(out, /Backend server running/);
  });
}

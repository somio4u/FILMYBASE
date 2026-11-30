// Phase 2.6 (R2): API errors are consistent and sanitised. No SQL, connection details, credentials, stack traces or file paths
// reach the browser; useful validation messages and correct status codes are kept; the server log keeps a safe diagnostic line.
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import "express-async-errors";
import { FAKE, makeDb } from "./phase2Fixtures.js";
import { createErrorHandler, createErrorSanitiser, looksSensitive, redactForLog } from "../errorSanitiser.js";

const db = makeDb();
test.after(() => db.end());

async function serve(routes) {
  const logs = [];
  const log = (entry) => logs.push(entry);
  const app = express();
  app.use(createErrorSanitiser({ log }));
  app.use(express.json({ limit: "1kb" }));
  routes(app);
  app.use(createErrorHandler({ log }));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, logs, close: () => server.close() };
}
const asText = async (r) => ({ status: r.status, type: r.headers.get("content-type") ?? "", text: await r.text(), id: r.headers.get("x-request-id") });

test("the detector recognises SQL, driver, connection, credential, stack and path text, and leaves ordinary messages alone", () => {
  for (const bad of [
    'relation "users" does not exist',
    'column "password_hash" of relation "users" does not exist',
    'duplicate key value violates unique constraint "users_username_key"',
    'null value in column "name" violates not-null constraint',
    'invalid input syntax for type integer: "abc"',
    'syntax error at or near "FROM"',
    "SELECT * FROM users WHERE id = $1",
    "connect ECONNREFUSED 10.0.0.5:5432",
    `getaddrinfo ENOTFOUND db.example.test`,
    FAKE.dsn,
    `password authentication failed for user "app"`,
    `Invalid key ${FAKE.key}`,
    `Authorization: Bearer ${"a".repeat(30)}`,
    "TypeError: x is not a function\n    at doThing (/app/server.js:10:5)",
    "ENOENT: no such file or directory, open '/home/user/FILMYBASE/app/backend/.env'",
    "Cannot find module 'C:\\Users\\bob\\app\\x.js'",
  ]) assert.equal(looksSensitive(bad), true, `should flag: ${bad.slice(0, 60)}`);
  for (const ok of [
    "A character name is required.", "You don't have access to this project.", "Project not found.", "Only a failed run can be resumed.",
    "The interval has to go after a beat that has another beat following it.", "Write the story idea first.", "Scene 3 of 5 could not be written; try again in a minute.",
    "This action needs a login.", "That username is already taken.", "The relationship between the two characters is unclear.",
  ]) assert.equal(looksSensitive(ok), false, `should keep: ${ok}`);
});

test("redactForLog removes connection strings and credential values but keeps the shape of the message", () => {
  const out = redactForLog(`failed ${FAKE.dsn} with key ${FAKE.key} and ${FAKE.skKey}`);
  for (const secret of [FAKE.dsn, FAKE.key, FAKE.skKey, "hunter2"]) assert.equal(out.includes(secret), false);
  assert.match(out, /failed/);
});

test("a real database error (missing table) never reaches the browser, in any shape the routes send it", async () => {
  const { base, logs, close } = await serve((app) => {
    app.post("/a", async (req, res) => { try { await db.query("SELECT * FROM phase26_missing_table_xyz"); } catch (e) { res.status(500).json({ error: e.message }); } });
    app.post("/b", async () => { await db.query("SELECT * FROM phase26_missing_table_xyz WHERE id = $1", [1]); });
    app.post("/c", async (req, res) => { try { await db.query("SELECT 1 FROM phase26_missing_table_xyz"); } catch (e) { res.status(502).json({ error: e.message, stack: e.stack, detail: e.detail, sql: "SELECT 1" }); } });
    app.post("/d", async (req, res) => { try { await db.query("SELECT 1 FROM phase26_missing_table_xyz"); } catch (e) { res.status(400).json({ error: `Could not save: ${e.message}` }); } });
    app.post("/e", async (req, res) => { try { await db.query("SELECT 1 FROM phase26_missing_table_xyz"); } catch (e) { res.status(500).send(e.message); } });
    app.get("/f", async (req, res) => { try { await db.query("SELECT 1 FROM phase26_missing_table_xyz"); } catch (e) { res.status(500).json({ message: e.message, error: "Failed" }); } });
  });
  try {
    for (const [method, url] of [["POST", "/a"], ["POST", "/b"], ["POST", "/c"], ["POST", "/d"], ["POST", "/e"], ["GET", "/f"]]) {
      const r = await asText(await fetch(`${base}${url}`, { method }));
      assert.ok(r.status >= 400, url);
      for (const leak of ["phase26_missing_table_xyz", "does not exist", "relation", "SELECT", "stack", "node_modules", "pg/lib", "/home/"]) {
        assert.equal(r.text.toLowerCase().includes(leak.toLowerCase()), false, `${url} leaked "${leak}": ${r.text.slice(0, 120)}`);
      }
      assert.ok(r.id, `${url} carries a request id`);
    }
    assert.ok(logs.length >= 6 && logs.every((l) => l.requestId));
    assert.ok(logs.some((l) => /phase26_missing_table_xyz/.test(l.message)), "the safe diagnostic log still says what went wrong (without secrets)");
  } finally { close(); }
});

test("status codes and useful messages are preserved; unexpected 500s are generic with a request id", async () => {
  const { base, close } = await serve((app) => {
    app.post("/v", (req, res) => res.status(400).json({ error: "A character name is required." }));
    app.post("/f", (req, res) => res.status(403).json({ error: "You don't have access to this project." }));
    app.get("/n", (req, res) => res.status(404).json({ error: "Project not found." }));
    app.post("/c", (req, res) => res.status(409).json({ error: "Another job is already running.", code: "job_running" }));
    app.post("/ai", (req, res) => res.status(502).json({ error: "The AI is busy right now. Please try again in a minute." }));
    app.post("/boom", (req, res) => res.status(500).json({ error: "Cannot read properties of undefined (reading 'scenes')" }));
    app.post("/throw", async () => { throw new TypeError("x.map is not a function"); });
    app.post("/throw-status", async () => { throw Object.assign(new Error("Scene 9 does not exist in this project."), { status: 404 }); });
  });
  try {
    const j = async (m, u) => { const r = await fetch(`${base}${u}`, { method: m }); return { status: r.status, body: await r.json(), id: r.headers.get("x-request-id") }; };
    assert.deepEqual((await j("POST", "/v")).body, { error: "A character name is required." });
    assert.equal((await j("POST", "/f")).status, 403);
    assert.deepEqual((await j("GET", "/n")).body, { error: "Project not found." });
    assert.deepEqual((await j("POST", "/c")).body, { error: "Another job is already running.", code: "job_running" });
    const ai = await j("POST", "/ai");
    assert.equal(ai.status, 502);
    assert.equal(ai.body.error, "The AI is busy right now. Please try again in a minute.", "a deliberate provider message is kept");
    for (const u of ["/boom", "/throw"]) {
      const r = await j("POST", u);
      assert.equal(r.status, 500);
      assert.equal(r.body.error, "Something went wrong on our side. Please try again; if it keeps happening, quote reference " + r.id + ".");
      assert.equal(r.body.requestId, r.id);
    }
    const t = await j("POST", "/throw-status");
    assert.equal(t.status, 404, "an error that carries a client status keeps it");
  } finally { close(); }
});

test("malformed or oversized request bodies get plain, safe messages (never a stack trace)", async () => {
  const { base, close } = await serve(() => {});
  try {
    const bad = await fetch(`${base}/anything`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{not json" });
    const badText = await bad.text();
    assert.equal(bad.status, 400);
    assert.match(JSON.parse(badText).error, /not valid JSON/i);
    assert.equal(/SyntaxError|at JSON|node_modules|body-parser/i.test(badText), false);
    const big = await fetch(`${base}/anything`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ x: "a".repeat(5000) }) });
    assert.equal(big.status, 413);
    assert.equal(/PayloadTooLarge|node_modules/i.test(await big.text()), false);
  } finally { close(); }
});

test("secrets inside an error never reach the browser or the server log", async () => {
  const { base, logs, close } = await serve((app) => {
    app.post("/leaky", async () => { throw new Error(`could not reach ${FAKE.dsn} using ${FAKE.key}`); });
  });
  try {
    const r = await asText(await fetch(`${base}/leaky`, { method: "POST" }));
    assert.equal(r.status, 500);
    for (const secret of [FAKE.dsn, FAKE.key, "hunter2", "postgres://"]) {
      assert.equal(r.text.includes(secret), false);
      assert.equal(JSON.stringify(logs).includes(secret), false, "secrets are redacted from the server log too");
    }
  } finally { close(); }
});

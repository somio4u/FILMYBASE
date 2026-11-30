// Phase 2.6 (R1): a GET request must never start AI, start background work or change saved data.
// server.js cannot be imported in a test (it starts the server), so this reads the route code as text and fails if any
// `app.get(...)` handler contains an AI call, a known background starter or a database write. It is a tripwire for new
// mistakes; the behaviour of each repaired route is also tested directly in the other phase26 test files.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const files = fs.readdirSync(dir).filter((f) => f.endsWith(".js"));

const FORBIDDEN = [
  [/\bgenerate(Json)?Content(WithRetry)?\s*\(/, "an AI model call"],
  [/\bai\.models\./, "an AI model call"],
  [/\bgenerate[A-Z]\w*\(/, "a generate… call (AI)"],
  [/\b(?:fill(?!Color|Opacity|Background)|backfill|classify(?!CrewDepartment)|translate|retell|retold)[A-Z]\w*\(/, "a fill/backfill/classify/translate call (AI or write)"],
  [/\btriggerScriptBreakdownAutoBackfill\s*\(/, "the script-breakdown AI backfill"],
  [/\b(startAutoProduction|startJob|beginJob|runAutoPipeline|startDraftPipeline)\s*\(/, "a background job start"],
  [/\bINSERT\s+INTO\b/i, "a database INSERT"],
  [/\bUPDATE\s+[a-z_]+\s+SET\b/i, "a database UPDATE"],
  [/\bDELETE\s+FROM\b/i, "a database DELETE"],
];

// Each entry is a GET that is allowed to write, and why. Keep this list short and justified.
const ALLOWED = new Map([
  // Google redirects the browser back here with ?code=..., so it has to be a GET. It is protected by a one-time `state`
  // value tied to the signed-in admin (tested in phase26OAuth.test.js).
  ["/api/auth/google/callback", ["a database INSERT", "a database DELETE"]],
]);

// A route starts at `app.get(` and ends at the first later line made only of the same indentation and `});` / `}));`
// (or on its own line when it is a one-liner). This keeps helper functions written between routes out of the scan.
function getRoutes() {
  const found = [];
  for (const file of files) {
    const lines = fs.readFileSync(path.join(dir, file), "utf8").split("\n");
    lines.forEach((first, start) => {
      const m0 = first.match(/^(\s*)app\.get\(\s*([^,]+),/); // the route may be a literal, a template or a variable (designerBase, packetRoutes("/current"), base)
      if (!m0) return;
      const m = [m0[0], m0[1], "", m0[2].trim().replace(/^["'`]|["'`]$/g, "")];
      const closer = new RegExp(`^${m[1]}\\}\\)+;\\s*$`);
      let end = start;
      if (!/\)+;\s*$/.test(first) || (first.match(/\{/g) ?? []).length !== (first.match(/\}/g) ?? []).length) {
        end = start + 1;
        while (end < lines.length && !closer.test(lines[end])) end += 1;
      }
      found.push({ file, route: m[3], body: lines.slice(start, end + 1).filter((l) => !/^\s*\/\//.test(l)).join("\n"), line: start + 1 });
    });
  }
  return found;
}

// ONE level of helpers: a GET handler that calls a top-level function of its own file is also checked through that function.
function topLevelFunctions(file) {
  const lines = fs.readFileSync(path.join(dir, file), "utf8").split("\n");
  const map = new Map();
  lines.forEach((line, i) => {
    const m = line.match(/^(?:export )?(?:async )?function\s+([A-Za-z0-9_$]+)\s*\(/);
    if (!m) return;
    let end = i;
    while (end + 1 < lines.length && !/^\}/.test(lines[end])) end += 1;
    map.set(m[1], lines.slice(i, end + 1).filter((l) => !/^\s*\/\//.test(l)).join("\n"));
  });
  return map;
}

test("the scan finds the GET routes (guards against the scanner silently matching nothing)", () => {
  assert.ok(getRoutes().length > 160, `expected 160+ GET routes, found ${getRoutes().length}`);
});

test("no GET handler calls AI, starts background work or writes to the database", () => {
  const problems = [];
  for (const r of getRoutes()) {
    const allowed = ALLOWED.get(r.route) ?? [];
    for (const [pattern, label] of FORBIDDEN) {
      if (pattern.test(r.body) && !allowed.includes(label)) problems.push(`${r.file}:${r.line} GET ${r.route} contains ${label}`);
    }
  }
  assert.deepEqual(problems, []);
});

// Helpers that were read and are fine for a GET to call (each with the reason).
const HELPER_OK = new Map([
  ["classifyCrewDepartment", "a plain lookup by role name; the name only looks like the AI classifiers"],
  ["getGoogleAccessToken", "refreshes the short-lived Google Contacts access token in the integration's own token row; no project content, no billing"],
]);

// The scan follows helper calls inside the same file, up to 4 levels deep, so a route cannot reach the AI or a write through a helper of a helper.
test("no GET handler reaches AI, background work or a database write through helpers in its own file", () => {
  const problems = [];
  const byFile = new Map();
  for (const r of getRoutes()) {
    if (!byFile.has(r.file)) byFile.set(r.file, topLevelFunctions(r.file));
    const helpers = byFile.get(r.file);
    const allowedHere = ALLOWED.get(r.route) ?? [];
    const seen = new Set();
    const walk = (body, chain, depth) => {
      for (const name of new Set([...body.matchAll(/\b([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/g)].map((m) => m[1]))) {
        if (!helpers.has(name) || HELPER_OK.has(name) || seen.has(name)) continue;
        seen.add(name);
        const text = helpers.get(name);
        for (const [pattern, label] of FORBIDDEN) {
          if (pattern.test(text) && !allowedHere.includes(label)) problems.push(`${r.file}:${r.line} GET ${r.route} -> ${[...chain, name].join("() -> ")}() contains ${label}`);
        }
        if (depth < 4) walk(text, [...chain, name], depth + 1);
      }
    };
    walk(r.body, [], 1);
  }
  assert.deepEqual(problems, []);
});

test("the screenplay download: GET never translates (needs-translation is a plain 409), POST is the explicit translating step", () => {
  const server = fs.readFileSync(path.join(dir, "server.js"), "utf8");
  assert.match(server, /app\.get\("\/api\/auto-pipeline\/:id\/screenplay-pdf", requireLogin, fullScreenplayDownload\("pdf"\)\)/);
  assert.match(server, /app\.post\("\/api\/auto-pipeline\/:id\/screenplay-pdf", requireLogin, fullScreenplayTranslatedDownload\("pdf"\)\)/);
  assert.match(server, /app\.get\("\/api\/auto-pipeline\/:id\/screenplay-docx", requireLogin, fullScreenplayDownload\("docx"\)\)/);
  assert.match(server, /app\.post\("\/api\/auto-pipeline\/:id\/screenplay-docx", requireLogin, fullScreenplayTranslatedDownload\("docx"\)\)/);
  // the fetch helpers no longer accept a language at all, so nothing that reads a screenplay can translate by accident
  assert.match(server, /async function fetchSceneListScreenplayData\(sceneListId\) \{/);
  assert.match(server, /async function fetchAutoPipelineScreenplayData\(runId\) \{/);
  const body = server.slice(server.indexOf("async function fetchSceneListScreenplayData"), server.indexOf("async function fetchSceneListScreenplayData") + 1800);
  assert.doesNotMatch(body.slice(0, body.indexOf("\n}\n")), /translateScreenplay/);
});

// Reading names: in a screenplay that uses the role names FATHER / MOTHER / CHILD as character names, the READING version shows natural words
// (ବାପା / ମା / ପୁଅ in Odia, बापा / माँ / बेटे in Hindi). The stored screenplay never changes: analysis, image generation, shot division and the normal
// downloads keep using the real names. The reading version exists only on screen and in downloads that ask for it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DEFAULT_READING_NAMES, applyReadingNames, parseReadingNames, readingElements, readingContent } from "../readingNames.js";
import * as frontend from "../../frontend/src/readingNames.js";

const src = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("Odia: the names become natural words and the Odia ending that was attached to them stays attached", () => {
  const map = DEFAULT_READING_NAMES;
  assert.equal(applyReadingNames("CLOSE UP: MOTHER, କାନ୍ଦି କାନ୍ଦି, CHILDର ମୁହଁ ଲୁଚେଇ ଦେଉଛନ୍ତି। FATHER ସେମାନଙ୍କ ସାମ୍ନାରେ ଠିଆ ହୋଇଛନ୍ତି।", map, "or"),
    "CLOSE UP: ମା, କାନ୍ଦି କାନ୍ଦି, ପୁଅର ମୁହଁ ଲୁଚେଇ ଦେଉଛନ୍ତି। ବାପା ସେମାନଙ୍କ ସାମ୍ନାରେ ଠିଆ ହୋଇଛନ୍ତି।");
  assert.equal(applyReadingNames("ଗୋଟିଏ SHADOW-SOLDIER FATHERଙ୍କ ପାଖକୁ ଆସୁଛି।", map, "or"), "ଗୋଟିଏ SHADOW-SOLDIER ବାପାଙ୍କ ପାଖକୁ ଆସୁଛି।", "other names are not touched");
  assert.equal(applyReadingNames("MOTHERଙ୍କ ହାତ ଥରୁଛି। ସେ CHILDକୁ ଟାଣି ନେଉଛନ୍ତି।", map, "or"), "ମାଙ୍କ ହାତ ଥରୁଛି। ସେ ପୁଅକୁ ଟାଣି ନେଉଛନ୍ତି।");
});

test("Hindi uses the Hindi words; English is never changed", () => {
  assert.equal(applyReadingNames("FATHER अपने CHILD को गले लगाता है। MOTHER रोती है।", DEFAULT_READING_NAMES, "hi"), "बापा अपने बेटे को गले लगाता है। माँ रोती है।");
  assert.equal(applyReadingNames("FATHER holds the CHILD.", DEFAULT_READING_NAMES, "en"), "FATHER holds the CHILD.");
});

test("only the exact capital word is replaced: other names, longer words, lower case and compound names are left alone", () => {
  const map = DEFAULT_READING_NAMES;
  for (const same of ["FATHERLY care", "GODFATHER ଆସିଛି", "father ଆସିଛି", "FATHER-IN-LAW ଆସିଛି", "STEPFATHER ଆସିଛି", "RAHUL ଆସିଛି", "CHILDREN ଖେଳୁଛନ୍ତି"]) assert.equal(applyReadingNames(same, map, "or"), same, same);
  assert.equal(applyReadingNames(undefined, map, "or"), undefined);
  assert.equal(applyReadingNames("", map, "or"), "");
});

test("a screenplay's elements are rewritten for reading: action text, the speaker's cue, parentheticals and the cast list; the input is never changed", () => {
  const content = {
    dialogueLanguage: "or",
    elements: [
      { type: "action", character: "", text: "MID CLOSE UP:" },
      { type: "action", character: "", text: "FATHERଙ୍କ ମୁହଁ ଶାନ୍ତ।" },
      { type: "dialogue", character: "FATHER", characterModifier: "none", parenthetical: "CHILDକୁ ଚାହିଁ", text: "ଡରନା, ମୁଁ ଅଛି।" },
      { type: "transition", character: "", text: "CUT TO:" },
    ],
    charactersPresent: ["FATHER", "MOTHER", "RAHUL"],
  };
  const frozen = JSON.stringify(content);
  const r = readingContent(content, DEFAULT_READING_NAMES);
  assert.deepEqual(r.elements.map((e) => e.text), ["MID CLOSE UP:", "ବାପାଙ୍କ ମୁହଁ ଶାନ୍ତ।", "ଡରନା, ମୁଁ ଅଛି।", "CUT TO:"], "camera labels and transitions are untouched");
  assert.equal(r.elements[2].character, "ବାପା");
  assert.equal(r.elements[2].parenthetical, "ପୁଅକୁ ଚାହିଁ");
  assert.deepEqual(r.charactersPresent, ["ବାପା", "ମା", "RAHUL"]);
  assert.equal(JSON.stringify(content), frozen, "the stored screenplay is not modified");
  assert.deepEqual(readingContent({ dialogueLanguage: "en", elements: content.elements }, DEFAULT_READING_NAMES).elements, content.elements, "English: unchanged");
  assert.equal(readingElements(null, DEFAULT_READING_NAMES, "or").length, 0);
});

test("the names can be changed per request: a custom list is checked and merged over the defaults; bad input is ignored", () => {
  const custom = parseReadingNames(JSON.stringify({ FATHER: { or: "ବାପାଜୀ" }, UNCLE: { or: "କାକା", hi: "चाचा" } }));
  assert.equal(applyReadingNames("FATHER, UNCLE, MOTHER", custom, "or"), "ବାପାଜୀ, କାକା, ମା");
  for (const bad of ["not json", "[]", "null", JSON.stringify({ "lower": { or: "x" } }), JSON.stringify({ FATHER: "x" }), JSON.stringify({ FATHER: { or: 5 } }), JSON.stringify({ FATHER: { or: "<script>" } }), undefined, ""]) {
    assert.deepEqual(parseReadingNames(bad), DEFAULT_READING_NAMES, `ignored: ${String(bad).slice(0, 30)}`);
  }
  const many = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`NAME${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}`, { or: "x" }]));
  assert.deepEqual(parseReadingNames(JSON.stringify(many)), DEFAULT_READING_NAMES, "too many entries: ignored");
});

test("the screen's copy of the module behaves exactly like the server's", () => {
  const samples = ["MOTHER, CHILDର FATHERଙ୍କ", "FATHER-IN-LAW GODFATHER FATHER", "plain text"];
  for (const lang of ["or", "hi", "en"]) for (const s of samples) assert.equal(frontend.applyReadingNames(s, frontend.DEFAULT_READING_NAMES, lang), applyReadingNames(s, DEFAULT_READING_NAMES, lang));
  assert.deepEqual(frontend.DEFAULT_READING_NAMES, DEFAULT_READING_NAMES);
});

test("downloads: the reading version is a separate, clearly named file that only an explicit request produces; the normal downloads still use the real names", () => {
  const server = src("server.js");
  for (const route of ["/api/scene-lists/:id/screenplay-pdf", "/api/scene-lists/:id/director-screenplay"]) {
    const body = server.slice(server.indexOf(`app.get("${route}"`), server.indexOf(`app.get("${route}"`) + 3600);
    assert.match(body, /req\.query\.reading === "1"/, route);
    assert.match(body, /applyReadingToScenes\(data\.scenesByEpisode/, route);
    assert.match(body, /-reading/, `${route}: the file name says it is the reading version`);
  }
  assert.match(server, /function applyReadingToScenes\(scenesByEpisode, names\)/);
  // production never asks for it: only server.js (the two download routes) and the screen use the module
  for (const f of fs.readdirSync(new URL("../", import.meta.url)).filter((n) => n.endsWith(".js") && n !== "server.js" && n !== "readingNames.js")) assert.doesNotMatch(src(f), /readingNames/, f);
});

test("the screen: a remembered switch changes only what is shown; the reading download buttons are separate from the normal ones", () => {
  const app = fs.readFileSync(new URL("../../frontend/src/App.jsx", import.meta.url), "utf8");
  assert.match(app, /function useReadingNames\(\)/);
  assert.match(app, /renderElements\(elements, dialogueLanguage\) \{\s*return \(readingOn \? readingElements\(elements, DEFAULT_READING_NAMES, dialogueLanguage\) : elements\)/);
  assert.match(app, /renderElements\(d\.elements, d\.dialogueLanguage\)/);
  assert.match(app, /pdfUrl=\{`\$\{episodeUrl\}reading=1`\}/);
  assert.match(app, /pdfUrl=\{`\$\{base\}\?reading=1`\}/);
  // the normal download buttons still point at the plain URLs
  assert.match(app, /pdfUrl=\{episodeUrl\}/);
  assert.match(app, /pdfUrl=\{base\}\n/);
  // AI Movie: reading names change the displayed lines only (Hindi), never the saved blocks
  assert.match(app, /readingText\(aiMovieReadingOn, block\.line\?\.\[aiMovieLanguage\]/);
});

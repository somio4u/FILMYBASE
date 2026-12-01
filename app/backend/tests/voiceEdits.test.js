import test from "node:test";
import assert from "node:assert/strict";
import { applyVoiceEdits, cleanEdits } from "../voiceEdits.js";

const el = (type, character, text) => ({ type, character, characterModifier: "none", parenthetical: "", text });
const scene = [el("action", "", "Night. The square is lit."), el("dialogue", "OLD DEVOTEE", "Jaya Maa Kali!"), el("dialogue", "ELDER PRIEST", "The night is long."), el("action", "", "The priest nods.")];

test("a plain insert still works (after the line the writer named)", () => {
  const out = applyVoiceEdits(scene, { insert: [el("dialogue", "meera", "Who is there?")], insertAfter: 2 });
  assert.deepEqual(out.elements.map((e) => e.text), ["Night. The square is lit.", "Jaya Maa Kali!", "Who is there?", "The night is long.", "The priest nods."]);
  assert.equal(out.elements[2].character, "MEERA");
  assert.equal(out.counts.added, 1);
});

test("change a dialogue by its line number; delete a line; the other lines are untouched", () => {
  const out = applyVoiceEdits(scene, { insert: [], edits: [{ action: "replace", line: 3, text: "The day is long.", character: "" }, { action: "delete", line: 4 }] });
  assert.deepEqual(out.elements.map((e) => e.text), ["Night. The square is lit.", "Jaya Maa Kali!", "The day is long."]);
  assert.deepEqual(out.counts, { added: 0, changed: 1, removed: 1, rewrote: false });
});

test("remove a character from the scene: every line they speak goes; renaming keeps the lines", () => {
  const removed = applyVoiceEdits(scene, { edits: [{ action: "remove_character", character: "elder priest" }] });
  assert.equal(removed.elements.filter((e) => e.character === "ELDER PRIEST").length, 0);
  assert.equal(removed.counts.removed, 1);
  assert.deepEqual(removed.removedCharacters, ["ELDER PRIEST"]);
  const renamed = applyVoiceEdits(scene, { edits: [{ action: "rename_character", character: "OLD DEVOTEE", to: "Jagannath" }] });
  assert.equal(renamed.elements[1].character, "JAGANNATH");
  assert.equal(renamed.elements[1].text, "Jaya Maa Kali!");
});

test("rewriting the whole scene replaces it; speakers that vanished are reported", () => {
  const out = applyVoiceEdits(scene, { rewritten: [el("action", "", "Day. The square is busy."), el("dialogue", "OLD DEVOTEE", "Jaya Maa Kali!")] });
  assert.equal(out.counts.rewrote, true);
  assert.equal(out.elements.length, 2);
  assert.deepEqual(out.removedCharacters, ["ELDER PRIEST"]);
});

test("bad edits are ignored, not applied", () => {
  assert.deepEqual(cleanEdits([{ action: "delete", line: 0 }, { action: "explode", line: 1 }, { action: "replace", line: "x" }, { action: "remove_character", character: "  " }]), []);
  const out = applyVoiceEdits(scene, { edits: [{ action: "delete", line: 99 }] });
  assert.equal(out.elements.length, 4);
});

import { cleanSceneActions } from "../voiceEdits.js";

test("scene actions: a scene can be added before/after with a place and what happens; a deletion stands alone; junk is dropped", () => {
  const adds = cleanSceneActions([
    { action: "add_scene", where: "before", intExt: "ext", location: "Palace gate", timeOfDay: "day", oneLiner: "Four friends arrive.", minutes: 2, write: true },
    { action: "add_scene", where: "sideways", intExt: "", location: "", oneLiner: "no place" },
    { action: "add_scene", location: "Temple", oneLiner: "They pray.", minutes: 99, write: false },
  ]);
  assert.equal(adds.length, 2);
  assert.deepEqual([adds[0].where, adds[0].intExt, adds[0].timeOfDay, adds[0].write], ["before", "EXT", "DAY", true]);
  assert.deepEqual([adds[1].where, adds[1].intExt, adds[1].minutes, adds[1].write], ["after", "INT", 2, false]);
  assert.deepEqual(cleanSceneActions([{ action: "add_scene", location: "A", oneLiner: "b" }, { action: "delete_scene" }]), [{ action: "delete_scene" }]);
  assert.deepEqual(cleanSceneActions("nope"), []);
});

import { wrongScriptLines } from "../voiceEdits.js";

test("language rules: an Odia scene may not get Hindi (Devanagari) text, speaker names stay in Latin letters", () => {
  const odia = (t) => ({ type: "action", character: "", parenthetical: "", text: t });
  assert.deepEqual(wrongScriptLines({ rewritten: [odia("ମାଆ କାଳୀଙ୍କ ମନ୍ଦିର ପ୍ରାଙ୍ଗଣ"), { type: "dialogue", character: "JAGANNATH", parenthetical: "", text: "ଆସ" }, { type: "transition", text: "CUT TO:" }] }, "or"), []);
  const bad = wrongScriptLines({ rewritten: [odia("मा' काळीङ्क मन्दिर प्राङ्गणे"), { type: "dialogue", character: "ଜଗନ୍ନାଥ", text: "ଆସ" }] }, "or");
  assert.deepEqual(bad.map((b) => b.what), ["rewritten line action", "rewritten line speaker"]);
  assert.equal(wrongScriptLines({ edits: [{ action: "replace", line: 2, text: "मालती तुमे" }] }, "or").length, 1);
  assert.equal(wrongScriptLines({ elements: [{ type: "action", text: "ମାଳତୀ" }] }, "hi").length, 1, "Odia text in a Hindi scene is wrong too");
  assert.equal(wrongScriptLines({ elements: [{ type: "dialogue", character: "MEERA", text: "Hello" }] }, "or").length, 0, "English words are always fine");
  assert.equal(wrongScriptLines({ elements: [{ type: "action", text: "ମାଳତୀ" }] }, "or", "en").length, 1, "action language can differ from dialogue language");
});

test("scene actions: a rename of a character in the whole script is kept; same-name or empty renames are dropped", () => {
  assert.deepEqual(cleanSceneActions([{ action: "rename_everywhere", from: " Sula ", to: "Sulagna" }]), [{ action: "rename_everywhere", from: "Sula", to: "Sulagna" }]);
  assert.deepEqual(cleanSceneActions([{ action: "rename_everywhere", from: "Sula", to: "SULA" }, { action: "rename_everywhere", from: "", to: "x" }]), []);
});

test("the Odia full stop is not a wrong script (it is U+0964, shared by Odia, Hindi and Bengali) — an Odia scene is never refused for it", () => {
  const odia = { type: "action", text: "ମାଆ କାଳୀଙ୍କ ମନ୍ଦିର ପ୍ରାଙ୍ଗଣରେ ପହଞ୍ଚିଲେ। ସେ କହିଲା, ହଁ॥" };
  assert.deepEqual(wrongScriptLines({ rewritten: [odia, { type: "dialogue", character: "SOUMYA", text: "ମୁଁ ଡାକ୍ତର। ଏସବୁରେ ବିଶ୍ୱାସ କରେନା।" }] }, "or"), []);
  assert.equal(wrongScriptLines({ rewritten: [{ type: "action", text: "मा' काळीङ्क मन्दिर प्राङ्गणे।" }] }, "or").length, 1, "real Devanagari letters are still refused");
  assert.equal(wrongScriptLines({ elements: [{ type: "action", text: "ମାଳତୀ ଆସିଲା।" }] }, "hi").length, 1, "Odia letters in a Hindi scene are still refused");
});

import { editLanguageFor } from "../voiceEdits.js";

test("edits are written in Odia, even when the scene was saved as English; Hindi stays Hindi; English only when asked", () => {
  assert.equal(editLanguageFor("en"), "or");
  assert.equal(editLanguageFor(undefined), "or");
  assert.equal(editLanguageFor("or"), "or");
  assert.equal(editLanguageFor("hi"), "hi");
  assert.equal(editLanguageFor("en", "Add FATHER and MOTHER in a cabin. Keep character names in English."), "or");
  assert.equal(editLanguageFor("or", "Translate the scene to English"), "en");
  assert.equal(editLanguageFor("or", "write it again in English"), "en");
});

test("the Buddy's real instruction (Odia words, 'keep character names in English') still gives an Odia scene", () => {
  const buddy = 'Write the scene again, add FATHER and MOTHER in a cabin. MOTHER screams "ହେ ପ୍ରଭୁ! ରକ୍ଷା କର!" followed by CUT TO:. Keep character names in English.';
  assert.equal(editLanguageFor("en", buddy), "or");
  assert.equal(editLanguageFor("or", "Rewrite the headings and camera labels in English, the lines stay Odia"), "or");
  assert.equal(editLanguageFor("or", "Translate this scene into English"), "en");
});

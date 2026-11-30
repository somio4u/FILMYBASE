// Phase 2.6 (R1): downloading an artist's script (a GET, including the WhatsApp link) must never call the AI.
// It serves what "Prepare artist scripts" already saved, and otherwise the complete scenes without the AI extras.
import test from "node:test";
import assert from "node:assert/strict";
import { buildCharacterPacket, packetKey } from "../characterPacket.js";

const scenes = [{ heading: "INT. HOUSE - DAY", elements: [{ type: "dialogue", character: "RAVI", text: "Hello." }] }];
const label = "RAVI";

test("with no AI supplied, a packet still returns the scenes and says the extras are not prepared", async () => {
  const packet = await buildCharacterPacket({ scenes, label, lang: "en", askModel: null, store: null });
  assert.equal(packet.insights, null);
  assert.match(packet.note, /not been prepared/i);
});

test("with no AI supplied, previously saved insights are still served", async () => {
  const { key } = packetKey({ scenes, label, lang: "en", sheetContent: null });
  const saved = { details: "x", arc: "y", emotions: [] };
  const store = { get: async (k) => (k === key ? saved : null), set: async () => { throw new Error("must not write"); } };
  const packet = await buildCharacterPacket({ scenes, label, lang: "en", askModel: null, store, now: Date.now() + 10 * 24 * 3600 * 1000 });
  assert.deepEqual(packet.insights, saved);
});

test("with no AI supplied, nothing is saved", async () => {
  let writes = 0;
  const store = { get: async () => null, set: async () => { writes += 1; } };
  await buildCharacterPacket({ scenes, label: "SITA", lang: "or", askModel: null, store });
  assert.equal(writes, 0);
});

// The CINEMATIC writing style of AI Movie (and of a screenplay shared from AI Movie to Movie).
//
// What it is: a scene reads like a shot list a director can see. Each location change has its own English slugline; the action is written one beat per
// line, each line opening with an English camera label (WIDE SHOT:, CLOSE UP: ...), in vivid, sensory, concrete language; the scene ends on a small
// image and a closing beat (PITCH BLACK. / CUT TO:). It replaces the older "plain words, no decoration" action rule for AI Movie ONLY: the Movie
// module's own writers (writingStyleGuide.js, withWritingStyle) are not changed. The dialogue guide is shared and unchanged.
// It teaches HOW to write and never contains a line, a name or a scene from any sample. Switch it off with WRITING_STYLE_GUIDE=off.
import { DIALOGUE_STYLE_GUIDE } from "./writingStyleGuide.js";
import { currentWriterStyle } from "./writerLearning.js";

// Longest first, so "EXTREME CLOSE UP" is matched before "CLOSE UP", "MID CLOSE UP" before "MID CLOSE".
export const SHOT_LABELS = [
  "ESTABLISHING DRONE SHOT", "ESTABLISHING SHOT", "EXTREME WIDE SHOT", "EXTREME CLOSE UP", "OVER THE SHOULDER", "TRACKING SHOT", "MID CLOSE UP", "MID CLOSE",
  "OVERHEAD SHOT", "LOW ANGLE", "HIGH ANGLE", "DRONE SHOT", "CRANE SHOT", "HANDHELD", "WIDE SHOT", "MID SHOT", "CLOSE UP", "DEEP FOCUS", "POV SHOT", "INSERT", "PUSH IN", "PULL BACK", "WHIP PAN", "SLOW MOTION",
];
const LABEL_LINE = new RegExp(`^\\s*(${SHOT_LABELS.map((l) => l.replace(/ /g, "\\s+")).join("|")})\\s*(?:[:\\-–—]\\s*(.*))?$`, "s");

// "WIDE SHOT:" or "WIDE SHOT: text" -> { label, body } (body "" when the label stands alone); anything else (a speaker cue, plain action, lower case) -> null
export function shotLineOf(text) {
  if (typeof text !== "string") return null;
  const m = LABEL_LINE.exec(text);
  return m ? { label: m[1].replace(/\s+/g, " "), body: (m[2] ?? "").trim() } : null;
}
// a line that is ONLY a camera label ("MID SHOT:"): it is never translated and never joined to the line after it
export const isShotLabelLine = (text) => { const l = shotLineOf(text); return Boolean(l) && l.body === ""; };

// one beat per line: blank lines and stray spaces are dropped
export const splitActionLines = (text) => String(text ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
export const isCinematicAction = (text) => splitActionLines(text).some((l) => shotLineOf(l) !== null);

// THE LAYOUT: a camera label stands on a line of its own (like "CUT TO:"), and the action it describes comes on the line(s) right after it:
//   WIDE SHOT:
//   a ship lands on the dusty ground.
// Text that the writer put on the label's own line is moved to the next line; a label without its colon gets one; blank lines go.
// Text with no camera label at all is returned exactly as it is. -> an array of lines
export function cinematicActionLines(text) {
  if (!isCinematicAction(text)) return null;
  const out = [];
  for (const line of splitActionLines(text)) {
    const shot = shotLineOf(line);
    if (!shot) { out.push(line); continue; }
    out.push(`${shot.label}:`);
    if (shot.body) out.push(shot.body);
  }
  return out;
}
export const normalizeShotLines = (text) => { const lines = cinematicActionLines(text); return lines ? lines.join("\n") : text; };

export const CINEMATIC_ACTION_STYLE_GUIDE = `CINEMATIC ACTION STYLE (AI Movie, and any Movie screenplay shared from AI Movie — this REPLACES any earlier "plain words, no decoration" or "short paragraph" rule for action lines; the dialogue rules still apply):
Write each scene as a shot list the reader can SEE, in vivid, sensory, concrete language. These are rules of style only: never copy or reuse a line, a name or a scene from any sample.
FORMAT (strict)
- The scene heading (slugline) is its own line or field, standard English ("EXT. MINING PLANET - NIGHT", "INT. HIDDEN IRON CHAMBER - NIGHT"); a new place or time is a new scene with a new slugline. Never repeat the slugline inside the action.
- A camera label is ALWAYS on a line of its own, in ENGLISH CAPITALS with a colon, exactly like a transition such as "CUT TO:" is on its own line: ESTABLISHING DRONE SHOT:, WIDE SHOT:, MID SHOT:, MID CLOSE UP:, CLOSE UP:, EXTREME CLOSE UP:, TRACKING SHOT:, DEEP FOCUS:, OVERHEAD SHOT:, LOW ANGLE:, INSERT:, POV SHOT:. NEVER put any description on the label's own line.
- The description of that shot comes on the next line, as its own line (one image per line; if the shot needs two or three beats, each beat is its own line). After the last line of a shot comes the next camera label on its own line, or the closing beat. Never run a label straight into text, never put a description or a line of dialogue right after "CUT TO:" or after a label on the same line.
- No blank lines between lines (one newline between lines). The label stays in English in every language.
- Character names are written in English (Latin) letters in CAPITALS everywhere, with the language's own ending attached when the language needs one. The same name is spelled the same way every time.
- Grow the scene the way a camera does: open wide on the place, come in to the people, go to faces and hands for the feeling, then to the one smallest object for the ending. Vary the camera; never the same label twice in a row without a reason.
VOICE
- Concrete and sensory: texture (dusty, rough, wet, brittle), light and colour (a thin red line, a dull glow), sound (a grinding whine, a heavy hum), weight, temperature. One clear picture per line, strong verbs, present tense (present continuous in Hindi: "-रहा है / -रही है").
- Short, vivid similes taken from everyday things (like paper, like a wall, like a crack in the dark). One or two per scene, never a stack of them.
- A shock is shown through stillness and a small detail, not gore: a hand that will not stop shaking, a face going quiet, a sound stopping. Danger is slow and silent; the reaction of the person we love carries the feeling.
- Use the dash for a reveal ("— and he is already inside"). Use "..." only to let a beat fade or struggle. One short line may stand alone after a turning point as a quiet gut-punch, with no label.
- Pick one small object or sound (a lamp flame, a bell, a dripping tap) as the scene's motif: show it early, let it return at the very end.
CLOSING
- End on the motif's last image, then a final all-caps beat on its own line when it fits: PITCH BLACK. / SMASH TO BLACK. When the scene is written as blocks, close with a transition block such as CUT TO: where the picture really cuts (a transition is always its own line too).
- The screen-only rule still decides WHAT may be written: only what the camera can see and the microphone can hear. Never explain what a moment "means", never describe a thought; a standalone line after a turning point states a visible fact ("He is one of them now."), not a meaning.
EXAMPLE OF THE SHAPE ONLY (invented, different story; do not reuse):
EXT. FLOODED BRIDGE - DUSK
ESTABLISHING DRONE SHOT:
a rusted bridge, half drowned in brown water, the last light going out of the river.
WIDE SHOT:
a boy wades in, a lantern held over his head like a small sun.
CLOSE UP:
his knuckles are white on the wire. The water is already at his chest.
INSERT:
the lantern's glass sweats; the flame leans away from the wind.
MID SHOT:
the bridge groans — and the far half lets go, slow as a sigh.
EXTREME CLOSE UP:
the flame bends... holds... and goes out.
PITCH BLACK.
CUT TO:`;

const learned = () => { const b = currentWriterStyle(); return b ? `\n\n${b}` : ""; };
const off = () => String(process.env.WRITING_STYLE_GUIDE ?? "").toLowerCase() === "off";

// the full AI Movie guide appended to a system prompt: the shared easy dialogue guide + the person's own learned style + the cinematic action guide
export function withAiMovieWritingStyle(prompt) {
  return off() ? prompt : `${prompt}\n\n${DIALOGUE_STYLE_GUIDE}${learned()}\n\n${CINEMATIC_ACTION_STYLE_GUIDE}`;
}

const LANGUAGE_RULES = {
  or: "Write real Odia script (never Romanized / phonetic Odia). Attach the Odia ending directly to an English-letter name (MOTHERଙ୍କ, CHILDକୁ).",
  hi: "Write natural Devanagari Hindi with everyday evocative words; attach Hindi endings to English-letter names the way the source does (MOTHER की, CHILD को).",
  en: "Write English with concrete, vivid, present-tense wording.",
};
// Added to the translation prompt ONLY when the pieces include camera-labelled shot lines (a screenplay shared from AI Movie): it overrides the plain
// "short simple sentences" note for those lines, so the translation keeps the picture, the labels and the richness of the source.
export function cinematicTranslationNote(targetLanguage) {
  return `CINEMATIC SHOT LAYOUT: the action pieces follow a shot list. A camera label (WIDE SHOT:, CLOSE UP:, EXTREME CLOSE UP: ... always in English capitals, with its colon) stands on a line of its own and is not part of the pieces you translate; each description line after it is translated as one line: one line in, one line out, never merged with another line and never moved onto the label's line. Keep it as vivid and sensory as the source — its texture, light, sound, similes and rhythm — and do not simplify, shorten or flatten it into plain short sentences (this overrides the plain-sentences note for these lines). Character names stay in English (Latin) letters in capitals. Keep ellipses and dashes where the source has them. ${LANGUAGE_RULES[targetLanguage] ?? LANGUAGE_RULES.en}`;
}

// For the Movie module's own scene writer, when the project is a screenplay shared from AI Movie: the shot-list layout as ELEMENTS.
export const SHARED_FROM_AI_MOVIE_NOTE = `SHARED FROM AI MOVIE: this screenplay came from an AI Movie draft, and the cinematic shot-list style below decides how its action is written, here and in every later scene — it OVERRIDES the earlier "one short paragraph", "short beats" and "no similes" rules for action lines. Write the action as separate action elements: each camera label (WIDE SHOT:, MID SHOT:, CLOSE UP: ...) is ITS OWN action element holding only the label and its colon (exactly like a transition is its own element), and each beat of that shot's description is the next action element. Never put description text in the label's element, and never put a description or a line of dialogue on the same line as a label or after CUT TO:. Dialogue elements and transition elements stay as they are.`;

// Movie screenplay ELEMENTS in the cinematic layout: an action element holding camera-labelled lines becomes one action element per line (each label alone,
// then its description line(s)); every other element (dialogue, transition, plain action) is returned as it is.
export function layoutCinematicElements(elements) {
  const out = [];
  for (const el of Array.isArray(elements) ? elements : []) {
    const lines = el?.type === "action" ? cinematicActionLines(el.text) : null;
    if (!lines) { out.push(el); continue; }
    for (const line of lines) out.push({ ...el, text: line });
  }
  return out;
}

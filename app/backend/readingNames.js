// Reading names. Screenplays use the role names FATHER / MOTHER / CHILD as character names. That is right for the production side (analysis,
// image generation, shot division), but in Odia or Hindi text it reads unnaturally. The READING version swaps them for the natural kinship words.
// Nothing here changes stored text: every function returns a new value, and only screens/downloads that ask for the reading version call it.
// A copy of this file lives in app/frontend/src/readingNames.js (a test keeps the two identical in behaviour).

export const DEFAULT_READING_NAMES = Object.freeze({
  FATHER: Object.freeze({ or: "ବାପା", hi: "बापा" }),
  MOTHER: Object.freeze({ or: "ମା", hi: "माँ" }),
  CHILD: Object.freeze({ or: "ପୁଅ", hi: "बेटे" }),
});

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Only the exact capital word: not part of a longer Latin word (GODFATHER, CHILDREN) and not a compound name (FATHER-IN-LAW).
// An Odia/Hindi ending written right after the name (CHILDର, FATHERଙ୍କ) is not Latin, so it stays attached to the new word.
export function applyReadingNames(text, names, language) {
  if (typeof text !== "string" || !text || (language !== "or" && language !== "hi")) return text;
  let out = text;
  for (const [name, words] of Object.entries(names || {})) {
    const word = words?.[language];
    if (!word) continue;
    out = out.replace(new RegExp(`(?<![A-Za-z-])${escapeRegex(name)}(?![A-Za-z])(?!-[A-Za-z])`, "g"), word);
  }
  return out;
}

export function readingElements(elements, names, language) {
  if (!Array.isArray(elements)) return [];
  return elements.map((el) => {
    if (!el || typeof el !== "object") return el;
    const next = { ...el };
    for (const key of ["text", "character", "parenthetical"]) if (typeof next[key] === "string") next[key] = applyReadingNames(next[key], names, language);
    return next;
  });
}

export function readingContent(content, names) {
  if (!content || typeof content !== "object") return content;
  const language = content.dialogueLanguage;
  const next = { ...content, elements: readingElements(content.elements, names, language) };
  if (Array.isArray(content.charactersPresent)) next.charactersPresent = content.charactersPresent.map((c) => applyReadingNames(c, names, language));
  return next;
}

// A custom list may come from a download link (?names=<json>). Anything unexpected is ignored and the defaults are used.
export function parseReadingNames(raw) {
  if (typeof raw !== "string" || !raw) return DEFAULT_READING_NAMES;
  let parsed;
  try { parsed = JSON.parse(raw); } catch { return DEFAULT_READING_NAMES; }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return DEFAULT_READING_NAMES;
  const entries = Object.entries(parsed);
  if (entries.length === 0 || entries.length > 30) return DEFAULT_READING_NAMES;
  const merged = { ...DEFAULT_READING_NAMES };
  for (const [name, words] of entries) {
    if (!/^[A-Z]{2,24}$/.test(name) || !words || typeof words !== "object" || Array.isArray(words)) return DEFAULT_READING_NAMES;
    const clean = { ...(merged[name] || {}) };
    for (const lang of ["or", "hi"]) {
      if (words[lang] === undefined) continue;
      if (typeof words[lang] !== "string" || !/^[\p{L}\p{M}\p{N} ]{1,30}$/u.test(words[lang])) return DEFAULT_READING_NAMES;
      clean[lang] = words[lang];
    }
    merged[name] = clean;
  }
  return merged;
}

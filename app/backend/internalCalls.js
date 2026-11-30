// How the server proves that a request to its OWN routes came from itself (Auto Production, the Auto Screenplay Agent) and not from a browser.
//
// A random secret is made when the server starts. It lives only in this process's memory: it is never written to disk, logged, or sent to
// a browser. Internal callers add it to their request (`headers(initiator)`); `verify(req)` accepts a request only if the secret matches
// (compared in constant time) AND the initiator is one of the known internal workers. A header that merely SAYS "I am the agent"
// proves nothing without the secret, so a browser or any outside client cannot pose as an agent or skip the cross-site check.
import crypto from "node:crypto";

export const INTERNAL_INITIATORS = Object.freeze(["draft_agent", "auto_production"]);

export function createInternalCalls({ secret = crypto.randomBytes(32).toString("hex") } = {}) {
  const expected = Buffer.from(secret);
  return {
    headers(initiator) {
      if (!INTERNAL_INITIATORS.includes(initiator)) throw new Error(`Unknown internal initiator: ${initiator}`);
      return { "X-Internal-Call": secret, "X-Initiated-By": initiator };
    },
    // -> { initiator } for a genuine internal call, otherwise null
    verify(req) {
      const given = req.headers?.["x-internal-call"];
      if (typeof given !== "string") return null;
      const buffer = Buffer.from(given);
      if (buffer.length !== expected.length || !crypto.timingSafeEqual(buffer, expected)) return null;
      const initiator = req.headers["x-initiated-by"];
      return INTERNAL_INITIATORS.includes(initiator) ? { initiator } : null;
    },
  };
}

// Who is behind this request, for recording an approval. Only the server's own workers (proved by the secret in `req.internalCall`, set by the
// middleware that calls verify()) count as an agent; everything else, whatever headers it sends, is a person.
export const provenanceOf = (req) => (req.internalCall ? { kind: "agent", initiator: req.internalCall.initiator } : { kind: "human" });


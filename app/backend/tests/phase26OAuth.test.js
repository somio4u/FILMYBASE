// Phase 2.6 (R1): the Google Contacts sign-in return address (a GET that saves tokens) only accepts a visit this browser started.
import test from "node:test";
import assert from "node:assert/strict";
import { createOAuthState, oauthStateCookieOptions } from "../oauthState.js";

test("a state issued here is accepted once, when the cookie matches", () => {
  const s = createOAuthState();
  const v = s.issue();
  assert.equal(s.consume(v, v), true);
  assert.equal(s.consume(v, v), false, "one time only");
});

test("a return with no cookie, a different cookie, no state or an unknown state is refused", () => {
  const s = createOAuthState();
  const v = s.issue();
  assert.equal(s.consume(undefined, v), false, "an attacker's link opened in the victim's browser has no cookie");
  assert.equal(s.consume("other", v), false);
  assert.equal(s.consume(v, undefined), false);
  assert.equal(s.consume("forged", "forged"), false, "a value this server never issued");
  assert.equal(s.consume(v, v), true, "the real one still works after failed attempts");
});

test("an expired state is refused and swept", () => {
  let t = 1000;
  const s = createOAuthState({ now: () => t });
  const v = s.issue();
  t += 11 * 60 * 1000;
  assert.equal(s.consume(v, v), false);
  assert.equal(s.size(), 0);
});

test("the cookie is HttpOnly, Lax and only for the sign-in path; Secure follows the environment", () => {
  assert.deepEqual(oauthStateCookieOptions(true), { httpOnly: true, sameSite: "lax", secure: true, maxAge: 600000, path: "/api/auth/google" });
  assert.equal(oauthStateCookieOptions(false).secure, false);
});

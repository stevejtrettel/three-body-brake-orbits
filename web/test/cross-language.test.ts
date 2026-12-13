// The cross-language fixture (test/fixtures/cross-language.txt) is what scripts/cross-language-fixture.ts
// writes now, to the last digit. If this fails because the results here changed on purpose, run the
// script again, then the Julia test that reads the file (compute/test/fast/crosslanguage.jl).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { FIXTURE, fixtureText } from "../scripts/cross-language-fixture.ts";

test("cross-language fixture is up to date", () => {
  assert.equal(fixtureText(), readFileSync(FIXTURE, "utf8"));
});

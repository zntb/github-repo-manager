import { expect, test } from "vitest";
import { detectionRules, rulesFingerprint } from "../src/server/github/detector";

// When this fails, a detection rule changed. Bump detectorVersion in
// src/server/github/detector.ts and set both recorded values below.
test("the detector version and rule fingerprint are recorded", () => {
  expect(detectionRules()).toMatchObject({ version: 1 });
  expect(rulesFingerprint()).toBe("6a8bb950b29da76768a8764e2c85cb7c74b4488f52e0281029122990d72da16e");
});

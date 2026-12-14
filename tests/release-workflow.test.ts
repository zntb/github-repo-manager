import { readFile } from "node:fs/promises";
import { expect, test } from "vitest";

test("the release checks fail on a high or critical dependency finding", async () => {
  const workflow = await readFile(".github/workflows/release-checks.yml", "utf8");
  const auditStep = workflow.match(/- name: Dependency audit\n\s+run: (.+)/)?.[1];
  expect(auditStep).toBe("npm audit --audit-level=high");
  expect(workflow.indexOf("run: npm ci")).toBeLessThan(workflow.indexOf("run: npm audit --audit-level=high"));
  expect(workflow).toMatch(/os: \[windows-2025, ubuntu-24\.04\]/);
});

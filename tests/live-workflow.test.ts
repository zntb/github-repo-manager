import { readFile } from "node:fs/promises";
import { expect, test } from "vitest";

test("the scheduled live check reads the test token from a secret", async () => {
  const workflow = await readFile(".github/workflows/live-github.yml", "utf8");
  expect(workflow).toContain("schedule:");
  expect(workflow).toContain("cron:");
  expect(workflow).toContain("workflow_dispatch:");
  expect(workflow).toContain("run: npm ci");
  expect(workflow).toContain("run: npm run build");
  expect(workflow).toContain("run: npm run test:live");
  expect(workflow).toContain("REPO_MANAGER_LIVE_TOKEN: ${{ secrets.REPO_MANAGER_LIVE_TOKEN }}");
  expect(workflow).toContain("REPO_MANAGER_LIVE_REPOSITORY: ${{ vars.REPO_MANAGER_LIVE_REPOSITORY }}");
  expect(workflow).toContain("REPO_MANAGER_LIVE_OWNER_KIND: ${{ vars.REPO_MANAGER_LIVE_OWNER_KIND }}");
  expect(workflow).not.toMatch(/github_pat_/);
  expect(workflow).toMatch(/uses: actions\/checkout@[0-9a-f]{40}/);
  expect(workflow).toMatch(/uses: actions\/setup-node@[0-9a-f]{40}/);
  expect(workflow).toContain("permissions:\n  contents: read");
});

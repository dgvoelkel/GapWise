import AxeBuilder from "@axe-core/playwright"
import { test, expect } from "@playwright/test"
import { open, track, assertClean } from "./helpers"

// Heuristic evaluation P2-7: every tab, in both projects.

test.beforeEach(async ({ page }) => track(page))
test.afterEach(async ({ page }) => assertClean(page))

for (const tab of ["today", "plan", "map", "acts", "settings"])
  test(`axe finds nothing on the ${tab} tab`, async ({ page }) => {
    await open(page, `persona=stella&t=11:00&tab=${tab}`)
    await page.waitForTimeout(1500)
    const { violations } = await new AxeBuilder({ page }).analyze()
    expect(
      violations.map((v) => `${v.id} (${v.nodes.length}): ${v.nodes.slice(0, 6).map((n) => n.target.join(" ")).join(" | ")}`),
    ).toEqual([])
  })

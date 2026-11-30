import { test, expect, type Page } from "@playwright/test"
import {
  assertClean,
  cancelCommitment,
  card,
  commitment,
  dialog,
  nav,
  notice,
  open,
  readState,
  showAll,
  track,
  undo,
  usable,
} from "./helpers"

// One test (or more) per item of the heuristic evaluation plan, 2026-11-30.

test.beforeEach(async ({ page }) => track(page))
test.afterEach(async ({ page }) => assertClean(page))

const add = (page: Page, title: string) =>
  card(page, title).getByRole("button", { name: "Add to gap", exact: true }).first().click()
/** The four places that print the current gap's minutes. */
async function stillAvailable(page: Page) {
  const first = async (text: string | null) => Number(text!.match(/(\d+)\D*still available/)![1])
  await nav(page, "Right Now").click()
  const rightNow = await first(await usable(page).textContent())
  await nav(page, "Plan").click()
  const plan = await first(await page.locator(".plan-time-balance h2").textContent())
  await nav(page, "Map").click()
  const map = await first(await page.locator(".map-gap-figures").textContent())
  await nav(page, "Settings").click()
  const settings = await first(await page.locator(".settings-preview b").last().textContent())
  return { rightNow, plan, map, settings }
}
const all = (n: number) => ({ rightNow: n, plan: n, map: n, settings: n })

// ---- P1-1: the same numbers on every tab ----

test("P1-1 Stella: after a plan, a dismissal and a buffer change every tab agrees, and Map follows the plan", async ({ page }) => {
  await open(page, "persona=stella&t=11:00")
  await showAll(page)
  await page.getByRole("button", { name: "Dismiss Pick up package" }).click()
  await add(page, "Print assignment")
  expect(await stillAvailable(page)).toEqual(all(38))
  await page.locator(".segmented").first().getByRole("button", { name: "10 min", exact: true }).click()
  expect(await stillAvailable(page)).toEqual(all(33))
  await nav(page, "Map").click()
  await expect(page.locator(".map-planned-list")).toContainText("Print assignment")
  await expect(page.locator(".map-planned-list")).toContainText("Planned")
  await expect(page.locator(".map-option", { hasText: "Print assignment" })).toHaveCount(0)
  await expect(page.locator(".map-option", { hasText: "Pick up package" })).toHaveCount(0)
  await expect(page.locator(".map-option", { hasText: "Coffee" })).toHaveCount(1)
  await expect(page.getByRole("button", { name: /^Planned: Print assignment/ })).toBeVisible()
})

test("P1-1 Chloe: Lunch with a 15 min buffer reads the same on every tab", async ({ page }) => {
  await open(page, "persona=chloe&t=12:00")
  await cancelCommitment(page, "CMPS 6240 · Intro to Machine Learning")
  await nav(page, "Right Now").click()
  await showAll(page)
  await add(page, "Lunch")
  await showAll(page)
  await page.getByRole("button", { name: /^Dismiss Coffee/ }).first().click()
  expect(await stillAvailable(page)).toEqual(all(130))
  await page.locator(".segmented").first().getByRole("button", { name: "15 min", exact: true }).click()
  await expect(page.locator(".settings-preview")).toContainText("165 min usable")
  expect(await stillAvailable(page)).toEqual(all(125))
  await nav(page, "Map").click()
  await expect(page.locator(".map-option", { hasText: "Coffee" })).toHaveCount(0)
})

test("P1-1 Ryan: a plan in the merged gap reads the same on every tab", async ({ page }) => {
  await open(page, "persona=ryan&t=12:00")
  await cancelCommitment(page, "Advisor meeting")
  await nav(page, "Right Now").click()
  const before = Number((await usable(page).textContent())!.match(/\d+/)![0])
  const first = page.locator(".recommendation-card").first()
  await first.getByRole("button", { name: "Add to gap" }).click()
  await page.locator(".plan-remaining-time").getByRole("button", { name: /^Dismiss/ }).first().click()
  const figures = await stillAvailable(page)
  expect(figures.rightNow).toBeLessThan(before)
  expect(figures).toEqual(all(figures.rightNow))
  await page.locator(".segmented").first().getByRole("button", { name: "15 min", exact: true }).click()
  const after = await stillAvailable(page)
  expect(after).toEqual(all(figures.rightNow - 15))
})

// ---- P1-2: one vocabulary ----

test("P1-2 a partly elapsed gap says how much is left of it, on Right Now, Plan and Map", async ({ page }) => {
  await open(page, "persona=stella&t=11:00")
  await expect(page.locator(".time-equation")).toContainText("60 min left of 70 (it’s 11:00 AM)")
  await nav(page, "Map").click()
  await expect(page.locator(".map-gap-figures")).toContainText("60 min left of 70")
  await nav(page, "Plan").click()
  await expect(page.locator(".time-equation")).toContainText("60 min left of 70")
  await add(page, "Print assignment")
  await expect(page.locator(".plan-time-balance .section-kicker")).toHaveText("60 min left of 70 (it’s 11:00 AM)")
})

test("P1-2 canceling into a gap with a plan reports usable and still-available minutes", async ({ page }) => {
  await open(page, "persona=chloe&t=12:00")
  await showAll(page)
  await add(page, "Lunch")
  await cancelCommitment(page, "CMPS 6240 · Intro to Machine Learning")
  await expect(notice(page)).toContainText("170 usable minutes before")
  await expect(notice(page)).toContainText("After Lunch and its walk, 130 are still available.")
  await expect(page.locator(".plan-time-balance h2")).toContainText("130 min still available")
})

// ---- P1-4: toast ----

test("P1-4 the toast is on screen without scrolling, offers an honest Undo, and clears itself", async ({ page }) => {
  await open(page, "persona=stella&t=11:00")
  await showAll(page)
  await page.locator(".page-scroll").evaluate((el) => el.scrollTo(0, el.scrollHeight))
  const scrolled = await page.locator(".page-scroll").evaluate((el) => el.scrollTop)
  expect(scrolled).toBeGreaterThan(0)
  await page.getByRole("button", { name: /^Dismiss / }).last().click()
  const toast = page.locator(".app-toast")
  await expect(toast).toBeInViewport({ ratio: 1 })
  // It sits clear of the bottom tab bar.
  const box = (await toast.boundingBox())!
  const bar = (await page.locator(".app-navigation").boundingBox())!
  if (bar.y > 400) expect(box.y + box.height).toBeLessThanOrEqual(bar.y)
  await undo(page)
  await expect(notice(page)).toHaveText(/is back in suggestions\.$/)
  await page.mouse.move(5, 300)
  await expect(toast).toHaveCount(0, { timeout: 8000 })
  await add(page, "Print assignment")
  await expect(toast).toBeVisible()
  await nav(page, "Settings").click()
  await expect(toast).toHaveCount(0)
})

test("P1-4 hovering holds the toast open", async ({ page, isMobile }) => {
  test.skip(isMobile, "no hover on touch")
  await open(page, "persona=stella&t=11:00")
  await add(page, "Print assignment")
  await page.locator(".app-toast-text").hover()
  await page.waitForTimeout(7000)
  await expect(page.locator(".app-toast")).toBeVisible()
  await page.mouse.move(5, 300)
  await expect(page.locator(".app-toast")).toHaveCount(0, { timeout: 8000 })
})

// ---- P1-5 and P1-6: forms ----

test("P1-5 the commitment form shows each problem under its field before Save", async ({ page }) => {
  await open(page, "persona=stella&t=11:00&tab=plan&day=0")
  await page.getByRole("button", { name: "Add commitment" }).first().click()
  const sheet = dialog(page)
  await expect(sheet).toContainText("Classes, meetings, shifts: things you can’t move.")
  await expect(sheet.locator(".field-error")).toHaveCount(0)
  await sheet.getByLabel("Start time", { exact: true }).fill("09:00")
  await sheet.getByLabel("End time", { exact: true }).fill("12:30")
  const time = sheet.locator(".field", { has: page.getByLabel("End time", { exact: true }) })
  await expect(time.locator(".field-error")).toContainText(/This overlaps .+\. Choose another time\./)
  await expect(sheet.getByLabel("End time", { exact: true })).toHaveAttribute("aria-invalid", "true")
  await sheet.getByRole("button", { name: "Add to calendar" }).click()
  const title = sheet.locator(".field", { has: page.getByLabel("Title", { exact: true }) })
  await expect(title.locator(".field-error")).toHaveText("Enter a title.")
  await expect(sheet.getByLabel("Title", { exact: true })).toBeFocused()
  const described = await sheet.getByLabel("Title", { exact: true }).getAttribute("aria-describedby")
  expect(described).toBe(await title.locator(".field-error").getAttribute("id"))
  await sheet.getByLabel("Title", { exact: true }).fill("Study group")
  await expect(title.locator(".field-error")).toHaveCount(0)
  await sheet.getByLabel("End time", { exact: true }).fill("08:00")
  await expect(time.locator(".field-error")).toHaveText("End time must be after start time on the same day.")
  expect((await readState(page)).cs.some((c: any) => c.title === "Study group")).toBe(false)
})

test("P1-5 leaving the title empty shows the message, and Close still closes", async ({ page }) => {
  await open(page, "persona=stella&t=11:00&tab=plan&day=0")
  await page.getByRole("button", { name: "Add commitment" }).first().click()
  await dialog(page).getByLabel("Title", { exact: true }).focus()
  await dialog(page).getByLabel("Title", { exact: true }).blur()
  await expect(dialog(page).locator(".field-error")).toHaveText("Enter a title.")
  await dialog(page).getByRole("button", { name: "Close", exact: true }).click()
  await expect(dialog(page)).toHaveCount(0)
})

test("P1-6 an activity can be deleted from its Edit dialog, with a way back", async ({ page }) => {
  await open(page, "persona=stella&t=11:00&tab=acts")
  await page.getByRole("button", { name: "Edit Coffee", exact: true }).click()
  await dialog(page).getByRole("button", { name: "Delete activity" }).click()
  await expect(dialog(page)).toContainText("Delete activity?")
  await dialog(page).getByRole("button", { name: "Cancel", exact: true }).click()
  await expect(dialog(page)).toContainText("Edit activity")
  await dialog(page).getByRole("button", { name: "Delete activity" }).click()
  await dialog(page).getByRole("button", { name: "Delete activity" }).click()
  await expect(card(page, "Coffee")).toHaveCount(0)
  await undo(page)
  await expect(card(page, "Coffee")).toBeVisible()
})

test("P1-6 the commitment sheet has one Cancel, at the top, and Restore brings it back", async ({ page }) => {
  await open(page, "persona=ryan&t=10:50&tab=plan&day=0")
  await commitment(page, "Advisor meeting").click()
  const cancel = dialog(page).getByRole("button", { name: /Cancel/ })
  await expect(cancel).toHaveCount(1)
  expect((await cancel.boundingBox())!.y).toBeLessThan(
    (await dialog(page).getByLabel("Title", { exact: true }).boundingBox())!.y,
  )
  await cancel.click()
  await undo(page)
  await expect(notice(page)).toHaveText("Advisor meeting is back on your calendar.")
  await cancelCommitment(page, "Advisor meeting")
  await page.locator(".calendar-canceled").getByRole("button", { name: /^Edit Advisor meeting/ }).click()
  await dialog(page).getByRole("button", { name: "Restore commitment" }).click()
  await expect(page.locator(".calendar-canceled")).toHaveCount(0)
})

// ---- P2 ----

test("P2-1 and P2-9 filters say what they filter, and Keep this gap open is in the header", async ({ page }) => {
  await open(page, "persona=stella&t=11:00")
  const row = page.locator(".filter-row").first()
  await expect(row.getByRole("button", { name: "≤ 5 min away" })).toBeVisible()
  await expect(row.getByRole("button", { name: "On your way" })).toBeVisible()
  const compact = page.locator(".keep-open-compact")
  const list = (await page.locator(".recommendation-list").first().boundingBox())!
  expect((await compact.boundingBox())!.y).toBeLessThan(list.y)
  await compact.click()
  await expect(page.locator(".assignment-card")).toContainText("This time is yours.")
  await undo(page)
  await expect(notice(page)).toHaveText("Today’s 11:00 AM gap is undecided again.")
})

test("P2-2 the pace example shows all three paces and follows the accessibility allowance", async ({ page }) => {
  await open(page, "persona=stella&t=11:00&tab=settings")
  const example = page.locator(".pace-example")
  await expect(example).toHaveText("Howard-Tilton Library → Goldring/Woldenberg: 9 min relaxed · 7 normal · 6 brisk.")
  await page.getByLabel("Prefer accessible routes").check()
  await expect(example).toContainText("11 min relaxed")
})

test("P2-4 each activity of a two-part plan has its own Done and Remove", async ({ page }) => {
  await open(page, "persona=stella&t=11:00")
  await add(page, "Print assignment")
  await page.locator(".plan-remaining-time").getByRole("article", { name: "Coffee", exact: true }).getByRole("button", { name: "Add to gap" }).click()
  const plan = page.locator(".assignment-activities")
  await expect(plan.locator("li")).toHaveCount(2)
  await plan.getByRole("button", { name: "Done: Print assignment" }).click()
  await expect(plan.locator("li").first()).toContainText("Completed")
  const saved = await readState(page)
  expect(saved.acts.find((a: any) => a.id === "print").done).toBe(true)
  expect(saved.acts.find((a: any) => a.id === "coffee").done).toBeFalsy()
  await undo(page)
  await plan.getByRole("button", { name: "Remove Coffee from this gap" }).click()
  await expect(page.locator(".assignment-activities")).toHaveCount(0)
  await expect(page.locator(".assignment-card h3")).toHaveText("Print assignment")
  await undo(page)
  await expect(page.locator(".assignment-card h3")).toHaveText("Print assignment + Coffee")
})

test("P2-5 Planning style is gone and the Plan shortcut always shows", async ({ page }) => {
  await open(page, "persona=stella&t=11:00")
  await expect(page.locator(".plan-next-card")).toContainText("Look a little further ahead")
  await nav(page, "Settings").click()
  await expect(page.getByText("Planning style")).toHaveCount(0)
})

// ---- P2-8 and P3-1: map pins ----

const labelRects = (page: Page) =>
  page.locator(".map-canvas .gw-pin-label").evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect()
      return { name: el.textContent!, l: r.left, t: r.top, r: r.right, b: r.bottom }
    }),
  )
async function expectNoLabelOverlap(page: Page) {
  await expect(page.locator(".map-canvas .campus-map-loading")).toHaveCount(0, { timeout: 20000 })
  await page.waitForTimeout(1500) // framing animation
  const rects = await labelRects(page)
  const box = (await page.locator(".map-canvas").boundingBox())!
  const hits: string[] = []
  rects.forEach((a, i) => {
    if (a.l < box.x || a.r > box.x + box.width || a.t < box.y || a.b > box.y + box.height) hits.push(`${a.name} outside`)
    rects.slice(i + 1).forEach((b) => {
      if (a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t) hits.push(`${a.name} / ${b.name}`)
    })
  })
  expect(hits).toEqual([])
  return rects
}

test("P2-8 desktop: hovering or tabbing to a pin names it, and Show labels names them all and is remembered", async ({ page, isMobile }) => {
  test.skip(isMobile, "desktop behavior")
  await open(page, "persona=stella&t=11:00&tab=map")
  await expect(page.locator(".map-canvas .gw-pin-label")).toHaveCount(0)
  const tip = page.locator(".map-canvas .gw-pin-tip")
  await page.getByRole("button", { name: "Explore Gibson Hall" }).hover()
  await expect(tip).toHaveText("Gibson Hall")
  await page.getByRole("button", { name: /^Option 2: Lunch/ }).hover()
  await expect(tip).toHaveText(/^2\. Lunch · /)
  await page.mouse.move(5, 5)
  await expect(tip).toHaveCount(0)
  await page.getByRole("button", { name: "Show labels" }).focus()
  await page.keyboard.press("Tab")
  await expect(tip).toHaveCount(1)
  for (const pin of await page.locator(".map-canvas .gw-pin[title]").all()) await expect(pin).toHaveCount(0)
  const toggle = page.getByRole("button", { name: "Show labels" })
  await expect(toggle).toHaveAttribute("aria-pressed", "false")
  await toggle.click()
  await expect(toggle).toHaveAttribute("aria-pressed", "true")
  expect((await expectNoLabelOverlap(page)).length).toBe(17)
  expect((await readState(page)).mapLabels).toBe(true)
  await nav(page, "Plan").click()
  await nav(page, "Map").click()
  await expect(page.locator(".map-canvas .gw-pin-label")).toHaveCount(17)
})

test("P2-8 touch: labels are on by default, don't overlap, and can be turned off", async ({ page, isMobile }) => {
  test.skip(!isMobile, "touch behavior")
  await open(page, "persona=stella&t=11:00&tab=map")
  expect((await expectNoLabelOverlap(page)).length).toBe(17)
  await page.getByRole("button", { name: "Show labels" }).click()
  await expect(page.locator(".map-canvas .gw-pin-label")).toHaveCount(0)
})

test("P2-8 the small Right Now map always names the start and next buildings", async ({ page }) => {
  await open(page, "persona=stella&t=11:00")
  await expect(page.locator(".now-map-strip .gw-pin-label")).toHaveText(["Library", "Business School"])
})

test("P3-1 tapping an option pin opens a card on the map that can add it", async ({ page }) => {
  await open(page, "persona=stella&t=11:00&tab=map")
  await page.getByRole("button", { name: /^Option 1: Print assignment/ }).click()
  const popup = page.locator(".gw-pin-popup")
  await expect(popup).toContainText("Print assignment")
  await expect(popup).toContainText("Comfortable")
  const box = (await popup.boundingBox())!
  const canvas = (await page.locator(".map-canvas").boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(canvas.x)
  expect(box.x + box.width).toBeLessThanOrEqual(canvas.x + canvas.width)
  await popup.getByRole("button", { name: "Add to gap" }).click()
  await expect(notice(page)).toContainText("Print assignment added to today’s 11:00 AM gap")
  await expect(popup).toHaveCount(0)
  await expect(page.locator(".map-gap-figures")).toContainText("38 min still available")
  await expect(page.locator(".map-planned-list")).toContainText("Print assignment")
})

test("P3-2 suggestions use two columns on desktop and one on mobile", async ({ page, isMobile }) => {
  await open(page, "persona=stella&t=11:00")
  const xs = await page.locator(".recommendation-card").evaluateAll((els) => els.slice(0, 2).map((el) => el.getBoundingClientRect().left))
  expect(xs[0] === xs[1]).toBe(!!isMobile)
})

// ---- Elena's script: what she rated 0 must not regress ----

test("Elena's script still holds, and a refresh keeps the session", async ({ page }) => {
  await open(page, "persona=stella&t=11:00")
  await add(page, "Print assignment")
  await expect(usable(page)).toContainText("38")
  await page.getByRole("button", { name: "Undo assignment" }).click()
  await expect(usable(page)).toContainText("48")
  await nav(page, "Settings").click()
  await page.getByRole("button", { name: "Brisk", exact: true }).click()
  await expect(page.locator(".settings-preview")).toContainText("6 min walking")
  await page.getByRole("button", { name: "Normal", exact: true }).click()
  await expect(page.locator(".settings-preview")).toContainText("7 min walking")
  await nav(page, "Plan").click()
  await commitment(page, "FINE 3010 · Financial Management").click()
  await dialog(page).getByLabel("Arrival buffer").selectOption("10")
  await dialog(page).getByRole("button", { name: "Save changes" }).click()
  await expect(notice(page)).toContainText("from 48 to 43 minutes")
  await nav(page, "Right Now").click()
  await showAll(page)
  await expect(card(page, "Lunch")).toContainText("Tight fit. 8 minutes remain")
  await page.goto("/")
  await expect(usable(page)).toContainText("43")

  await open(page, "persona=ryan&t=10:50")
  await cancelCommitment(page, "Advisor meeting")
  await page.getByRole("button", { name: /^Select 11:50 AM gap/ }).click()
  await page.locator(".planning-gap-panel").getByRole("button", { name: "Keep this gap open" }).first().click()
  await expect(page.locator('.calendar-gap[data-start="710"]')).toContainText("Kept open")
})

test("the help tabs mark the section they show", async ({ page }) => {
  await open(page, "persona=stella&t=11:00&tab=settings")
  await page.getByRole("button", { name: "Help for this tab" }).click()
  await expect(dialog(page)).toContainText("Your default buffer applies to commitments that don’t have their own arrival buffer.")
  const tab = dialog(page).getByRole("button", { name: "Things to try" })
  await tab.click()
  await expect(tab).toHaveClass(/is-active/)
  await expect(dialog(page).getByRole("button", { name: "This tab" })).not.toHaveClass(/is-active/)
})

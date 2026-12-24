// rx in a real browser: every desktop page and plan section, the map sheets, and /m on a phone.
// Fails on script errors, console errors and failed rx requests. Run by verify.sh.
const fs = require("fs"), path = require("path");
let pw;
try { pw = require("playwright"); } catch { console.error("Playwright is missing: npm install -g playwright && npx playwright install chromium"); process.exit(2); }
const BASE = process.env.RX_VERIFY_URL, SHOTS = path.join(process.env.RX_VERIFY_DIR, "shots");
if (!BASE || !BASE.startsWith("http://127.0.0.1:")) throw new Error("only ever run against the throwaway app");
fs.rmSync(SHOTS, { recursive: true, force: true }); fs.mkdirSync(SHOTS, { recursive: true });

let failed = 0;
const check = (name, ok, detail = "") => { console.log((ok ? "ok    " : "FAIL  ") + name + (ok ? "" : `  -> ${detail}`)); if (!ok) failed++; };
// The crew weather proxy has no fwx behind it here, so 502 is the right answer.
const expected = (status, url) => status === 502 && /\/api\/(weather\/live|plans\/\d+\/live-wx-check)/.test(url);

async function session(browser, opts) {
  const ctx = await browser.newContext({ serviceWorkers: "block", ...opts });
  // Basemaps are replaced by plain grey so runs are repeatable and need no internet.
  const grey = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNsaGj4DwAFhAKAjM1mJgAAAABJRU5ErkJggg==", "base64");
  await ctx.route((u) => u.origin !== BASE, (r) => (r.request().resourceType() === "image" ? r.fulfill({ contentType: "image/png", body: grey }) : r.abort()));
  ctx.setDefaultTimeout(10000);
  const page = await ctx.newPage(), problems = [];
  page.on("pageerror", (e) => problems.push(`script error: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) problems.push(`console: ${m.text()}`); });
  page.on("response", (r) => { if (r.url().startsWith(BASE) && r.status() >= 400 && !expected(r.status(), r.url())) problems.push(`${r.status()} ${r.request().method()} ${r.url().slice(BASE.length)}`); });
  // Run one step, then report what went wrong during it.
  const step = async (name, fn, shot) => {
    problems.length = 0;
    try { await fn(); await page.waitForLoadState("networkidle"); } catch (e) { problems.push(e.message.split("\n")[0]); }
    if (shot) await page.screenshot({ path: path.join(SHOTS, shot + ".png") }).catch(() => {});
    check(name, !problems.length, [...new Set(problems)].join(" | "));
  };
  const login = async (user, pass = "verify") => { await page.fill("#u", user); await page.fill("#p", pass); await page.click("#lf button"); };
  return { ctx, page, step, login, problems };
}

(async () => {
  const browser = await pw.chromium.launch();

  // --- desktop ---
  const d = await session(browser, { viewport: { width: 1440, height: 900 } });
  await d.page.goto(BASE); await d.page.waitForSelector("#lf");
  await d.login("admin", "wrong");
  await d.page.waitForFunction(() => document.getElementById("le")?.textContent, null, { timeout: 5000 }).catch(() => {});
  check("desktop: wrong password shows an error and stays signed out", (await d.page.textContent("#le")).trim() && await d.page.isVisible("#lf"));
  if (!/wrong/.test(await d.page.textContent("#le"))) console.log('KNOWN wrong password says "login required" (RX.api in common.js drops the server\'s message on 401)');
  await d.step("desktop: sign in, burn program map", async () => { await d.login("admin"); await d.page.waitForSelector("text=DEMO Burn Unit 7"); }, "desktop-program");
  const go = async (hash) => { await d.page.evaluate((h) => { location.hash = h; }, hash); await d.page.waitForTimeout(150); };
  for (const [name, hash, text] of [["op order", "#program/opord", "Op order"], ["meetings", "#program/meetings", "Meetings"], ["people", "#program/people", "People"],
    ["data editor", "#data", ""], ["users", "#users", "Verify planner"], ["profile", "#account", ""]]) {
    await d.step(`desktop: ${name}`, async () => { await go(hash); if (text) await d.page.waitForSelector(`#view :text("${text}")`); }, `desktop-${name.replace(" ", "-")}`);
  }
  const plan = await d.page.evaluate(async () => (await (await fetch("/api/plans")).json()).find((p) => p.demo).id);
  await d.step("desktop: open the plan", async () => { await go(`#plan/${plan}/map`); await d.page.waitForSelector("#nav .nav-item"); });
  const keys = await d.page.$$eval("#nav .nav-item", (b) => b.map((x) => x.dataset.k));
  check("desktop: plan lists its sections", keys.length >= 30, `${keys.length} sections`);
  const big = new Set(["map", "bsop", "nexus", "e-4", "e-7", "e-15", "prep"]);
  for (const k of keys) {
    await d.step(`desktop: plan section ${k}`, async () => {
      await go(`#plan/${plan}/${k}`);
      await d.page.waitForSelector(`#nav [data-k="${k}"][aria-current="page"]`, { state: "attached" });
      await d.page.waitForFunction(() => document.getElementById("main").innerText.trim().length > 20);
    }, big.has(k) ? `desktop-plan-${k}` : null);
  }
  await d.step("desktop: map products, one sheet per map", async () => {
    await d.page.goto(`${BASE}/maps#${plan}`); await d.page.waitForSelector("#desk .sheet");
    const sheets = await d.page.$$eval("#desk .sheet", (s) => s.map((x) => ({ id: x.dataset.sheet, drawn: !!x.querySelector("svg") })));
    // 7 standard maps plus one for each ignition unit (A, B, C in the demo)
    if (sheets.length !== 10) throw new Error(`${sheets.length} sheets, expected 10: ${sheets.map((s) => s.id)}`);
    if (sheets.some((s) => !s.drawn)) throw new Error("no drawing on " + sheets.filter((s) => !s.drawn).map((s) => s.id));
    if (/\b(undefined|NaN)\b/.test(await d.page.innerText("#desk"))) throw new Error("'undefined' or 'NaN' printed on a map sheet");
  }, "desktop-maps");
  await d.page.addStyleTag({ content: "header, .mbar { display: none !important; }" });  // the toolbar would cover the sheets
  for (const id of ["vicinity", "project", "contingency"]) await d.page.locator(`.sheet[data-sheet="${id}"]`).screenshot({ path: path.join(SHOTS, `sheet-${id}.png`) }).catch((e) => check(`screenshot of ${id}`, false, e.message.split("\n")[0]));
  await d.ctx.close();

  // --- a viewer sees no editing tools ---
  const v = await session(browser, { viewport: { width: 1280, height: 800 } });
  await v.page.goto(BASE); await v.page.waitForSelector("#lf");
  await v.step("viewer: no add, data or users buttons", async () => {
    await v.login("viewer"); await v.page.waitForSelector("text=DEMO Burn Unit 7");
    for (const s of ["#addblock", "#data-link", "#users-link"]) if (await v.page.locator(s).isVisible()) throw new Error(`${s} is visible`);
  });
  await v.ctx.close();

  // --- phone ---
  const m = await session(browser, { ...pw.devices["iPhone 13"], defaultBrowserType: undefined, geolocation: { latitude: 49.72, longitude: -99.57 }, permissions: ["geolocation"] });
  await m.page.goto(`${BASE}/m`); await m.page.waitForSelector("#mlogin #lf");
  await m.step("phone: sign in, all blocks", async () => { await m.login("planner"); await m.page.waitForSelector(".block-row"); }, "phone-program");
  await m.step("phone: open the plan", async () => { await m.page.selectOption("#plan-pick", String(plan)); await m.page.waitForSelector("#mtabs [data-t]"); });
  for (const t of await m.page.$$eval("#mtabs [data-t]", (b) => b.map((x) => x.dataset.t))) {
    await m.step(`phone: ${t} tab`, async () => {
      await m.page.locator(`#mtabs [data-t="${t}"]`).click();
      await m.page.waitForFunction(() => document.getElementById("mpanel").innerText.trim().length > 5);
      const over = await m.page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      if (over > 1) throw new Error(`page is ${over}px wider than the phone`);
    }, `phone-${t}`);
  }
  await m.step("phone: works from the saved copy when offline", async () => {
    // Service workers are off here, so this covers the saved plan data, not the cached page itself.
    await m.page.route("**/api/**", (r) => r.abort());
    await m.page.locator("#plan-pick").selectOption("all"); await m.page.selectOption("#plan-pick", String(plan));
    await m.page.waitForSelector("#net:not([hidden])", { state: "attached" });
    await m.page.waitForFunction(() => document.getElementById("mpanel").innerText.trim().length > 5);
  });
  await browser.close();
  console.log(failed ? `${failed} failed` : "all browser checks passed");
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error("FAIL  browser checks stopped:", e.message); process.exit(1); });

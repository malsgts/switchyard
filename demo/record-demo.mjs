// Records the Switchyard demo as a captioned screen recording (about 2.5 minutes).
//
//   1. Start a model (optional, but the agent segments need one), e.g.
//        llama-server -m ./qwen2.5-7b-instruct-q4_k_m.gguf --jinja --alias switchyard --port 18376
//   2. Start the app in another terminal:
//        COACH_URL=http://127.0.0.1:18376/v1/chat/completions COACH_MODEL=switchyard npm start
//   3. Record:
//        npm i --no-save playwright@1 && npx playwright install chromium   # first time only
//        node demo/record-demo.mjs
//      (--no-save keeps package.json and the lockfile free of the recorder.)
//
// Output: demo/recording/switchyard-demo.mp4 (or .webm when ffmpeg is missing).
// Each run starts a fresh synthetic learner, so it can be repeated until the take is good.
import { chromium } from "playwright";
import { spawnSync } from "node:child_process";
import { mkdirSync, renameSync } from "node:fs";
import { join } from "node:path";

const BASE = process.env.SWITCHYARD_URL ?? "http://127.0.0.1:4317";
const OUT = process.env.DEMO_DIR ?? "demo/recording";
const BRIEF =
  "Platform engineer: ship our Go services to Kubernetes with Terraform, run CI on GitHub Actions and keep PostgreSQL migrations safe. Docker experience required. Jenkins is out of scope.";

try {
  await fetch(BASE, { signal: AbortSignal.timeout(3000) });
} catch {
  console.error(
    "Switchyard is not answering at " + BASE + ".\n" +
      "Start the model, then the app in another terminal (see README, \"Choosing a model\"), and run this again.",
  );
  process.exit(1);
}
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  recordVideo: { dir: OUT, size: { width: 1280, height: 800 } },
  bypassCSP: true, // only so the recorder can draw captions
});
const page = await context.newPage();
page.setDefaultTimeout(180_000);
const pause = (ms) => page.waitForTimeout(ms);

async function caption(text, ms = 2600) {
  await page.evaluate((t) => {
    let el = document.getElementById("demo-caption");
    if (!el) {
      el = document.createElement("div");
      el.id = "demo-caption";
      document.body.append(el);
    }
    el.textContent = t;
    el.style.cssText =
      "position:fixed;left:50%;bottom:26px;transform:translateX(-50%);max-width:1000px;padding:12px 22px;border-radius:10px;background:rgba(16,41,50,.93);color:#fff;font:600 19px/1.35 system-ui,sans-serif;z-index:9999;box-shadow:0 6px 24px rgba(0,0,0,.28);text-align:center";
  }, text);
  await pause(ms);
}
async function show(selector) {
  await page.locator(selector).first().scrollIntoViewIfNeeded();
  await pause(500);
}
const has = async (text) => (await page.getByText(text).count()) > 0;
async function submit(button) {
  await Promise.all([
    page.waitForEvent("framenavigated"),
    page.getByRole("button", { name: button, exact: true }).first().click(),
  ]);
  await page.waitForLoadState("load");
}

// Opening
await page.goto(BASE);
await caption("Switchyard · TypeScript on Node.js · learning routes from the skills you have to the goal you want", 3200);
await caption("Alex is a fictional Python developer. The route starts from Proxify's skill graph.", 2600);

// 1 · Skill profile
await page.getByRole("link", { name: "Profile", exact: true }).click();
await caption("1 · Skill profile: experience, skill levels and weekly practice hours");
await page.fill("textarea[name=experience]", "Built Python APIs with FastAPI and maintained PostgreSQL reports.");
await page.fill("input[name=hoursPerWeek]", "6");
await page.locator("input[name=addSkill]").pressSequentially("Docker", { delay: 60 });
await page.selectOption("select[name=addLevel]", "2");
await show("text=Save profile");
await pause(800);
await submit("Save profile");

// 3 · Learning path
await caption("3 · Learning path: steps ordered by practice prerequisites, with hours and a finish date", 3000);
await page.locator("summary", { hasText: "Route map" }).click();
await show("svg.map");
await caption("Solid lines are prerequisites. Taxonomy families (dashed) never block a step.", 2600);
await page.evaluate(() => window.scrollTo(0, 0));

// 5 · Agent: adapt the exercise
await page.locator("summary", { hasText: "Adapt this exercise" }).click();
await page.locator("input[name=focus]").pressSequentially("15 minutes, I know Python dictionaries", { delay: 35 });
await caption("5 · Agent: the coach adapts the exercise to what Alex already knows", 1500);
await submit("Ask coach");
await show("section.practice");
await caption(
  (await has("exercise saved"))
    ? "The model's answer passed validation and replaced the exercise"
    : "No model answered, so the graph exercise stays ready and the reason is shown",
  3200,
);

// 4 · Progress check with coach review
await page.locator("summary", { hasText: "Record completion" }).click();
await page.locator("textarea[name=proof]").pressSequentially("Grouped a mix of builds by result.", { delay: 30 });
await caption("4 · Progress check: the coach compares the note with the pass condition", 1500);
await submit("Check with coach and continue");
if (await has("one more detail")) {
  await show("aside.probe");
  await caption("Not enough evidence yet, so the coach asks one follow-up question", 3000);
  await page.fill("textarea[name=proof]", "");
  await page.locator("textarea[name=proof]").pressSequentially(
    "Ran it on 5 sample events: got 2 success, 2 failure, 1 pending, matching my hand count. An empty array returned an empty result.",
    { delay: 25 },
  );
  await submit("Send the added detail");
  if (await has("one more detail")) await submit("Save as self-reported");
}
await page.evaluate(() => window.scrollTo(0, 0));
await caption("Step done: the evidence is saved and the next skill is active", 3000);

// 2 · Gap analysis from a brief
await page.getByRole("link", { name: "Edit goal", exact: true }).click();
await caption("2 · Gap analysis: start from a job post instead of picking skills by hand", 2200);
await page.getByRole("link", { name: "start from a job post or project brief", exact: true }).click();
await page.fill("textarea[name=brief]", BRIEF);
await pause(1200);
await submit("Find the skills");
await caption(
  (await has("Coach proposal"))
    ? "The coach searched the catalog with tools. Every skill is a real ID and quotes the brief."
    : "No model answered, so catalog names in the brief were matched offline",
  3600,
);
if (!(await page.locator("section.proposal").innerText()).includes("Jenkins"))
  await caption("The brief says Jenkins is out of scope, so it is never proposed", 2600);
await show("text=Target skills");
await caption("Targets can be added or removed before anything changes", 2200);
await submit("Preview changes");
await caption("Before switching: what leaves, what carries over and how the finish date moves", 4200);
await submit("Apply this route");
const known = await page.locator("li.step-known .step-name").allInnerTexts();
await caption(
  known.length
    ? known.join(", ") + (known.length === 1 ? " already counts" : " already count") + ", so practice starts at the first gap"
    : "Practice starts at the first skill Alex is missing",
  3000,
);

// Evidence survives the change
await page.getByRole("link", { name: "Evidence", exact: true }).click();
await caption("Evidence from the old route is kept and counts again if the skill returns", 3000);

// Agent transparency and failure handling
await page.getByRole("link", { name: "Coach log", exact: true }).click();
await caption("Coach log: every agent run with its tool calls, retries and fallbacks", 2600);
await show("section.runs");
await pause(2000);
await page.evaluate(() => window.scrollTo(0, 0));
await submit("Clear and reset"); // a fresh circuit, so the drill shows exactly one failure
await caption("Failure drill: make the next model request time out", 1800);
await submit("Time out");
await page.getByRole("link", { name: "Route", exact: true }).click();
await page.locator("summary", { hasText: "Adapt this exercise" }).click();
await page.locator("input[name=focus]").pressSequentially("A shorter version please", { delay: 30 });
await submit("Ask coach");
await show("section.practice aside");
await caption("The model timed out. The exercise stays usable and the learner sees why.", 3200);
await page.getByRole("link", { name: "Coach log", exact: true }).click();
await caption("Invented skills: the next answer claims a skill that doesn't exist", 1800);
await submit("Invent skills");
await page.goto(BASE + "/brief");
await page.fill("textarea[name=brief]", BRIEF);
await submit("Find the skills");
await caption("The invented skill ID is rejected before the learner sees it", 2600);
await page.getByRole("link", { name: "Coach log", exact: true }).click();
await show("section.runs");
await caption("The trace shows the rejection, the repair attempt and the outcome", 3400);
await page.evaluate(() => window.scrollTo(0, 0));
await caption("Switchyard · github.com/malsgts/switchyard", 3000);

const video = page.video();
await context.close();
await browser.close();
const webm = await video.path();
const target = join(OUT, "switchyard-demo");
renameSync(webm, target + ".webm");
const ffmpeg = spawnSync("ffmpeg", ["-y", "-loglevel", "error", "-i", target + ".webm", "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p", target + ".mp4"]);
console.log("Saved " + target + (ffmpeg.status === 0 ? ".mp4" : ".webm (install ffmpeg for mp4)"));

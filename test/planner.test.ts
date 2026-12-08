import test from "node:test";
import assert from "node:assert/strict";
import {
  catalog,
  compare,
  customKey,
  example,
  forecast,
  plan,
  routes,
} from "../src/planner.ts";
import { excludedSkills, matchBrief, mentions, searchSkills } from "../src/matcher.ts";
import { page } from "../src/view.ts";

test("the official taxonomy groups skills without inventing dependencies", () => {
  const p = { ...example(), targets: ["124", "26", "49"] };
  const steps = plan(p);
  assert.equal(catalog.length, 100);
  assert.deepEqual(
    steps.map((s) => s.key),
    ["124", "7", "26", "33", "49"],
  );
  assert.match(steps[0].why, /Android family/);
  assert.deepEqual(steps[0].needs, []);
  assert.deepEqual(steps.find((s) => s.key === "49")?.needs, ["33"]);
  assert.equal(customKey("TypeScript"), "26");
});
test("knowledge, practice evidence and route edits are distinct", () => {
  const p = example();
  p.skills["7"] = 1;
  assert.equal(plan(p)[0].status, "practice");
  p.evidence["7"] = "Checked empty and mixed builds";
  const next = {
    ...p,
    goal: routes.delivery.title,
    targets: routes.delivery.targets,
  };
  assert.equal(plan(p).find((s) => s.status === "practice")?.key, "26");
  assert.deepEqual(compare(p, next).banked, ["7"]);
  assert.equal(plan({ ...next, targets: ["26"] })[0].status, "proved");
  assert.equal(plan(p).find((s) => s.key === "14")?.status, "known");
});
test("completing a target retains its completed prerequisites on the route", () => {
  const p = {
    ...example(),
    targets: ["26"],
    evidence: { "7": "Grouped results", "26": "Typed event variants" },
  };
  assert.deepEqual(
    plan(p).map((s) => s.status),
    ["proved", "proved"],
  );
});
test("the forecast counts practice hours and shows what a goal change costs", () => {
  const p = { ...example(), hoursPerWeek: 4 };
  const start = new Date("2026-12-07T12:00:00Z");
  // JavaScript, TypeScript, Node.js and Express.js remain: 4 skills × 4 h.
  const now = forecast(p, start);
  assert.deepEqual([now.hours, now.weeks], [16, 4]);
  assert.equal(now.finish.toISOString().slice(0, 10), "2027-01-04");
  p.skills["7"] = 1;
  assert.equal(forecast(p, start).hours, 15);
  const delta = compare(p, { ...p, targets: routes.delivery.targets }, start);
  assert.equal(delta.time.before.hours, 15);
  assert.equal(delta.time.after.hours, 16);
});
test("brief matching finds catalog skills, prefers specific names and ignores noise", () => {
  const brief =
    "Build REST APIs in Go and Node, deploy on k8s with Terraform, use Postgres. Design skills are a plus.";
  assert.deepEqual(
    matchBrief(brief).map((m) => [m.key, m.quote]),
    [["377", "REST"], ["52", "Go"], ["33", "Node"], ["88", "k8s"], ["152", "Terraform"], ["14", "Postgres"]],
  );
  assert.deepEqual(matchBrief("Let's go to market"), []);
  assert.deepEqual(searchSkills("kube").map((s) => s.name), ["Kubernetes"]);
  assert.deepEqual(searchSkills("container orchestration"), []);
});
test("skills a brief rules out are not matched, and quotes must name their skill", () => {
  const brief =
    "Ship in Go. Kubernetes is explicitly out of scope; Docker is not required, but Terraform is. We deploy without Jenkins. Use Redis but not MongoDB.";
  assert.deepEqual(matchBrief(brief).map((m) => m.key), ["52", "152", "19"]);
  assert.deepEqual([...excludedSkills(brief)].sort(), ["12", "13", "72", "88"]);
  assert.deepEqual([...excludedSkills("Kubernetes is out of scope. Later we move to Kubernetes.")], []);
  // A cue rules out only the skills on its side, up to a comma or "and".
  assert.deepEqual(matchBrief("Deploy Go services without Kubernetes").map((m) => m.key), ["52"]);
  assert.deepEqual([...excludedSkills("Deploy Go services without Kubernetes")], ["88"]);
  assert.deepEqual(matchBrief("Build in Go, Kubernetes is not required, and use Terraform").map((m) => m.key), ["52", "152"]);
  assert.deepEqual(matchBrief("We avoid Jenkins and deploy with GitHub Actions").map((m) => m.key), ["1183"]);
  // Lists stay ruled out, and "not using" is a cue.
  assert.deepEqual(matchBrief("Build in Go without Docker and Kubernetes").map((m) => m.key), ["52"]);
  assert.deepEqual(matchBrief("Build in Go without Docker, Kubernetes or Jenkins").map((m) => m.key), ["52"]);
  assert.deepEqual(matchBrief("Use Go. We are not using Kubernetes").map((m) => m.key), ["52"]);
  assert.deepEqual(matchBrief("Use Go; the team isn't using Docker").map((m) => m.key), ["52"]);
  assert.deepEqual(matchBrief("Use Terraform. Docker and Kubernetes are not required").map((m) => m.key), ["152"]);
  assert.deepEqual(matchBrief("We use Kubernetes and Docker, not Jenkins.").map((m) => m.key), ["88", "13"]);
  assert.deepEqual(matchBrief("Go services on Kubernetes; no Jenkins.").map((m) => m.key), ["52", "88"]);
  // Optional is not excluded.
  assert.deepEqual(matchBrief("Experience with Kubernetes is a plus, not required.").map((m) => m.key), ["88"]);
  assert.ok(mentions("88", "deploy to k8s"));
  assert.ok(!mentions("88", "Ship in Go"));
  assert.ok(mentions("221", "a public API"));
});
test("the route map keeps family links between skills in the same column", () => {
  const html = page({ ...example(), goal: "Observe deploys", targets: ["177", "134"] }, 0, "route");
  assert.match(html, /<path class="edge family" d="M22 31 C0 31 0 93 22 93"/);
});

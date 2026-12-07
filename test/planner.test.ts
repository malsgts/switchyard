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
import { matchBrief, searchSkills } from "../src/matcher.ts";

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

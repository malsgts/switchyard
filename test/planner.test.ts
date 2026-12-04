import test from "node:test";
import assert from "node:assert/strict";
import {
  catalog,
  compare,
  example,
  plan,
  routes,
  customKey,
} from "../src/planner.ts";
import { coach } from "../src/coach.ts";

test("the official taxonomy groups skills without inventing dependencies", () => {
  const p = { ...example(), targets: ["124", "26", "49"] };
  const steps = plan(p);
  assert.equal(catalog.length, 100);
  assert.deepEqual(
    steps.map((s) => s.key),
    ["124", "7", "26", "33", "49"],
  );
  assert.match(steps[0].why, /Android family/);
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
test("coach sends the goal, known skills and focus, then validates the result", async () => {
  const profile = example(),
    step = plan(profile)[0];
  const practice = {
    task: "Count events in a map.",
    check: "Three events produce two results.",
    bridge: "Use Map like a Python dictionary.",
  };
  const result = await coach(
    profile,
    step,
    "ten minutes",
    async (_url, init) => {
      assert.match(String(init?.body), /ten minutes/);
      assert.match(String(init?.body), /Python/);
      return Response.json({
        choices: [{ message: { content: JSON.stringify(practice) } }],
      });
    },
  );
  assert.deepEqual(result, { source: "model", ...practice });
});
for (const [cause, request] of Object.entries({
  unavailable: async () => {
    throw new Error("unavailable");
  },
  timeout: async () => {
    throw new DOMException("timed out", "TimeoutError");
  },
  overloaded: async () => new Response(null, { status: 503 }),
  malformed: async () =>
    Response.json({
      choices: [{ message: { content: '{"task":"wrong shape"}' } }],
    }),
}))
  test("model " + cause + " returns actionable offline practice", async () => {
    const p = example(),
      step = plan(p)[0];
    const result = await coach(p, step, "15 minutes", request);
    assert.equal(result.source, "offline");
    assert.equal(result.check, step.check);
    assert.equal(Object.keys(p.evidence).length, 0);
  });

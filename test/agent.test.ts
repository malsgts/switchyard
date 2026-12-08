import test from "node:test";
import assert from "node:assert/strict";
import { Agent } from "../src/agent.ts";
import { adaptExercise, proposeTargets, reviewEvidence } from "../src/coach.ts";
import { example, plan } from "../src/planner.ts";
import { answer, local, scripted, toolCall } from "./helpers.ts";

const profile = example();
const step = plan(profile)[0];
const exercise = {
  task: "Count events in a map.",
  check: "Three events produce two results.",
  bridge: "Use Map like a Python dictionary.",
};
const agentWith = (...replies: Parameters<typeof scripted>) => {
  const fake = scripted(...replies);
  return { agent: new Agent({ request: fake.request, env: local }), calls: fake.calls };
};

test("the coach sends goal, skills and focus, then validates the exercise", async () => {
  const { agent, calls } = agentWith(answer(exercise));
  const run = await adaptExercise(agent, profile, step, "ten minutes");
  assert.equal(run.source, "model");
  assert.deepEqual(run.value, exercise);
  assert.match(JSON.stringify(calls[0].body.messages), /Python.*ten minutes/);
  assert.deepEqual(calls[0].body.response_format, { type: "json_object" });
});

for (const [failure, reply] of Object.entries({
  unreachable: new TypeError("fetch failed"),
  timeout: new DOMException("timed out", "TimeoutError"),
  http_error: new Response(null, { status: 503 }),
  schema: answer({ task: "wrong shape" }),
}))
  test("a model " + failure + " falls back to the graph exercise", async () => {
    const { agent } = agentWith(reply);
    const run = await adaptExercise(agent, profile, step, "15 minutes");
    assert.equal(run.source, "offline");
    assert.equal(run.failure, failure);
    assert.equal(run.value.check, step.check);
    assert.equal(run.trace.at(-1)?.kind, "fallback");
  });

test("an invalid answer gets one repair attempt with the validation error", async () => {
  const { agent, calls } = agentWith({ content: "Sure! Practice maps." }, answer(exercise));
  const run = await adaptExercise(agent, profile, step, "focus");
  assert.equal(run.source, "model");
  assert.equal(calls.length, 2);
  assert.match(calls[1].body.messages.at(-1).content, /rejected: Reply contained no JSON/);
  assert.ok(run.trace.some((t) => t.kind === "repair"));
});

test("brief analysis uses catalog tools and accepts only grounded targets", async () => {
  const brief = "Ship our service to Kubernetes and keep the pipelines green.";
  const { agent, calls } = agentWith(
    toolCall("search_skills", { query: "kubernetes" }),
    toolCall("get_skill", { id: "88" }),
    answer({
      goal: "Run the service on Kubernetes",
      targets: [{ id: "88", reason: "The service ships to a cluster", quote: "to  kubernetes" }],
    }),
  );
  const run = await proposeTargets(agent, profile, brief);
  assert.equal(run.source, "model");
  assert.deepEqual(run.value.targets.map((t) => t.key), ["88"]);
  assert.equal(calls[0].body.tools.length, 2);
  // The third request is the tool-free final turn, with tool results as text.
  assert.equal(calls[2].body.tools, undefined);
  const toolReplies = calls[2].body.messages
    .filter((m: any) => m.role === "user" && m.content.startsWith("Tool result: "))
    .map((m: any) => ({ content: m.content }));
  assert.match(toolReplies[0].content, /"name":"Kubernetes"/);
  assert.match(toolReplies[1].content, /practicePrerequisites":\["Docker"\]/);
  assert.equal(run.trace.filter((t) => t.kind === "tool").length, 2);
});

test("invented skill ids and invented quotes are rejected, then the offline matcher answers", async () => {
  const brief = "We deploy with Docker and Terraform.";
  const { agent, calls } = agentWith(
    answer({ goal: "Deploy", targets: [{ id: "9999", reason: "x", quote: "Docker" }] }),
    answer({ goal: "Deploy", targets: [{ id: "13", reason: "x", quote: "Docker Swarm clusters" }] }),
  );
  const run = await proposeTargets(agent, profile, brief);
  assert.equal(calls.length, 2);
  assert.match(calls[1].body.messages.at(-1).content, /unknown skill ids 9999/);
  assert.equal(run.source, "offline");
  assert.equal(run.failure, "schema");
  assert.match(run.trace.at(-1)!.note, /not exact words from the brief/);
  assert.deepEqual(run.value.targets.map((t) => t.key), ["13", "152"]);
  assert.equal(run.value.goal, "We deploy with Docker and Terraform");
});

test("a provider without tool support is retried with the catalog in the prompt", async () => {
  const { agent, calls } = agentWith(
    new Response(null, { status: 400 }),
    answer({ goal: "Containers", targets: [{ id: "13", reason: "Named", quote: "docker" }] }),
  );
  const run = await proposeTargets(agent, profile, "Package everything with Docker please.");
  assert.equal(run.source, "model");
  assert.equal(calls[1].body.tools, undefined);
  assert.match(calls[1].body.messages[1].content, /13: Docker/);
});

test("the tool budget forces an answer, and a model that keeps calling tools falls back", async () => {
  const { agent, calls } = agentWith(toolCall("search_skills", { query: "x" }));
  const run = await proposeTargets(agent, profile, "Something with Docker in it.");
  assert.equal(run.failure, "tool_loop");
  assert.equal(calls.length, 3);
  assert.equal(calls[2].body.tools, undefined);
  assert.ok(calls[2].body.messages.every((m: any) => m.role !== "tool" && !m.tool_calls));
  assert.match(calls[2].body.messages.at(-1).content, /Reply now with the final JSON/);
  assert.deepEqual(run.value.targets.map((t) => t.key), ["13"]);
});

test("a burst of tool calls is capped per round and the model still answers", async () => {
  const burst = {
    tool_calls: Array.from({ length: 37 }, (_, i) => ({ id: "b" + i, function: { name: "search_skills", arguments: JSON.stringify({ query: "q" + i }) } })),
  };
  const { agent, calls } = agentWith(
    burst,
    answer({ goal: "Containers", targets: [{ id: "13", reason: "Named", quote: "Docker" }] }),
  );
  const run = await proposeTargets(agent, profile, "Package everything with Docker please.");
  assert.equal(run.source, "model");
  const results = calls[1].body.messages.filter((m: any) => m.role === "tool");
  assert.equal(results.length, 37);
  assert.match(results[36].content, /Skipped/);
  assert.ok(run.trace.some((t) => /Skipped 31/.test(t.note)));
  assert.match(calls[0].body.messages[1].content, /"candidates":\[\{"id":"13"/);
});

test("repeated failures open the circuit so the coach stops waiting on a dead model", async () => {
  const { agent, calls } = agentWith(new TypeError("fetch failed"));
  for (let i = 0; i < 3; i++) await adaptExercise(agent, profile, step, "x");
  assert.ok(agent.breaker().openUntil > Date.now());
  const run = await adaptExercise(agent, profile, step, "x");
  assert.equal(run.failure, "circuit_open");
  assert.equal(calls.length, 3);
  agent.reset();
  assert.equal(agent.breaker().openUntil, 0);
});

test("a simulated fault applies once and the repair reaches the real model", async () => {
  const { agent, calls } = agentWith(answer(exercise));
  const run = await adaptExercise(agent, profile, step, "x", { fault: "invent" });
  assert.equal(run.source, "model");
  assert.equal(calls.length, 1);
  assert.deepEqual(run.trace.map((t) => t.kind), ["fault", "model", "repair", "model"]);
});

test("simulated failures never count toward the shared circuit breaker", async () => {
  const { agent, calls } = agentWith(answer(exercise));
  for (let i = 0; i < 4; i++)
    assert.equal((await adaptExercise(agent, profile, step, "x", { fault: "timeout" })).failure, "timeout");
  assert.deepEqual(agent.breaker(), { failures: 0, openUntil: 0 });
  assert.equal((await adaptExercise(agent, profile, step, "x")).source, "model");
  assert.equal(calls.length, 1);
});

test("a real quote that does not name the skill is rejected", async () => {
  const { agent, calls } = agentWith(
    answer({ goal: "Go services", targets: [{ id: "88", reason: "Deploys", quote: "Ship in Go" }] }),
    answer({ goal: "Go services", targets: [{ id: "52", reason: "Language", quote: "Ship in Go" }, { id: "88", reason: "Deploys", quote: "deploy to Kubernetes" }] }),
  );
  const run = await proposeTargets(agent, profile, "Ship in Go and deploy to Kubernetes.");
  assert.match(calls[1].body.messages.at(-1).content, /quotes for Kubernetes do not name the skill/);
  assert.equal(run.source, "model");
  assert.deepEqual(run.value.targets.map((t) => t.key), ["52", "88"]);
});

test("a negation keeps the skills it does not cover, and quotes must match whole words", async () => {
  const { agent } = agentWith(
    answer({ goal: "Deploy Go services", targets: [{ id: "52", reason: "Language", quote: "Go services" }] }),
  );
  const run = await proposeTargets(agent, profile, "Deploy Go services without Kubernetes");
  assert.equal(run.source, "model");
  assert.deepEqual(run.value.targets.map((t) => t.key), ["52"]);

  const partial = agentWith(
    answer({ goal: "Front end", targets: [{ id: "56", reason: "Language", quote: "Java" }] }),
    answer({ goal: "Front end", targets: [{ id: "56", reason: "Language", quote: "Java" }] }),
  );
  const rejected = await proposeTargets(partial.agent, profile, "We build the front end in JavaScript.");
  assert.match(partial.calls[1].body.messages.at(-1).content, /quotes for Java are not exact words/);
  assert.equal(rejected.source, "offline");
  assert.deepEqual(rejected.value.targets.map((t) => t.key), ["7"]);
});

test("a skill the brief rules out is rejected, and never offered as a candidate", async () => {
  const brief = "Ship in Go. Kubernetes is explicitly out of scope.";
  const { agent, calls } = agentWith(
    answer({ goal: "Go services", targets: [{ id: "88", reason: "Deploys", quote: "Kubernetes" }] }),
  );
  const run = await proposeTargets(agent, profile, brief);
  assert.doesNotMatch(calls[0].body.messages[1].content, /"id":"88"/);
  assert.match(calls[1].body.messages.at(-1).content, /the brief rules out Kubernetes/);
  assert.equal(run.source, "offline");
  assert.deepEqual(run.value.targets.map((t) => t.key), ["52"]);
});

test("remote endpoints need https; keys are sent but never traced", async () => {
  const insecure = scripted(answer(exercise));
  const off = new Agent({ request: insecure.request, env: { COACH_URL: "http://example.com/v1" } });
  assert.equal((await adaptExercise(off, profile, step, "x")).failure, "disabled");
  assert.equal(insecure.calls.length, 0);
  const hosted = scripted(answer(exercise));
  const agent = new Agent({
    request: hosted.request,
    env: { COACH_URL: "https://llm.example/v1/chat/completions", COACH_API_KEY: "test-key", COACH_MODEL: "m" },
  });
  const run = await adaptExercise(agent, profile, step, "x");
  assert.equal(hosted.calls[0].headers.Authorization, "Bearer test-key");
  assert.doesNotMatch(JSON.stringify(run.trace), /test-key/);
  assert.equal(agent.describe(), "m at llm.example");
});

test("evidence review asks for a follow-up, and returns no verdict when offline", async () => {
  const practice = { task: step.task, check: step.check };
  const { agent } = agentWith(
    answer({ verdict: "needs_more" , feedback: "You mention the mixed case only." }),
    answer({ verdict: "needs_more", feedback: "You mention the mixed case only.", followUp: "What did the empty list return?" }),
  );
  const run = await reviewEvidence(agent, step, practice, "Grouped a mix of builds");
  assert.equal(run.value?.followUp, "What did the empty list return?");
  const offline = new Agent({ request: scripted(new TypeError("down")).request, env: local });
  assert.equal((await reviewEvidence(offline, step, practice, "anything")).value, null);
});

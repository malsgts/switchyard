import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { application, type AppOptions } from "../src/server.ts";
import { answer, local, scripted, toolCall } from "./helpers.ts";

/** A second browser profile against an already running server. */
async function serveAs(url: string) {
  const entry = await fetch(url);
  const headers = { cookie: entry.headers.get("set-cookie")!.split(";")[0] };
  return {
    get: (path: string) => fetch(url + path, { headers }),
    post: (path: string, values: Record<string, string>) =>
      fetch(url + path, { method: "POST", headers, redirect: "manual", body: new URLSearchParams(values) }),
  };
}

async function serve(file: string, options: AppOptions) {
  const server = application(file, options);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const entry = await fetch(url);
  const headers = { cookie: entry.headers.get("set-cookie")!.split(";")[0] };
  return {
    server,
    url,
    get: (path: string) => fetch(url + path, { headers }),
    post: (path: string, values: Record<string, string>) =>
      fetch(url + path, {
        method: "POST",
        headers,
        redirect: "manual",
        body: new URLSearchParams(values),
      }),
    async close() {
      const closed = once(server, "close");
      server.close();
      await closed;
    },
  };
}

test("a learner can edit a profile, practice, preview a changed goal and return to earned credit", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "switchyard-test-"));
  const file = join(dir, "test.sqlite");
  async function open() {
    const server = application(file, { env: { COACH_URL: "off" } });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    return {
      server,
      url: "http://127.0.0.1:" + (server.address() as AddressInfo).port,
    };
  }
  let app = await open();
  const close = async () => {
    const closed = once(app.server, "close");
    app.server.close();
    await closed;
  };
  t.after(async () => {
    await close();
    rmSync(dir, { recursive: true, force: true });
  });
  const start = await fetch(app.url);
  const cookie = start.headers.get("set-cookie")!.split(";")[0];
  const headers = { cookie };
  async function get(path: string) {
    return (await fetch(app.url + path, { headers })).text();
  }
  async function post(
    path: string,
    revision: number,
    values: Record<string, string>,
  ) {
    return fetch(app.url + path, {
      method: "POST",
      headers,
      redirect: "manual",
      body: new URLSearchParams({ revision: String(revision), ...values }),
    });
  }
  assert.match(await start.text(), /Ship a typed status API/);
  assert.equal(
    (
      await post("/profile", 0, {
        name: "Rae",
        experience: "Built Python CLIs",
        "level:75": "3",
        addSkill: "SQL",
        addLevel: "2",
      })
    ).status,
    303,
  );
  assert.match(await get("/profile"), /Built Python CLIs/);
  assert.equal(
    (
      await post("/complete", 1, {
        key: "7",
        proof: "Empty input returned an empty summary.",
      })
    ).status,
    303,
  );
  assert.equal(
    (await post("/complete", 1, { key: "7", proof: "Stale browser tab" }))
      .status,
    409,
  );
  const preview = await post("/review", 2, { preset: "delivery" });
  assert.match(
    await preview.text(),
    /Evidence kept outside this route<\/dt>\s*<dd>JavaScript/,
  );
  assert.match(await get("/"), /Ship a typed status API/);
  assert.equal((await post("/apply", 2, { preset: "delivery" })).status, 303);
  assert.match(await get("/evidence"), /Saved from another route/);
  assert.equal((await post("/review", 3, { goal: "Empty route" })).status, 400);
  assert.equal((await post("/apply", 3, { preset: "service" })).status, 303);
  assert.match(await get("/"), /Evidence saved/);
  await close();
  app = await open();
  assert.match(await get("/evidence"), /Empty input returned an empty summary/);
  assert.doesNotMatch(
    await (await fetch(app.url + "/evidence")).text(),
    /Empty input returned/,
  );
  assert.equal(
    (
      await post("/apply", 4, {
        goal: "Document release",
        extra: "Release notes",
      })
    ).status,
    303,
  );
  assert.match(await get("/"), /release notes/);
});

test("an outage keeps the adopted exercise and its pass condition survives completion", async (t) => {
  let available = true;
  const model = scripted(() =>
    available
      ? answer({ task: "Build a Map of failed services.", check: "Empty input yields a Map of size zero.", bridge: "Map keys correspond to dictionary keys." })
      : new TypeError("fetch failed"),
  );
  const app = await serve(":memory:", { request: model.request, env: local });
  t.after(() => app.close());
  assert.match(await (await app.post("/coach", { revision: "0", focus: "Use Python dictionaries." })).text(), /exercise saved/);
  available = false;
  const offline = await (await app.post("/coach", { revision: "1", focus: "Try another example." })).text();
  assert.match(offline, /Coach unavailable/);
  assert.match(offline, /could not be reached/);
  assert.match(offline, /Empty input yields a Map of size zero/);
  const saved = await app.post("/complete", { revision: "1", key: "7", proof: "Measured a Map size of zero." });
  assert.equal(saved.headers.get("location"), "/?saved=unreachable");
  assert.match(await (await app.get("/?saved=unreachable")).text(), /saved as self-reported/);
  const notebook = await (await app.get("/evidence")).text();
  assert.match(notebook, /Empty input yields a Map of size zero/);
  assert.match(notebook, /Measured a Map size of zero/);
  assert.match(notebook, /Self-reported/);
});

test("a brief becomes grounded targets, the coach reviews evidence and every run is logged", async (t) => {
  let reviews = 0;
  const model = scripted((body) => {
    const system = body.messages[0].content;
    if (/job post/.test(system))
      return body.messages.some((m: any) => m.role === "tool")
        ? answer({ goal: "Operate services on Kubernetes", targets: [{ id: "88", reason: "Deploys go to a cluster", quote: "Kubernetes" }] })
        : toolCall("search_skills", { query: "Kubernetes" });
    if (/review a developer/.test(system))
      return ++reviews === 1
        ? answer({ verdict: "needs_more", feedback: "The mixed case is covered.", followUp: "What did the empty list return?" })
        : answer({ verdict: "meets", feedback: "Both cases were observed." });
    return answer({ task: "Unused exercise text", check: "Unused check text", bridge: "Unused bridge" });
  });
  const app = await serve(":memory:", { request: model.request, env: local });
  t.after(() => app.close());

  const proposal = await (await app.post("/brief", { brief: "We deploy every service to Kubernetes from Docker images with a weekly release." })).text();
  assert.match(proposal, /Coach proposal/);
  assert.match(proposal, /<q>Kubernetes<\/q>/);
  assert.match(proposal, /value="Operate services on Kubernetes"/);
  assert.match(proposal, /value="88"\s*checked/);
  assert.match(proposal, /Also named in your brief[\s\S]*Docker <q>Docker<\/q>/);
  assert.match(proposal, /value="13"\s*checked/);
  const scoped = await (await app.post("/brief", { brief: "We deploy every service to Kubernetes; Docker is out of scope for now." })).text();
  assert.doesNotMatch(scoped, /Also named in your brief/);
  assert.doesNotMatch(scoped, /value="13"\s*checked/);
  assert.match(await (await app.post("/review", { revision: "0", goal: "Operate services on Kubernetes", target: "88" })).text(), /Time to finish/);

  const probe = await app.post("/complete", { revision: "0", key: "7", proof: "Grouped a mix of builds." });
  assert.equal(probe.status, 200);
  const probed = await probe.text();
  assert.match(probed, /What did the empty list return\?/);
  assert.match(probed, />Grouped a mix of builds.<\/textarea>/);
  const done = await app.post("/complete", { revision: "0", key: "7", proof: "Grouped a mix; the empty list returned {}." });
  assert.equal(done.headers.get("location"), "/?saved=coach");
  assert.match(await (await app.get("/evidence")).text(), /Coach reviewed · Both cases were observed/);

  assert.equal((await app.post("/fault", { fault: "timeout" })).status, 303);
  assert.match(await (await app.get("/log")).text(), /Will be replaced: Time out/);
  assert.match(await (await app.post("/coach", { revision: "1", focus: "anything" })).text(), /did not answer in time/);
  const log = await (await app.get("/log")).text();
  for (const line of [/Brief to route/, /search_skills/, /Review evidence/, /Simulated timeout/, /Sent normally/])
    assert.match(log, line);
  assert.equal((await app.post("/fault", { fault: "explode" })).status, 400);

  // A drill armed by one learner never reaches another.
  assert.equal((await app.post("/fault", { fault: "timeout" })).status, 303);
  const other = await serveAs(app.url);
  assert.match(await (await other.get("/log")).text(), /Sent normally/);
  assert.match(await (await other.post("/coach", { revision: "0", focus: "anything" })).text(), /exercise saved/);
  assert.match(await (await app.get("/log")).text(), /Will be replaced: Time out/);

  const exported = await app.get("/export.md");
  assert.match(exported.headers.get("content-type")!, /text\/markdown/);
  const md = await exported.text();
  assert.match(md, /^# Ship a typed status API/);
  assert.match(md, /- \[x\] \*\*JavaScript\*\* — evidence saved/);
  assert.match(md, /Coach reviewed: Both cases were observed/);
});

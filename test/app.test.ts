import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { application } from "../src/server.ts";

test("a learner can edit a profile, practice, preview a changed goal and return to earned credit", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "switchyard-test-"));
  const file = join(dir, "test.sqlite");
  async function open() {
    const server = application(file);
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
  const server = application(":memory:", async (_profile, step) =>
    available
      ? { source: "model", task: "Build a Map of failed services.", check: "Empty input yields a Map of size zero.", bridge: "Map keys correspond to dictionary keys." }
      : { source: "offline", task: step.task, check: step.check, bridge: "Use the local exercise." }
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    const closed = once(server, "close");
    server.close();
    await closed;
  });
  const url = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const entry = await fetch(url);
  const headers = { cookie: entry.headers.get("set-cookie")!.split(";")[0] };
  async function post(path: string, values: Record<string,string>) {
    return fetch(url + path, { method:"POST", headers, redirect:"manual", body:new URLSearchParams(values) });
  }
  assert.match(await (await post("/coach",{revision:"0",focus:"Use Python dictionaries."})).text(), /exercise saved/);
  available = false;
  const offline = await (await post("/coach",{revision:"1",focus:"Try another example."})).text();
  assert.match(offline,/Coach unavailable/);
  assert.match(offline,/Empty input yields a Map of size zero/);
  assert.equal((await post("/complete",{revision:"1",key:"7",proof:"Measured a Map size of zero."})).status,303);
  const notebook = await (await fetch(url+"/evidence",{headers})).text();
  assert.match(notebook,/Empty input yields a Map of size zero/);
  assert.match(notebook,/Measured a Map size of zero/);
});

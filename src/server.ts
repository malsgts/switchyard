import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { coach } from "./coach.ts";
import {
  customKey,
  example,
  plan,
  routes,
  validKey,
  type Level,
  type Profile,
} from "./planner.ts";
import { page, type Screen } from "./view.ts";

const css = readFileSync(new URL("../public/style.css", import.meta.url));
class InputError extends Error {}
function field(data: URLSearchParams, key: string, max: number) {
  const value = (data.get(key) ?? "").trim();
  if (!value || value.length > max)
    throw new InputError("Check the " + key + " field.");
  return value;
}
function level(value: string | null): Level {
  if (!value || !["1", "2", "3"].includes(value))
    throw new InputError("Choose a listed skill level.");
  return Number(value) as Level;
}
function reviseGoal(profile: Profile, data: URLSearchParams): Profile {
  const preset = data.get("preset");
  if (preset && Object.hasOwn(routes, preset)) {
    const route = routes[preset as keyof typeof routes];
    return { ...profile, goal: route.title, targets: [...route.targets] };
  }
  const goal = field(data, "goal", 100);
  const targets = new Set(data.getAll("target"));
  const extra = data.get("extra")?.trim();
  if (extra) targets.add(customKey(extra));
  if (
    !targets.size ||
    targets.size > 125 ||
    [...targets].some((key) => !validKey(key))
  )
    throw new InputError("Choose at least one valid target skill.");
  return { ...profile, goal, targets: [...targets] };
}
async function formData(req: IncomingMessage) {
  if (
    req.headers["content-type"]?.split(";")[0] !==
    "application/x-www-form-urlencoded"
  )
    throw new InputError("Submit the form as URL-encoded data.");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > 24_000) throw new InputError("The form is too large.");
    chunks.push(bytes);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString());
}
export function application(file: string, generate: typeof coach = coach) {
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(
    "PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS profiles (id TEXT PRIMARY KEY, revision INTEGER NOT NULL, body TEXT NOT NULL)",
  );
  const select = db.prepare("SELECT revision, body FROM profiles WHERE id=?");
  const insert = db.prepare("INSERT INTO profiles VALUES (?,0,?)");
  const update = db.prepare(
    "UPDATE profiles SET revision=revision+1,body=? WHERE id=? AND revision=?",
  );
  const paths: Record<string, Screen> = {
    "/": "route",
    "/profile": "profile",
    "/edit": "edit",
    "/evidence": "evidence",
  };
  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;
    const host = req.headers.host ?? "";
    if (
      !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ||
      (req.headers.origin && req.headers.origin !== "http://" + host)
    ) {
      res.writeHead(403).end("Local workspace only.");
      return;
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    );
    res.setHeader("Cache-Control", "no-store");
    if (path === "/style.css" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "text/css" }).end(css);
      return;
    }
    if (req.method === "GET" && !Object.hasOwn(paths, path)) {
      res.writeHead(404).end("Page not found");
      return;
    }
    if (req.method !== "GET" && req.method !== "POST") {
      res.writeHead(405, { Allow: "GET, POST" }).end();
      return;
    }
    let id =
      req.headers.cookie?.match(/(?:^|; *)sy=([a-f0-9-]{36})(?:;|$)/)?.[1] ??
      "";
    let row = select.get(id);
    if (!row) {
      id = randomUUID();
      const body = JSON.stringify(example());
      insert.run(id, body);
      row = { body, revision: 0 };
      res.setHeader(
        "Set-Cookie",
        "sy=" + id + "; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000",
      );
    }
    const profile: Profile = JSON.parse(String(row.body)),
      revision = Number(row.revision);
    function render(body: string, status = 200) {
      res
        .writeHead(status, { "Content-Type": "text/html; charset=utf-8" })
        .end(body);
    }
    if (req.method === "GET") {
      render(page(profile, revision, paths[path]));
      return;
    }
    try {
      const data = await formData(req);
      if (data.get("revision") !== String(revision)) {
        render(
          page(profile, revision, "route", {
            notice:
              "This route changed in another tab. Review the latest version before saving.",
          }),
          409,
        );
        return;
      }
      let revised: Profile;
      if (path === "/review" || path === "/apply") {
        revised = reviseGoal(profile, data);
        if (path === "/review") {
          render(page(profile, revision, "review", { candidate: revised }));
          return;
        }
      } else if (path === "/profile") {
        const skills: Record<string, Level> = {};
        for (const [key, val] of data)
          if (key.startsWith("level:") && val !== "0") {
            const skill = key.slice(6);
            if (!validKey(skill)) throw new InputError("Unknown skill.");
            skills[skill] = level(val);
          }
        if (data.get("addSkill")?.trim()) {
          const key = customKey(field(data, "addSkill", 48));
          if (!validKey(key)) throw new InputError("Use a short skill name.");
          skills[key] = level(data.get("addLevel"));
        }
        revised = {
          ...profile,
          name: field(data, "name", 60),
          experience: field(data, "experience", 500),
          skills,
        };
      } else if (path === "/complete" || path === "/coach") {
        const next = plan(profile).find((s) => s.status === "practice");
        if (!next) throw new InputError("This route is complete.");
        if (path === "/coach") {
          const practice = await generate(
            profile,
            next,
            field(data, "focus", 350),
          );
          if (practice.source === "model") {
            const adapted = {
              ...profile,
              adaptations: {
                ...profile.adaptations,
                [next.key]: {
                  goal: profile.goal,
                  task: practice.task,
                  check: practice.check,
                  bridge: practice.bridge,
                },
              },
            };
            if (
              update.run(JSON.stringify(adapted), id, revision).changes !== 1
            ) {
              res
                .writeHead(409)
                .end(
                  "Your route changed while the coach was working. Reload to see your route.",
                );
              return;
            }
            render(
              page(adapted, revision + 1, "route", {
                result: { step: next.key, practice },
              }),
            );
            return;
          }
          render(
            page(profile, revision, "route", {
              result: { step: next.key, practice },
            }),
          );
          return;
        }
        const proof = field(data, "proof", 500);
        if (data.get("key") !== next.key || proof.length < 8)
          throw new InputError(
            "Record the result of the current exercise in at least eight characters.",
          );
        const saved = profile.adaptations?.[next.key];
        const check = saved?.goal === profile.goal ? saved.check : next.check;
        revised = {
          ...profile,
          evidence: { ...profile.evidence, [next.key]: proof },
          criteria: { ...profile.criteria, [next.key]: check },
        };
      } else {
        res.writeHead(404).end("Unknown action");
        return;
      }
      if (update.run(JSON.stringify(revised), id, revision).changes !== 1) {
        res.writeHead(409).end("Your route changed. Reload before saving.");
        return;
      }
      res.writeHead(303, { Location: "/" }).end();
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      render(
        page(
          profile,
          revision,
          path === "/profile"
            ? "profile"
            : path === "/review" || path === "/apply"
              ? "edit"
              : "route",
          { notice: error.message },
        ),
        400,
      );
    }
  }
  const server = createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end("Unable to load the workspace.");
    });
  });
  server.once("close", () => db.close());
  return server;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const port = Number(process.env.PORT ?? 4317);
  application(process.env.SWITCHYARD_DB ?? "data/switchyard.sqlite").listen(
    port,
    "127.0.0.1",
    () => console.log("Switchyard is ready at http://127.0.0.1:" + port),
  );
}

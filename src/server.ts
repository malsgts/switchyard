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
import {
  Agent,
  failures,
  faults,
  type AgentOptions,
  type Fault,
  type Failure,
  type Run,
  type TraceEvent,
} from "./agent.ts";
import {
  adaptExercise,
  explain,
  proposeTargets,
  reviewEvidence,
} from "./coach.ts";
import {
  customKey,
  example,
  plan,
  routes,
  validKey,
  type Level,
  type Profile,
  type Review,
} from "./planner.ts";
import { matchBrief } from "./matcher.ts";
import { markdown, page, type LoggedRun, type Screen } from "./view.ts";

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
function pace(value: string | null) {
  if (!value) return undefined;
  const hours = Number(value);
  if (!Number.isInteger(hours) || hours < 1 || hours > 40)
    throw new InputError("Plan between 1 and 40 hours per week.");
  return hours;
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
/** Messages for the redirect after a completion; keys are never echoed raw. */
function savedNotice(key: string | null) {
  if (key === "coach") return "Coach review: your note shows the pass condition. Evidence saved.";
  if (key === "self") return "Saved as self-reported evidence.";
  if (key && (failures as readonly string[]).includes(key))
    return explain(key as Failure) + ", so your note was saved as self-reported evidence.";
  return undefined;
}

export type AppOptions = AgentOptions;
export function application(file: string, options: AppOptions = {}) {
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
  const agent = new Agent(options);
  /** Armed failure drills, one per learner, consumed by that learner's next coach call. */
  const drills = new Map<string, Fault>();
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS profiles (id TEXT PRIMARY KEY, revision INTEGER NOT NULL, body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS agent_runs (id INTEGER PRIMARY KEY, profile TEXT NOT NULL, at TEXT NOT NULL,
      task TEXT NOT NULL, source TEXT NOT NULL, failure TEXT, trace TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS agent_runs_profile ON agent_runs (profile, id)`);
  const select = db.prepare("SELECT revision, body FROM profiles WHERE id=?");
  const insert = db.prepare("INSERT INTO profiles VALUES (?,0,?)");
  const update = db.prepare(
    "UPDATE profiles SET revision=revision+1,body=? WHERE id=? AND revision=?",
  );
  const logRun = db.prepare(
    "INSERT INTO agent_runs (profile, at, task, source, failure, trace) VALUES (?,?,?,?,?,?)",
  );
  const pruneRuns = db.prepare(
    "DELETE FROM agent_runs WHERE profile=? AND id <= (SELECT id FROM agent_runs WHERE profile=? ORDER BY id DESC LIMIT 1 OFFSET 100)",
  );
  const recentRuns = db.prepare(
    "SELECT at, task, source, failure, trace FROM agent_runs WHERE profile=? ORDER BY id DESC LIMIT 25",
  );
  /** Keeps a trace of every agent run; traces never contain credentials. */
  function record<T>(profileId: string, run: Run<T>) {
    logRun.run(profileId, new Date().toISOString(), run.task, run.source, run.failure ?? null, JSON.stringify(run.trace));
    pruneRuns.run(profileId, profileId);
    return run;
  }
  const paths: Record<string, Screen> = {
    "/": "route",
    "/profile": "profile",
    "/edit": "edit",
    "/evidence": "evidence",
    "/brief": "brief",
    "/log": "log",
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
    if (req.method === "GET" && !Object.hasOwn(paths, path) && path !== "/export.md") {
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
    function coachLog() {
      const runs = recentRuns.all(id).map(
        (r): LoggedRun => ({
          at: String(r.at),
          task: String(r.task),
          source: r.source === "model" ? "model" : "offline",
          failure: r.failure ? (String(r.failure) as Failure) : undefined,
          trace: JSON.parse(String(r.trace)) as TraceEvent[],
        }),
      );
      return { runs, endpoint: agent.describe(), breaker: agent.breaker(), fault: drills.get(id) ?? "none" };
    }
    function drill() {
      const fault = drills.get(id);
      drills.delete(id);
      return fault ? { fault } : {};
    }
    if (req.method === "GET") {
      if (path === "/export.md") {
        res
          .writeHead(200, {
            "Content-Type": "text/markdown; charset=utf-8",
            "Content-Disposition": 'attachment; filename="switchyard-route.md"',
          })
          .end(markdown(profile));
        return;
      }
      render(
        page(profile, revision, paths[path], {
          notice: path === "/" ? savedNotice(url.searchParams.get("saved")) : undefined,
          log: path === "/log" ? coachLog() : undefined,
        }),
      );
      return;
    }
    try {
      const data = await formData(req);
      // Neither action changes the profile, so they skip the revision check.
      if (path === "/fault") {
        const choice = data.get("fault") ?? "";
        if (choice === "reset") {
          drills.delete(id);
          agent.reset();
        } else if ((faults as readonly string[]).includes(choice)) drills.set(id, choice as Fault);
        else throw new InputError("Choose a listed failure.");
        res.writeHead(303, { Location: "/log" }).end();
        return;
      }
      if (path === "/brief") {
        const brief = field(data, "brief", 4000);
        if (brief.length < 20) throw new InputError("Paste at least a sentence or two of the brief.");
        const run = record(id, await proposeTargets(agent, profile, brief, drill()));
        const chosen = run.value.targets.map((t) => t.key);
        // Small models skip technologies the brief names outright; keep them, pre-checked.
        const alsoNamed =
          run.source === "model" ? matchBrief(brief, 8).filter((m) => !chosen.includes(m.key)) : [];
        render(
          page(profile, revision, "edit", {
            draft: {
              goal: run.value.goal,
              targets: [...chosen, ...alsoNamed.map((m) => m.key)],
              proposal: run,
              alsoNamed,
            },
          }),
        );
        return;
      }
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
      let saved = "";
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
          hoursPerWeek: pace(data.get("hoursPerWeek")) ?? profile.hoursPerWeek,
        };
      } else if (path === "/complete" || path === "/coach") {
        const next = plan(profile).find((s) => s.status === "practice");
        if (!next) throw new InputError("This route is complete.");
        const adapted = profile.adaptations?.[next.key];
        const current = adapted?.goal === profile.goal ? adapted : next;
        if (path === "/coach") {
          const run = record(id, await adaptExercise(agent, profile, next, field(data, "focus", 350), drill()));
          const result = { step: next.key, source: run.source, failure: run.failure, practice: run.value };
          if (run.source === "model") {
            const withExercise: Profile = {
              ...profile,
              adaptations: {
                ...profile.adaptations,
                [next.key]: { goal: profile.goal, ...run.value },
              },
            };
            if (update.run(JSON.stringify(withExercise), id, revision).changes !== 1) {
              res
                .writeHead(409)
                .end("Your route changed while the coach was working. Reload to see your route.");
              return;
            }
            render(page(withExercise, revision + 1, "route", { result }));
            return;
          }
          render(page(profile, revision, "route", { result }));
          return;
        }
        const proof = field(data, "proof", 500);
        if (data.get("key") !== next.key || proof.length < 8)
          throw new InputError(
            "Record the result of the current exercise in at least eight characters.",
          );
        let review: Review = { by: "learner" };
        saved = "self";
        if (data.get("mode") !== "self") {
          const run = record(id, await reviewEvidence(agent, next, current, proof, drill()));
          if (run.value?.verdict === "needs_more") {
            // The learner decides: add detail, or save it as self-reported.
            render(page(profile, revision, "route", { review: { step: next.key, proof, verdict: run.value } }));
            return;
          }
          if (run.value) {
            review = { by: "coach", feedback: run.value.feedback };
            saved = "coach";
          } else saved = run.failure ?? "self";
        }
        revised = {
          ...profile,
          evidence: { ...profile.evidence, [next.key]: proof },
          criteria: { ...profile.criteria, [next.key]: current.check },
          reviews: { ...profile.reviews, [next.key]: review },
        };
      } else {
        res.writeHead(404).end("Unknown action");
        return;
      }
      if (update.run(JSON.stringify(revised), id, revision).changes !== 1) {
        res.writeHead(409).end("Your route changed. Reload before saving.");
        return;
      }
      res.writeHead(303, { Location: saved ? "/?saved=" + saved : "/" }).end();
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
              : path === "/brief"
                ? "brief"
                : path === "/fault"
                  ? "log"
                  : "route",
          { notice: error.message, log: path === "/fault" ? coachLog() : undefined },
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
  const app = application(process.env.SWITCHYARD_DB ?? "data/switchyard.sqlite");
  app.listen(port, "127.0.0.1", () =>
    console.log("Switchyard is ready at http://127.0.0.1:" + port),
  );
}

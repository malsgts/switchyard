import {
  catalog,
  compare,
  forecast,
  levels,
  plan,
  routes,
  skillName,
  type Profile,
  type Step,
} from "./planner.ts";
import { explain, type Practice, type Proposal, type Verdict } from "./coach.ts";
import type { Failure, Fault, Run, TraceEvent } from "./agent.ts";

class Markup {
  value: string;
  constructor(value: string) {
    this.value = value;
  }
}
function escape(value: unknown): string {
  if (value instanceof Markup) return value.value;
  if (Array.isArray(value)) return value.map(escape).join("");
  return String(value ?? "").replace(
    /[&<>"']/g,
    (ch) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        ch
      ]!,
  );
}
function html(parts: TemplateStringsArray, ...values: unknown[]) {
  return new Markup(
    parts.reduce(
      (s, part, i) => s + part + (i < values.length ? escape(values[i]) : ""),
      "",
    ),
  );
}
const on = (active: boolean, attribute: string) => (active ? attribute : "");
const day = (date: Date) =>
  date.toLocaleDateString("en", { month: "short", day: "numeric", year: "numeric" });
const plural = (n: number, one: string, many = one + "s") =>
  n + " " + (n === 1 ? one : many);
const clip = (text: string, max: number) =>
  text.length > max ? text.slice(0, max - 1) + "…" : text;

export type Screen =
  | "route"
  | "profile"
  | "edit"
  | "review"
  | "evidence"
  | "brief"
  | "log";
export type Result = {
  step: string;
  source: "model" | "offline";
  failure?: Failure;
  practice: Practice;
};
export type PendingReview = { step: string; proof: string; verdict: Verdict };
export type Draft = {
  goal: string;
  targets: string[];
  proposal: Run<Proposal>;
  /** Skills the brief names that the model did not choose. */
  alsoNamed?: { key: string; quote: string }[];
};
export type LoggedRun = {
  at: string;
  task: string;
  source: "model" | "offline";
  failure?: Failure;
  trace: TraceEvent[];
};
export type CoachLog = {
  runs: LoggedRun[];
  endpoint: string;
  breaker: { failures: number; openUntil: number };
  fault: Fault;
};
type Options = {
  candidate?: Profile;
  result?: Result;
  review?: PendingReview;
  draft?: Draft;
  log?: CoachLog;
  notice?: string;
};

/** A left-to-right map: practice dependencies are solid, taxonomy families dashed. */
function routeMap(steps: Step[], current?: string) {
  const byKey = new Map(steps.map((s) => [s.key, s]));
  const depth = new Map<string, number>();
  const depthOf = (key: string, trail: string[] = []): number => {
    if (depth.has(key)) return depth.get(key)!;
    const needs = (byKey.get(key)?.needs ?? []).filter(
      (n) => byKey.has(n) && !trail.includes(n),
    );
    const d = needs.length
      ? 1 + Math.max(...needs.map((n) => depthOf(n, [...trail, key])))
      : 0;
    depth.set(key, d);
    return d;
  };
  steps.forEach((s) => depthOf(s.key));
  const columns: Step[][] = [];
  for (const s of steps) (columns[depth.get(s.key)!] ??= []).push(s);
  const W = 196, H = 62, NODE_W = 168, NODE_H = 46, PAD = 8, GUTTER = 22;
  const at = new Map<string, { x: number; y: number }>();
  columns.forEach((col, c) =>
    col.forEach((s, r) => at.set(s.key, { x: GUTTER + c * W, y: PAD + r * H })),
  );
  const width = GUTTER + PAD + (columns.length - 1) * W + NODE_W;
  const height = PAD * 2 + (Math.max(...columns.map((c) => c.length)) - 1) * H + NODE_H;
  const link = (from: string, to: string, kind: string) => {
    const a = at.get(from)!, b = at.get(to)!;
    const y1 = a.y + NODE_H / 2, y2 = b.y + NODE_H / 2;
    // Same column: an arc in the left gutter, so family links are never dropped.
    if (a.x === b.x)
      return html`<path class="${kind}" d="M${a.x} ${y1} C${a.x - GUTTER} ${y1} ${a.x - GUTTER} ${y2} ${b.x} ${y2}" />`;
    // Left to right, or right to left when a family parent sits further along.
    const forward = a.x < b.x;
    const x1 = forward ? a.x + NODE_W : a.x, x2 = forward ? b.x : b.x + NODE_W;
    const mid = (x1 + x2) / 2;
    return html`<path class="${kind}" d="M${x1} ${y1} C${mid} ${y1} ${mid} ${y2} ${x2} ${y2}" />`;
  };
  const edges = steps.flatMap((s) => {
    const parent = catalog.find((n) => n.key === s.key)?.parent_id;
    const family = parent && byKey.has(String(parent)) && !s.needs.includes(String(parent));
    return [
      ...s.needs.filter((n) => byKey.has(n)).map((n) => link(n, s.key, "edge")),
      family ? link(String(parent), s.key, "edge family") : "",
    ];
  });
  return html`<svg class="map" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="map-title">
    <title id="map-title">Route map of ${steps.length} skills</title>
    ${edges}
    ${steps.map((s) => {
      const p = at.get(s.key)!;
      const state = s.status === "practice" ? (s.key === current ? "current" : "practice") : "covered";
      return html`<g class="node ${state}">
        <rect x="${p.x}" y="${p.y}" width="${NODE_W}" height="${NODE_H}" rx="8" />
        <text x="${p.x + 12}" y="${p.y + 20}" class="label">${clip(s.name, 21)}</text>
        <text x="${p.x + 12}" y="${p.y + 36}" class="sub">${s.status === "proved" ? "evidence saved" : s.status === "known" ? "already skilled" : s.key === current ? "up next · " + s.hours + " h" : s.hours + " h"}</text>
      </g>`;
    })}
  </svg>`;
}

export function page(
  profile: Profile,
  revision: number,
  screen: Screen,
  options: Options = {},
) {
  const steps = plan(profile),
    next = steps.find((s) => s.status === "practice"),
    covered = steps.filter((s) => s.status !== "practice"),
    time = forecast(profile);
  const version = html`<input
    type="hidden"
    name="revision"
    value="${revision}"
  />`;
  function list(items: string[]) {
    return items.length ? items.join(" · ") : "None";
  }
  function skillList(selected: string[], field: string) {
    const ordered = [
      ...new Set([
        ...selected,
        ...catalog
          .map((s) => s.key)
          .sort((a, b) => skillName(a).localeCompare(skillName(b))),
      ]),
    ];
    return html`<div class="picker">
      ${ordered.map(
        (key) =>
          html`<label
            ><input
              type="checkbox"
              name="${field}"
              value="${key}"
              ${on(selected.includes(key), "checked")}
            />${skillName(key)}</label
          >`,
      )}
    </div>`;
  }
  function practice(step: Step) {
    const result =
      options.result?.step === step.key ? options.result : undefined;
    const pending =
      options.review?.step === step.key ? options.review : undefined;
    const saved = profile.adaptations?.[step.key];
    const active = saved?.goal === profile.goal ? saved : undefined;
    return html`<section class="practice">
      <div>
        <span class="kicker"
          >${active ? "Coach practice" : "Next practice"} · about ${step.hours} h</span
        >
        <h2>${step.name}</h2>
        <p>${active?.task ?? step.task}</p>
        <p class="check">
          <strong>Pass when</strong> ${active?.check ?? step.check}
        </p>
        ${active ? html`<p class="bridge">${active.bridge}</p>` : ""}
      </div>
      <details ${on(!!result, "open")}>
        <summary>Adapt this exercise</summary>
        <form method="post" action="/coach">
          ${version}
          <label
            >What would make this useful today?<input
              name="focus"
              maxlength="350"
              required
              placeholder="I have 15 minutes and know Python dictionaries" /></label
          ><button class="secondary">Ask coach</button>
        </form>
        ${result
          ? html`<aside role="status" class="${result.source}">
              <strong
                >${result.source === "model"
                  ? "Model response · exercise saved"
                  : "Coach unavailable · your exercise is still ready"}</strong
              >${result.source === "offline"
                ? html`<p>${explain(result.failure)}. ${result.practice.bridge}</p>
                    <a href="/log">See what happened</a>`
                : ""}
            </aside>`
          : ""}
      </details>
      <details ${on(!!pending, "open")}>
        <summary>Record completion</summary>
        ${pending
          ? html`<aside role="status" class="probe">
              <strong>The coach wants one more detail</strong>
              <p>${pending.verdict.feedback}</p>
              <p><b>${pending.verdict.followUp}</b></p>
            </aside>`
          : ""}
        <form method="post" action="/complete">
          ${version}<input type="hidden" name="key" value="${step.key}" /><label
            >What did you run or observe?<textarea
              required
              minlength="8"
              maxlength="500"
              name="proof"
              placeholder="Describe your result and the edge case you checked."
            >${pending?.proof ?? ""}</textarea></label
          >
          <div class="actions">
            <button name="mode" value="review">
              ${pending ? "Send the added detail" : "Check with coach and continue"}
            </button>
            <button class="secondary" name="mode" value="self">
              Save as self-reported
            </button>
          </div>
          <small>The coach compares your note with the pass condition. You
            decide what is saved.</small>
        </form>
      </details>
    </section>`;
  }
  const content: Record<Screen, () => Markup> = {
    route: () =>
      html`<p class="kicker">Learning route</p>
        <h1>${profile.goal}</h1>
        <div class="stats">
          <div>
            <strong>${steps.length - covered.length}</strong
            ><span
              >${steps.length - covered.length === 1 ? "skill" : "skills"} to
              practice</span
            >
          </div>
          <div>
            <strong>${covered.length}</strong
            ><span>${covered.length === 1 ? "skill" : "skills"} covered</span>
          </div>
          <div>
            <strong>${Object.keys(profile.evidence).length}</strong
            ><span
              >evidence
              ${Object.keys(profile.evidence).length === 1
                ? "record"
                : "records"}</span
            >
          </div>
          ${time.hours
            ? html`<div>
                <strong>≈${time.hours} h</strong
                ><span
                  >left · done by ${day(time.finish)} at ${time.pace}
                  h/week</span
                >
              </div>`
            : ""}
        </div>
        <div class="columns">
          <section class="route">
            <div class="section-head">
              <h2>Your path</h2>
              <a href="/edit">Edit goal</a>
            </div>
            <ol>
              ${steps.map(
                (s) =>
                  html`<li
                    class="step-${s.status} ${s.key === next?.key
                      ? "current"
                      : ""}"
                  >
                    <span class="pin" aria-hidden="true"></span>
                    <div>
                      <div class="step-name">${s.name}</div>
                      <small>${s.why}</small>
                    </div>
                    <span class="state"
                      >${s.status === "proved"
                        ? "Evidence saved"
                        : s.status === "known"
                          ? "Already skilled"
                          : s.key === next?.key
                            ? "Up next"
                            : "To practice"}</span
                    >
                  </li>`,
              )}
            </ol>
            <details class="map-wrap">
              <summary>Route map</summary>
              <div class="map-scroll">${routeMap(steps, next?.key)}</div>
              <small>Solid lines are practice prerequisites. Dashed lines are
                taxonomy families, which never block a step.</small>
            </details>
            <p class="export"><a href="/export.md" download>Export route as Markdown</a></p>
          </section>
          ${next
            ? practice(next)
            : html`<section class="practice">
                <p class="kicker">Route complete</p>
                <h2>Goal covered</h2>
                <p>
                  Every skill in this route is covered by your profile or saved
                  practice.
                </p>
                <a href="/edit">Choose another goal</a>
              </section>`}
        </div>`,
    profile: () =>
      html`<p class="kicker">Learner profile</p>
        <h1>Your starting point</h1>
        <form class="panel" action="/profile" method="post">
          ${version}<label
            >Learner name<input
              name="name"
              value="${profile.name}"
              required
              maxlength="60" /></label
          ><label
            >Experience<textarea name="experience" required maxlength="500">
${profile.experience}</textarea
            >
          </label>
          <label
            >Practice hours per week<input
              type="number"
              name="hoursPerWeek"
              min="1"
              max="40"
              value="${time.pace}"
          /></label>
          <h2>Skills and levels</h2>
          <p>
            Independent and advanced skills count toward your goal. Familiar
            skills stay on your practice list.
          </p>
          ${Object.entries(profile.skills).map(
            ([key, level]) =>
              html`<div class="skill-edit">
                <label for="level-${key}">${skillName(key)}</label
                ><select id="level-${key}" name="level:${key}">
                  <option value="0">Remove skill</option>
                  ${Object.entries(levels).map(
                    ([n, label]) =>
                      html`<option value="${n}" ${on(+n === level, "selected")}>
                        ${label}
                      </option>`,
                  )}
                </select>
              </div>`,
          )}
          <div class="pair">
            <label
              >Add a skill<input
                name="addSkill"
                list="skillnames"
                maxlength="48"
                placeholder="Find or name a skill" /></label
            ><label
              >Starting level<select name="addLevel">
                ${Object.entries(levels).map(
                  ([k, v]) => html`<option value="${k}">${v}</option>`,
                )}
              </select></label
            >
          </div>
          <datalist id="skillnames">
            ${catalog.map((s) => html`<option value="${s.name}"></option>`)}</datalist
          ><button>Save profile</button>
        </form>`,
    edit: () => {
      const draft = options.draft;
      const proposal = draft?.proposal;
      return html`<p class="kicker">Route editor</p>
        <h1>Change your destination</h1>
        <p class="intro">
          Choose a starting route, edit the skills for your own project, or
          <a href="/brief">start from a job post or project brief</a>.
        </p>
        ${proposal
          ? html`<section class="panel proposal">
              <p class="kicker">
                ${proposal.source === "model" ? "Coach proposal" : "Offline match"}
              </p>
              <h2>Skills found in your brief</h2>
              ${proposal.source === "offline"
                ? html`<p>
                    ${explain(proposal.failure)}, so Switchyard matched catalog
                    names in your text instead. <a href="/log">See the trace</a>
                  </p>`
                : html`<p>
                    Every skill below is a real catalog entry and quotes your
                    brief. ${plural(proposal.trace.filter((t) => t.kind === "tool").length, "tool call")}.
                  </p>`}
              ${proposal.value.targets.length
                ? html`<ul class="found">
                    ${proposal.value.targets.map(
                      (t) =>
                        html`<li>
                          <b>${skillName(t.key)}</b> <q>${t.quote}</q>
                          <small>${t.reason}</small>
                        </li>`,
                    )}
                  </ul>`
                : html`<p>No catalog skills were named. Choose targets below.</p>`}
              ${draft?.alsoNamed?.length
                ? html`<p class="also">
                    <b>Also named in your brief</b> (matched by name, checked
                    below):
                    ${draft.alsoNamed.map((m, i) =>
                      html`${i ? " · " : ""}${skillName(m.key)} <q>${m.quote}</q>`,
                    )}
                  </p>`
                : ""}
              <p>Uncheck anything you do not need, add your own, then preview.</p>
            </section>`
          : html`<div class="presets">
              ${Object.entries(routes).map(
                ([id, r]) =>
                  html`<form method="post" action="/review">
                    ${version}<input
                      type="hidden"
                      name="preset"
                      value="${id}"
                    /><button class="secondary">${r.title}</button>
                  </form>`,
              )}
            </div>`}
        <form class="panel" action="/review" method="post">
          ${version}<label
            >Goal<input
              name="goal"
              required
              maxlength="100"
              value="${draft?.goal ?? profile.goal}"
          /></label>
          <h2>Target skills</h2>
          ${skillList(draft?.targets ?? profile.targets, "target")}<label
            >Add a custom target<input
              name="extra"
              maxlength="48"
              placeholder="e.g. Release runbooks" /></label
          ><button>Preview changes</button>
        </form>`;
    },
    brief: () =>
      html`<p class="kicker">Gap analysis</p>
        <h1>Start from a brief</h1>
        <p class="intro">
          Paste a job post, a ticket or a project description. The coach
          searches Proxify's skill catalog with tools and must quote your text
          for every skill it proposes. Without a model, Switchyard matches
          catalog names directly. Nothing changes until you preview and apply.
        </p>
        <form class="panel" action="/brief" method="post">
          <label
            >Brief<textarea
              name="brief"
              required
              minlength="20"
              maxlength="4000"
              rows="10"
              placeholder="We are hiring a backend engineer to build REST APIs in Go, deploy them to Kubernetes with Terraform and run CI on GitHub Actions…"
            ></textarea></label
          ><button>Find the skills</button> <a href="/edit">Back to the editor</a>
        </form>`,
    review: () => {
      const candidate = options.candidate!,
        delta = compare(profile, candidate);
      const { before, after } = delta.time;
      const change = after.hours - before.hours;
      return html`<p class="kicker">Route preview</p>
        <h1>${candidate.goal}</h1>
        <section class="panel">
          <h2>What changes?</h2>
          <dl>
            ${[
              ["Added to route", delta.added.map((s) => s.name)],
              ["Leaves route", delta.removed.map((s) => s.name)],
              ["Still covered", delta.retained.map((s) => s.name)],
              ["Evidence kept outside this route", delta.banked.map(skillName)],
            ].map(
              ([title, items]) =>
                html`<dt>${title}</dt>
                  <dd>${list(items as string[])}</dd>`,
            )}
            <dt>Time to finish</dt>
            <dd>
              ${before.hours} h → ${after.hours} h
              (${change > 0 ? "+" : ""}${change} h). Finish moves from
              ${day(before.finish)} to ${day(after.finish)} at ${after.pace}
              h/week.
            </dd>
          </dl>
          <form method="post" action="/apply">
            ${version}<input
              type="hidden"
              name="goal"
              value="${candidate.goal}"
            />${candidate.targets.map(
              (k) => html`<input type="hidden" name="target" value="${k}" />`,
            )}<button>Apply this route</button> <a href="/edit">Keep editing</a>
          </form>
        </section>`;
    },
    evidence: () =>
      html`<p class="kicker">Practice record</p>
        <h1>Evidence notebook</h1>
        <section class="panel">
          ${Object.entries(profile.evidence).length
            ? Object.entries(profile.evidence).map(([k, proof]) => {
                const review = profile.reviews?.[k];
                return html`<article>
                  <span class="kicker"
                    >${steps.some((s) => s.key === k)
                      ? "On this route"
                      : "Saved from another route"}</span
                  >
                  <h2>${skillName(k)}</h2>
                  ${profile.criteria?.[k]
                    ? html`<p><b>Pass condition</b> ${profile.criteria[k]}</p>`
                    : ""}
                  <p>${proof}</p>
                  <p class="badge ${review?.by === "coach" ? "coach" : "self"}">
                    ${review?.by === "coach"
                      ? "Coach reviewed · " + (review.feedback ?? "")
                      : "Self-reported"}
                  </p>
                </article>`;
              })
            : html`<h2>Your first piece of evidence</h2>
                <p>
                  Complete the next practice and record the result. Your
                  evidence stays here when you change goals.
                </p>
                <a href="/">Open your route</a>`}
        </section>`,
    log: () => {
      const log = options.log!;
      const label: Record<Fault, string> = {
        none: "Nothing",
        timeout: "Time out",
        server_error: "Return HTTP 503",
        malformed: "Answer in prose",
        invent: "Invent skills",
      };
      return html`<p class="kicker">Agent transparency</p>
        <h1>Coach log</h1>
        <section class="panel">
          <dl>
            <dt>Model endpoint</dt>
            <dd>${log.endpoint}</dd>
            <dt>Circuit</dt>
            <dd>
              ${log.breaker.openUntil
                ? "Paused until " + new Date(log.breaker.openUntil).toLocaleTimeString("en")
                : "Closed · " + plural(log.breaker.failures, "failure") + " in a row"}
            </dd>
            <dt>Next model request</dt>
            <dd>${log.fault === "none" ? "Sent normally" : "Will be replaced: " + label[log.fault]}</dd>
          </dl>
          <h2>Failure drill</h2>
          <p>
            Make the next model request fail on purpose, then use the coach.
            The route, exercise and evidence must stay usable.
          </p>
          <form class="actions" method="post" action="/fault">
            ${(["timeout", "server_error", "malformed", "invent"] as const).map(
              (f) =>
                html`<button class="secondary" name="fault" value="${f}">${label[f]}</button>`,
            )}<button name="fault" value="reset">Clear and reset</button>
          </form>
        </section>
        <section class="panel runs">
          <h2>Recent runs</h2>
          ${log.runs.length
            ? log.runs.map(
                (r) =>
                  html`<article>
                    <p class="kicker">
                      ${new Date(r.at).toLocaleTimeString("en")} · ${r.task}
                    </p>
                    <p class="badge ${r.source === "model" ? "coach" : "self"}">
                      ${r.source === "model" ? "Validated model answer" : "Fallback · " + explain(r.failure)}
                    </p>
                    <ol class="trace">
                      ${r.trace.map(
                        (t) =>
                          html`<li class="t-${t.kind}">
                            <b>${t.kind}</b> ${t.note}${t.ms === undefined ? "" : " · " + t.ms + " ms"}
                          </li>`,
                      )}
                    </ol>
                  </article>`,
              )
            : html`<p>No coach runs yet. Ask the coach on your route.</p>`}
        </section>`;
    },
  };
  const tabs: [Screen, string, string][] = [
    ["route", "/", "Route"],
    ["profile", "/profile", "Profile"],
    ["evidence", "/evidence", "Evidence"],
    ["log", "/log", "Coach log"],
  ];
  return (
    "<!doctype html>" +
    html`<html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>${profile.goal} · Switchyard</title>
        <link rel="stylesheet" href="/style.css" />
      </head>
      <body>
        <header>
          <div class="frame">
            <a class="brand" href="/"><i aria-hidden="true">⑂</i> Switchyard</a>
            <nav aria-label="Workspace">
              ${tabs.map(
                ([s, href, label]) =>
                  html`<a ${screen === s ? "class=active" : ""} href="${href}">${label}</a>`,
              )}
            </nav>
            <span class="learner">${profile.name}</span>
          </div>
        </header>
        <main class="frame">
          ${options.notice
            ? html`<p class="notice" role="status">${options.notice}</p>`
            : ""}${content[screen]()}
        </main>
      </body>
    </html>`.value
  );
}

/** A portable copy of the route and evidence for notes, tickets or a mentor. */
export function markdown(profile: Profile) {
  const steps = plan(profile),
    time = forecast(profile);
  const line = (s: Step) =>
    "- [" + (s.status === "practice" ? " " : "x") + "] **" + s.name + "** — " +
    (s.status === "proved" ? "evidence saved" : s.status === "known" ? "already skilled" : "practice, about " + s.hours + " h") +
    "  \n  " + s.why;
  const evidence = Object.entries(profile.evidence).map(([k, proof]) => {
    const review = profile.reviews?.[k];
    return [
      "### " + skillName(k),
      profile.criteria?.[k] ? "- Pass condition: " + profile.criteria[k] : "",
      "- Result: " + proof,
      "- " + (review?.by === "coach" ? "Coach reviewed: " + (review.feedback ?? "") : "Self-reported"),
    ].filter(Boolean).join("\n");
  });
  return [
    "# " + profile.goal,
    "",
    profile.name + " · " + plural(steps.length, "skill") + " · about " + time.hours + " h left at " + time.pace + " h/week" + (time.hours ? " (done by " + day(time.finish) + ")" : ""),
    "",
    "## Route",
    ...steps.map(line),
    "",
    "## Evidence",
    evidence.length ? evidence.join("\n\n") : "No evidence yet.",
    "",
  ].join("\n");
}

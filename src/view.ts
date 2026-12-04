import {
  catalog,
  compare,
  levels,
  plan,
  routes,
  skillName,
  type Profile,
  type Step,
} from "./planner.ts";
import type { Practice } from "./coach.ts";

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
export type Screen = "route" | "profile" | "edit" | "review" | "evidence";
export type Result = { step: string; practice: Practice };
export function page(
  profile: Profile,
  revision: number,
  screen: Screen,
  options: { candidate?: Profile; result?: Result; notice?: string } = {},
) {
  const steps = plan(profile),
    next = steps.find((s) => s.status === "practice"),
    covered = steps.filter((s) => s.status !== "practice");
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
      options.result?.step === step.key ? options.result.practice : undefined;
    const saved = profile.adaptations?.[step.key];
    const active = saved?.goal === profile.goal ? saved : undefined;
    return html`<section class="practice">
      <div>
        <span class="kicker"
          >${active ? "Coach practice" : "Next practice"}</span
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
          ? html`<aside role="status">
              <strong
                >${result.source === "model"
                  ? "Local model response · exercise saved"
                  : "Coach unavailable · your exercise is still ready"}</strong
              >${result.source === "offline"
                ? html`<p>${result.bridge}</p>`
                : ""}
            </aside>`
          : ""}
      </details>
      <details>
        <summary>Record completion</summary>
        <form method="post" action="/complete">
          ${version}<input type="hidden" name="key" value="${step.key}" /><label
            >What did you run or observe?<textarea
              required
              minlength="8"
              maxlength="500"
              name="proof"
              placeholder="Describe your result and the edge case you checked."
            ></textarea></label
          ><button>Save evidence and continue</button>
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
    edit: () =>
      html`<p class="kicker">Route editor</p>
        <h1>Change your destination</h1>
        <p class="intro">
          Choose a starting route or edit the skills for your own project.
        </p>
        <div class="presets">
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
        </div>
        <form class="panel" action="/review" method="post">
          ${version}<label
            >Goal<input
              name="goal"
              required
              maxlength="100"
              value="${profile.goal}"
          /></label>
          <h2>Target skills</h2>
          ${skillList(profile.targets, "target")}<label
            >Add a custom target<input
              name="extra"
              maxlength="48"
              placeholder="e.g. Release runbooks" /></label
          ><button>Preview changes</button>
        </form>`,
    review: () => {
      const candidate = options.candidate!,
        delta = compare(profile, candidate);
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
            ? Object.entries(profile.evidence).map(
                ([k, proof]) =>
                  html`<article>
                    <span class="kicker"
                      >${steps.some((s) => s.key === k)
                        ? "On this route"
                        : "Saved from another route"}</span
                    >
                    <h2>${skillName(k)}</h2>
                    ${profile.criteria?.[k]
                      ? html`<p>
                          <b>Pass condition</b> ${profile.criteria[k]}
                        </p>`
                      : ""}
                    <p>${proof}</p>
                  </article>`,
              )
            : html`<h2>Your first piece of evidence</h2>
                <p>
                  Complete the next practice and record the result. Your
                  evidence stays here when you change goals.
                </p>
                <a href="/">Open your route</a>`}
        </section>`,
  };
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
              <a ${screen === "route" ? "class=active" : ""} href="/">Route</a
              ><a ${screen === "profile" ? "class=active" : ""} href="/profile"
                >Profile</a
              ><a
                ${screen === "evidence" ? "class=active" : ""}
                href="/evidence"
                >Evidence</a
              >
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

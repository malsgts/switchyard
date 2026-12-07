import taxonomy from "../skills.json" with { type: "json" };

export const catalog = taxonomy.map((node) => ({
  ...node,
  key: String(node.id),
}));
const names = new Map(catalog.map((node) => [node.key, node.name]));
export const skillName = (key: string) =>
  names.get(key) ?? key.replace(/^custom:/, "");
export type Level = 1 | 2 | 3;
export const levels = {
  1: "Familiar",
  2: "Independent",
  3: "Advanced",
} as const;
export type Profile = {
  name: string;
  experience: string;
  goal: string;
  targets: string[];
  skills: Record<string, Level>;
  evidence: Record<string, string>;
  adaptations?: Record<
    string,
    { goal: string; task: string; check: string; bridge: string }
  >;
  criteria?: Record<string, string>;
  reviews?: Record<string, Review>;
  hoursPerWeek?: number;
};
/** How a completion was confirmed: by the coach, or by the learner alone. */
export type Review = {
  by: "coach" | "learner";
  feedback?: string;
};
export type Step = {
  key: string;
  name: string;
  why: string;
  task: string;
  check: string;
  status: "practice" | "known" | "proved";
  /** Practice skills this step depends on, within the same route. */
  needs: string[];
  /** Estimated practice hours still required (zero when covered). */
  hours: number;
};
type Lesson = { needs: string[]; task: string; check: string };
const HOURS_PER_SKILL = 4;
export const DEFAULT_HOURS_PER_WEEK = 5;
/** Practice dependencies for a skill (empty for skills without a curated lesson). */
export const needsOf = (key: string) => lessons[key]?.needs ?? [];
const lessons: Record<string, Lesson> = {
  "7": {
    needs: [],
    task: "Transform a list of build events into a summary grouped by result.",
    check: "Test the empty list and a mix of successful and failed builds.",
  },
  "26": {
    needs: ["7"],
    task: "Model successful and failed build events as a discriminated union.",
    check:
      "Show that the compiler rejects a success event with a failure-only field.",
  },
  "33": {
    needs: ["7"],
    task: "Read build events asynchronously from a file in Node.js.",
    check:
      "Demonstrate a successful read and a controlled error for a missing file.",
  },
  "49": {
    needs: ["33"],
    task: "Expose the build summary through an Express route.",
    check:
      "Show a 200 response for a known build and a 404 for an unknown build.",
  },
  "14": {
    needs: ["92"],
    task: "Store build results in PostgreSQL and query the latest result per service.",
    check:
      "Insert two builds for one service and verify the newer result wins.",
  },
  "92": {
    needs: [],
    task: "Group build events by service and count failures in SQL.",
    check:
      "Include a service with zero failures and verify it appears with a zero count.",
  },
  "1183": {
    needs: ["233"],
    task: "Run the project checks on a pull request with GitHub Actions.",
    check: "Capture one passing run and one intentionally failing run.",
  },
  "233": {
    needs: [],
    task: "Make a small change on a branch and inspect its diff.",
    check:
      "Identify the commit that introduced the change and explain its scope.",
  },
  "13": {
    needs: [],
    task: "Package the service in a Docker image and start it with a clean environment.",
    check:
      "Verify the service responds on its documented port after a restart.",
  },
  "88": {
    needs: ["13"],
    task: "Deploy two replicas and observe a rolling update.",
    check: "Verify both replicas become ready again after replacing one pod.",
  },
  "134": {
    needs: [],
    task: "Build a panel that shows failures grouped by service.",
    check:
      "Change the time window and verify the panel reflects the new interval.",
  },
  "173": {
    needs: ["75"],
    task: "Summarize build durations by service in a Pandas dataframe.",
    check:
      "Include an empty duration and verify the aggregate against a hand calculation.",
  },
};
export const routes = {
  service: { title: "Ship a typed status API", targets: ["26", "49", "14"] },
  delivery: {
    title: "Deploy a service with confidence",
    targets: ["13", "1183", "88", "134"],
  },
  insights: { title: "Find the slowest builds", targets: ["173", "14", "134"] },
};
export function example(): Profile {
  return {
    name: "Alex",
    experience: "Built Python APIs and maintained PostgreSQL reports.",
    goal: routes.service.title,
    skills: { "75": 3, "92": 2, "14": 2, "233": 2 },
    targets: [...routes.service.targets],
    evidence: {},
  };
}
export function validKey(key: string) {
  return (
    names.has(key) ||
    /^custom:[\p{L}\p{N}][\p{L}\p{N} +#./_-]{0,47}$/u.test(key)
  );
}
export function customKey(label: string) {
  const clean = label.trim().replace(/\s+/g, " ");
  return (
    catalog.find((x) => x.name.toLowerCase() === clean.toLowerCase())?.key ??
    "custom:" + clean.toLowerCase()
  );
}
export function plan(profile: Profile): Step[] {
  const steps = new Map<string, Step>();
  const targets = new Set(profile.targets);
  function visit(key: string, forSkill?: string) {
    if (steps.has(key)) return;
    const status = profile.evidence[key]
      ? "proved"
      : (profile.skills[key] ?? 0) >= 2
        ? "known"
        : "practice";
    const lesson = lessons[key];
    // Independent work on a target already satisfies that branch of the route.
    if ((profile.skills[key] ?? 0) < 2)
      for (const prerequisite of lesson?.needs ?? []) visit(prerequisite, key);
    const name = skillName(key);
    const level = profile.skills[key] ?? 0;
    const parent = catalog.find((node) => node.key === key)?.parent_id;
    const why = targets.has(key)
      ? "Selected for this goal"
      : "Foundation for " + skillName(forSkill!);
    steps.set(key, {
      key,
      name,
      status,
      needs: level < 2 ? needsOf(key) : [],
      // Familiar learners already have a foothold, so plan a quarter less time.
      hours:
        status === "practice"
          ? level === 1
            ? HOURS_PER_SKILL * 0.75
            : HOURS_PER_SKILL
          : 0,
      why: why + (parent ? " · " + skillName(String(parent)) + " family" : ""),
      task:
        lesson?.task ??
        "Use " +
          name +
          " to build a small, working part of “" +
          profile.goal +
          "”.",
      check:
        lesson?.check ??
        "Save the smallest reproducible example and show one normal case and one edge case.",
    });
  }
  profile.targets.forEach((key) => visit(key));
  return [...steps.values()];
}
/** Remaining practice time and a finish date at the learner's weekly pace. */
export function forecast(profile: Profile, from = new Date()) {
  const hours = plan(profile).reduce((sum, step) => sum + step.hours, 0);
  const pace = profile.hoursPerWeek ?? DEFAULT_HOURS_PER_WEEK;
  const weeks = Math.ceil(hours / pace);
  const finish = new Date(from.getTime() + weeks * 7 * 86_400_000);
  return { hours, pace, weeks, finish };
}
export function compare(before: Profile, after: Profile, from = new Date()) {
  const previous = plan(before),
    next = plan(after);
  const oldKeys = new Set(previous.map((s) => s.key)),
    newKeys = new Set(next.map((s) => s.key));
  return {
    added: next.filter((s) => !oldKeys.has(s.key)),
    removed: previous.filter((s) => !newKeys.has(s.key)),
    retained: next.filter((s) => oldKeys.has(s.key) && s.status !== "practice"),
    banked: Object.keys(after.evidence).filter((key) => !newKeys.has(key)),
    time: { before: forecast(before, from), after: forecast(after, from) },
  };
}

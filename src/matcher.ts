// Deterministic skill matching over the organizer's catalog. It powers the
// coach's search tool and is the offline fallback for brief analysis.
import { catalog, skillName } from "./planner.ts";

/** Common spellings that do not appear verbatim in the catalog names. */
const aliases: Record<string, string[]> = {
  "7": ["JS", "ecmascript"],
  "14": ["postgres", "psql"],
  "33": ["nodejs", "node"],
  "9": ["react", "reactjs"],
  "113": ["nextjs"],
  "49": ["express", "expressjs"],
  "163": ["nestjs"],
  "52": ["Go"],
  "88": ["k8s", "helm"],
  "13": ["containers", "containerize", "containerized"],
  "1183": ["GHA", "continuous integration"],
  "233": ["pull request", "pull requests"],
  "17": ["amazon web services"],
  "95": ["lambda", "serverless"],
  "96": ["S3"],
  "133": ["GCP", "GKE", "bigquery"],
  "152": ["infrastructure as code", "IaC"],
  "377": ["rest", "restful"],
  "12": ["mongo"],
  "238": ["message queue", "message queues"],
  "71": ["microservice"],
  "1203": ["json web token", "json web tokens"],
  "1319": ["retrieval augmented generation", "retrieval-augmented"],
  "558": ["GPT"],
  "1574": ["LLM", "LLMs", "large language model", "large language models"],
  "559": ["prompting"],
  "385": ["ML"],
  "97": ["shell scripting", "shell scripts"],
  "129": ["tailwindcss"],
};
/** Broad family names that would match almost any brief. */
const tooBroad = new Set(["78", "388", "1336", "221"]);

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Short terms like "Go" or "S3" match case-sensitively to avoid noise. */
function pattern(term: string) {
  return new RegExp(
    "(?<![\\p{L}\\p{N}])" + escape(term) + "(?![\\p{L}\\p{N}])",
    term.length <= 3 ? "gu" : "giu",
  );
}
const allTerms = catalog.flatMap((node) =>
  [node.name, ...(aliases[node.key] ?? [])].map((term) => ({
    key: node.key,
    regex: pattern(term),
  })),
);
const terms = allTerms.filter((t) => !tooBroad.has(t.key));

/** True when the text names the skill, by catalog name or a known alias. */
export function mentions(key: string, text: string) {
  return allTerms.some((t) => t.key === key && text.search(t.regex) >= 0);
}

/** Cues that rule out what follows them: "without Kubernetes", "but not MongoDB". */
const RULES_OUT_NEXT =
  /\b(?:without|avoid(?:ing)?|except|excluding|no need for|(?:(?:are|is|am|were)\s+)?not using|(?:aren|isn|weren)['’]t using|no longer use|stop using|don['’]t (?:use|need)|do not (?:use|need)|won['’]t (?:use|need)|will not (?:use|need)|never)\b|(?:^|,)\s*not\b/gi;
/** "no Jenkins": counts only when a skill follows directly. */
const NO = /\bno\b/gi;
/** Cues that rule out what precedes them: "Kubernetes is out of scope". */
const RULES_OUT_PREVIOUS =
  /\b(?:out of scope|not (?:required|needed|necessary|in scope|wanted|used)|(?:is|are) not(?!\s+using)|(?:isn|aren)['’]t(?!\s+using))\b/gi;
/** Clause boundaries: sentence ends, semicolons, new lines and "but". */
const BOUNDARY = /[.;!?\n]|\bbut\b/gi;
/** A cue's reach stops at a comma or joining word, unless it joins two skill names. */
const REACH = /,|\b(?:and|or|then|while|so)\b/gi;

type Hit = { key: string; start: number; end: number; quote: string };

/** Character ranges a negation cue rules out; the rest of the clause is untouched. */
function negatedSpans(text: string, found: Hit[]) {
  const starts = new Set(found.map((h) => h.start)),
    ends = new Set(found.map((h) => h.end));
  const skillAfter = (i: number) => starts.has(i + /^\s*(?:the\s+|an?\s+)?/i.exec(text.slice(i))![0].length);
  const skillBefore = (i: number) => ends.has(i - /\s*$/.exec(text.slice(0, i))![0].length);
  const spans: [number, number][] = [];
  const clauses = [...text.matchAll(BOUNDARY)].map((b) => [b.index, b.index + b[0].length]);
  let start = 0;
  for (const [end, next] of [...clauses, [text.length, text.length]]) {
    const clause = text.slice(start, end);
    const stops = [...clause.matchAll(REACH)].map((r) => ({
      at: start + r.index,
      after: start + r.index + r[0].length,
      word: r[0].toLowerCase(),
    }));
    // "without Docker, Kubernetes and Jenkins": a list of skills stays ruled out.
    const joinsSkills = (s: (typeof stops)[number], commas: boolean) =>
      (s.word === "and" || s.word === "or" || (commas && s.word === ",")) && skillBefore(s.at) && skillAfter(s.after);
    const nextCues = [
      ...clause.matchAll(RULES_OUT_NEXT),
      ...[...clause.matchAll(NO)].filter((n) => skillAfter(start + n.index + n[0].length)),
    ];
    for (const cue of nextCues) {
      const from = start + cue.index;
      const stop = stops.find((s) => s.at > from && !joinsSkills(s, true));
      spans.push([from, stop?.at ?? end]);
    }
    for (const cue of clause.matchAll(RULES_OUT_PREVIOUS)) {
      const until = start + cue.index;
      // Backwards, only "and"/"or" join: "Go, Kubernetes is not required" keeps Go.
      const stop = stops.filter((s) => s.at < until && !joinsSkills(s, false)).at(-1);
      spans.push([stop?.after ?? start, until]);
    }
    start = next;
  }
  return spans;
}

function hits(text: string) {
  const raw: Hit[] = [];
  for (const { key, regex } of terms)
    for (const hit of text.matchAll(regex))
      raw.push({ key, start: hit.index, end: hit.index + hit[0].length, quote: hit[0] });
  const negated = negatedSpans(text, raw);
  return raw.map((h) => ({ ...h, excluded: negated.some(([a, b]) => h.start >= a && h.start < b) }));
}

/** Skills the text names only where it rules them out ("Kubernetes is out of scope"). */
export function excludedSkills(text: string) {
  const all = hits(text);
  const wanted = new Set(all.filter((h) => !h.excluded).map((h) => h.key));
  return new Set(all.filter((h) => h.excluded && !wanted.has(h.key)).map((h) => h.key));
}

export type Match = { key: string; quote: string };

/** Finds catalog skills the text asks for, in order of first mention. */
export function matchBrief(text: string, limit = 12): Match[] {
  const found: Hit[] = hits(text).filter((h) => !h.excluded);
  // Prefer the longest overlapping mention: "REST API" over "API".
  found.sort((a, b) => b.end - b.start - (a.end - a.start));
  const accepted: typeof found = [];
  for (const hit of found)
    if (!accepted.some((a) => hit.start < a.end && a.start < hit.end))
      accepted.push(hit);
  const seen = new Set<string>();
  return accepted
    .sort((a, b) => a.start - b.start)
    .filter((hit) => !seen.has(hit.key) && seen.add(hit.key))
    .slice(0, limit)
    .map(({ key, quote }) => ({ key, quote }));
}

/** Catalog search used by the coach's search_skills tool. */
export function searchSkills(query: string, limit = 8) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const direct = catalog.filter(
    (node) =>
      node.name.toLowerCase().includes(q) ||
      (aliases[node.key] ?? []).some((a) => a.toLowerCase().includes(q)),
  );
  const mentioned = matchBrief(query).map((m) => catalog.find((n) => n.key === m.key)!);
  return [...new Set([...direct, ...mentioned])].slice(0, limit).map((node) => ({
    id: node.key,
    name: node.name,
    family: node.parent_id ? skillName(String(node.parent_id)) : null,
  }));
}

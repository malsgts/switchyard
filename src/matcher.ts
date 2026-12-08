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
  /\b(?:without|avoid(?:ing)?|except|excluding|no need for|don['’]t (?:use|need)|do not (?:use|need)|won['’]t (?:use|need)|will not (?:use|need)|never)\b|^\s*not\b/gi;
/** Cues that rule out what precedes them: "Kubernetes is out of scope". */
const RULES_OUT_PREVIOUS =
  /\b(?:out of scope|not (?:required|needed|necessary|in scope|wanted|used)|is not|isn['’]t)\b/gi;
/** Clause boundaries: sentence ends, semicolons, new lines and "but". */
const BOUNDARY = /[.;!?\n]|\bbut\b/gi;
/** A cue's reach also stops at a comma or a joining word within the clause. */
const REACH = /,|\b(?:and|then|while|so)\b/gi;

/** Character ranges a negation cue rules out; the rest of the clause is untouched. */
function negatedSpans(text: string) {
  const spans: [number, number][] = [];
  const clauses = [...text.matchAll(BOUNDARY)].map((b) => [b.index, b.index + b[0].length]);
  let start = 0;
  for (const [end, next] of [...clauses, [text.length, text.length]]) {
    const clause = text.slice(start, end);
    const stops = [...clause.matchAll(REACH)].map((r) => r.index);
    for (const cue of clause.matchAll(RULES_OUT_NEXT)) {
      const until = stops.find((s) => s > cue.index) ?? clause.length;
      spans.push([start + cue.index, start + until]);
    }
    for (const cue of clause.matchAll(RULES_OUT_PREVIOUS)) {
      const from = stops.filter((s) => s < cue.index).at(-1) ?? 0;
      spans.push([start + from, start + cue.index]);
    }
    start = next;
  }
  return spans;
}

type Hit = { key: string; start: number; end: number; quote: string };
function hits(text: string) {
  const negated = negatedSpans(text);
  const found: (Hit & { excluded: boolean })[] = [];
  for (const { key, regex } of terms)
    for (const hit of text.matchAll(regex)) {
      const start = hit.index;
      found.push({
        key,
        start,
        end: start + hit[0].length,
        quote: hit[0],
        excluded: negated.some(([a, b]) => start >= a && start < b),
      });
    }
  return found;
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

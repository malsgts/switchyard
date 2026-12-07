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
const terms = catalog
  .filter((node) => !tooBroad.has(node.key))
  .flatMap((node) =>
    [node.name, ...(aliases[node.key] ?? [])].map((term) => ({
      key: node.key,
      regex: pattern(term),
    })),
  );

export type Match = { key: string; quote: string };

/** Finds catalog skills named in free text, in order of first mention. */
export function matchBrief(text: string, limit = 12): Match[] {
  const found: { key: string; start: number; end: number; quote: string }[] =
    [];
  for (const { key, regex } of terms)
    for (const hit of text.matchAll(regex))
      found.push({ key, start: hit.index, end: hit.index + hit[0].length, quote: hit[0] });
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

// Release notes for the update dialog. An update can jump several versions, so
// the dialog shows every release between the running version and the update.

import { parseChangelog, type ChangelogRelease } from "./releaseNotes.mjs";

export { formatReleaseDate, parseChangelog } from "./releaseNotes.mjs";
export type { ChangelogRelease, ChangelogSection } from "./releaseNotes.mjs";

export function compareVersions(a: string, b: string): number {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

/** Releases after `from`, up to and including `to`, as listed in the changelog. */
export function releasesBetween(
  releases: ChangelogRelease[],
  from: string,
  to: string,
): ChangelogRelease[] {
  return releases.filter(
    (r) => compareVersions(r.version, from) > 0 && compareVersions(r.version, to) <= 0,
  );
}

/**
 * What changed between the running version and the update. ARK Shoulder reads it from the
 * notes that come with the update (the "notes" field of latest.json on our server): nothing is
 * downloaded from GitHub. Notes written as a changelog are split by release; plain notes become
 * one list for the new version. Throws if the update has no notes.
 */
export async function fetchReleaseNotes(from: string, to: string, notes?: string | null): Promise<ChangelogRelease[]> {
  if (!notes || !notes.trim()) throw new Error("changelog:empty");
  // Notes written as a changelog list only the releases in the jump (none: the dialog says so),
  // never their raw markdown.
  const all = parseChangelog(notes);
  if (all.length > 0) return releasesBetween(all, from, to);
  const items = notes
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*[-*]\s+/, "").trim())
    .filter(Boolean);
  return [{ version: to, date: null, sections: [{ title: `v${to}`, items }] }];
}

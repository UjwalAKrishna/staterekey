/**
 * Finds entries that hold the same value, so that one rotation is one checklist item. Values are
 * compared in memory and never leave this file: a group is only a list of entries.
 */
import { embeddedSecrets, type Secret, urlPassword } from "./detect.ts";
import { canonical } from "./hashes.ts";
import { isObject, type Json } from "./state.ts";

export interface Place {
  secret: Secret;
  /** The value is the whole entry, or one of several things in it (a map, a JSON document, a script). */
  match: "whole" | "part";
}

/** One value that has to be rotated once, with every entry it was found in. */
export type Group = Place[];

export interface Grouping {
  groups: Group[];
  /** Entries that are an item of their own, in the order of the report. */
  single: Secret[];
}

export function groupCopies(secrets: readonly Secret[]): Grouping {
  const byValue = new Map<string, Group>();
  for (const secret of secrets) {
    const key = identity(secret.raw);
    if (key === null) continue;
    const group = byValue.get(key);
    if (group) group.push({ secret, match: "whole" });
    else byValue.set(key, [{ secret, match: "whole" }]);
  }
  for (const secret of secrets) {
    const own = identity(secret.raw);
    const keys = new Set([...embeddedSecrets(secret.raw)].map(textKey));
    for (const key of keys) {
      if (key !== own) byValue.get(key)?.push({ secret, match: "part" });
    }
  }
  const groups = [...byValue.values()].filter((group) => group.length > 1);
  const grouped = new Set(
    groups.flatMap((group) =>
      group.filter((p) => p.match === "whole").map((p) => p.secret),
    ),
  );
  return { groups, single: secrets.filter((secret) => !grouped.has(secret)) };
}

/** What an entry is a copy of. A URL counts as its password, a list or map of one value as that value. */
function identity(raw: Json): string | null {
  const values = leaves(raw);
  const [only] = values;
  if (only === undefined || values.every((v) => typeof v === "boolean")) {
    return null;
  }
  if (values.length > 1) return `data:${canonical(raw)}`;
  const text = String(only);
  return textKey(urlPassword(text) ?? text);
}

/** Files and the variables made from them often differ only in the last line break. */
function textKey(text: string): string {
  return `text:${text.trim()}`;
}

function leaves(value: Json): (string | number | boolean)[] {
  if (value === null || value === "") return [];
  if (Array.isArray(value)) return value.flatMap(leaves);
  return isObject(value) ? Object.values(value).flatMap(leaves) : [value];
}

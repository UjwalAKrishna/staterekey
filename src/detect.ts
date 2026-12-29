import { knownAttributes } from "./catalog.ts";
import {
  isObject,
  type Json,
  type Path,
  type State,
  type StateObject,
} from "./state.ts";

export type DetectedBy = "marked" | "known" | "name" | "content";

export interface Secret {
  address: string;
  kind: StateObject["kind"];
  type: string;
  provider: string | null;
  attribute: string;
  detectedBy: DetectedBy;
  /** Number of non-empty values inside, 1 for a plain string. */
  values: number;
  /** The secret itself. Only hashes.ts and groups.ts may read it; report.ts never does. */
  raw: Json;
}

const CREDENTIAL_NAMES = [
  "password",
  "passwd",
  "passphrase",
  "pwd",
  "secret",
  "token",
  "credential",
  "credentials",
  "api_key",
  "apikey",
  "app_key",
  "application_key",
  "access_key",
  "secret_key",
  "private_key",
  "encryption_key",
  "signing_key",
  "master_key",
  "account_key",
  "shared_key",
  "auth_key",
  "service_account_key",
  "secret_access_key",
  "connection_string",
  "webhook_url",
];
const CREDENTIAL_NAME = new RegExp(`(^|_)(${CREDENTIAL_NAMES.join("|")})$`);
const PRIVATE_KEY = /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY( BLOCK)?-----/;
const URL_PASSWORD = /:\/\/[^\s/?#:@]*:([^\s/?#@]+)@/;
const URL_PASSWORDS = new RegExp(URL_PASSWORD, "g");

interface Match {
  path: Path;
  detectedBy: DetectedBy;
  raw: Json;
}

export function detectSecrets(state: State, guess: boolean): Secret[] {
  const found = state.objects.flatMap((object) =>
    detectIn(object, guess).map((match) => ({ object, match })),
  );
  const redact = createRedactor(found.map(({ match }) => match.raw));
  return found
    .map(({ object, match }) => ({
      address: escapeControls(redact.address(object.address)),
      kind: object.kind,
      type: escapeControls(object.type),
      provider: object.provider,
      attribute: escapeControls(
        formatPath(match.path, object.kind, redact.segment),
      ),
      detectedBy: match.detectedBy,
      values: countValues(match.raw),
      raw: match.raw,
    }))
    .sort(
      (a, b) =>
        Number(a.kind === "output") - Number(b.kind === "output") ||
        compare(a.type, b.type) ||
        compare(a.address, b.address) ||
        compare(a.attribute, b.attribute),
    );
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function detectIn(object: StateObject, guess: boolean): Match[] {
  let matches: Match[] = [];
  const covered = new Set<string>();
  const add = (path: Path, detectedBy: DetectedBy, raw: Json) => {
    if (countValues(raw) === 0) return;
    // A wider entry replaces the ones inside it.
    matches = matches.filter(
      (match) => !path.every((step, i) => match.path[i] === step),
    );
    covered.add(JSON.stringify(path));
    matches.push({ path, detectedBy, raw });
  };
  const isCovered = (path: Path) =>
    path.some((_, i) => covered.has(JSON.stringify(path.slice(0, i + 1)))) ||
    covered.has("[]");

  const marked = object.marked
    .map((path) => resolvePath(object.values, path))
    .filter((target) => target !== null)
    .sort((a, b) => a.path.length - b.path.length);
  for (const { path, raw } of marked) {
    if (!isCovered(path)) add(path, "marked", raw);
  }

  for (const attribute of knownAttributes(object.type)) {
    for (const { path, raw } of select(object.values, attribute.split("."))) {
      if (!isCovered(path)) add(path, "known", raw);
    }
  }

  if (guess) {
    const name = object.kind === "output" ? object.address.slice(7) : "";
    walk(object.values, [], name, (path, label, raw) => {
      if (isCovered(path)) return true;
      const reason = guessReason(label, raw);
      if (reason) add(path, reason, raw);
      return reason !== null;
    });
  }
  return matches;
}

/**
 * Follows a sensitivity marker. If the exact place is missing, its closest parent is returned, so
 * that an unusual marker is reported too widely and never dropped.
 */
function resolvePath(root: Json, path: Path): { path: Path; raw: Json } | null {
  let raw = root;
  const actual: (string | number)[] = [];
  for (const step of path) {
    let next = child(raw, step);
    if (next === undefined && isDynamic(raw)) {
      raw = raw.value;
      actual.push("value");
      next = child(raw, step);
    }
    if (next === undefined) {
      return actual.length > 0 ? { path: actual, raw } : null;
    }
    raw = next;
    actual.push(step);
  }
  return { path: actual, raw };
}

function child(value: Json, step: string | number): Json | undefined {
  if (Array.isArray(value)) {
    return typeof step === "number" ? value[step] : undefined;
  }
  return isObject(value) && Object.hasOwn(value, step)
    ? value[step]
    : undefined;
}

/** Attributes without a fixed type are stored as `{"value": ..., "type": ...}`. */
function isDynamic(value: Json): value is { value: Json; type: Json } {
  return (
    isObject(value) &&
    "value" in value &&
    "type" in value &&
    Object.keys(value).length === 2
  );
}

/** Finds a dotted attribute name, looking through the lists that nested blocks are stored in. */
function select(
  value: Json,
  names: readonly string[],
  path: Path = [],
): { path: Path; raw: Json }[] {
  const [name, ...rest] = names;
  if (name === undefined) return [{ path, raw: value }];
  if (Array.isArray(value)) {
    return value.flatMap((item, i) => select(item, names, [...path, i]));
  }
  const next = child(value, name);
  return next === undefined ? [] : select(next, rest, [...path, name]);
}

type Visit = (path: Path, label: string, value: Json) => boolean;

/** Visits every value with the name it goes by. The visitor returns true to stop going deeper. */
function walk(value: Json, path: Path, label: string, visit: Visit): void {
  if (visit(path, label, value)) return;
  if (Array.isArray(value)) {
    const used = new Set<string>();
    value.forEach((item, i) => {
      const name = pairName(item);
      const step = name === null || used.has(name) ? i : name;
      used.add(String(step));
      walk(item, [...path, step], "", visit);
    });
  } else if (path.length === 1 && isDynamic(value)) {
    walk(value.value, [...path, "value"], label, visit);
  } else if (isObject(value)) {
    const pair = pairName(value);
    for (const [key, item] of Object.entries(value)) {
      walk(item, [...path, key], key === "value" && pair ? pair : key, visit);
    }
  } else if (typeof value === "string" && /^\s*[[{]/.test(value)) {
    let inner: Json;
    try {
      inner = JSON.parse(value) as Json;
    } catch {
      return;
    }
    walk(inner, path, "", visit);
  }
}

/** `{"name": "DB_PASSWORD", "value": "..."}`, as in container environments. */
function pairName(value: Json): string | null {
  if (!isObject(value) || !("value" in value)) return null;
  const name = value.name ?? value.key;
  return typeof name === "string" && isCredentialName(name) ? name : null;
}

function guessReason(label: string, value: Json): "name" | "content" | null {
  if (typeof value === "string") {
    if (/^(\s*|true|false|arn:.*)$/i.test(value)) return null;
    if (isCredentialName(label)) return "name";
    // A JSON document is searched value by value instead.
    const document = /^\s*[[{]/.test(value);
    return !document && (PRIVATE_KEY.test(value) || URL_PASSWORD.test(value))
      ? "content"
      : null;
  }
  if (!isCredentialName(label)) return null;
  if (typeof value === "number") return "name";
  const plainList =
    Array.isArray(value) &&
    countValues(value) > 0 &&
    value.every((v) => typeof v === "string" && !v.startsWith("arn:"));
  return plainList ? "name" : null;
}

function normalise(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/_?\d+$/, "")
    .toLowerCase();
}

export function isCredentialName(name: string): boolean {
  return CREDENTIAL_NAME.test(normalise(name));
}

/** Counts values that are not null or empty. */
function countValues(value: Json): number {
  if (value === null || value === "") return 0;
  if (typeof value !== "object") return 1;
  return Object.values(value).reduce<number>((n, v) => n + countValues(v), 0);
}

function formatPath(
  path: Path,
  kind: StateObject["kind"],
  redact: (segment: string) => string,
): string {
  if (path.length === 0) return kind === "output" ? "value" : "(everything)";
  return path
    .map((step, i) => {
      if (typeof step === "number") return `[${step}]`;
      // In a resource the first step is an attribute name from the schema, not user data.
      if (i === 0 && kind !== "output") return step;
      const safe = redact(step);
      if (safe !== step) return `[${safe}]`;
      return /^[A-Za-z_][\w-]*$/.test(step)
        ? `${i > 0 ? "." : ""}${step}`
        : `[${JSON.stringify(step)}]`;
    })
    .join("");
}

/** Replaces keys that contain a detected secret, for example `for_each` over a set of tokens. */
function createRedactor(raws: readonly Json[]) {
  const secrets = new Set<string>();
  raws.forEach((raw) => {
    for (const text of embeddedSecrets(raw)) secrets.add(text);
  });
  const seen = new Map<string, number>();
  const isSecret = (key: string) =>
    secrets.has(key) ||
    [...secrets].some((secret) => secret.length >= 4 && key.includes(secret));
  const placeholder = (key: string) => {
    const number = seen.get(key) ?? seen.size + 1;
    seen.set(key, number);
    return `(redacted key ${number})`;
  };
  return {
    address: (address: string) =>
      address.replace(/\["((?:[^"\\]|\\.)*)"\]/g, (whole, quoted: string) => {
        const key = unquote(quoted);
        return isSecret(key) || isSecret(quoted)
          ? `[${placeholder(key)}]`
          : whole;
      }),
    segment: (key: string) =>
      isSecret(key) && !CREDENTIAL_NAMES.includes(key) ? placeholder(key) : key,
  };
}

function unquote(quoted: string): string {
  try {
    return JSON.parse(`"${quoted}"`) as string;
  } catch {
    return quoted;
  }
}

/** The password of a text that is one URL, decoded, so that it equals the password itself. */
export function urlPassword(text: string): string | null {
  if (!/^[a-z][a-z0-9+.-]*:\/\/\S+$/i.test(text.trim())) return null;
  const password = URL_PASSWORD.exec(text)?.[1];
  return password === undefined ? null : percentDecode(password);
}

function percentDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** Every secret text in a value, including the password of a URL and fields of a JSON document. */
export function embeddedSecrets(raw: Json): Set<string> {
  const texts = new Set<string>();
  collectText(raw, texts);
  return texts;
}

function collectText(raw: Json, into: Set<string>): void {
  if (typeof raw === "string" || typeof raw === "number") {
    const text = String(raw);
    if (text === "") return;
    into.add(text);
    for (const [, password] of text.matchAll(URL_PASSWORDS)) {
      if (password) into.add(password).add(percentDecode(password));
    }
    if (/^\s*[[{]/.test(text)) {
      try {
        walk(JSON.parse(text) as Json, [], "", (_, label, value) => {
          const plain = typeof value === "string" || typeof value === "number";
          if (plain && isCredentialName(label)) collectText(value, into);
          return plain;
        });
      } catch {
        // Not JSON after all; the whole text is already collected.
      }
    }
  } else if (typeof raw === "object" && raw !== null) {
    for (const value of Object.values(raw)) collectText(value, into);
  }
}

/** Keeps names from the state from moving the cursor or reordering text in a terminal. */
function escapeControls(text: string): string {
  return text.replace(
    /[\p{Cc}\p{Cf}\u2028\u2029]/gu,
    (c) => `\\u${(c.codePointAt(0) ?? 0).toString(16).padStart(4, "0")}`,
  );
}

/**
 * Salted hashes that show later whether a value has changed. Written only on request. scrypt with a
 * salt per entry makes guessing slow, but a short or common password can still be guessed.
 */
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import type { Secret } from "./detect.ts";
import { InputError, isObject, type Json } from "./state.ts";

const COST = { N: 2 ** 15, r: 8, p: 1 };
const KDF = "scrypt-32768-8-1";

export interface HashEntry {
  address: string;
  attribute: string;
  salt: string;
  hash: string;
}

export type Change = "unchanged" | "changed" | "new";

export interface Comparison {
  changes: ReadonlyMap<Secret, Change>;
  gone: { address: string; attribute: string }[];
}

export async function createHashes(
  secrets: readonly Secret[],
): Promise<string> {
  const entries = await Promise.all(
    secrets.map(async ({ address, attribute, raw }): Promise<HashEntry> => {
      const salt = randomBytes(16);
      const hash = await derive(raw, salt);
      return {
        address,
        attribute,
        salt: salt.toString("hex"),
        hash: hash.toString("hex"),
      };
    }),
  );
  return `${JSON.stringify({ version: 1, kdf: KDF, entries }, null, 2)}\n`;
}

export function parseHashes(text: string): HashEntry[] {
  let root: Json = null;
  try {
    root = JSON.parse(text) as Json;
  } catch {
    // Reported below without quoting the file.
  }
  if (
    !isObject(root) ||
    root.version !== 1 ||
    root.kdf !== KDF ||
    !Array.isArray(root.entries)
  ) {
    throw new InputError(
      "The --compare file was not written by `staterekey --save-hashes`.",
    );
  }
  return root.entries.map((entry) => {
    if (
      !isObject(entry) ||
      typeof entry.address !== "string" ||
      typeof entry.attribute !== "string" ||
      typeof entry.salt !== "string" ||
      typeof entry.hash !== "string" ||
      !/^[0-9a-f]{32}$/.test(entry.salt) ||
      !/^[0-9a-f]{64}$/.test(entry.hash)
    ) {
      throw new InputError("The --compare file has a damaged entry.");
    }
    const { address, attribute, salt, hash } = entry;
    return { address, attribute, salt, hash };
  });
}

export async function compareHashes(
  secrets: readonly Secret[],
  previous: readonly HashEntry[],
): Promise<Comparison> {
  const id = (entry: { address: string; attribute: string }) =>
    JSON.stringify([entry.address, entry.attribute]);
  const before = new Map(previous.map((entry) => [id(entry), entry]));
  const changes = await Promise.all(
    secrets.map(async (secret): Promise<[Secret, Change]> => {
      const entry = before.get(id(secret));
      if (!entry) return [secret, "new"];
      const hash = await derive(secret.raw, Buffer.from(entry.salt, "hex"));
      const same = timingSafeEqual(hash, Buffer.from(entry.hash, "hex"));
      return [secret, same ? "unchanged" : "changed"];
    }),
  );
  const now = new Set(secrets.map(id));
  return {
    changes: new Map(changes),
    gone: previous
      .filter((entry) => !now.has(id(entry)))
      .map(({ address, attribute }) => ({ address, attribute })),
  };
}

function derive(value: Json, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const options = { ...COST, maxmem: 64 * 1024 * 1024 };
    scrypt(canonical(value), salt, 32, options, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

/** JSON with sorted keys, so that key order does not look like a change. */
export function canonical(value: Json): string {
  return JSON.stringify(value, (_, item: Json) =>
    isObject(item)
      ? Object.fromEntries(
          Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : item,
  );
}

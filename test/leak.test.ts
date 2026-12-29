/**
 * The promise of the tool: no secret, and nothing it could be rebuilt from, in any output.
 * Every secret in the fixtures contains the text FAKE, so any output containing it is a leak.
 */
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { oneResource, type Result, repo, runCli, tempDir } from "./helpers.ts";

const FILES = [
  "examples/terraform.tfstate",
  "examples/after-rotation.tfstate",
  "test/fixtures/copies.tfstate",
  "test/fixtures/edge.tfstate",
  "test/fixtures/show.json",
];

function secretsIn(text: string): string[] {
  return [...new Set(text.match(/[\w.-]*FAKE[\w.-]*/g) ?? [])];
}

function assertNoLeak(output: string, secrets: string[], where: string) {
  assert.doesNotMatch(output, /FAKE/i, `${where}: plain text`);
  for (const secret of secrets) {
    const forms = {
      base64: Buffer.from(secret).toString("base64").replace(/=+$/, ""),
      hex: Buffer.from(secret).toString("hex"),
      reversed: [...secret].reverse().join(""),
      urlencoded: encodeURIComponent(secret),
      md5: createHash("md5").update(secret).digest("hex"),
      sha1: createHash("sha1").update(secret).digest("hex"),
      sha256: createHash("sha256").update(secret).digest("hex"),
    };
    for (const [form, value] of Object.entries(forms)) {
      assert.ok(!output.includes(value), `${where}: ${form} of a secret`);
    }
  }
}

const both = (result: Result) => result.stdout + result.stderr;

for (const file of FILES) {
  test(`no mode leaks a secret from ${file}`, async (t) => {
    const text = await readFile(repo(file), "utf8");
    const secrets = secretsIn(text);
    assert.ok(secrets.length >= 4);
    const hashes = join(await tempDir(t), "hashes.json");
    const modes = [
      [],
      ["--save-hashes", hashes],
      ["--json"],
      ["--no-guess"],
      ["--check"],
      ["--compare", hashes],
      ["--compare", hashes, "--json"],
    ];
    for (const mode of modes) {
      const result = await runCli([file, ...mode], {
        env: { FORCE_COLOR: "1", NODE_DEBUG: "fs,stream", DEBUG: "*" },
      });
      assert.ok(result.code === 0 || mode.includes("--check"), both(result));
      assert.match(result.stdout, /\*{8}/);
      assertNoLeak(both(result), secrets, `${file} ${mode.join(" ")}`);
    }
    assertNoLeak(await readFile(hashes, "utf8"), secrets, "hash file");
  });
}

test("errors do not quote the state", async (t) => {
  const dir = await tempDir(t);
  const text = await readFile(repo("examples/terraform.tfstate"), "utf8");
  const secrets = secretsIn(text);
  const secret = "FAKE-pasted-secret";
  const inputs: [string, string][] = [
    ["truncated", text.slice(0, text.indexOf("FAKE") + 10)],
    ["trailing text", `${text} FAKE-trailing`],
    ["bare value", secret],
    ["quoted value", `"${secret}"`],
    ["unknown object", JSON.stringify({ [secret]: secret })],
    ["resources", JSON.stringify({ version: 4, resources: secret })],
    ["resource", JSON.stringify({ version: 4, resources: [{ [secret]: 1 }] })],
    ["outputs", JSON.stringify({ version: 4, outputs: { [secret]: secret } })],
    [
      "markers",
      text.replaceAll(
        /"sensitive_attributes": \[/g,
        '"sensitive_attributes": "FAKE", "x": [',
      ),
    ],
    ["version", JSON.stringify({ version: secret, x: secret })],
    [
      "plan",
      JSON.stringify({ format_version: "1.2", planned_values: { a: secret } }),
    ],
    ["encrypted", JSON.stringify({ encrypted_data: secret, meta: {} })],
    [
      "too deep",
      `{"version":4,"outputs":{"a":{"value":${"[".repeat(50_000)}"${secret}"${"]".repeat(50_000)}}}}`,
    ],
  ];
  for (const [name, input] of inputs) {
    const result = await runCli(["-"], { input });
    assert.equal(result.code, 2, name);
    assert.equal(result.stdout, "", name);
    assertNoLeak(result.stderr, [...secrets, secret], name);
  }

  const calls = [
    [secret],
    [secret, secret],
    [`--${secret}`],
    [`--json=${secret}`],
    ["examples/terraform.tfstate", "--compare", secret],
    ["examples/terraform.tfstate", "--compare", "examples/terraform.tfstate"],
    [
      "examples/terraform.tfstate",
      "--save-hashes",
      "examples/terraform.tfstate",
    ],
    ["examples/terraform.tfstate", "--save-hashes", join(dir, "none", secret)],
  ];
  for (const args of calls) {
    const result = await runCli(args);
    assert.equal(result.code, 2, args.join(" "));
    assertNoLeak(both(result), [...secrets, secret], args.join(" "));
  }
  assert.equal(
    await readFile(repo("examples/terraform.tfstate"), "utf8"),
    text,
  );
});

test("no part of a random secret is printed, not even its length", async (t) => {
  const dir = await tempDir(t);
  const outputs = new Set<string>();
  for (const bytes of [16, 32, 77]) {
    const secret = randomBytes(bytes).toString("base64url");
    const input = oneResource("example", { hidden: secret, api_key: secret }, [
      "hidden",
    ]);
    const file = join(dir, `${bytes}.json`);
    const text = await runCli(["-", "--save-hashes", file], { input });
    const json = await runCli(["-", "--json"], { input });
    const output = both(text) + both(json);
    outputs.add(output);
    const all = output + (await readFile(file, "utf8"));
    for (let i = 0; i + 6 <= secret.length; i++) {
      assert.ok(!all.includes(secret.slice(i, i + 6)));
    }
  }
  assert.equal(outputs.size, 1, "output depends on the value");
});

test("grouped output is the same for every value and length", async () => {
  const outputs = new Set<string>();
  const secrets = [
    "7",
    "a",
    "p@ss",
    "hunter22",
    randomBytes(24).toString("base64url"),
    randomBytes(300).toString("base64url"),
  ];
  for (const secret of secrets) {
    const input = oneResource(
      "example",
      {
        first: secret,
        second: secret,
        url: `postgres://app:${encodeURIComponent(secret)}@db.example.com/app`,
        settings: { user: "app", password: secret },
      },
      ["first", "second", "settings"],
    );
    const text = await runCli(["-"], { input });
    const json = await runCli(["-", "--json"], { input });
    assert.match(text.stdout, /One value in 4 places `\*{8}`/);
    outputs.add(both(text) + both(json));
  }
  assert.equal(outputs.size, 1, "output depends on the value");
});

test("the order of groups does not depend on the values", async () => {
  const outputs = new Set<string>();
  const pairs: [string, string][] = [
    ["FAKE-aaa", "FAKE-zzz"],
    ["FAKE-zzz", "FAKE-aaa"],
  ];
  for (const [one, two] of pairs) {
    const input = oneResource("example", { a: one, b: two, c: two, d: one }, [
      "a",
      "b",
      "c",
      "d",
    ]);
    for (const mode of [["-"], ["-", "--json"]]) {
      const result = await runCli(mode, { input });
      assertNoLeak(both(result), [one, two], mode.join(" "));
      outputs.add(both(result));
    }
  }
  assert.equal(outputs.size, 2);
});

import assert from "node:assert/strict";
import { copyFile, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { oneResource, repo, runCli, tempDir } from "./helpers.ts";

const EXAMPLE = "examples/terraform.tfstate";
const AFTER = "examples/after-rotation.tfstate";

test("prints a Markdown checklist with notes", async () => {
  const { code, stdout, stderr } = await runCli([EXAMPLE]);
  assert.equal(code, 0);
  assert.equal(stderr, "");
  assert.match(stdout, /^# Secret rotation checklist\n/);
  assert.match(
    stdout,
    /10 secrets in 6 resources and 1 output\. .* 3 entries are guesses\./,
  );
  assert.ok(
    stdout.includes(
      "- [ ] `aws_iam_access_key.ci` `secret` `********` (marked sensitive in state)\n",
    ),
  );
  assert.match(stdout, /## `sentry_key`\n\nNo rotation note\.\n/);
  assert.match(stdout, /\[Docs\]\(https:\/\/docs\.aws\.amazon\.com\//);
  assert.ok(!stdout.includes("\u001b"));
});

test("prints JSON", async () => {
  const { code, stdout } = await runCli([EXAMPLE, "--json"]);
  assert.equal(code, 0);
  const report = JSON.parse(stdout);
  assert.deepEqual(report.state, {
    format: "state",
    serial: 41,
    tool: "1.13.5",
  });
  assert.deepEqual(report.summary, {
    secrets: 10,
    items: 7,
    resources: 6,
    outputs: 1,
    guesses: 3,
  });
  assert.deepEqual(report.secrets[0], {
    address: "aws_db_instance.orders",
    kind: "resource",
    type: "aws_db_instance",
    provider: "hashicorp/aws",
    attribute: "password",
    detectedBy: "marked",
    values: 1,
    value: "********",
  });
  assert.ok(
    !report.notes.some((note: { type: string }) => note.type === "sentry_key"),
  );
  assert.ok(!("gone" in report));
  assert.deepEqual(report.shared, [
    {
      places: [
        ["aws_db_instance.orders", "password"],
        [
          "aws_ecs_task_definition.api",
          "container_definitions[0].environment[2].value",
        ],
        ["random_password.orders", "result"],
        ["output.orders_password", "value"],
      ].map(([address, attribute]) => ({
        address,
        attribute,
        match: "whole",
      })),
    },
  ]);
});

test("a value in several places is one item, ticked when every place changed", async (t) => {
  const { stdout } = await runCli([EXAMPLE]);
  assert.equal(stdout.match(/^- \[ \]/gm)?.length, 7);
  assert.match(stdout, /which leaves 7 items\./);
  assert.ok(
    stdout.includes(
      "- [ ] One value in 4 places `********`\n  - `aws_db_instance.orders` `password` (marked sensitive in state)\n",
    ),
  );
  assert.match(stdout, /\n {2}- `output\.orders_password` \(marked/);
  assert.equal(stdout.match(/`aws_db_instance\.orders`/g)?.length, 1);
  assert.match(stdout, /How to rotate, by type:\n\n- `aws_db_instance`: Set/);

  const file = join(await tempDir(t), "hashes.json");
  await runCli([EXAMPLE, "--save-hashes", file]);
  const after = await runCli([AFTER, "--compare", file]);
  assert.match(after.stdout, /- \[x\] One value in 4 places/);

  // One place was changed to the new value before the hashes were saved.
  const state = JSON.parse(await readFile(repo(EXAMPLE), "utf8"));
  state.outputs.orders_password.value = "FAKE-orders-db-password-2";
  const half = join(await tempDir(t), "half.json");
  await runCli(["-", "--save-hashes", half], { input: JSON.stringify(state) });
  const mixed = await runCli([AFTER, "--compare", half]);
  assert.match(mixed.stdout, /- \[ \] One value in 4 places/);
  assert.match(mixed.stdout, / {2}- `output\.orders_password` .*unchanged\)/);
});

test("reads stdin in the encodings shells produce", async () => {
  const text = await readFile(repo(EXAMPLE), "utf8");
  const expected = (await runCli(["-"], { input: text })).stdout;
  assert.match(expected, /State: `stdin`/);
  const utf16 = Buffer.from(`\ufeff${text}`, "utf16le");
  const inputs = [`\ufeff${text}`, utf16, Buffer.from(utf16).swap16()];
  for (const input of inputs) {
    assert.equal((await runCli(["-"], { input })).stdout, expected);
  }
});

test("reads terraform.tfstate in the current directory by default", async (t) => {
  const cwd = await tempDir(t);
  const missing = await runCli([], { cwd });
  assert.equal(missing.code, 2);
  assert.match(missing.stderr, /ENOENT.*terraform state pull/);
  await copyFile(repo(EXAMPLE), join(cwd, "terraform.tfstate"));
  assert.match((await runCli([], { cwd })).stdout, /10 secrets/);
});

test("--check sets the exit code", async () => {
  assert.equal((await runCli([EXAMPLE, "--check"])).code, 1);
  const clean = await runCli(["-", "--check"], {
    input: oneResource("example", { a: "b" }),
  });
  assert.equal(clean.code, 0);
  assert.match(clean.stdout, /No secrets found\./);
});

test("saves hashes and shows what changed after rotation", async (t) => {
  const file = join(await tempDir(t), "hashes.json");
  const saved = await runCli([EXAMPLE, "--save-hashes", file]);
  assert.equal(saved.code, 0);
  assert.match(saved.stderr, /Saved 10 salted hashes/);
  if (process.platform !== "win32") {
    assert.equal((await stat(file)).mode & 0o777, 0o600);
  }
  const { entries } = JSON.parse(await readFile(file, "utf8"));
  assert.equal(new Set(entries.map((e: { salt: string }) => e.salt)).size, 10);
  // The same password in two places must not produce the same hash.
  assert.equal(new Set(entries.map((e: { hash: string }) => e.hash)).size, 10);

  const same = await runCli([EXAMPLE, "--compare", file, "--check"]);
  assert.equal(same.code, 1);
  assert.equal(same.stdout.match(/unchanged\)/g)?.length, 10);

  const after = await runCli([AFTER, "--compare", file, "--json", "--check"]);
  assert.equal(after.code, 1);
  const changed = JSON.parse(after.stdout).secrets.filter(
    (s: { change: string }) => s.change === "changed",
  );
  assert.equal(changed.length, 7);
  const text = await runCli([AFTER, "--compare", file]);
  assert.match(
    text.stdout,
    /- \[x\] `aws_iam_access_key\.ci` `secret` .*changed\)/,
  );
  assert.match(text.stdout, /- \[ \] `sentry_key\.web` `secret` .*unchanged\)/);

  const other = oneResource("example", { password: "FAKE-new" });
  const moved = await runCli(["-", "--compare", file], { input: other });
  assert.match(moved.stdout, /example\.x` `password` .*, new\)/);
  assert.match(moved.stdout, /## No longer in state/);
  assert.equal(moved.stdout.match(/^- `/gm)?.length, 10);
});

test("never overwrites a file with hashes and rejects damaged ones", async (t) => {
  const dir = await tempDir(t);
  const file = join(dir, "hashes.json");
  await writeFile(file, "keep");
  const refused = await runCli([EXAMPLE, "--save-hashes", file]);
  assert.equal(refused.code, 2);
  assert.match(refused.stderr, /already exists/);
  assert.equal(refused.stdout, "");
  assert.equal(await readFile(file, "utf8"), "keep");
  assert.match(
    (await runCli([EXAMPLE, "--compare", file])).stderr,
    /was not written by/,
  );
  await writeFile(
    file,
    JSON.stringify({
      version: 1,
      kdf: "scrypt-32768-8-1",
      entries: [{ address: "a" }],
    }),
  );
  assert.match(
    (await runCli([EXAMPLE, "--compare", file])).stderr,
    /damaged entry/,
  );
});

test("explains inputs it cannot read", async () => {
  const cases: [unknown, RegExp][] = [
    [{ version: 3 }, /version 3 is not supported.*state pull/],
    [{ version: 5 }, /only version 4/],
    [{ format_version: "1.2", resource_changes: [] }, /is a plan/],
    [
      { encrypted_data: "", encryption_version: "v0" },
      /encrypted by OpenTofu.*tofu state pull/,
    ],
    [{}, /not a state/],
    [[], /not a state/],
  ];
  for (const [input, message] of cases) {
    const { code, stderr } = await runCli(["-"], {
      input: JSON.stringify(input),
    });
    assert.equal(code, 2);
    assert.match(stderr, message);
  }
  assert.match(
    (await runCli(["-"], { input: " \n" })).stderr,
    /input is empty/,
  );
  const empty = await runCli(["-"], { input: '{"format_version":"1.0"}' });
  assert.equal(empty.code, 0);
  assert.match(empty.stdout, /No secrets found/);
});

test("shows help and version, and rejects bad usage", async () => {
  const { version } = JSON.parse(await readFile(repo("package.json"), "utf8"));
  assert.equal((await runCli(["--version"])).stdout, `${version}\n`);
  assert.match((await runCli(["-h"])).stdout, /^Usage: staterekey/);
  for (const args of [["--nope"], ["a", "b"], ["--compare"]]) {
    const { code, stdout, stderr } = await runCli(args);
    assert.equal(code, 2);
    assert.equal(stdout, "");
    assert.match(stderr, /staterekey --help/);
  }
});

test("colours only when asked", async () => {
  const color = { FORCE_COLOR: "1" };
  assert.ok(
    (await runCli([EXAMPLE], { env: color })).stdout.includes("\u001b["),
  );
  const off = await runCli([EXAMPLE, "--no-color"], { env: color });
  assert.ok(!off.stdout.includes("\u001b"));
  const env = await runCli([EXAMPLE], { env: { ...color, NO_COLOR: "1" } });
  assert.ok(!env.stdout.includes("\u001b"));
});

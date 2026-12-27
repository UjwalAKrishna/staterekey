// Usage: node check.mjs <raw state> <show -json output>
// Checks the built CLI against a state that Terraform or OpenTofu wrote from main.tf.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../../dist/cli.js", import.meta.url));
const [raw, show] = process.argv.slice(2);

const state = JSON.parse(readFileSync(raw, "utf8"));
const secrets = state.resources.flatMap(({ type, instances }) =>
  instances.flatMap(({ attributes: a }) => {
    if (type === "random_password") return [a.result, a.bcrypt_hash];
    if (type === "tls_private_key") {
      const keys = [
        a.private_key_pem,
        a.private_key_openssh,
        a.private_key_pem_pkcs8,
      ];
      return keys.flatMap((key) =>
        key
          .split("\n")
          .filter((line) => line.length > 20 && !line.startsWith("-")),
      );
    }
    return [];
  }),
);
assert.ok(secrets.length >= 7);

function report(file, ...flags) {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [cli, file, ...flags],
    { encoding: "utf8" },
  );
  assert.equal(status, 0, stderr);
  assert.ok(
    !secrets.some((secret) => (stdout + stderr).includes(secret)),
    "a secret was printed",
  );
  return stdout;
}

const expected = [
  "local_sensitive_file.env content marked",
  "null_resource.release triggers.database_url content",
  "output.db_password value marked",
  'random_password.db["billing"] bcrypt_hash marked',
  'random_password.db["billing"] result marked',
  'random_password.db["orders"] bcrypt_hash marked',
  'random_password.db["orders"] result marked',
  "tls_private_key.deploy private_key_openssh marked",
  "tls_private_key.deploy private_key_pem marked",
  "tls_private_key.deploy private_key_pem_pkcs8 marked",
];
for (const file of [raw, show]) {
  report(file);
  const { secrets: found } = JSON.parse(report(file, "--json"));
  const lines = found.map((s) => `${s.address} ${s.attribute} ${s.detectedBy}`);
  assert.deepEqual(lines.sort(), expected);
}
console.log(
  `ok: ${expected.length} secrets listed from both formats, none printed`,
);

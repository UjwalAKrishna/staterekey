import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { KNOWN_TYPES, knownAttributes, rotationNote } from "../src/catalog.ts";
import { detectSecrets, isCredentialName } from "../src/detect.ts";
import { type JsonObject, parseState } from "../src/state.ts";
import { oneResource, repo } from "./helpers.ts";

const list = (text: string, guess = true) =>
  detectSecrets(parseState(text), guess).map(
    (s) => `${s.address} ${s.attribute} ${s.detectedBy} ${s.values}`,
  );
const attributes = (
  type: string,
  values: JsonObject,
  sensitive: string[] = [],
) =>
  list(oneResource(type, values, sensitive)).map((s) =>
    s.split(" ").slice(1).join(" "),
  );

test("lists the edge cases of a raw state", async () => {
  const text = await readFile(repo("test/fixtures/edge.tfstate"), "utf8");
  const k1 = "module.ci[(redacted key 1)].github_actions_secret.all";
  assert.deepEqual(list(text), [
    "aws_db_instance.old[0] password known 1",
    "aws_db_instance.old[0] (deposed 1a2b3c4d) password known 1",
    "evil_name.x\\u001b[31m`\\u202e password name 1",
    "future_thing.all (everything) marked 2",
    `${k1}["safe"] value marked 1`,
    `${k1}[(redacted key 1)] value marked 1`,
    `${k1}[(redacted key 2)] value marked 1`,
    "github_repository_webhook.hook configuration[0].secret known 1",
    "helm_release.app set_sensitive[0].value marked 1",
    "helm_release.app set_sensitive[1].value marked 1",
    "helm_release.app values[0].auth.clientSecret name 1",
    "legacy_thing.flat login.0.password name 1",
    "null_resource.deploy triggers.api-token name 1",
    "null_resource.deploy triggers.registry content 1",
    'null_resource.deploy triggers["deploy key"] content 1',
    "data.terraform_remote_state.network outputs.value.vpn_shared_key marked 1",
    "output.service_token value name 1",
    "output.settings [(redacted key 3)].password name 1",
    "output.tokens value marked 2",
  ]);
});

test("--no-guess leaves only marked and known values", async () => {
  const text = await readFile(repo("test/fixtures/edge.tfstate"), "utf8");
  const found = list(text, false);
  assert.equal(found.length, 11);
  assert.ok(found.every((s) => / (marked|known) \d+$/.test(s)));
});

test("reads `show -json` output, nested modules included", async () => {
  const text = await readFile(repo("test/fixtures/show.json"), "utf8");
  assert.deepEqual(list(text), [
    'module.app["eu"].example_service.main[0] hidden[0].a marked 1',
    "random_password.db bcrypt_hash marked 1",
    "random_password.db result marked 1",
    "output.key value marked 1",
  ]);
});

test("finds each secret once, at the widest marked place", () => {
  assert.deepEqual(
    attributes(
      "kubernetes_secret",
      { data: { password: "FAKE-a", empty: "" } },
      [],
    ),
    ["data known 1"],
  );
  assert.deepEqual(
    attributes("random_password", { result: "FAKE-a" }, ["result"]),
    ["result marked 1"],
  );
});

test("skips values that hold nothing to rotate", () => {
  assert.deepEqual(
    attributes(
      "example",
      {
        password: "",
        token: null,
        secret: true,
        api_key: "true",
        db_secret: "arn:aws:secretsmanager:eu-west-1:000000000000:secret:x",
        password_length: 20,
        secret_name: "x",
        token_ttl: 3,
        url: "https://example.com:8443/a:b@c",
        credentials: [],
      },
      ["password", "token"],
    ),
    [],
  );
});

test("finds secrets in documents, pairs and lists", () => {
  assert.deepEqual(
    attributes("example", {
      env: [
        { name: "DB_PASSWORD", value: "FAKE-1" },
        { name: "DB_PASSWORD", value: "FAKE-2" },
        { key: "MODE", value: "x" },
      ],
      document:
        '{"dsn":"mysql://a:FAKE-3@db/x","list":[{"accessKey":"FAKE-4"}]}',
      broken: '{"password": FAKE',
      tokens: "x",
      auth_token: ["FAKE-5", "FAKE-6"],
      pin_password: 1234,
    }),
    [
      "auth_token name 2",
      "document.dsn content 1",
      "document.list[0].accessKey name 1",
      "env.DB_PASSWORD.value name 1",
      "env[1].value name 1",
      "pin_password name 1",
    ],
  );
});

test("a marker whose place is missing widens to its parent", () => {
  const state = JSON.parse(oneResource("example", { block: [{ a: "x" }] }));
  const [instance] = state.resources[0].instances;
  instance.sensitive_attributes = [
    [
      { type: "get_attr", value: "block" },
      { type: "index", value: { value: 5, type: "number" } },
    ],
    [{ type: "get_attr", value: "gone" }],
  ];
  assert.deepEqual(list(JSON.stringify(state)), ["example.x block marked 1"]);
});

test("recognises credential names", () => {
  for (const name of [
    "password",
    "DB_PASSWORD",
    "clientSecret",
    "api-key",
    "STRIPE_API_KEY",
    "secretAccessKey",
    "password2",
    "github.token",
    "primary_connection_string",
  ]) {
    assert.ok(isCredentialName(name), name);
  }
  for (const name of [
    "password_length",
    "secret_arn",
    "token_type",
    "public_key",
    "key",
    "aws_access_key_id",
    "monkey",
    "",
    "kms_key_id",
  ]) {
    assert.ok(!isCredentialName(name), name);
  }
});

test("lists known attributes inside nested blocks", () => {
  assert.deepEqual(
    attributes("aws_opensearch_domain", {
      advanced_security_options: [
        { master_user_options: [{ master_user_password: "FAKE-1" }] },
      ],
    }),
    [
      "advanced_security_options[0].master_user_options[0].master_user_password known 1",
    ],
  );
  assert.deepEqual(
    attributes("aws_mq_broker", {
      user: [{ password: "FAKE-1" }, { password: "FAKE-2" }],
    }),
    ["user[0].password known 1", "user[1].password known 1"],
  );
  assert.deepEqual(
    attributes("aws_elasticache_user", {
      passwords: null,
      authentication_mode: [{ passwords: ["FAKE-1", "FAKE-2"], type: "x" }],
    }),
    ["authentication_mode[0].passwords known 2"],
  );
  assert.deepEqual(
    attributes("azurerm_app_configuration", {
      primary_read_key: [{ id: "x", secret: "FAKE-1", connection_string: "" }],
    }),
    ["primary_read_key[0].secret known 1"],
  );
});

test("every known type has attributes and a note with an https link", () => {
  for (const type of KNOWN_TYPES) {
    assert.ok(knownAttributes(type).length > 0, type);
    assert.match(rotationNote(type)?.url ?? "", /^https:\/\//, type);
  }
  assert.equal(rotationNote("sentry_key"), null);
});

test("handles a large state in reasonable time", () => {
  const state = JSON.parse(oneResource("example", {}));
  state.resources[0].instances = Array.from({ length: 5000 }, (_, i) => ({
    index_key: `item-${i}`,
    attributes: {
      password: `FAKE-${i}`,
      blob: "a".repeat(2000),
      tags: { a: "b" },
    },
  }));
  const start = performance.now();
  assert.equal(list(JSON.stringify(state)).length, 5000);
  assert.ok(performance.now() - start < 20_000);
});

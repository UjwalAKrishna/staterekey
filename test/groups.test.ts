import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { detectSecrets } from "../src/detect.ts";
import { groupCopies } from "../src/groups.ts";
import { type JsonObject, parseState } from "../src/state.ts";
import { oneResource, repo } from "./helpers.ts";

function group(text: string) {
  const { groups, single } = groupCopies(detectSecrets(parseState(text), true));
  return {
    groups: groups.map((places) =>
      places.map(({ secret, match }) =>
        [match, secret.address, secret.attribute].join(" "),
      ),
    ),
    single: single.map((s) => `${s.address} ${s.attribute}`),
  };
}
const marked = (values: JsonObject) =>
  group(oneResource("example", values, Object.keys(values)));

test("finds copies in URLs, maps, JSON documents and scripts", async () => {
  const text = await readFile(repo("test/fixtures/copies.tfstate"), "utf8");
  assert.deepEqual(group(text), {
    groups: [
      [
        "whole aws_db_instance.main password",
        "whole aws_ssm_parameter.url value",
        "part aws_secretsmanager_secret_version.db secret_string",
        "part kubernetes_secret_v1.app data",
        "part null_resource.run triggers.script",
      ],
      ["whole example_app.twin settings", "whole output.settings value"],
      [
        "whole example_token.each[(redacted key 1)] token",
        "whole github_actions_secret.token value",
        "part kubernetes_secret_v1.app data",
      ],
    ],
    single: [
      "aws_secretsmanager_secret_version.db secret_string",
      "kubernetes_secret_v1.app data",
      "null_resource.run triggers.script",
    ],
  });
});

test("keeps different values apart", () => {
  const { groups, single } = marked({
    a: "FAKE-1",
    b: "fake-1",
    c: "FAKE-12",
    on: true,
    also_on: true,
    url: "https://FAKE-1.example.com/",
  });
  assert.deepEqual(groups, []);
  assert.equal(single.length, 6);
});

test("compares numbers, lists of one and broken percent signs", () => {
  assert.deepEqual(
    marked({
      number: 4321,
      text: "4321",
      list: ["4321"],
      odd: "100%",
      url: "redis://:100%@cache.example.com",
    }).groups,
    [
      [
        "whole example.x list",
        "whole example.x number",
        "whole example.x text",
      ],
      ["whole example.x odd", "whole example.x url"],
    ],
  );
});

test("two maps that share one value stay separate items", () => {
  assert.deepEqual(
    marked({
      a: { x: "FAKE-1", y: "FAKE-2" },
      b: { x: "FAKE-1", z: "FAKE-3" },
    }),
    { groups: [], single: ["example.x a", "example.x b"] },
  );
});

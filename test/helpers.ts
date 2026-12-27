import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import type { JsonObject } from "../src/state.ts";

export const repo = (path: string) =>
  fileURLToPath(new URL(`../${path}`, import.meta.url));

export interface Result {
  code: number | null;
  stdout: string;
  stderr: string;
}

export function runCli(
  args: string[],
  options: {
    input?: string | Buffer;
    env?: Record<string, string>;
    cwd?: string;
  } = {},
): Promise<Result> {
  const { NO_COLOR: _, FORCE_COLOR: __, ...inherited } = process.env;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [repo("src/cli.ts"), ...args], {
      cwd: options.cwd ?? repo("."),
      env: { ...inherited, ...options.env },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
    child.stdin.on("error", () => {}); // the process may exit before reading
    child.stdin.end(options.input ?? "");
  });
}

export async function tempDir(t: TestContext): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "staterotate-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

/** A version 4 state with one resource instance. */
export function oneResource(
  type: string,
  attributes: JsonObject,
  sensitive: string[] = [],
): string {
  return JSON.stringify({
    version: 4,
    terraform_version: "1.13.5",
    serial: 1,
    lineage: "",
    outputs: {},
    resources: [
      {
        mode: "managed",
        type,
        name: "x",
        provider: 'provider["registry.terraform.io/example/example"]',
        instances: [
          {
            schema_version: 0,
            attributes,
            sensitive_attributes: sensitive.map((value) => [
              { type: "get_attr", value },
            ]),
          },
        ],
      },
    ],
  });
}

#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { detectSecrets } from "./detect.ts";
import { groupCopies } from "./groups.ts";
import { compareHashes, createHashes, parseHashes } from "./hashes.ts";
import { type Report, renderJson, renderMarkdown } from "./report.ts";
import { decode, InputError, parseState } from "./state.ts";

const DEFAULT_STATE = "terraform.tfstate";

const HELP = `Usage: staterekey [state] [flags]

Lists every secret in a Terraform or OpenTofu state as a rotation checklist.
Values are never printed. There is no network access.

  state                  State file, or - for stdin (default: ${DEFAULT_STATE})

Flags:
  --json                 Print a JSON report
  --no-guess             Leave out guesses from names and content
  --check                Exit 1 if any secret is listed
  --save-hashes <file>   Write salted hashes for a later --compare
  --compare <file>       Show which values changed since --save-hashes
  --no-color             Disable colour (also: NO_COLOR)
  -h, --help             Show this help
  -v, --version          Show the version

Examples:
  terraform state pull | staterekey -
  staterekey terraform.tfstate > rotate.md

Exit codes: 0 report printed, 1 secrets found with --check (with --compare:
secrets that have not changed), 2 usage or input error
`;

function parseArguments(args: string[]) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      json: { type: "boolean", default: false },
      "no-guess": { type: "boolean", default: false },
      check: { type: "boolean", default: false },
      "save-hashes": { type: "string" },
      compare: { type: "string" },
      "no-color": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
      version: { type: "boolean", short: "v", default: false },
    },
  });
  if (positionals.length > 1) {
    throw new InputError(`Expected one state, got ${positionals.length}.`);
  }
  return { ...values, state: positionals[0] ?? DEFAULT_STATE };
}

async function readVersion(): Promise<string> {
  const text = await readFile(
    new URL("../package.json", import.meta.url),
    "utf8",
  );
  return (JSON.parse(text) as { version: string }).version;
}

async function readInput(path: string): Promise<string> {
  if (path !== "-") return decode(await readNamedFile(path, "state"));
  if (process.stdin.isTTY) {
    throw new InputError(
      "Nothing is piped to stdin. Try `terraform state pull | staterekey -`.",
    );
  }
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return decode(Buffer.concat(chunks));
}

/** The path is left out of the message: someone may have pasted a value in its place. */
async function readNamedFile(path: string, what: string): Promise<Buffer> {
  try {
    return await readFile(path);
  } catch (error) {
    const code = errorCode(error);
    const hint =
      what === "state" && code === "ENOENT"
        ? ` Pass a path, or pipe \`terraform state pull\` into \`staterekey -\`.`
        : "";
    throw new InputError(`Cannot read the ${what} file (${code}).${hint}`);
  }
}

/** Refuses to overwrite, so a mistyped name cannot destroy a state file. */
async function saveHashes(path: string, text: string): Promise<void> {
  try {
    await writeFile(path, text, { flag: "wx", mode: 0o600 });
  } catch (error) {
    const code = errorCode(error);
    throw new InputError(
      code === "EEXIST"
        ? "The --save-hashes file already exists. It is never overwritten; choose another name."
        : `Cannot write the --save-hashes file (${code}).`,
    );
  }
}

function errorCode(error: unknown): string {
  return error instanceof Error && "code" in error
    ? String(error.code)
    : "error";
}

function useColor(disabled: boolean): boolean {
  const { NO_COLOR, FORCE_COLOR } = process.env;
  if (disabled || NO_COLOR) return false;
  return FORCE_COLOR ? FORCE_COLOR !== "0" : process.stdout.isTTY === true;
}

async function run(args: string[]): Promise<number> {
  const options = parseArguments(args);
  if (options.help) {
    process.stdout.write(HELP);
    return 0;
  }
  if (options.version) {
    process.stdout.write(`${await readVersion()}\n`);
    return 0;
  }

  const state = parseState(await readInput(options.state));
  const secrets = detectSecrets(state, !options["no-guess"]);
  const comparison =
    options.compare === undefined
      ? null
      : await compareHashes(
          secrets,
          parseHashes(
            decode(await readNamedFile(options.compare, "--compare")),
          ),
        );
  if (options["save-hashes"] !== undefined) {
    await saveHashes(options["save-hashes"], await createHashes(secrets));
    process.stderr.write(
      `Saved ${secrets.length} salted hashes. Weak values can be guessed from them, so keep the file private.\n`,
    );
  }

  const report: Report = {
    source: options.state === "-" ? "stdin" : options.state,
    state,
    secrets,
    grouping: groupCopies(secrets),
    comparison,
  };
  process.stdout.write(
    options.json
      ? renderJson(report)
      : renderMarkdown(report, useColor(options["no-color"])),
  );
  const open = comparison
    ? secrets.filter((secret) => comparison.changes.get(secret) !== "changed")
    : secrets;
  return options.check && open.length > 0 ? 1 : 0;
}

/** Only messages written for this tool are shown. Others could quote the input. */
function describe(error: unknown): string {
  if (error instanceof InputError) return error.message;
  const code = errorCode(error);
  if (code.startsWith("ERR_PARSE_ARGS"))
    return "Unknown flag or missing flag value.";
  return `Unexpected failure (${error instanceof Error ? error.name : "unknown"}). Please report it without attaching your state.`;
}

process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  // `staterekey | head` closes the pipe early.
  if (error.code !== "EPIPE") throw error;
});

// Setting exitCode instead of calling process.exit lets piped output finish.
try {
  process.exitCode = await run(process.argv.slice(2));
} catch (error) {
  process.stderr.write(
    `staterekey: ${describe(error)}\nRun "staterekey --help" for usage.\n`,
  );
  process.exitCode = 2;
}

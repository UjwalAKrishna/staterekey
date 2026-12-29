# staterekey: product specification

## 1. Problem and scope
Terraform and OpenTofu keep the attribute values of everything they manage in state, in plain text by default. When
a state file or its backend may have been read by someone else, the question is "which credentials do I now have to
rotate, and how". `staterekey` reads one state and answers that with a checklist: every sensitive value by resource
and attribute, always masked, with copies of one value as one item and a rotation note per resource type.

In scope: read one state (file or stdin), Markdown checklist, `--json`, rotation notes from official documentation,
optional salted hashes to see later which values have changed.

Left out: rotating anything, talking to a cloud or a backend, reading plan files, scanning `.tf` code or git history,
historical state versions, decrypting OpenTofu encrypted state, config files, plugins.

## 2. Safety rules (binding)
1. No mode prints, logs or writes a secret value or any part of one: not its length, prefix, suffix or a bare hash.
   The mask is the fixed text `********`.
2. Error messages never quote state content. JSON parse errors are replaced, because the runtime's own messages
   contain a snippet of the input.
3. A `for_each` key or map key that contains a detected secret is replaced by `(redacted key N)`.
4. Hashes are written only with `--save-hashes`. Each entry has its own random salt and uses scrypt, so a leaked
   hash file is slow to guess from. It still has to be treated as sensitive, and the docs say so.
5. No network access. No telemetry. No debug mode.
   Copies are found by comparing values in memory. The report says which entries are equal and nothing else: a group
   has no identifier, hash or length, its order comes from the addresses, and values of every length are grouped, so
   that a missing group does not hint at a short value.
6. A test runs every mode and every failure path over the fixtures and asserts that no fixture secret appears in
   stdout, stderr or any file written. Another asserts that grouped output is byte for byte the same whatever the value
   and its length.

## 3. Stack
TypeScript compiled with `tsc` to ESM. Node `>=22`. No runtime dependencies. Dev dependencies: `typescript`,
`@types/node`, `@biomejs/biome`. Tests use `node:test` on the TypeScript sources.

## 4. CLI contract
`staterekey [state] [flags]`. `state` is a file, or `-` for stdin. Default: `terraform.tfstate` in the current directory.

| Flag | Meaning |
| :-- | :-- |
| `--json` | Print the JSON report and nothing else |
| `--no-guess` | Only values the state marks as sensitive or that are in the built-in attribute list |
| `--check` | Exit 1 if any secret is listed |
| `--save-hashes <file>` | Write salted hashes for a later `--compare`. Refuses to overwrite an existing file. |
| `--compare <file>` | Mark each entry `unchanged`, `changed` or `new`, and list the ones that are gone |
| `--no-color` | Disable colour. `NO_COLOR` does the same. Colour is only used on a terminal or with `FORCE_COLOR=1`. |
| `-h, --help`, `-v, --version` | Usual meaning |

Exit codes: `0` report printed, `1` secrets found with `--check` (with `--compare`: secrets that are not `changed`),
`2` usage or input error with a message on stderr.

### Input
- Raw state, format version 4 (`terraform.tfstate`, `terraform state pull`, `tofu state pull`).
- `terraform show -json` / `tofu show -json` output of a state.
- UTF-8 with or without a byte order mark, and UTF-16 with one (Windows PowerShell redirection).
- Rejected with a specific message: older state versions, plan JSON, OpenTofu encrypted state, anything else.

### What counts as sensitive (`detectedBy`)
| value | Meaning |
| :-- | :-- |
| `marked` | The state itself says so: `sensitive_attributes`, `sensitive_values` or an output with `sensitive: true` |
| `known` | The resource type and attribute are in the built-in list, taken from the provider documentation |
| `name` | Guess: the attribute, map key, output or environment variable name ends like a credential |
| `content` | Guess: the value contains a PEM private key or a URL with a password in it |

The first match in that order wins. A marked or known attribute that is an object or list is one entry with a count,
because its keys are marked too. Null and empty values are skipped, and so are booleans and ARNs for guesses.
JSON documents inside strings are searched (ECS container definitions, policies, user data in JSON).

### Copies of a value
Entries are copies when they hold the same text, ignoring white space at the ends. A value that is one URL with a
password counts as that password, percent-decoded. A list or map with one value counts as that value, and larger ones
are copies when all of their content is equal. Values that are only booleans are never grouped.

An entry that holds several things (a map, a JSON document, a script) is also shown as a `part` place of a group when
it contains the value, and keeps an item of its own for the rest. Two such entries that share a value which is nowhere
an entry by itself are not linked.

### Markdown report
Summary line, then a section with one `- [ ]` line per value found in several places, its places nested below and the
notes for their types after it. Then one section per resource type and one for outputs, for the remaining entries: the rotation note with its documentation link
or `No rotation note`, then a `- [ ]` line per value. With `--compare`, changed entries are ticked, and a
group is ticked when every place in it has changed.

### JSON report
```json
{
  "version": 1,
  "source": "terraform.tfstate",
  "state": { "format": "state", "serial": 12, "tool": "1.13.5" },
  "summary": { "secrets": 1, "items": 1, "resources": 1, "outputs": 0, "guesses": 0 },
  "secrets": [
    { "address": "random_password.db", "kind": "resource", "type": "random_password", "provider": "hashicorp/random",
      "attribute": "result", "detectedBy": "marked", "values": 1, "value": "********" }
  ],
  "shared": [],
  "notes": [
    { "type": "random_password", "text": "...", "url": "https://..." }
  ]
}
```
`secrets` lists every entry, copies included. `items` is the number of checklist items. Each element of `shared` is one
value: `{ "places": [{ "address", "attribute", "match" }] }`, where `match` is `whole` or `part`.
`notes` covers the 75 types in `src/catalog.ts`. Types without documentation we opened are absent from `notes`. With `--compare`, each secret has `change` and
the report has `gone`.

## 5. Layout
`src/cli.ts` arguments and wiring, `src/state.ts` parsing of both input formats, `src/detect.ts` detection,
`src/catalog.ts` known attributes and rotation notes, `src/groups.ts` copies of a value, `src/hashes.ts` save
and compare, `src/report.ts` rendering.
`examples/` has a sample state with fake values, used by the tests, the demo and the docs.

## 6. Test plan
Unit tests per module, CLI tests as a child process, the leak test in section 2, failure paths for every rejected
input. Fixtures are written by hand from the version 4 format as read in the Terraform and OpenTofu sources. A CI job
applies a small configuration (random, tls, null, local providers) with OpenTofu and Terraform and checks the result.

## 7. Release channel
npm (`npx staterekey`) through `release.yml` on a `v*` tag, plus a GitHub Release. Website: Cloudflare Pages project
`staterekey`, static, no build step.

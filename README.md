<img src="assets/logo.svg" alt="" width="260">

# staterekey

Lists every secret stored in a Terraform or OpenTofu state file, always masked, as a rotation checklist.

```sh
terraform state pull | npx staterekey -
```

[![staterekey listing masked secrets from a sample state](assets/demo.gif)](assets/demo.mp4)

Social preview image: [assets/og-preview.png](assets/og-preview.png)

Terraform and OpenTofu keep the attributes of everything they manage in state, in plain text by default. If a state file, a backend or a CI log may have been read by someone else, you need to know which credentials were in it. staterekey reads the state and gives you that list by resource and attribute, with a note on how to rotate each kind.

It has no dependencies, makes no network connection and never prints a value.

> **Authorised use.** Run it on state files you own or are allowed to handle. It is a tool for the people who have to rotate the credentials.

## Quick start

Needs Node.js 22 or later.

```sh
npx staterekey terraform.tfstate          # a local file
terraform state pull | npx staterekey -   # a remote backend
tofu state pull | npx staterekey -        # OpenTofu
npx staterekey terraform.tfstate > rotate.md
```

To try it on the sample state in this repository, which has made-up values:

```sh
git clone https://github.com/UjwalAKrishna/staterekey.git
cd staterekey
npm ci
npm run build
node dist/cli.js examples/terraform.tfstate
```

```markdown
# Secret rotation checklist

State: `examples/terraform.tfstate` (serial 41, written by 1.13.5)

10 secrets in 6 resources and 1 output. Values are masked. 3 entries are guesses. Copies of a value are one item, which leaves 7 items.

## Same value in several places

Each item is one value. Rotate it where it is issued, then update every place below it.

- [ ] One value in 4 places `********`
  - `aws_db_instance.orders` `password` (marked sensitive in state)
  - `aws_ecs_task_definition.api` `container_definitions[0].environment[2].value` (guess from the content)
  - `random_password.orders` `result` (marked sensitive in state)
  - `output.orders_password` (marked sensitive in state)

## `aws_iam_access_key`

Create a second access key while the first is active, move every client to it, deactivate the first key, then delete it. An SES SMTP password derived from the key changes with it. [Docs](https://docs.aws.amazon.com/IAM/latest/UserGuide/id-credentials-access-keys-update.html)

- [ ] `aws_iam_access_key.ci` `secret` `********` (marked sensitive in state)
- [ ] `aws_iam_access_key.ci` `ses_smtp_password_v4` `********` (marked sensitive in state)

## `sentry_key`

No rotation note.

- [ ] `sentry_key.web` `secret` `********` (guess from the name)
```

(Excerpt: three of the seven sections, without the notes of the first one.)

## Usage

```text
staterekey [state] [flags]
```

`state` is a file, or `-` for stdin. Without it, `terraform.tfstate` in the current directory is read.

| Flag | Meaning |
| :-- | :-- |
| `--json` | Print the JSON report and nothing else |
| `--no-guess` | Leave out guesses from names and content |
| `--check` | Exit 1 if any secret is listed |
| `--save-hashes <file>` | Write salted hashes for a later `--compare`. An existing file is never overwritten. |
| `--compare <file>` | Show which values changed since `--save-hashes` |
| `--no-color` | Disable colour. `NO_COLOR` does the same. |
| `-h`, `--help` | Show help |
| `-v`, `--version` | Show the version |

| Exit code | Meaning |
| :-- | :-- |
| `0` | Report printed |
| `1` | Secrets found with `--check`. With `--compare` as well: secrets that have not changed. |
| `2` | Usage or input error, with a message on stderr |

### Accepted input

- State format version 4: `terraform.tfstate`, `terraform state pull`, `tofu state pull`
- `terraform show -json` and `tofu show -json` of a state
- UTF-8, and the UTF-16 that Windows PowerShell writes with `>`

Plans, older state versions and states encrypted by OpenTofu are rejected with a message that says what to do. For an encrypted state, run `tofu state pull` where the key is configured.

### What is listed

| `detectedBy` | Meaning |
| :-- | :-- |
| `marked` | The state marks the value as sensitive, or it is an output with `sensitive = true` |
| `known` | The attribute is in the built-in list for its resource type |
| `name` | Guess: the attribute, map key, output or variable name ends like a credential, such as `db_password` or `PAYMENTS_API_KEY` |
| `content` | Guess: the value contains a PEM private key or a URL with a password in it |

Guesses also look inside JSON text, for example ECS `container_definitions`. Empty values, booleans and ARNs are not guessed. When a whole map is sensitive, it is one entry with the number of values, because its keys are sensitive too.

### Copies of one value

A password usually sits in more than one place: the generated value, the database, a connection string, an output. Those entries are one checklist item with every place below it, so you rotate once and see what else needs the new value. A connection URL counts as a copy of the password in it, also when the password is percent-encoded.

A map, a JSON document or a script that contains the value is listed as `inside ...`. It keeps an item of its own as well, because it can hold other secrets.

Equal does not always mean copied. Two databases that were both given the same password are one item too, and each has to be changed.

## Check that a rotation is complete

```sh
terraform state pull | npx staterekey - --save-hashes before.json
# rotate, apply
terraform state pull | npx staterekey - --compare before.json --check
```

The second report ticks every value that changed. A value in several places is ticked when all of them changed. Exit code 0 means that none stayed the same and none is new. Entries that left the state are listed at the end, because removing a resource from state does not revoke its credential. Use the same `--no-guess` setting both times.

The hash file holds one scrypt hash with its own random salt per value. A strong value cannot be recovered from it, but a short or common password can be guessed, so keep the file private and delete it afterwards.

## JSON output

```json
{
  "version": 1,
  "source": "examples/terraform.tfstate",
  "state": { "format": "state", "serial": 41, "tool": "1.13.5" },
  "summary": { "secrets": 10, "items": 7, "resources": 6, "outputs": 1, "guesses": 3 },
  "secrets": [
    {
      "address": "aws_db_instance.orders",
      "kind": "resource",
      "type": "aws_db_instance",
      "provider": "hashicorp/aws",
      "attribute": "password",
      "detectedBy": "marked",
      "values": 1,
      "value": "********"
    }
  ],
  "shared": [
    {
      "places": [
        { "address": "aws_db_instance.orders", "attribute": "password", "match": "whole" },
        { "address": "random_password.orders", "attribute": "result", "match": "whole" }
      ]
    }
  ],
  "notes": [
    {
      "type": "aws_db_instance",
      "text": "Set a new master password by modifying the DB instance. ...",
      "url": "https://docs.aws.amazon.com/AmazonRDS/latest/APIReference/API_ModifyDBInstance.html"
    }
  ]
}
```

(Excerpt: one of ten secrets, two of the four places, and one note, shortened.) `secrets` lists every entry, copies included. Each element of `shared` is one value and the places it is in. `match` is `whole`, or `part` for a map, document or script that contains it. With `--compare`, each secret has `change` (`unchanged`, `changed` or `new`) and the report has `gone`.

```sh
# Addresses only
npx staterekey terraform.tfstate --json | jq -r '.secrets[] | "\(.address) \(.attribute)"'
```

## Rotation notes

There are notes for 75 resource types from AWS, Azure, Google Cloud, Kubernetes, GitHub, GitLab, Cloudflare, Datadog, DigitalOcean, Linode, HCP Terraform, Vault, Grafana, Okta, PostgreSQL, and the `random` and `tls` providers. Each one was written from the official page it links to. Every other type says "No rotation note". The list is in [src/catalog.ts](src/catalog.ts).

## Safety

- The mask is always `********`. Length, first characters and hashes are not shown.
- Error messages never quote the input. That includes JSON syntax errors, where Node.js would normally print a piece of it.
- A `for_each` key or map key that contains a detected secret is printed as `(redacted key 1)`.
- Copies are found by comparing values in memory. The report shows which entries are equal, without an identifier or hash. Someone who already knows one value learns where else it is used.
- A test runs every mode and the failure paths on the sample states and checks that no secret appears in any output, in plain text, encoded, reversed or hashed.

The report still shows where your secrets are. Treat it as internal. See [SECURITY.md](SECURITY.md).

## Limitations

- It is an inventory of one state. It does not know about older versions of the state in your backend, workspace variables, or credentials your CI used. Check those too.
- An unmarked secret with an unusual name and no recognisable content is not found. Base64 text is not decoded, and the provider's `private` data is not read.
- Guesses can be wrong. `--no-guess` leaves them out.
- Copies are linked when the value is an entry by itself somewhere. If it is only inside two maps or documents, both are listed but not linked. Base64 or otherwise transformed copies are not recognised.
- It does not rotate anything. After a rotation the new value is in state again, unless you use ephemeral values or write-only arguments, which [Terraform does not store](https://developer.hashicorp.com/terraform/language/manage-sensitive-data).

### What has been tested

The tests use states written by hand from the version 4 format in the Terraform and OpenTofu sources. A CI job creates real states with OpenTofu 1.13.13 and Terraform 1.13.5 and compares the report, but it has not run yet.

## Website

The page in `website/` is static and has no build step. `wrangler.toml` configures the Cloudflare Pages project `staterekey`.

```sh
npx wrangler pages deploy website --project-name staterekey
```

Static files are cached for 30 days. When you change one, raise its `?v=` number.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and the [code of conduct](CODE_OF_CONDUCT.md). Never attach a real state file to an issue.

## Licence

[MIT](LICENSE)

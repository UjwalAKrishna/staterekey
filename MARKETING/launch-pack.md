# Launch pack

Post only after the package is on npm and the site is deployed. Fill in every bracketed placeholder, or delete the sentence.

## A note on the HCP Terraform incident

HashiCorp reported unauthorised access to HCP Terraform in December 2026 (bulletin HCSEC-2026-64). When the bulletin was read on 2026-12-28 (last updated December 17), it said that no evidence was found that customer data in the platform was accessed through a platform or cryptographic compromise, that some customer API tokens may have been misused, and that affected customers were told directly. It did not tell customers to rotate secrets held in state. Do not write that state files were stolen, and do not use the incident to frighten people. Read the current bulletin before you mention it.

## Hacker News

Title:

> Show HN: Staterekey – list the secrets in a Terraform state without printing them

First comment:

> Terraform and OpenTofu keep attribute values in state in plain text by default. When a state may have been read by someone else, the first job is a list of what was in it.
>
> staterekey reads a version 4 state or `show -json` output and prints a Markdown checklist: address, attribute, why it is listed, and a rotation note with a link to the official page for 75 resource types. Everything else says "No rotation note". A value found in several places is one item with every place below it.
>
> It uses what the state marks as sensitive, then a list of known attributes, then guesses from names and content, including JSON text such as ECS container definitions. Values are never printed, and neither are lengths. JSON parse errors are replaced too, because the runtime quotes the input in them.
>
> If you ask for it, it saves one scrypt hash per value, each with its own salt. A second run shows which values have not changed. Weak passwords can be guessed from that file, and the docs say so.
>
> It is an inventory of one state. It does not see old versions or workspace variables. [Your own reason for building it.] Missed attributes are the most useful bug reports.

## Reddit

Read each subreddit's rules on self-promotion first.

### r/Terraform

Title: Which credentials are in your state file? A masked checklist

> I wrote a small CLI for the question "this state may have been read, what do I rotate?" It prints resource, attribute and a rotation note, never the value. `terraform state pull | npx staterekey -`. No dependencies and no network access.
>
> It knows 75 resource types and guesses the rest by name and content, so it will miss things. Which attributes should be in the list?
>
> [repository link]

### r/devops

Title: Checking that a credential rotation is complete

> After an incident it is easy to rotate most of the list and forget one. `staterekey --save-hashes` stores a salted scrypt hash per secret in a Terraform state, and `--compare` later shows which ones are still the same. `--check` makes it an exit code.
>
> [repository link]

## X

1. Your Terraform state has passwords in it, in plain text by default. Which ones? `terraform state pull | npx staterekey -` prints the list. Never the values. #terraform #opentofu
2. Each entry says where the secret is and why it is listed. 75 resource types have a rotation note with a link to the official page.
3. Rotated everything? `--compare` shows what has not changed since `--save-hashes`. [repository link]

## LinkedIn

> If a Terraform state file has been read by someone else, you need to know which credentials were in it.
>
> staterekey is an open source command line tool that answers that with a masked checklist, by resource and attribute, with a rotation note from the official documentation where there is one. It has no dependencies and makes no network connection.
>
> It covers one state at a time and does not rotate anything for you.
>
> [repository link]

## Directories and lists

Verify the submission rules of each before posting.

| Where | Note |
| :-- | :-- |
| `shuaibiyy/awesome-tf` | Terraform tools (verify that it is active and accepts new tools) |
| `virtualroot/awesome-opentofu` | OpenTofu tools (verify) |
| Terminal Trove | Terminal tools (verify) |
| Console.dev | Developer tools; suggest it to the editors (verify) |

Suggested entry:

> [staterekey](https://github.com/UjwalAKrishna/staterekey) - Lists every secret in a Terraform or OpenTofu state, masked, as a rotation checklist.

## Alternatives, for answering questions

- `staterotate.pages.dev` does the same job in the browser and covers more resource types.
- Secret scanners such as gitleaks and trufflehog look for secrets in code and history.
- Ephemeral values, write-only arguments and OpenTofu state encryption keep secrets out of readable state in the first place. Recommend them after a rotation.

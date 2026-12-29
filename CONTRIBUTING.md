# Contributing to staterekey

Thanks for considering a contribution. This document covers local setup, the branch and commit conventions, and how to open a pull request.

## Setup

Requirements: Node.js 22 or newer and npm.

```sh
git clone https://github.com/UjwalAKrishna/staterekey.git
cd staterekey
npm ci
```

Before opening a pull request, run the same checks CI runs:

```sh
npm run lint
npm run typecheck
npm run build
npm test
```

All four must pass.

## Branches

Branch from `develop` and use one of these prefixes, followed by a short kebab-case description:

- `feat/` for new behaviour
- `fix/` for bug fixes
- `core/` for foundational repository and tooling work
- `docs/` for documentation changes
- `chore/` for maintenance that does not change behaviour
- `refactor/` for internal restructuring without behaviour changes

Example: `fix/read-deposed-instances`.

## Commits

Commits follow [Conventional Commits](https://www.conventionalcommits.org/):

```
<type>(<scope>): <short imperative summary>
```

- Keep each commit to one logical change.
- Use a lower-case subject with no trailing full stop.
- Add a body only when the reason for the change is not obvious from the subject.

Examples:

```
feat(catalog): add gitlab project tokens
fix(state): read deposed instances
docs(readme): document the --json flag
```

## Pull requests

- Open pull requests against `develop`, not `main`.
- Keep pull requests focused. Split unrelated changes into separate pull requests.
- Describe what changed and how you tested it. The pull request template lists the expected sections.
- Make sure CI passes before requesting review.

## Rules for this tool

- Never use a real state file, not even a small one. Fixtures are written by hand and every secret in them contains the text `FAKE`, which is what `test/leak.test.ts` looks for.
- No code path may print, log or store a value or a part of one. Only `src/hashes.ts` reads `Secret.raw` for output, and only through scrypt with a salt. `src/groups.ts` compares values in memory and returns nothing but entries.
- A new entry in `src/catalog.ts` needs the provider's documentation for the attribute and an official page for the rotation note. Open both pages when you write the entry and put the date in a comment, as the existing ones do. Without such a page, leave the type out of the notes.

## Scope

staterekey is intentionally small. Features outside [SPEC.md](SPEC.md) are unlikely to be accepted. Open an issue to discuss a proposal before writing code.

## Conduct

Participation in this project is governed by the [Code of Conduct](CODE_OF_CONDUCT.md).

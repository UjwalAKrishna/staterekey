# Distribution plan

Work through the steps in order. Items marked "verify" depend on a third party and were not tested.

## Before anything else: the name and the competitor

- The working name was `staterotate`. On 2026-12-28 `staterotate.pages.dev` was a live, unrelated tool with the same purpose. It runs in the browser and tells its visitors to run `npx staterotate`. The npm name was still unclaimed, and this project does not use it.
- That tool states that it knows 150 resource types and groups copies of the same value. staterekey knows 75 types and groups copies too. What staterekey adds is a command line first, a source link on every rotation note, and `--save-hashes` with `--compare` to see what is still open. Do not claim to be the only or the most complete tool.
- `staterekey` was free on npm, PyPI, GitHub search and `pages.dev` on 2026-12-28. Check again before publishing.

## Repository metadata

Description:

> List every secret in a Terraform or OpenTofu state, always masked, as a rotation checklist. No dependencies, no network.

Topics: `terraform`, `opentofu`, `tfstate`, `terraform-state`, `secrets`, `secret-rotation`, `credentials`, `incident-response`, `security-tools`, `devsecops`, `infrastructure-as-code`, `cli`, `nodejs`, `typescript`

## 1. Run CI

CI had not run when the first version was finished, because of the account's GitHub Actions spending limit.

- [ ] Start the `CI` workflow with a pull request and read the result of both `real state` jobs. They are the only check against states written by OpenTofu and Terraform
- [ ] When they pass, update "What has been tested" in the README

## 2. Make the repository public

npm provenance needs a public repository.

- [ ] Settings > General > Change visibility
- [ ] Enable private vulnerability reporting (SECURITY.md points to it)

## 3. npm

- [ ] `npm view staterekey` still returns "not found"
- [ ] GitHub: Settings > Environments, create `npm`; add a short-lived npm token as the secret `NPM_TOKEN` for the first release
- [ ] After the first release, configure the trusted publisher on npmjs.com (owner `UjwalAKrishna`, repository `staterekey`, workflow `release.yml`, environment `npm`), then delete the secret and revoke the token

## 4. Release v1.0.0

- [ ] Set the date in CHANGELOG.md
- [ ] Merge `develop` into `main` through a release pull request
- [ ] Tag `main`:

```sh
git checkout main && git pull
git tag v1.0.0
git push origin v1.0.0
```

- [ ] In an empty directory, run `npx staterekey --version`

## 5. Website

- [ ] Deploy from `main`:

```sh
npx wrangler login
npx wrangler pages project create staterekey --production-branch main
npx wrangler pages deploy website --project-name staterekey
```

- [ ] Check that the address is `https://staterekey.pages.dev`. If Cloudflare adds a suffix, replace the URL in `website/`, `package.json` and `scripts/demo/capture.mjs`
- [ ] Settings > General > Social preview, upload `assets/og-preview.png`

## 6. Announce

Use `launch-pack.md` only after steps 1 to 5. Post in one place at a time and stay to answer.

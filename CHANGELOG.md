# Changelog

All notable changes to this project are documented here. The format follows Keep a Changelog and the project uses Semantic Versioning.

## [1.0.0] - 2026-12-29

Initial release.

### Added

- List every secret in a Terraform or OpenTofu state, masked, as a Markdown checklist or JSON
- Read raw version 4 state and `show -json` output, from a file or stdin
- Find values marked in state, known provider attributes, and guesses from names and content
- One checklist item per value, with every place it appears in, and `shared` in the JSON report
- Rotation notes for 75 resource types, each linking to official documentation
- Salted hashes on request, to see which values changed after a rotation

# Security policy

## Supported versions

Only the latest release of staterekey receives security fixes.

## Reporting a vulnerability

Please do not open a public issue for security problems. Go to the **Security** tab of this repository and choose **Report a vulnerability**. Include the version (`staterekey --version`), the Node.js version and a small state file with made-up values that shows the problem. Never send a real state file.

Any output that contains a secret value, or something a value can be rebuilt from, is a vulnerability. That includes error messages.

## What the tool does with your state

- It reads one file or stdin, in memory, and makes no network connection.
- It prints names, addresses and the fixed text `********`. It never prints a value, a part of one, its length or a bare hash.
- It writes a file only with `--save-hashes`. Each hash uses scrypt (N=32768, r=8, p=1) with its own random salt. Someone who has that file can still try guesses against it, so a short or common password can be found. Keep the file private and delete it after the rotation.

## Known limits

- The report shows which entries hold the same value. It says nothing about the value, but someone who knows it from one place learns the others. Treat the report as internal.
- A resource address can contain a `for_each` key. If the key contains a secret that staterekey detected, it is replaced. If the secret was not detected, the key is printed.
- Resource names, output names and top-level attribute names come from code and provider schemas and are always printed.

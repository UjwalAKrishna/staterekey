// Runs the built CLI on examples/ and writes website/demo-data.json.
// All terminal output in the demo comes from these runs. The states hold made-up values.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCommand, writeDemoData } from './capture-helpers.mjs';

const fromRepo = (path) => fileURLToPath(new URL(`../../${path}`, import.meta.url));

async function staterekey(args, expectedCode) {
  const result = await runCommand(process.execPath, [fromRepo('dist/cli.js'), ...args], {
    cwd: fromRepo('examples'),
  });
  if (result.code !== expectedCode) {
    throw new Error(`Expected exit code ${expectedCode}, got ${result.code}\n${result.output}`);
  }
  return result;
}

const BEFORE = 'terraform.tfstate';
const AFTER = 'after-rotation.tfstate';
const dir = await mkdtemp(join(tmpdir(), 'staterekey-demo-'));
const hashes = join(dir, 'before.json');
const report = await staterekey([BEFORE], 0);
const json = await staterekey([BEFORE, '--json'], 0);
const saved = await staterekey([BEFORE, '--save-hashes', hashes], 0);
const compared = await staterekey([AFTER, '--compare', hashes, '--check'], 1);
await rm(dir, { recursive: true });

const command = (text) => ({ type: 'command', text });
const output = (text) => ({ type: 'output', text });
const pause = (ms) => ({ type: 'pause', ms });

// The same lines that `grep "^- .*[*]" | grep -v guess` prints: the checklist items that are not guesses.
const items = (text) =>
  `${text.split('\n').filter((line) => /^- .*[*]/.test(line) && !line.includes('guess')).join('\n')}\n`;
// The same lines that `grep -A 8 "## Same"` prints.
const shared = (text) => {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line.includes('## Same'));
  return `${lines.slice(start, start + 9).join('\n')}\n`;
};

// The same lines that `fold -s -w 92` prints. Coloured lines are shorter than that without their codes.
function fold(text, width = 92) {
  const long = new RegExp(`(?=.{${width + 1}}).{1,${width - 1}} `, 'g');
  return text.replace(/^[^\u001b\n]+$/gm, (line) => line.replace(long, '$&\n'));
}

// The same text that jq prints when its output is not coloured.
const parsed = JSON.parse(json.stdout);
const summary = `${JSON.stringify(parsed.summary, null, 2)}\n`;
const guesses = parsed.secrets.filter((secret) => secret.detectedBy !== 'marked');
const guessed = `${guesses.map((secret) => secret.attribute).join('\n')}\n`;
const iam = report.output.slice(report.output.indexOf('## `aws_iam_access_key`') - 4);
const section = iam.slice(0, iam.indexOf('## `kubernetes') - 6);

await writeDemoData(fromRepo('website/demo-data.json'), {
  product: 'staterekey',
  tagline: 'Every secret in your Terraform state, masked, as a rotation checklist.',
  install: 'npx staterekey terraform.tfstate',
  url: 'https://staterekey.pages.dev',
  accent: '#ff8078',
  og: { command: 'staterekey terraform.tfstate | grep -A 8 "## Same"', text: shared(report.output) },
  scenes: [
    {
      title: 'One value, every place',
      caption: 'The same password sits in four entries. It is one task, with every place that needs the new value.',
      hold: 6000,
      steps: [command(`staterekey ${BEFORE} | grep -A 8 "## Same"`), output(shared(report.output))],
    },
    {
      title: 'Read how to rotate them',
      caption: '75 resource types have a note taken from the official documentation it links to.',
      hold: 6000,
      steps: [command(`staterekey ${BEFORE} | grep -A 5 "## .aws_iam" | fold -s -w 92`), output(fold(`${section.trimEnd()}\n`))],
    },
    {
      title: 'Save hashes before you rotate',
      caption: 'On request, a file with salted scrypt hashes. No values.',
      hold: 3000,
      steps: [
        command(`staterekey ${BEFORE} --save-hashes before.json > rotate.md`),
        output(saved.stderr),
      ],
    },
    {
      title: 'Check the rotation',
      caption: 'A value is ticked when every place changed. The Kubernetes secret is unchanged, so --check exits 1.',
      hold: 6500,
      steps: [
        command(`staterekey ${AFTER} --compare before.json --check | grep "^- .*[*]" | grep -v guess`),
        output(items(compared.output)),
      ],
    },
    {
      title: 'Find unmarked secrets too',
      caption: 'The JSON report is masked too. Here it lists the guesses, such as a key inside container JSON.',
      hold: 5000,
      steps: [
        command(`staterekey ${BEFORE} --json | jq .summary`),
        output(summary),
        pause(700),
        command(`staterekey ${BEFORE} --json | jq -r '.secrets[] | select(.detectedBy != "marked").attribute'`),
        output(guessed),
      ],
    },
  ],
});

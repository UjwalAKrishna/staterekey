/** Renders the report. Nothing here reads `Secret.raw`; every value is printed as MASK. */
import { rotationNote } from "./catalog.ts";
import type { DetectedBy, Secret } from "./detect.ts";
import type { Comparison } from "./hashes.ts";
import type { State } from "./state.ts";

export const MASK = "********";

const REASONS: Record<DetectedBy, string> = {
  marked: "marked sensitive in state",
  known: "known secret attribute",
  name: "guess from the name",
  content: "guess from the content",
};

export interface Report {
  source: string;
  state: State;
  secrets: readonly Secret[];
  comparison: Comparison | null;
}

function summarise(secrets: readonly Secret[]) {
  const count = (output: boolean) =>
    new Set(
      secrets
        .filter((s) => (s.kind === "output") === output)
        .map((s) => s.address),
    ).size;
  return {
    secrets: secrets.length,
    resources: count(false),
    outputs: count(true),
    guesses: secrets.filter(
      (s) => s.detectedBy === "name" || s.detectedBy === "content",
    ).length,
  };
}

export function renderJson(report: Report): string {
  const { source, state, secrets, comparison } = report;
  const types = [...new Set(secrets.map((s) => s.type))];
  const document = {
    version: 1,
    source,
    state: { format: state.format, serial: state.serial, tool: state.tool },
    summary: summarise(secrets),
    secrets: secrets.map((secret) => ({
      address: secret.address,
      kind: secret.kind,
      type: secret.type,
      provider: secret.provider,
      attribute: secret.attribute,
      detectedBy: secret.detectedBy,
      values: secret.values,
      value: MASK,
      ...(comparison && { change: comparison.changes.get(secret) }),
    })),
    notes: types.flatMap((type) => {
      const note = rotationNote(type);
      return note ? [{ type, ...note }] : [];
    }),
    ...(comparison && { gone: comparison.gone }),
  };
  return `${JSON.stringify(document, null, 2)}\n`;
}

export function renderMarkdown(report: Report, color: boolean): string {
  const { source, state, secrets, comparison } = report;
  const paint = (code: number, text: string) =>
    color ? `\u001b[${code}m${text}\u001b[0m` : text;
  const summary = summarise(secrets);
  const origin = [
    state.serial === null ? "" : `serial ${state.serial}`,
    state.tool === null ? "" : `written by ${state.tool}`,
  ].filter(Boolean);
  const lines = [
    paint(1, "# Secret rotation checklist"),
    "",
    `State: ${code(source)}${origin.length > 0 ? ` (${origin.join(", ")})` : ""}`,
    "",
  ];
  if (secrets.length === 0) {
    lines.push("No secrets found.");
  } else {
    const places = [
      summary.resources > 0 ? plural(summary.resources, "resource") : "",
      summary.outputs > 0 ? plural(summary.outputs, "output") : "",
    ].filter(Boolean);
    const guesses =
      summary.guesses > 0
        ? ` ${plural(summary.guesses, "entry is a guess", "entries are guesses")}.`
        : "";
    lines.push(
      `${plural(summary.secrets, "secret")} in ${places.join(" and ")}. Values are masked.${guesses}`,
    );
  }

  for (const [type, group] of groupByType(secrets)) {
    lines.push(
      "",
      paint(1, `## ${type === "output" ? "Outputs" : code(type)}`),
      "",
    );
    const note = rotationNote(type);
    if (type === "output") {
      lines.push(
        "An output repeats a value from elsewhere. Rotate it at its source.",
      );
    } else {
      lines.push(
        note ? `${note.text} [Docs](${note.url})` : "No rotation note.",
      );
    }
    lines.push("");
    for (const secret of group) {
      const change = comparison?.changes.get(secret);
      const details = [
        REASONS[secret.detectedBy],
        secret.values > 1 ? `${secret.values} values` : "",
        change ? paint(change === "changed" ? 32 : 33, change) : "",
      ].filter(Boolean);
      const box = change === "changed" ? paint(32, "[x]") : "[ ]";
      const attribute =
        secret.kind === "output" && secret.attribute === "value"
          ? ""
          : ` ${paint(36, code(secret.attribute))}`;
      lines.push(
        `- ${box} ${code(secret.address)}${attribute} ${paint(31, code(MASK))} (${details.join(", ")})`,
      );
    }
  }

  if (comparison && comparison.gone.length > 0) {
    lines.push("", paint(1, "## No longer in state"), "");
    lines.push(
      "Removed from state is not revoked. Check that each of these is disabled.",
      "",
    );
    for (const { address, attribute } of comparison.gone) {
      lines.push(`- ${code(address)} ${code(attribute)}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

function groupByType(secrets: readonly Secret[]): Map<string, Secret[]> {
  const groups = new Map<string, Secret[]>();
  for (const secret of secrets) {
    const group = groups.get(secret.type);
    if (group) group.push(secret);
    else groups.set(secret.type, [secret]);
  }
  return groups;
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** A Markdown code span that stays closed when the text contains backticks. */
function code(text: string): string {
  const longest = Math.max(
    0,
    ...(text.match(/`+/g) ?? []).map((r) => r.length),
  );
  if (longest === 0) return `\`${text}\``;
  const fence = "`".repeat(longest + 1);
  return `${fence} ${text} ${fence}`;
}

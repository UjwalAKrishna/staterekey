/** Renders the report. Nothing here reads `Secret.raw`; every value is printed as MASK. */
import { rotationNote } from "./catalog.ts";
import type { DetectedBy, Secret } from "./detect.ts";
import type { Group, Grouping } from "./groups.ts";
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
  grouping: Grouping;
  comparison: Comparison | null;
}

function summarise({ secrets, grouping }: Report) {
  const count = (output: boolean) =>
    new Set(
      secrets
        .filter((s) => (s.kind === "output") === output)
        .map((s) => s.address),
    ).size;
  return {
    secrets: secrets.length,
    items: grouping.groups.length + grouping.single.length,
    resources: count(false),
    outputs: count(true),
    guesses: secrets.filter(
      (s) => s.detectedBy === "name" || s.detectedBy === "content",
    ).length,
  };
}

export function renderJson(report: Report): string {
  const { source, state, secrets, grouping, comparison } = report;
  const types = [...new Set(secrets.map((s) => s.type))];
  const document = {
    version: 1,
    source,
    state: { format: state.format, serial: state.serial, tool: state.tool },
    summary: summarise(report),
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
    shared: grouping.groups.map((group) => ({
      places: group.map(({ secret, match }) => ({
        address: secret.address,
        attribute: secret.attribute,
        match,
      })),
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
  const { source, state, secrets, grouping, comparison } = report;
  const paint = (code: number, text: string) =>
    color ? `\u001b[${code}m${text}\u001b[0m` : text;
  const summary = summarise(report);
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
    const copies =
      grouping.groups.length > 0
        ? ` Copies of a value are one item, which leaves ${plural(summary.items, "item")}.`
        : "";
    lines.push(
      `${plural(summary.secrets, "secret")} in ${places.join(" and ")}. Values are masked.${guesses}${copies}`,
    );
  }

  const name = (secret: Secret) =>
    secret.kind === "output" && secret.attribute === "value"
      ? code(secret.address)
      : `${code(secret.address)} ${paint(36, code(secret.attribute))}`;
  const changed = (secret: Secret) =>
    comparison?.changes.get(secret) === "changed";
  const box = (done: boolean) => (done ? paint(32, "[x]") : "[ ]");
  const reasons = (secret: Secret) => {
    const change = comparison?.changes.get(secret);
    return [
      REASONS[secret.detectedBy],
      secret.values > 1 ? `${secret.values} values` : "",
      change ? paint(change === "changed" ? 32 : 33, change) : "",
    ].filter(Boolean);
  };

  if (grouping.groups.length > 0) {
    lines.push(
      "",
      paint(1, "## Same value in several places"),
      "",
      "Each item is one value. Rotate it where it is issued, then update every place below it.",
      "",
    );
    for (const group of grouping.groups) {
      const done = group.every(({ secret }) => changed(secret));
      lines.push(
        `- ${box(done)} One value in ${group.length} places ${paint(31, code(MASK))}`,
      );
      for (const { secret, match } of group) {
        const part = match === "part" ? ["also has an item of its own"] : [];
        lines.push(
          `  - ${match === "part" ? "inside " : ""}${name(secret)} (${[...reasons(secret), ...part].join(", ")})`,
        );
      }
    }
    lines.push(...sharedNotes(grouping.groups));
  }

  for (const [type, group] of groupByType(grouping.single)) {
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
      lines.push(
        `- ${box(changed(secret))} ${name(secret)} ${paint(31, code(MASK))} (${reasons(secret).join(", ")})`,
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

/** One line per resource type with a note, because places of several types share an item. */
function sharedNotes(groups: readonly Group[]): string[] {
  const whole = groups
    .flat()
    .filter((place) => place.match === "whole")
    .map((place) => place.secret.type);
  const notes = [...new Set(whole)].flatMap((type) => {
    const note = rotationNote(type);
    return note ? [`- ${code(type)}: ${note.text} [Docs](${note.url})`] : [];
  });
  return notes.length > 0 ? ["", "How to rotate, by type:", "", ...notes] : [];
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

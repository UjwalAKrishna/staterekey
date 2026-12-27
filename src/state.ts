/** Reads the two JSON forms of a state into one shape. Never puts input text into an error. */

export type Json =
  null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };
export type Path = readonly (string | number)[];

export interface StateObject {
  kind: "resource" | "data" | "output";
  address: string;
  /** Resource type, or "output". */
  type: string;
  provider: string | null;
  values: Json;
  /** Paths the state marks as sensitive. */
  marked: Path[];
}

export interface State {
  format: "state" | "show";
  serial: number | null;
  /** Version of the tool that wrote the state, if it looks like a version. */
  tool: string | null;
  objects: StateObject[];
}

/** An error whose message is safe to print. */
export class InputError extends Error {}

export function isObject(value: Json | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function decode(bytes: Buffer): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return bytes.subarray(2).toString("utf16le");
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    const even = bytes.subarray(2, bytes.length - (bytes.length % 2));
    return Buffer.from(even).swap16().toString("utf16le");
  }
  const text = bytes.toString("utf8");
  return text.startsWith("\ufeff") ? text.slice(1) : text;
}

export function parseState(text: string): State {
  if (text.trim() === "") {
    throw new InputError("The input is empty. Is there a state to read?");
  }
  let root: Json;
  try {
    root = JSON.parse(text) as Json;
  } catch {
    // The runtime's message quotes the input, so it is dropped on purpose.
    throw new InputError(
      "The input is not valid JSON. Pass a state file, or the output of `terraform state pull` or `terraform show -json`.",
    );
  }
  if (!isObject(root)) {
    throw new InputError("The input is JSON but not a state.");
  }
  if ("encrypted_data" in root) {
    throw new InputError(
      "This state is encrypted by OpenTofu. Run `tofu state pull | staterotate -` where the key is configured.",
    );
  }
  if ("planned_values" in root || "resource_changes" in root) {
    throw new InputError("This is a plan, not a state.");
  }
  if (typeof root.version === "number") {
    if (root.version === 4) return parseRaw(root);
    throw new InputError(
      root.version < 4
        ? `State format version ${root.version} is not supported. \`terraform state pull\` with a current version upgrades it to version 4.`
        : `State format version ${root.version} is not supported, only version 4.`,
    );
  }
  if (typeof root.format_version === "string") return parseShow(root);
  throw new InputError(
    "The input is JSON but not a state: it has no `version` or `format_version`.",
  );
}

function parseRaw(root: JsonObject): State {
  const objects: StateObject[] = [];
  for (const resource of list(root.resources, "resources")) {
    const { type, name } = resource;
    if (typeof type !== "string" || typeof name !== "string") {
      throw malformed("a resource has no type or name");
    }
    const data = resource.mode === "data";
    const prefix =
      typeof resource.module === "string" ? `${resource.module}.` : "";
    const base = `${prefix}${data ? "data." : ""}${type}.${name}`;
    for (const instance of list(resource.instances, "instances")) {
      objects.push({
        kind: data ? "data" : "resource",
        address:
          base +
          indexSuffix(instance.index_key) +
          deposedSuffix(instance.deposed),
        type,
        provider: providerSource(resource.provider ?? instance.provider),
        values: instance.attributes ?? instance.attributes_flat ?? null,
        marked: readPaths(instance.sensitive_attributes),
      });
    }
  }
  return {
    format: "state",
    serial: typeof root.serial === "number" ? root.serial : null,
    tool: toolVersion(root.terraform_version),
    objects: [...objects, ...outputs(root.outputs)],
  };
}

function parseShow(root: JsonObject): State {
  const objects: StateObject[] = [];
  const values = root.values ?? {};
  if (!isObject(values)) throw malformed("`values` is not an object");
  const pending: Json[] = [values.root_module ?? {}];
  for (
    let module = pending.pop();
    module !== undefined;
    module = pending.pop()
  ) {
    if (!isObject(module)) throw malformed("a module is not an object");
    pending.push(...list(module.child_modules, "child_modules"));
    for (const resource of list(module.resources, "resources")) {
      const { type, address } = resource;
      if (typeof type !== "string" || typeof address !== "string") {
        throw malformed("a resource has no type or address");
      }
      objects.push({
        kind: resource.mode === "data" ? "data" : "resource",
        address: address + deposedSuffix(resource.deposed_key),
        type,
        provider: providerSource(resource.provider_name),
        values: resource.values ?? null,
        marked: truePaths(resource.sensitive_values),
      });
    }
  }
  return {
    format: "show",
    serial: null,
    tool: toolVersion(root.terraform_version),
    objects: [...objects, ...outputs(values.outputs)],
  };
}

function outputs(value: Json | undefined): StateObject[] {
  if (value === undefined || value === null) return [];
  if (!isObject(value)) throw malformed("`outputs` is not an object");
  return Object.entries(value).map(([name, output]) => {
    if (!isObject(output)) throw malformed("an output is not an object");
    return {
      kind: "output",
      address: `output.${name}`,
      type: "output",
      provider: null,
      values: output.value ?? null,
      marked: output.sensitive === true ? [[]] : [],
    };
  });
}

function malformed(reason: string): InputError {
  return new InputError(`The state is malformed: ${reason}.`);
}

function list(value: Json | undefined, field: string): JsonObject[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || !value.every(isObject)) {
    throw malformed(`\`${field}\` is not a list of objects`);
  }
  return value;
}

function indexSuffix(key: Json | undefined): string {
  if (typeof key === "number") return `[${key}]`;
  if (typeof key === "string") return `[${JSON.stringify(key)}]`;
  return "";
}

function deposedSuffix(key: Json | undefined): string {
  if (typeof key !== "string" || key === "") return "";
  return /^[0-9a-f]{1,16}$/.test(key) ? ` (deposed ${key})` : " (deposed)";
}

/** `module.x.provider["registry.terraform.io/hashicorp/aws"].west` becomes `hashicorp/aws`. */
function providerSource(value: Json | undefined): string | null {
  if (typeof value !== "string") return null;
  const source = /provider\["([^"]+)"\]/.exec(value)?.[1] ?? value;
  if (!/^[\w.-]+(\/[\w.-]+){1,2}$/.test(source)) return null;
  return source.replace(/^registry\.(terraform\.io|opentofu\.org)\//, "");
}

function toolVersion(value: Json | undefined): string | null {
  return typeof value === "string" &&
    /^\d+\.\d+\.\d+(-[a-z0-9.]{1,20})?$/.test(value)
    ? value
    : null;
}

/** Reads `sensitive_attributes`. A step that cannot be read ends its path, which marks the parent. */
function readPaths(value: Json | undefined): Path[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw malformed("`sensitive_attributes` is not a list");
  }
  return value.map((steps) => {
    const path: (string | number)[] = [];
    for (const step of Array.isArray(steps) ? steps : []) {
      if (!isObject(step)) break;
      const key =
        step.type === "index" && isObject(step.value)
          ? step.value.value
          : step.value;
      if (typeof key !== "string" && typeof key !== "number") break;
      path.push(key);
    }
    return path;
  });
}

/** Reads `sensitive_values`, a tree in which `true` marks a sensitive value. */
function truePaths(value: Json | undefined, path: Path = []): Path[] {
  if (value === true) return [path];
  if (Array.isArray(value)) {
    return value.flatMap((item, i) => truePaths(item, [...path, i]));
  }
  if (isObject(value)) {
    return Object.entries(value).flatMap(([key, item]) =>
      truePaths(item, [...path, key]),
    );
  }
  return [];
}

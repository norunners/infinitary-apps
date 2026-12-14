import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  SAMPLE_ADDRESS,
  SAMPLE_APPROVAL,
  SAMPLE_HOOKS,
  SAMPLE_REMOTE_KINDS,
  SAMPLE_SIGNING_KEY,
  SAMPLE_SWITCHES,
  SAMPLE_VALUES,
  SAMPLE_WINDOWS_HOOKS,
  SAMPLES,
} from "../../../tests/fixtures/policySamples";
import {
  MANAGED_POLICY_KEYS,
  type POLICY_KEY_RULES,
  POLICY_LOCAL_KEYS,
  strictestOf,
} from "../../shared/managedPolicy";
import { allowedRemoteKinds, REMOTE_KINDS } from "../../shared/remoteAccess";
import { organizationRuns } from "../hooks/organizationHooks";
import {
  addressNamedBy,
  POLICY_REGISTRY_KEY,
  readLocalPolicy,
  registryObject,
  sourceOf,
  systemPolicyIo,
} from "./readPolicy";

// The approved enterprise controls plan's admin guide part: an administrator
// deploys the policy from the docs site alone, with the samples it serves
// (docs-site/public/policy/, docs/managed-policy.md "Samples"). Each sample
// is read through the policy reader, and every key it sets must be one this
// version applies. The harness controls part of the same plan adds the
// approval mode and review rule keys to every sample, so each is read here
// as the guide's "Approval modes and automatic review" shows it. The Mac profile is read with the Mac's own plutil in
// policySamples.plist.integration.test.ts. The organization-hooks part's
// follow-up adds `hooks` and `allowManagedHooksOnly` to every sample, as the
// guide's "Run your organization's hooks" shows them.

describe("the policy file samples", () => {
  it("read as a policy folder: the switches and approval keys from managed-policy.json, the hooks, the address and the remote access list from its drop-ins", async () => {
    const { sources, addresses } = await readLocalPolicy({ folders: [SAMPLES] }, systemPolicyIo());
    expect(sources).toEqual([
      {
        kind: "file",
        location: join(SAMPLES, "managed-policy.json"),
        state: "read",
        values: SAMPLE_VALUES,
        unknownKeys: [],
        unknownValues: [],
      },
      {
        kind: "drop-in",
        location: join(SAMPLES, "managed-policy.d", "hooks.json"),
        state: "read",
        values: SAMPLE_HOOKS,
        unknownKeys: [],
        unknownValues: [],
      },
      {
        kind: "drop-in",
        location: join(SAMPLES, "managed-policy.d", "policy-address.json"),
        state: "read",
        values: {},
        unknownKeys: [],
        unknownValues: [],
      },
      {
        kind: "drop-in",
        location: join(SAMPLES, "managed-policy.d", "remote-access.json"),
        state: "read",
        values: { allowRemoteAccess: SAMPLE_REMOTE_KINDS },
        unknownKeys: [],
        unknownValues: [],
      },
    ]);
    expect(
      addresses.map(({ address, keys, refreshMinutes }) => ({
        address,
        keys: keys.map((key) => key.export({ format: "der", type: "spki" }).toString("base64")),
        refreshMinutes,
      })),
    ).toEqual([{ ...SAMPLE_ADDRESS, keys: [SAMPLE_SIGNING_KEY] }]);
  });
});

/** One XML element of a Group Policy template, as Windows reads it. */
type XmlElement = { name: string; attributes: Record<string, string>; children: XmlElement[] };

const ENTITIES: Record<string, string> = {
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
  "&amp;": "&",
};
const decodeEntities = (text: string) =>
  text.replace(/&(?:lt|gt|quot|apos|amp);/g, (e) => ENTITIES[e] ?? e);

/**
 * The element tree of a template's XML, refusing a tag that closes another
 * or is never closed, so a template Windows could not load fails here too.
 */
function xmlTree(text: string): XmlElement {
  const body = text.replace(/<\?[\s\S]*?\?>/g, "").replace(/<!--[\s\S]*?-->/g, "");
  const root: XmlElement = { name: "", attributes: {}, children: [] };
  const open: XmlElement[] = [root];
  for (const [, closing, name, attributes, empty] of body.matchAll(
    /<(\/?)([A-Za-z][\w.:-]*)((?:\s+[\w.:-]+="[^"]*")*)\s*(\/?)>/g,
  )) {
    if (closing) {
      const top = open.pop();
      if (top?.name !== name) throw new Error(`</${name}> closes <${top?.name}>`);
      continue;
    }
    const element: XmlElement = {
      name: name as string,
      attributes: Object.fromEntries(
        [...(attributes ?? "").matchAll(/([\w.:-]+)="([^"]*)"/g)].map(([, key, value]) => [
          key,
          decodeEntities(value as string),
        ]),
      ),
      children: [],
    };
    open.at(-1)?.children.push(element);
    if (!empty) open.push(element);
  }
  if (open.length !== 1) throw new Error(`<${open.at(-1)?.name}> is never closed`);
  const [top] = root.children;
  if (!top || root.children.length !== 1) throw new Error("a template has one root element");
  return top;
}

const childrenNamed = (element: XmlElement, name: string) =>
  element.children.filter((child) => child.name === name);
const childNamed = (element: XmlElement, name: string) => childrenNamed(element, name)[0];

const ADMX = xmlTree(readFileSync(join(SAMPLES, "Infinitary.admx"), "utf8"));
const ADML_TEXT = readFileSync(join(SAMPLES, "en-US", "Infinitary.adml"), "utf8");
const ADML = xmlTree(ADML_TEXT);
const POLICIES = childrenNamed(childNamed(ADMX, "policies") as XmlElement, "policy");

/** One registry value a policy writes: its key under the hive, name, type and data. */
type RegistryWrite =
  | { key: string; name: string; type: "REG_DWORD" | "REG_SZ"; data: string }
  | { key: string; name: string; type: "REG_MULTI_SZ"; data: string[] };

/**
 * What Group Policy writes for a policy an administrator turns on, with what
 * they typed into each of its fields by the field's id: a decimal
 * `enabledValue` as a REG_DWORD, a text field as a REG_SZ, a decimal field as
 * a REG_DWORD, a list field as REG_SZ values named 1, 2, 3 in its own key
 * when its prefix is empty, and a multi-line text field as a REG_MULTI_SZ. A field of any other kind fails the test, so a
 * template change this cannot read is never passed unread.
 */
function enabledWrites(
  policy: XmlElement,
  typed: Record<string, string | string[]>,
): RegistryWrite[] {
  const key = policy.attributes.key as string;
  const writes: RegistryWrite[] = [];
  const enabled = childNamed(policy, "enabledValue");
  if (enabled) {
    const decimal = childNamed(enabled, "decimal");
    if (!decimal || enabled.children.length !== 1)
      throw new Error("an enabled value other than a decimal");
    writes.push({
      key,
      name: policy.attributes.valueName as string,
      type: "REG_DWORD",
      data: decimal.attributes.value as string,
    });
  }
  for (const field of childNamed(policy, "elements")?.children ?? []) {
    const id = field.attributes.id as string;
    const value = typed[id];
    if (value === undefined) throw new Error(`nothing typed into ${id}`);
    const fieldKey = field.attributes.key ?? key;
    if (
      field.name === "text" &&
      field.attributes.expandable !== "true" &&
      typeof value === "string"
    )
      writes.push({
        key: fieldKey,
        name: field.attributes.valueName as string,
        type: "REG_SZ",
        data: value,
      });
    else if (
      field.name === "decimal" &&
      field.attributes.storeAsText !== "true" &&
      typeof value === "string"
    )
      writes.push({
        key: fieldKey,
        name: field.attributes.valueName as string,
        type: "REG_DWORD",
        data: value,
      });
    else if (field.name === "list" && field.attributes.valuePrefix === "" && Array.isArray(value))
      for (const [at, item] of value.entries())
        writes.push({ key: fieldKey, name: String(at + 1), type: "REG_SZ", data: item });
    else if (field.name === "multiText" && Array.isArray(value))
      writes.push({
        key: fieldKey,
        name: field.attributes.valueName as string,
        type: "REG_MULTI_SZ",
        data: value,
      });
    else throw new Error(`a ${field.name} field this reading does not know: ${id}`);
  }
  return writes;
}

/** Group Policy's disabled value: a decimal REG_DWORD under the policy's own value name. */
function disabledWrites(policy: XmlElement): RegistryWrite[] {
  const decimal = childNamed(childNamed(policy, "disabledValue") ?? policy, "decimal");
  if (!decimal) return [];
  return [
    {
      key: policy.attributes.key as string,
      name: policy.attributes.valueName as string,
      type: "REG_DWORD",
      data: decimal.attributes.value as string,
    },
  ];
}

/** `reg query <hive>\SOFTWARE\Policies\Infinitary /s`'s answer for these writes, as Windows prints it. */
function regAnswer(hive: string, writes: RegistryWrite[]): string {
  const byKey = new Map<string, RegistryWrite[]>();
  for (const write of writes) byKey.set(write.key, [...(byKey.get(write.key) ?? []), write]);
  return [...byKey]
    .flatMap(([key, values]) => [
      `${hive}\\${key}`,
      ...values.map(
        ({ name, type, data }) =>
          `    ${name}    ${type}    ${
            type === "REG_MULTI_SZ"
              ? data.join("\\0")
              : type === "REG_DWORD"
                ? `0x${Number(data).toString(16)}`
                : data
          }`,
      ),
      "",
    ])
    .join("\r\n");
}

/**
 * The hooks example the Hooks policy's explanation gives, the one line of
 * JSON text an administrator copies into its field.
 */
function hooksExample(): string {
  const explain = ADML_TEXT.match(/<string id="Hooks_Explain">([\s\S]*?)<\/string>/)?.[1] ?? "";
  const lines = explain.split("\n").filter((line) => line.startsWith("{"));
  if (lines.length !== 1) throw new Error("the Hooks explanation gives one example line");
  return decodeEntities(lines[0] as string);
}

/**
 * What an administrator types into each field, as the guide's samples give
 * it: the sample address and key, the kinds to allow, the allowed modes one
 * a line, each review list's rules one a line, and the hooks example.
 */
const TYPED: Record<string, string | string[]> = {
  PolicyAddress_Address: SAMPLE_ADDRESS.address,
  PolicyAddress_Keys: [SAMPLE_SIGNING_KEY],
  PolicyAddress_Refresh: String(SAMPLE_ADDRESS.refreshMinutes),
  AllowRemoteAccess_Kinds: SAMPLE_REMOTE_KINDS,
  AllowedApprovalModes_Modes: SAMPLE_APPROVAL.allowedApprovalModes,
  AutoReview_Environment: SAMPLE_APPROVAL.autoReview.environment,
  AutoReview_Allow: SAMPLE_APPROVAL.autoReview.allow,
  AutoReview_SoftDeny: SAMPLE_APPROVAL.autoReview.soft_deny,
  AutoReview_HardDeny: SAMPLE_APPROVAL.autoReview.hard_deny,
  Hooks_Json: hooksExample(),
};

describe("the Windows policy templates", () => {
  const HIVES = [
    { hive: "HKEY_LOCAL_MACHINE", kind: "windows-machine", class: "Machine" },
    { hive: "HKEY_CURRENT_USER", kind: "windows-user", class: "User" },
  ] as const;

  it.each(HIVES)(
    "with every policy enabled for $class, write values the reader reads whole under $hive",
    ({ hive, kind, class: side }) => {
      const policies = POLICIES.filter(({ attributes }) =>
        [side, "Both"].includes(attributes.class ?? ""),
      );
      expect(policies.map(({ attributes }) => attributes.name)).toEqual(
        POLICIES.map(({ attributes }) => attributes.name),
      );
      const writes = policies.flatMap((policy) => enabledWrites(policy, TYPED));
      for (const { key } of writes)
        expect(key.toLowerCase()).toMatch(/^software\\policies\\infinitary(\\|$)/);
      const location = `${hive}\\${POLICY_REGISTRY_KEY}`;
      const source = sourceOf(kind, location, registryObject(regAnswer(hive, writes), location));
      expect(source).toEqual({
        kind,
        location,
        state: "read",
        values: {
          ...SAMPLE_VALUES,
          allowRemoteAccess: SAMPLE_REMOTE_KINDS,
          hooks: SAMPLE_WINDOWS_HOOKS,
          allowManagedHooksOnly: true,
        },
        unknownKeys: [],
        unknownValues: [],
      });
      const named = addressNamedBy(source);
      expect({
        address: named?.address,
        keys: named?.keys.map((key) =>
          key.export({ format: "der", type: "spki" }).toString("base64"),
        ),
        refreshMinutes: named?.refreshMinutes,
      }).toEqual({ ...SAMPLE_ADDRESS, keys: [SAMPLE_SIGNING_KEY] });
    },
  );

  it("with every policy disabled, write values that turn nothing off and limit no kind of remote access", () => {
    const writes = POLICIES.flatMap(disabledWrites);
    const location = `HKEY_LOCAL_MACHINE\\${POLICY_REGISTRY_KEY}`;
    const source = sourceOf(
      "windows-machine",
      location,
      registryObject(regAnswer("HKEY_LOCAL_MACHINE", writes), location),
    );
    expect(source.state).toBe("read");
    expect(source.unknownKeys).toEqual([]);
    expect(source.values).toEqual(
      Object.fromEntries(
        [...Object.keys(SAMPLE_SWITCHES), "allowManagedHooksOnly"].map((key) => [key, false]),
      ),
    );
    // The captain's answer on what Disabled means for the remote allow list
    // (review R17): Disabled limits nothing, as Not configured does, and only
    // Turn off remote access closes every kind. On a computer that never had
    // the list, the Local Group Policy Editor's Disabled (a lone `**delvals.`
    // for the list's key) leaves no key, so the list writes nothing here.
    expect(allowedRemoteKinds(strictestOf<typeof POLICY_KEY_RULES>([source]))).toEqual([
      ...REMOTE_KINDS,
    ]);
    // On a computer that had the lists, the same entry empties each list's
    // key, and `reg query /s` prints the key with no value under it, as a
    // Windows Server 2025 run of the editor's Disabled showed.
    const hadList = sourceOf(
      "windows-machine",
      location,
      registryObject(
        `${regAnswer("HKEY_LOCAL_MACHINE", writes)}\r\n${location}\\allowRemoteAccess\r\n\r\n${location}\\policyKeys\r\n\r\n`,
        location,
      ),
    );
    expect(hadList).toEqual(source);
  });

  it("name only keys this version knows", () => {
    const known = [...MANAGED_POLICY_KEYS, ...POLICY_LOCAL_KEYS] as string[];
    // A field in a key of its own below the policy's names that key, as a
    // list or named lists; any other field names its value.
    const named = POLICIES.flatMap((policy) => [
      ...(policy.attributes.valueName ? [policy.attributes.valueName] : []),
      ...(childNamed(policy, "elements")?.children ?? []).map((field) =>
        field.attributes.key && field.attributes.key !== policy.attributes.key
          ? field.attributes.key.split("\\").at(-1)
          : field.attributes.valueName,
      ),
    ]);
    const keys = [...new Set(named)];
    expect(keys.filter((key) => !known.includes(key as string))).toEqual([]);
    expect(keys.sort()).toEqual(
      [
        ...Object.keys(SAMPLE_VALUES),
        "allowRemoteAccess",
        ...Object.keys(SAMPLE_HOOKS),
        ...POLICY_LOCAL_KEYS,
      ].sort(),
    );
  });

  it("find every string and field label they name in the English language file", () => {
    const resources = childNamed(ADML, "resources") as XmlElement;
    const strings = new Set(
      childrenNamed(childNamed(resources, "stringTable") as XmlElement, "string").map(
        ({ attributes }) => attributes.id,
      ),
    );
    const presentations = new Map(
      childrenNamed(childNamed(resources, "presentationTable") as XmlElement, "presentation").map(
        (presentation) => [presentation.attributes.id, presentation],
      ),
    );
    const named = (element: XmlElement): string[] => [
      ...Object.values(element.attributes)
        .flatMap((value) => [...value.matchAll(/\$\((string|presentation)\.([^)]+)\)/g)])
        .map(([, table, id]) => `${table}.${id}`),
      ...element.children.flatMap(named),
    ];
    const missing = named(ADMX).filter((ref) => {
      const [table, id] = ref.split(".") as [string, string];
      return table === "string" ? !strings.has(id) : !presentations.has(id);
    });
    expect(missing).toEqual([]);
    for (const policy of POLICIES) {
      const fields = (childNamed(policy, "elements")?.children ?? [])
        .map(({ attributes }) => attributes.id)
        .sort();
      const shown = policy.attributes.presentation?.match(/^\$\(presentation\.(.+)\)$/)?.[1];
      const labels = shown
        ? (presentations.get(shown)?.children ?? [])
            .map(({ attributes }) => attributes.refId)
            .sort()
        : [];
      expect(labels, policy.attributes.name).toEqual(fields);
    }
  });
});

// A sample's hook must be one the gate runs as written once its program is
// installed: one written any other way stops every crew action it covers
// (docs/hooks.md, "An organization's hooks"), so an administrator who keeps
// the sample's shape and swaps only the program's path is never stopped.
describe("the samples' organization hooks", () => {
  it.each([
    ["the policy file and the Mac profile", SAMPLE_HOOKS.hooks],
    ["the Windows template's example", SAMPLE_WINDOWS_HOOKS],
  ])("in %s run as written, before every shell command", (_sample, hooks) => {
    expect(
      organizationRuns(hooks).map(({ event, matcher, refuse, timeout }) => ({
        event,
        matcher,
        refuse,
        timeout,
      })),
    ).toEqual([{ event: "PreToolUse", matcher: "Bash", refuse: undefined, timeout: 30 }]);
  });
});

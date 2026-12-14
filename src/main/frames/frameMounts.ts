import { createHash, randomUUID } from "node:crypto";
import { PANEL_BYTES_CAP, PANEL_FILE_CAP } from "@core/personal/panelGraph";
import type { PanelFiles, PanelFilesRequest, PanelLibrary } from "@shared/personal/panelFiles";
import { frameCsp, panelFrameCsp } from "@shared/plugins/containment";
import {
  buildFrameDocument,
  buildPanelDocument,
  cardMountUrl,
  type DocumentMountRequest,
  type FrameMount,
  type FrameMountRefused,
  frameMountUrl,
  type PanelMountRequest,
  panelMountHost,
  panelMountUrl,
  scriptSafeJson,
} from "@shared/plugins/frameDocument";
import {
  builtinPanelFile,
  FRAME_LIB_BOOT,
  FRAME_LIB_HOST,
  FRAME_LIB_VERSION_HOST_PREFIX,
  type FrameLibPins,
  frameLibUrl,
  isFrameLibPath,
} from "@shared/plugins/frameLib";
import { panelCardViewModule } from "@shared/plugins/panelCards";
import { ElementType, parseDocument } from "htmlparser2";

/**
 * The live template mounts the shell serves (phase 1's frame vehicle,
 * docs/ui-plugins.md). The renderer hands over a template and gets back
 * the URL its iframe loads; the scheme handler (frameProtocol.ts) answers
 * that URL from here with the assembled document AND its CSP as a response
 * header, which is what lets the mount's own script run by hash while the
 * frame stays at `default-src 'none'`.
 *
 * Two kinds share the vehicle and the policy. A plugin template is served
 * at `app-frame://mount/<id>`; a card body carrying the agent's own inline
 * script (WI-16, docs/live-prototype-security.md) at `app-frame://card-<id>/`,
 * a host of its own so it gets a renderer process of its own. Each kind has
 * its own cap, so cards the agent emits can never crowd out the app's panels.
 *
 * The markup is served exactly as it arrived - there is no sanitizer since
 * the captain's 2026-09-15 decision. In a card mount, inline scripts stay
 * where their author put them, and this registry makes them run by hashing
 * every inline `<script>` that has no `src` into that mount's own CSP. In a
 * plugin template, scripts inside the markup remain unhashed and never run;
 * only its single `template.script` does. Everything else the document names
 * is refused by `default-src 'none'`: a `<script src>` left in the markup
 * never loads, and a script injected at run time has no hash.
 *
 * Plain Node, no Electron: the registry is the testable half, the protocol
 * handler the thin Electron half. Bounded on purpose - a mount cap refuses
 * loudly rather than letting a misbehaving renderer grow an unbounded map -
 * and ids are random, so one mount cannot guess another's document.
 */

/** Template documents this registry will hold at once before refusing the next. */
export const FRAME_MOUNT_CAP = 32;
/** Scripted card documents held at once; the stack shows one card at a time. */
export const CARD_MOUNT_CAP = 8;
/** Panel documents held at once: two rails of three, with room for a remount. */
export const PANEL_MOUNT_CAP = 16;
export type ServedFrameDocument = {
  body: string;
  csp: string;
};

type Kind = "template" | "card" | "panel";

export class FrameMountCapError extends Error {
  constructor(cap: number, kind: Kind) {
    super(
      kind === "template"
        ? `the frame host already serves ${cap} mounts; unmount one first`
        : `the frame host already serves ${cap} ${kind} mounts; unmount one first`,
    );
    this.name = "FrameMountCapError";
  }
}

/**
 * A panel mount this build cannot assemble at all, such as one missing its
 * panel library; a refusal the window words is `FrameMountRefused` instead.
 */
export class PanelMountError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PanelMountError";
  }
}

export function scriptHash(script: string): string {
  return `sha256-${createHash("sha256").update(script, "utf8").digest("base64")}`;
}

export function bytesHash(bytes: Uint8Array): string {
  return `sha256-${createHash("sha256").update(bytes).digest("base64")}`;
}

/**
 * Where the registry finds what a panel mount draws (the frame realm): the
 * lib's pins, this build's own version, and the built files of one of the
 * captain's own panels (or its draft) or of one he added - asked of the
 * first mate, which answers only for a panel it serves from that source at
 * exactly that version, so a mount can never reach a graph the captain did
 * not agree to, one he has since removed, or another source's. The first
 * mate names no folder (docs/view.md, "Panels in every window"): a window
 * on its own computer and one on another draw from the same answer.
 */
export type PanelSources = {
  libPins: FrameLibPins;
  /** This build's version: files built for it import this build's own panel library. */
  version: string;
  panelFiles: (request: PanelFilesRequest) => Promise<PanelFiles>;
  /**
   * The first mate's panel library at the version a panel's files were
   * built for, when that is not this build's; absent, such a panel is
   * refused as `other-version`.
   */
  panelLibrary?: (version: string) => Promise<PanelLibrary>;
};

type HeldDocument = ServedFrameDocument & {
  kind: Kind;
  /** A panel mount's own modules, by path under its host, read and hashed at mount. */
  files?: ReadonlyMap<string, Uint8Array>;
  /** The version of the first mate's panel library this mount draws from, when not this build's. */
  library?: string;
};

/** Another version's panel library as the window holds it, served at its own host. */
type HeldLibrary = {
  version: string;
  host: string;
  pins: FrameLibPins;
  files: ReadonlyMap<string, Uint8Array>;
};

/** The host another version's library is served at: `lib-<16 hex of the SHA-256 of the version>`. */
export function frameLibVersionHost(version: string): string {
  const hash = createHash("sha256").update(version, "utf8").digest("hex");
  return `${FRAME_LIB_VERSION_HOST_PREFIX}${hash.slice(0, 16)}`;
}

/**
 * The first mate's library as it answered it, held only whole: every file
 * a lib path, each one's bytes matching the pin the answer named, the boot
 * among them, and within the bounds a panel's own files keep, since the
 * window holds it in memory. One file that fails refuses all of it, so a
 * frame never runs half of one library. Null otherwise.
 */
function heldLibrary(answer: NonNullable<PanelLibrary>, version: string): HeldLibrary | null {
  if (answer.version !== version) return null;
  const files = new Map<string, Uint8Array>();
  const pins: Record<string, string> = {};
  let total = 0;
  for (const file of answer.files) {
    if (!isFrameLibPath(file.path) || files.has(file.path)) return null;
    const bytes = new Uint8Array(Buffer.from(file.data, "base64"));
    total += bytes.byteLength;
    if (files.size + 1 > PANEL_FILE_CAP || total > PANEL_BYTES_CAP) return null;
    if (bytesHash(bytes) !== file.integrity) return null;
    files.set(file.path, bytes);
    pins[file.path] = file.integrity;
  }
  if (!pins[FRAME_LIB_BOOT]) return null;
  return { version, host: frameLibVersionHost(version), pins, files };
}

/**
 * A panel's built files as the first mate answered them, by path: the
 * same bounds its own read keeps, held again here, since the window serves
 * whatever it holds. Null past those bounds.
 */
function heldPanelFiles(answer: NonNullable<PanelFiles>): Map<string, Uint8Array> | null {
  const files = new Map<string, Uint8Array>();
  let total = 0;
  for (const file of answer.files) {
    const bytes = new Uint8Array(Buffer.from(file.data, "base64"));
    total += bytes.byteLength;
    if (files.size + 1 > PANEL_FILE_CAP || total > PANEL_BYTES_CAP) return null;
    files.set(file.path, bytes);
  }
  return files;
}

/**
 * The text of every inline `<script>` in a document's markup, in document
 * order. A script with `src` is skipped: it loads nothing under the frame
 * policy, so hashing its (usually empty) text would pin a source that can
 * never execute; an empty one is skipped for the same reason. After parsing,
 * line endings are normalized as the browser's HTML parser normalizes them,
 * so the CSP hash covers the script text the browser actually executes.
 */
export function inlineScripts(html: string): string[] {
  const found: string[] = [];
  const walk = (nodes: ReturnType<typeof parseDocument>["children"]): void => {
    for (const node of nodes) {
      if (node.type === ElementType.Script) {
        const text = node.children
          .map((child) => ("data" in child ? child.data : ""))
          .join("")
          .replace(/\r\n?/g, "\n");
        if (!("src" in node.attribs) && text.length > 0) found.push(text);
        continue;
      }
      if ("children" in node) walk(node.children);
    }
  };
  walk(parseDocument(html).children);
  return found;
}

export class FrameMountRegistry {
  private readonly documents = new Map<string, HeldDocument>();
  /** Other versions' libraries, by version: one copy each, while a mount draws from it. */
  private readonly libraries = new Map<string, HeldLibrary>();
  /** A library still being asked for, so mounts at once ask the first mate once. */
  private readonly asking = new Map<string, Promise<HeldLibrary | null>>();

  constructor(
    private readonly options: {
      cap?: number;
      cardCap?: number;
      panelCap?: number;
      newId?: () => string;
      /** What a panel mount draws; absent, every panel mount is refused. */
      panels?: PanelSources;
    } = {},
  ) {}

  get size(): number {
    return this.documents.size;
  }

  private capOf(kind: Kind): number {
    if (kind === "card") return this.options.cardCap ?? CARD_MOUNT_CAP;
    if (kind === "panel") return this.options.panelCap ?? PANEL_MOUNT_CAP;
    return this.options.cap ?? FRAME_MOUNT_CAP;
  }

  private full(kind: Kind): boolean {
    let held = 0;
    for (const document of this.documents.values()) if (document.kind === kind) held += 1;
    return held >= this.capOf(kind);
  }

  private admit(kind: Kind): void {
    if (this.full(kind)) throw new FrameMountCapError(this.capOf(kind), kind);
  }

  /** A template or a card body; a panel mount reads files and is `mountPanel`. */
  mount(request: DocumentMountRequest): FrameMount {
    const kind: Kind = request.kind ?? "template";
    this.admit(kind);
    const html = request.template.html;
    // Every script this document may run: the ones a card's markup carries
    // in place (WI-16), or the template's single trailing script for a plugin
    // mount. Nothing else is pinned beside the bridge - the figure helper is
    // gone, and a scripted body draws its own SVG.
    let templateScript: string | undefined;
    let scripts: string[];
    if (request.kind === "card") {
      scripts = inlineScripts(html);
    } else {
      templateScript = request.template.script;
      scripts = templateScript ? [templateScript] : [];
    }
    // One source per distinct script: two identical scripts share a hash.
    const hashes = [...new Set(scripts.map(scriptHash))];
    const csp = frameCsp(hashes);
    const body = buildFrameDocument({
      csp,
      theme: request.theme,
      title: request.title,
      style: request.style,
      html,
      ...(templateScript ? { script: templateScript } : {}),
      // A card's page waits to run its scripts until the card is shown.
      ...(kind === "card" ? { held: true } : {}),
    });
    const mountId = (this.options.newId ?? randomUUID)();
    this.documents.set(mountId, { body, csp, kind });
    return { mountId, url: kind === "card" ? cardMountUrl(mountId) : frameMountUrl(mountId) };
  }

  /**
   * A panel drawn in the frame realm (one plugin vehicle, Phase A items 4
   * and 6), at a host of its own: `app-frame://panel-<id>/`. The document
   * is the lib's boot plus the runtime's config; its policy admits module
   * scripts from the lib and from this mount's host alone
   * (`panelFrameCsp`); and its import map pins every module either may
   * serve - the lib by the pins baked into this build, an added panel's
   * compiled files by the hashes of the bytes read here, which are the
   * only bytes the mount will ever serve.
   *
   * Files built for another version import that version's library: the
   * window asks the first mate for it, holds it whole and serves it at that
   * version's own host, which then takes `lib/`'s place in the document,
   * its policy and its import map (docs/view.md, "Panels in every window").
   */
  async mountPanel(request: PanelMountRequest): Promise<FrameMount | FrameMountRefused> {
    if (this.full("panel")) return { refused: "too-many-open" };
    const sources = this.options.panels;
    if (!sources) throw new PanelMountError("this build draws no panels in frames");
    const boot = sources.libPins[FRAME_LIB_BOOT];
    if (!boot) throw new PanelMountError("this build's panel library is missing");
    const mountId = (this.options.newId ?? randomUUID)();
    const host = panelMountHost(mountId);
    let module: string;
    let files: Map<string, Uint8Array> | undefined;
    let library: HeldLibrary | undefined;
    if (request.panel.source === "builtin") {
      const file = builtinPanelFile(request.panel.id, request.panel.view);
      if (!sources.libPins[file]) throw new PanelMountError(`this build has no "${file}"`);
      module = frameLibUrl(file);
    } else {
      const own = request.panel.source === "personal";
      const draft = request.panel.source === "personal" && request.panel.draft === true;
      let answer: PanelFiles;
      try {
        answer = await sources.panelFiles({
          source: own ? "yours" : "installed",
          id: request.panel.id,
          version: request.panel.version,
          ...(draft ? { draft } : {}),
        });
      } catch (error) {
        // The window words the reason; the detail is for whoever reads the log.
        console.warn(
          `panel "${request.panel.id}": asking the first mate for its files failed:`,
          error,
        );
        return { refused: "first-mate-out-of-reach" };
      }
      if (!answer) return { refused: "not-served-now" };
      const held = heldPanelFiles(answer);
      if (!held) return { refused: "too-large" };
      files = held;
      // A card view is an entry of the same pinned graph (docs/ui-plugins.md,
      // "A panel's cards"): its own module, beside the panel's.
      const entry =
        request.panel.view === undefined ? "panel.mjs" : panelCardViewModule(request.panel.view);
      if (!files.has(entry)) return { refused: "no-entry" };
      module = `${panelMountUrl(mountId)}${entry}`;
      if (answer.builtFor !== sources.version) {
        library = (await this.libraryAt(answer.builtFor)) ?? undefined;
        if (!library) return { refused: "other-version" };
      }
    }
    // The cap again: the read above awaited, and a sibling may have landed.
    if (this.full("panel")) return { refused: "too-many-open" };
    const libHost = library?.host ?? FRAME_LIB_HOST;
    const libPins = library?.pins ?? sources.libPins;
    const imports: Record<string, string> = {};
    const integrity: Record<string, string> = {};
    for (const [file, pin] of Object.entries(libPins)) {
      integrity[frameLibUrl(file, libHost)] = pin;
      // The compiler rewrote the panel's imports to `lib/`. Each file needs
      // an exact key: a `lib/` prefix key does not remap this scheme's URLs
      // in Chromium (INF-7113's lab).
      if (library) imports[frameLibUrl(file)] = frameLibUrl(file, libHost);
    }
    for (const [path, bytes] of files ?? []) {
      integrity[`${panelMountUrl(mountId)}${path}`] = bytesHash(bytes);
    }
    const importMap = scriptSafeJson({ imports, integrity });
    const csp = panelFrameCsp([scriptHash(importMap)], host, libHost);
    const body = buildPanelDocument({
      csp,
      theme: request.theme,
      title: request.title,
      style: request.style,
      importMap,
      config: { ...request.config, module },
      bootIntegrity: library?.pins[FRAME_LIB_BOOT] ?? boot,
      ...(library ? { libHost } : {}),
    });
    this.documents.set(mountId, {
      body,
      csp,
      kind: "panel",
      ...(files ? { files } : {}),
      ...(library ? { library: library.version } : {}),
    });
    if (library) this.libraries.set(library.version, library);
    return { mountId, url: panelMountUrl(mountId) };
  }

  /** The library at a version, held already or asked of the first mate; null when it cannot be had. */
  private libraryAt(version: string): Promise<HeldLibrary | null> {
    const held = this.libraries.get(version);
    if (held) return Promise.resolve(held);
    let asking = this.asking.get(version);
    if (!asking) {
      asking = this.askLibrary(version).finally(() => this.asking.delete(version));
      this.asking.set(version, asking);
    }
    return asking;
  }

  private async askLibrary(version: string): Promise<HeldLibrary | null> {
    const ask = this.options.panels?.panelLibrary;
    if (!ask) return null;
    try {
      const answer = await ask(version);
      return answer ? heldLibrary(answer, version) : null;
    } catch (error) {
      // The window words the reason as other-version; the detail is for the log.
      console.warn(`asking the first mate for its panel library at ${version} failed:`, error);
      return null;
    }
  }

  unmount(mountId: string): boolean {
    const document = this.documents.get(mountId);
    if (!document) return false;
    this.documents.delete(mountId);
    const version = document.library;
    if (version && ![...this.documents.values()].some((held) => held.library === version)) {
      this.libraries.delete(version);
    }
    return true;
  }

  /** A file of another version's library, at that version's host, while a mount draws from it. */
  libraryFile(host: string, path: string): Uint8Array | undefined {
    for (const library of this.libraries.values()) {
      if (library.host === host) return library.files.get(path);
    }
    return undefined;
  }

  /** A panel mount's document, served at its own `panel-<id>` host. */
  panelDocument(mountId: string): ServedFrameDocument | undefined {
    return this.served(mountId, "panel");
  }

  /** One of a panel mount's own modules, exactly as read at mount; nothing else. */
  panelFile(mountId: string, path: string): Uint8Array | undefined {
    const document = this.documents.get(mountId);
    return document?.kind === "panel" ? document.files?.get(path) : undefined;
  }

  /** A plugin template's document, served under `mount/`. */
  document(mountId: string): ServedFrameDocument | undefined {
    return this.served(mountId, "template");
  }

  /** A scripted card body's document, served at its own `card-<id>` host. */
  cardDocument(mountId: string): ServedFrameDocument | undefined {
    return this.served(mountId, "card");
  }

  /** Every mount at once - the renderer that owned them is gone. */
  clear(): void {
    this.documents.clear();
    this.libraries.clear();
  }

  private served(mountId: string, kind: Kind): ServedFrameDocument | undefined {
    const document = this.documents.get(mountId);
    return document?.kind === kind ? { body: document.body, csp: document.csp } : undefined;
  }
}

/** A frame document as every frame host answers it: its own policy, never sniffed, never cached. */
export function servedDocument(document: ServedFrameDocument | undefined): Response {
  if (!document) return new Response(null, { status: 404 });
  return new Response(document.body, {
    status: 200,
    headers: {
      // i18n-exempt: a header value, never read by a person
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": document.csp,
      "x-content-type-options": "nosniff",
      "cache-control": "no-store",
    },
  });
}

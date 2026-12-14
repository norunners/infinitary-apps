import { randomUUID } from "node:crypto";
import koffi from "koffi";
import { hostPlatform } from "../../core/platform";
import { approvalKey } from "../../core/secrets/approvals";
import type { ApproverSigner } from "../../core/secrets/approverKey";
import type { SecretCustody } from "../../core/secrets/custody";
import { guid } from "./windowsFreshAuthentication";

/**
 * A Windows PC's approval key (docs/secrets.md, "Remote decisions"): an
 * RSA-2048 key Windows Hello makes and holds (`KeyCredentialManager`), which
 * signs only after Windows Hello confirms the person - a PIN, a fingerprint
 * or a face - for that one signature. The private half never leaves Windows
 * Hello, and no Windows password stands in for it: any program running as
 * the person can read Credential Manager, so a key kept there would sign
 * without the person. A PC whose Windows Hello is not set up keeps no key.
 */

/** `KeyCredentialStatus`: Success is the only answer that holds a key or a signature. */
export const HELLO_KEY_STATUS = {
  success: 0,
  unknownError: 1,
  notFound: 2,
  userCanceled: 3,
  userPrefersPassword: 4,
  credentialAlreadyExists: 5,
  securityDeviceLocked: 6,
} as const;

/** What Windows Hello answered for a key: its public half (SPKI, DER) once it holds one. */
export type HelloKeyAnswer = { status: number; publicKey?: Buffer };

/** The few Windows Hello calls the approver makes, so its choices are testable without Windows. */
export type WindowsHelloApi = {
  /** Whether Windows Hello can hold a key for this person now; undefined where Windows could not answer. */
  supported(): Promise<boolean | undefined>;
  /** The named key, read without asking the person. */
  open(name: string): Promise<HelloKeyAnswer>;
  /** A new key under this name, replacing any earlier one; Windows Hello asks the person. */
  create(name: string): Promise<HelloKeyAnswer>;
  /** The named key's signature over `data`, after Windows Hello confirmed the person. */
  sign(name: string, data: Buffer): Promise<{ status: number; signature?: Buffer }>;
};

/** What the PC keeps beside the key in its own Credential Manager item: its approval device id. */
type KeptDevice = { device: string };

/**
 * The signer a Windows PC approves with. `name` names both the Windows Hello
 * key and the Credential Manager item that keeps its device id, one per
 * flavor (`SECRET_APPROVER_NAMES`), apart from that flavor's own Secrets.
 */
export function createWindowsHelloSigner(
  api: WindowsHelloApi,
  custody: SecretCustody,
  name: string,
): ApproverSigner {
  const kept = async (): Promise<KeptDevice | null | undefined> => {
    const read = await custody.read("root");
    if (read.kind === "absent") return null;
    if (read.kind !== "value") return undefined;
    try {
      const parsed = JSON.parse(read.bytes.toString("utf8")) as Partial<KeptDevice>;
      return typeof parsed.device === "string" ? { device: parsed.device } : undefined;
    } catch {
      return undefined;
    } finally {
      read.bytes.fill(0);
    }
  };
  const publicKeyOf = (answer: HelloKeyAnswer): string | undefined => {
    if (answer.status !== HELLO_KEY_STATUS.success || !answer.publicKey) return undefined;
    const publicKey = answer.publicKey.toString("base64");
    // The home enrolls only a key its verifier reads; another kind would wait for a code card forever.
    return approvalKey(publicKey) ? publicKey : undefined;
  };
  // Windows Hello shows one confirmation at a time; a second ask while one is up fails rather than waits.
  let queue: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>, failed: T): Promise<T> => {
    const turn = queue.then(work).catch(() => failed);
    queue = turn;
    return turn;
  };
  return {
    kind: "windows-hello",
    needs: async () => ((await api.supported()) === true ? undefined : "windows-hello"),
    available: async () => (await api.supported()) === true,
    read: async () => {
      const device = await kept();
      if (!device) return device;
      const answer = await api.open(name);
      // The key Windows Hello held is gone, as after Windows Hello was reset: the PC keeps none.
      if (answer.status === HELLO_KEY_STATUS.notFound) return null;
      const publicKey = publicKeyOf(answer);
      return publicKey ? { device: device.device, publicKey } : undefined;
    },
    make: () =>
      inTurn(async () => {
        if ((await api.supported()) !== true) return undefined;
        const publicKey = publicKeyOf(await api.create(name));
        if (!publicKey) return undefined;
        const made = { device: randomUUID() };
        const bytes = Buffer.from(JSON.stringify(made));
        try {
          return (await custody.write("root", bytes)) === "stored"
            ? { device: made.device, publicKey }
            : undefined;
        } finally {
          bytes.fill(0);
        }
      }, undefined),
    // Windows Hello's own prompt names no use; the card in this PC's window, in front, names it.
    sign: (message) =>
      inTurn(async () => {
        const answer = await api.sign(name, Buffer.from(message));
        return answer.status === HELLO_KEY_STATUS.success && answer.signature
          ? answer.signature.toString("base64")
          : undefined;
      }, undefined),
  };
}

const IID = {
  managerStatics: "6aac468b-0ef1-4ce0-8290-4106da6a63b5",
  bufferStatics: "320b7e22-3cb0-4cdf-8663-1d28910065eb",
  asyncInfo: "00000036-0000-0000-c000-000000000046",
};
/** `KeyCredentialCreationOption.ReplaceExisting`. */
const REPLACE_EXISTING = 0;
/** `CryptographicPublicKeyBlobType.X509SubjectPublicKeyInfo`: the SPKI the home reads. */
const SPKI_BLOB = 0;
/** AsyncStatus */
const ASYNC = { started: 0, completed: 1 } as const;
/** How often a pending answer is read; Windows shows its own dialog meanwhile. */
const POLL_MS = 100;

let bound: WindowsHelloApi | undefined;

/** Windows Hello's key calls. Undefined off Windows, or where they cannot load. */
export function loadWindowsHelloApi(): WindowsHelloApi | undefined {
  if (hostPlatform() !== "win32") return undefined;
  try {
    bound ??= bindHelloKeys();
    return bound;
  } catch {
    return undefined;
  }
}

/**
 * The Windows Runtime calls, by each interface's table: IUnknown's three and
 * IInspectable's three slots come first, then the interface's own methods in
 * the order Windows declares them (KeyCredentialManager's statics: IsSupportedAsync,
 * RenewAttestationAsync, RequestCreateAsync, OpenAsync, DeleteAsync; KeyCredential:
 * Name, RetrievePublicKey, RetrievePublicKey with a blob type, RequestSignAsync).
 */
function bindHelloKeys(): WindowsHelloApi {
  const combase = koffi.load("combase.dll");
  const ole = koffi.load("ole32.dll");
  const voidPtrPtr = koffi.pointer(koffi.pointer("void"));
  const roInitialize = combase.func("RoInitialize", "int32", ["uint32"]);
  const createString = combase.func("WindowsCreateString", "int32", [
    "str16",
    "uint32",
    koffi.out(voidPtrPtr),
  ]);
  const deleteString = combase.func("WindowsDeleteString", "int32", ["void *"]);
  const activationFactory = combase.func("RoGetActivationFactory", "int32", [
    "void *",
    "void *",
    koffi.out(voidPtrPtr),
  ]);
  const taskFree = ole.func("CoTaskMemFree", "void", ["void *"]);
  // i18n-exempt: C signatures koffi reads, never shown
  const SIGNATURES = {
    Release: "uint32 InfinitaryKeyRelease(void *self)",
    QueryInterface: "int32 InfinitaryKeyQueryInterface(void *self, void *iid, _Out_ void **out)",
    NoArgOperation: "int32 InfinitaryKeyNoArgOperation(void *self, _Out_ void **operation)",
    NamedOperation:
      "int32 InfinitaryKeyNamedOperation(void *self, void *name, _Out_ void **operation)",
    CreateOperation:
      "int32 InfinitaryKeyCreateOperation(void *self, void *name, int32 option, _Out_ void **operation)",
    SignOperation:
      "int32 InfinitaryKeySignOperation(void *self, void *data, _Out_ void **operation)",
    GetObject: "int32 InfinitaryKeyGetObject(void *self, _Out_ void **out)",
    GetInt: "int32 InfinitaryKeyGetInt(void *self, _Out_ int32 *out)",
    GetBool: "int32 InfinitaryKeyGetBool(void *self, _Out_ uint8 *out)",
    PublicKey: "int32 InfinitaryKeyPublicKey(void *self, int32 blobType, _Out_ void **buffer)",
    FromBytes:
      "int32 InfinitaryKeyFromBytes(void *self, uint32 size, void *bytes, _Out_ void **buffer)",
    ToBytes:
      "int32 InfinitaryKeyToBytes(void *self, void *buffer, _Out_ uint32 *size, _Out_ void **bytes)",
    GetStatus: "int32 InfinitaryKeyGetStatus(void *self, _Out_ int32 *status)",
    Close: "int32 InfinitaryKeyClose(void *self)",
  };
  const Release = koffi.proto(SIGNATURES.Release);
  const QueryInterface = koffi.proto(SIGNATURES.QueryInterface);
  const NoArgOperation = koffi.proto(SIGNATURES.NoArgOperation);
  const NamedOperation = koffi.proto(SIGNATURES.NamedOperation);
  const CreateOperation = koffi.proto(SIGNATURES.CreateOperation);
  const SignOperation = koffi.proto(SIGNATURES.SignOperation);
  const GetObject = koffi.proto(SIGNATURES.GetObject);
  const GetInt = koffi.proto(SIGNATURES.GetInt);
  const GetBool = koffi.proto(SIGNATURES.GetBool);
  const PublicKey = koffi.proto(SIGNATURES.PublicKey);
  const FromBytes = koffi.proto(SIGNATURES.FromBytes);
  const ToBytes = koffi.proto(SIGNATURES.ToBytes);
  const GetStatus = koffi.proto(SIGNATURES.GetStatus);
  const Close = koffi.proto(SIGNATURES.Close);

  const method = (object: unknown, slot: number) =>
    (koffi.decode(koffi.decode(object, "void *"), koffi.array("void *", slot + 1)) as unknown[])[
      slot
    ];
  const release = (object: unknown) => {
    if (object != null) koffi.call(method(object, 2), Release, object);
  };
  const failed = (hr: number) => hr < 0;
  const hstring = (text: string) => {
    const out: [unknown] = [null];
    if (failed(createString(text, text.length, out) as number)) throw new Error("no HSTRING");
    return out[0];
  };
  const factory = (className: string, iid: string) => {
    // The app's main thread already joined COM; this only makes sure.
    roInitialize(0);
    const name = hstring(className);
    try {
      const out: [unknown] = [null];
      const hr = activationFactory(name, guid(iid), out) as number;
      if (failed(hr) || out[0] == null) throw new Error(`no factory: ${hr}`);
      return out[0];
    } finally {
      deleteString(name);
    }
  };
  /** Wait for an operation to end; the operation is released after `read` took its results. */
  const settle = <T>(operation: unknown, read: (operation: unknown) => T, otherwise: T) =>
    new Promise<T>((resolve) => {
      const info: [unknown] = [null];
      if (
        failed(
          koffi.call(method(operation, 0), QueryInterface, operation, guid(IID.asyncInfo), info),
        )
      ) {
        release(operation);
        return resolve(otherwise);
      }
      const finish = (answer: T) => {
        koffi.call(method(info[0], 10), Close, info[0]);
        release(info[0]);
        release(operation);
        resolve(answer);
      };
      const poll = () => {
        const status = [ASYNC.started];
        if (failed(koffi.call(method(info[0], 7), GetStatus, info[0], status)))
          return finish(otherwise);
        if (status[0] === ASYNC.started) return void setTimeout(poll, POLL_MS);
        if (status[0] !== ASYNC.completed) return finish(otherwise);
        let answer = otherwise;
        try {
          answer = read(operation);
        } catch {
          // An answer Windows could not hand over is no answer.
        }
        finish(answer);
      };
      poll();
    });
  /** `IAsyncOperation<T>.GetResults` for an object result, which the caller releases. */
  const objectResult = (operation: unknown) => {
    const out: [unknown] = [null];
    const hr = koffi.call(method(operation, 8), GetObject, operation, out) as number;
    return failed(hr) ? null : out[0];
  };
  const intOf = (object: unknown, slot: number) => {
    const out = [-1];
    const hr = koffi.call(method(object, slot), GetInt, object, out) as number;
    return failed(hr) ? HELLO_KEY_STATUS.unknownError : (out[0] as number);
  };
  const bytesOf = (buffer: unknown): Buffer | undefined => {
    const statics = factory("Windows.Security.Cryptography.CryptographicBuffer", IID.bufferStatics);
    try {
      const size = [0];
      const bytes: [unknown] = [null];
      const hr = koffi.call(method(statics, 10), ToBytes, statics, buffer, size, bytes) as number;
      if (failed(hr) || bytes[0] == null) return undefined;
      try {
        return Buffer.from(koffi.decode(bytes[0], koffi.array("uint8", size[0] as number)));
      } finally {
        taskFree(bytes[0]);
      }
    } finally {
      release(statics);
    }
  };
  const bufferOf = (data: Buffer): unknown => {
    const statics = factory("Windows.Security.Cryptography.CryptographicBuffer", IID.bufferStatics);
    try {
      const out: [unknown] = [null];
      const hr = koffi.call(
        method(statics, 9),
        FromBytes,
        statics,
        data.length,
        data,
        out,
      ) as number;
      if (failed(hr) || out[0] == null) throw new Error(`no buffer: ${hr}`);
      return out[0];
    } finally {
      release(statics);
    }
  };
  const manager = () =>
    factory("Windows.Security.Credentials.KeyCredentialManager", IID.managerStatics);
  /** A started retrieval: the key's status, and with it the key's SPKI or a use of the key. */
  const retrieval = <T>(
    start: (statics: unknown, out: [unknown]) => number,
    withKey: (credential: unknown) => T,
    unknown: T,
    status: (status: number) => T,
  ): Promise<T> => {
    let operation: unknown = null;
    try {
      const statics = manager();
      try {
        const out: [unknown] = [null];
        if (!failed(start(statics, out))) operation = out[0];
      } finally {
        release(statics);
      }
    } catch {
      return Promise.resolve(unknown);
    }
    if (operation == null) return Promise.resolve(unknown);
    return settle(
      operation,
      (done) => {
        const result = objectResult(done);
        if (result == null) return unknown;
        try {
          const state = intOf(result, 7);
          if (state !== HELLO_KEY_STATUS.success) return status(state);
          const credential: [unknown] = [null];
          if (failed(koffi.call(method(result, 6), GetObject, result, credential) as number))
            return unknown;
          try {
            return withKey(credential[0]);
          } finally {
            release(credential[0]);
          }
        } finally {
          release(result);
        }
      },
      unknown,
    );
  };
  const publicKeyOf = (credential: unknown): HelloKeyAnswer => {
    const buffer: [unknown] = [null];
    const hr = koffi.call(
      method(credential, 8),
      PublicKey,
      credential,
      SPKI_BLOB,
      buffer,
    ) as number;
    if (failed(hr) || buffer[0] == null) return { status: HELLO_KEY_STATUS.unknownError };
    try {
      const publicKey = bytesOf(buffer[0]);
      return publicKey
        ? { status: HELLO_KEY_STATUS.success, publicKey }
        : { status: HELLO_KEY_STATUS.unknownError };
    } finally {
      release(buffer[0]);
    }
  };
  const unknownKey: HelloKeyAnswer = { status: HELLO_KEY_STATUS.unknownError };

  return {
    supported: async () => {
      try {
        const statics = manager();
        let operation: unknown = null;
        try {
          const out: [unknown] = [null];
          const hr = koffi.call(method(statics, 6), NoArgOperation, statics, out) as number;
          if (!failed(hr)) operation = out[0];
        } finally {
          release(statics);
        }
        if (operation == null) return undefined;
        return await settle<boolean | undefined>(
          operation,
          (done) => {
            const out = [0];
            const hr = koffi.call(method(done, 8), GetBool, done, out) as number;
            return failed(hr) ? undefined : out[0] !== 0;
          },
          undefined,
        );
      } catch {
        return undefined;
      }
    },
    open: async (name) => {
      const text = hstring(name);
      return retrieval<HelloKeyAnswer>(
        (statics, out) => koffi.call(method(statics, 9), NamedOperation, statics, text, out),
        publicKeyOf,
        unknownKey,
        (status) => ({ status }),
      ).finally(() => deleteString(text));
    },
    create: async (name) => {
      const text = hstring(name);
      return retrieval<HelloKeyAnswer>(
        (statics, out) =>
          koffi.call(method(statics, 8), CreateOperation, statics, text, REPLACE_EXISTING, out),
        publicKeyOf,
        unknownKey,
        (status) => ({ status }),
      ).finally(() => deleteString(text));
    },
    sign: async (name, data) => {
      const text = hstring(name);
      type Signed = { status: number; signature?: Buffer };
      const unknownSign: Signed = { status: HELLO_KEY_STATUS.unknownError };
      try {
        // Opening the key asks nothing; only its signature asks Windows Hello.
        const started = await retrieval<{ operation: unknown } | Signed>(
          (statics, out) => koffi.call(method(statics, 9), NamedOperation, statics, text, out),
          (credential) => {
            const buffer = bufferOf(data);
            try {
              const out: [unknown] = [null];
              const hr = koffi.call(
                method(credential, 9),
                SignOperation,
                credential,
                buffer,
                out,
              ) as number;
              return failed(hr) || out[0] == null ? unknownSign : { operation: out[0] };
            } finally {
              release(buffer);
            }
          },
          unknownSign,
          (status) => ({ status }),
        );
        if (!("operation" in started)) return started;
        return await settle<Signed>(
          started.operation,
          (done) => {
            const result = objectResult(done);
            if (result == null) return unknownSign;
            try {
              const status = intOf(result, 7);
              if (status !== HELLO_KEY_STATUS.success) return { status };
              const buffer: [unknown] = [null];
              if (failed(koffi.call(method(result, 6), GetObject, result, buffer) as number))
                return unknownSign;
              try {
                const signature = bytesOf(buffer[0]);
                return signature ? { status, signature } : unknownSign;
              } finally {
                release(buffer[0]);
              }
            } finally {
              release(result);
            }
          },
          unknownSign,
        );
      } finally {
        deleteString(text);
      }
    },
  };
}

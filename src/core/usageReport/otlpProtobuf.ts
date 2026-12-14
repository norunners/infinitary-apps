import type { OtlpSignal } from "./usageReportFormats";

/**
 * The usage report's OTLP JSON bodies (`usageReportFormats.ts`) written as
 * OTLP's binary Export requests, the bytes OTLP/gRPC and OTLP/HTTP with
 * protobuf carry (docs/usage-report.md, "Sending").
 *
 * Each message is a table of field numbers and wire shapes taken from
 * opentelemetry-proto (`opentelemetry/proto/{common,resource,logs,metrics,trace}/v1`
 * and the three collector services' Export requests). OTLP's JSON mapping
 * names each field in lowerCamelCase, writes trace and span ids as hex and
 * 64-bit integers as decimal strings; those become bytes and numbers here.
 * A field the table does not name throws rather than going out unwritten, so
 * a new body field cannot reach a collector silently wrong.
 */

/** A body the table cannot write: a fault in the body, never in the collector or the network. */
export class OtlpTableError extends Error {
  override name = "OtlpTableError";
}

type Scalar =
  | "string"
  | "hexBytes"
  | "bool"
  | "int64"
  | "enum"
  | "fixed64"
  | "sfixed64"
  | "fixed32"
  | "double"
  | "packedFixed64"
  | "packedDouble";

type Shape = Scalar | { message: string; repeated?: true };

// i18n-exempt: protobuf message names from opentelemetry-proto, never shown to a person
const MESSAGES: Record<string, Record<string, [number, Shape]>> = {
  AnyValue: {
    stringValue: [1, "string"],
    boolValue: [2, "bool"],
    intValue: [3, "int64"],
    doubleValue: [4, "double"],
    arrayValue: [5, { message: "ArrayValue" }],
    kvlistValue: [6, { message: "KeyValueList" }],
  },
  ArrayValue: { values: [1, { message: "AnyValue", repeated: true }] },
  KeyValueList: { values: [1, { message: "KeyValue", repeated: true }] },
  KeyValue: { key: [1, "string"], value: [2, { message: "AnyValue" }] },
  InstrumentationScope: {
    name: [1, "string"],
    version: [2, "string"],
    attributes: [3, { message: "KeyValue", repeated: true }],
  },
  Resource: { attributes: [1, { message: "KeyValue", repeated: true }] },

  ExportLogsServiceRequest: { resourceLogs: [1, { message: "ResourceLogs", repeated: true }] },
  ResourceLogs: {
    resource: [1, { message: "Resource" }],
    scopeLogs: [2, { message: "ScopeLogs", repeated: true }],
    schemaUrl: [3, "string"],
  },
  ScopeLogs: {
    scope: [1, { message: "InstrumentationScope" }],
    logRecords: [2, { message: "LogRecord", repeated: true }],
    schemaUrl: [3, "string"],
  },
  LogRecord: {
    timeUnixNano: [1, "fixed64"],
    severityNumber: [2, "enum"],
    severityText: [3, "string"],
    body: [5, { message: "AnyValue" }],
    attributes: [6, { message: "KeyValue", repeated: true }],
    flags: [8, "fixed32"],
    traceId: [9, "hexBytes"],
    spanId: [10, "hexBytes"],
    observedTimeUnixNano: [11, "fixed64"],
    eventName: [12, "string"],
  },

  ExportMetricsServiceRequest: {
    resourceMetrics: [1, { message: "ResourceMetrics", repeated: true }],
  },
  ResourceMetrics: {
    resource: [1, { message: "Resource" }],
    scopeMetrics: [2, { message: "ScopeMetrics", repeated: true }],
    schemaUrl: [3, "string"],
  },
  ScopeMetrics: {
    scope: [1, { message: "InstrumentationScope" }],
    metrics: [2, { message: "Metric", repeated: true }],
    schemaUrl: [3, "string"],
  },
  Metric: {
    name: [1, "string"],
    description: [2, "string"],
    unit: [3, "string"],
    gauge: [5, { message: "Gauge" }],
    sum: [7, { message: "Sum" }],
    histogram: [9, { message: "Histogram" }],
  },
  Gauge: {
    dataPoints: [1, { message: "NumberDataPoint", repeated: true }],
  },
  Sum: {
    dataPoints: [1, { message: "NumberDataPoint", repeated: true }],
    aggregationTemporality: [2, "enum"],
    isMonotonic: [3, "bool"],
  },
  NumberDataPoint: {
    startTimeUnixNano: [2, "fixed64"],
    timeUnixNano: [3, "fixed64"],
    asDouble: [4, "double"],
    asInt: [6, "sfixed64"],
    attributes: [7, { message: "KeyValue", repeated: true }],
  },
  Histogram: {
    dataPoints: [1, { message: "HistogramDataPoint", repeated: true }],
    aggregationTemporality: [2, "enum"],
  },
  HistogramDataPoint: {
    startTimeUnixNano: [2, "fixed64"],
    timeUnixNano: [3, "fixed64"],
    count: [4, "fixed64"],
    sum: [5, "double"],
    bucketCounts: [6, "packedFixed64"],
    explicitBounds: [7, "packedDouble"],
    attributes: [9, { message: "KeyValue", repeated: true }],
    min: [11, "double"],
    max: [12, "double"],
  },

  ExportTraceServiceRequest: { resourceSpans: [1, { message: "ResourceSpans", repeated: true }] },
  ResourceSpans: {
    resource: [1, { message: "Resource" }],
    scopeSpans: [2, { message: "ScopeSpans", repeated: true }],
    schemaUrl: [3, "string"],
  },
  ScopeSpans: {
    scope: [1, { message: "InstrumentationScope" }],
    spans: [2, { message: "Span", repeated: true }],
    schemaUrl: [3, "string"],
  },
  Span: {
    traceId: [1, "hexBytes"],
    spanId: [2, "hexBytes"],
    parentSpanId: [4, "hexBytes"],
    name: [5, "string"],
    kind: [6, "enum"],
    startTimeUnixNano: [7, "fixed64"],
    endTimeUnixNano: [8, "fixed64"],
    attributes: [9, { message: "KeyValue", repeated: true }],
    status: [15, { message: "Status" }],
  },
  Status: { message: [2, "string"], code: [3, "enum"] },
};

const REQUEST: Record<OtlpSignal, string> = {
  logs: "ExportLogsServiceRequest",
  metrics: "ExportMetricsServiceRequest",
  traces: "ExportTraceServiceRequest",
};

const WIRE = { varint: 0, fixed64: 1, bytes: 2, fixed32: 5 } as const;

class Writer {
  private readonly parts: Buffer[] = [];
  private size = 0;

  push(part: Buffer): void {
    this.parts.push(part);
    this.size += part.length;
  }

  varint(value: bigint): void {
    const bytes: number[] = [];
    // A negative int64 is written as its 64-bit two's complement: ten bytes.
    let left = BigInt.asUintN(64, value);
    while (left >= 0x80n) {
      bytes.push(Number(left & 0x7fn) | 0x80);
      left >>= 7n;
    }
    bytes.push(Number(left));
    this.push(Buffer.from(bytes));
  }

  tag(field: number, wire: number): void {
    this.varint(BigInt((field << 3) | wire));
  }

  delimited(field: number, bytes: Buffer): void {
    this.tag(field, WIRE.bytes);
    this.varint(BigInt(bytes.length));
    this.push(bytes);
  }

  done(): Buffer {
    return Buffer.concat(this.parts, this.size);
  }
}

/** OTLP JSON writes a 64-bit integer as a decimal string, and a small one may come as a number. */
function integer(value: unknown, where: string): bigint {
  if (typeof value === "number" && Number.isInteger(value)) return BigInt(value);
  if (typeof value === "string" && /^-?\d+$/.test(value)) return BigInt(value);
  throw new OtlpTableError(`${where} is not an integer`);
}

function fixed64(value: bigint): Buffer {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64LE(BigInt.asUintN(64, value));
  return bytes;
}

function double(value: unknown, where: string): Buffer {
  if (typeof value !== "number") throw new OtlpTableError(`${where} is not a number`);
  const bytes = Buffer.alloc(8);
  bytes.writeDoubleLE(value);
  return bytes;
}

function writeScalar(out: Writer, field: number, shape: Scalar, value: unknown, where: string) {
  switch (shape) {
    case "string":
      if (typeof value !== "string") throw new OtlpTableError(`${where} is not a string`);
      out.delimited(field, Buffer.from(value, "utf8"));
      return;
    case "hexBytes":
      if (typeof value !== "string" || !/^(?:[\da-f]{2})*$/i.test(value))
        throw new OtlpTableError(`${where} is not hex`);
      out.delimited(field, Buffer.from(value, "hex"));
      return;
    case "bool":
      if (typeof value !== "boolean") throw new OtlpTableError(`${where} is not a boolean`);
      out.tag(field, WIRE.varint);
      out.varint(value ? 1n : 0n);
      return;
    case "int64":
    case "enum":
      out.tag(field, WIRE.varint);
      out.varint(integer(value, where));
      return;
    case "fixed64":
    case "sfixed64":
      out.tag(field, WIRE.fixed64);
      out.push(fixed64(integer(value, where)));
      return;
    case "fixed32": {
      const bytes = Buffer.alloc(4);
      bytes.writeUInt32LE(Number(integer(value, where)));
      out.tag(field, WIRE.fixed32);
      out.push(bytes);
      return;
    }
    case "double":
      out.tag(field, WIRE.fixed64);
      out.push(double(value, where));
      return;
    case "packedFixed64":
    case "packedDouble": {
      if (!Array.isArray(value)) throw new OtlpTableError(`${where} is not a list`);
      out.delimited(
        field,
        Buffer.concat(
          value.map((item, at) =>
            shape === "packedDouble"
              ? double(item, `${where}[${at}]`)
              : fixed64(integer(item, `${where}[${at}]`)),
          ),
        ),
      );
      return;
    }
  }
}

function writeMessage(type: string, value: unknown): Buffer {
  const fields = MESSAGES[type];
  if (!fields) throw new OtlpTableError(`${type} is not an OTLP message here`);
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new OtlpTableError(`${type} is not an object`);
  const out = new Writer();
  for (const [name, item] of Object.entries(value)) {
    if (item === undefined) continue;
    const field = fields[name];
    if (!field) throw new OtlpTableError(`${type}.${name} is not in the OTLP table`);
    const [number, shape] = field;
    if (typeof shape === "string") {
      writeScalar(out, number, shape, item, `${type}.${name}`);
      continue;
    }
    if (shape.repeated && !Array.isArray(item))
      throw new OtlpTableError(`${type}.${name} is not a list`);
    for (const one of shape.repeated ? (item as unknown[]) : [item])
      out.delimited(number, writeMessage(shape.message, one));
  }
  return out.done();
}

/** One signal's OTLP JSON body as its binary Export request. */
export function otlpProtobuf(signal: OtlpSignal, body: unknown): Buffer {
  return writeMessage(REQUEST[signal], body);
}

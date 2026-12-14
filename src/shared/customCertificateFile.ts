/**
 * A chosen certificate file's bytes as the text the core's review reads:
 * PEM text as it is, and a binary DER certificate (Windows' default .cer
 * export) as one PEM block. The core still decides what the file holds.
 */
export function customCertificateText(bytes: Uint8Array): string {
  // A UTF-16 export opens with its byte order mark.
  if (bytes[0] === 0xff && bytes[1] === 0xfe)
    return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff)
    return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  // DER opens with an ASN.1 SEQUENCE (0x30) whose long length byte has its
  // top bit set; text opening with "0" never follows it with such a byte.
  if (bytes[0] === 0x30 && (bytes[1] ?? 0) >= 0x80) return derAsPem(bytes);
  return new TextDecoder("utf-8").decode(bytes);
}

function derAsPem(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const lines = btoa(binary).match(/.{1,64}/g) ?? [];
  return `-----BEGIN CERTIFICATE-----\n${lines.join("\n")}\n-----END CERTIFICATE-----\n`;
}

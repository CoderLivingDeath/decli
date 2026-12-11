import type { CodecName } from "@decli/codecs";

/** Media type JSONL-потока; остаётся ответом по умолчанию. */
export const NDJSON_MEDIA_TYPE = "application/x-ndjson";
/** Media type CBOR-последовательности. */
export const CBOR_SEQ_MEDIA_TYPE = "application/cbor-seq";
/** Media type YAML-потока документов. */
export const YAML_MEDIA_TYPE = "application/yaml";

export function mediaType(header: string | null): string {
  return (header ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
}

/** Content-Type задаёт кодек тела запроса, если он поддержан. */
export function codecFromContentType(header: string | null): CodecName | undefined {
  switch (mediaType(header)) {
    case NDJSON_MEDIA_TYPE:
      return "jsonl";
    case CBOR_SEQ_MEDIA_TYPE:
      return "cbor";
    case YAML_MEDIA_TYPE:
      return "yaml";
    default:
      return undefined;
  }
}

export function acceptRanges(header: string | null): string[] {
  if (header === null || header.trim() === "") {
    return [];
  }

  return header
    .split(",")
    .map((item) => item.split(";")[0]?.trim().toLowerCase() ?? "");
}

/**
 * Кодек ответа из Accept. Пустой заголовок и wildcard означают JSONL;
 * SSE выбирается отдельно HTTP-привязкой.
 */
export function codecFromAccept(header: string | null): CodecName | undefined {
  const values = acceptRanges(header);

  if (values.length === 0) {
    return "jsonl";
  }
  if (values.includes(CBOR_SEQ_MEDIA_TYPE)) {
    return "cbor";
  }
  if (values.includes(YAML_MEDIA_TYPE)) {
    return "yaml";
  }
  if (
    values.includes(NDJSON_MEDIA_TYPE) ||
    values.includes("application/*") ||
    values.includes("*/*")
  ) {
    return "jsonl";
  }

  return undefined;
}

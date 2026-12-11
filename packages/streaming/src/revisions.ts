import type { CommandSpec } from "@decli/schema";
import type { ScriptRef } from "./lifecycle";
import type { SealedScript } from "./registry";

/** Политика проверки подписи ревизии, задаваемая хостом. */
export type SignaturePolicy = "ignore" | "require";

/** Метаданные, покрываемые digest ревизии. */
export interface RevisionMetadata {
  readonly streamId: string;
  readonly protocolVersion: string;
  readonly commandId: string;
  readonly name: string;
}

/** Отсоединённая Ed25519-подпись digest в base64url. */
export interface RevisionSignature {
  readonly keyId: string;
  readonly value: string;
}

/** Содержимое, из которого вычисляется digest ревизии. */
export interface RevisionContent {
  readonly metadata: RevisionMetadata;
  readonly spec: CommandSpec;
  readonly scripts: readonly SealedScript[];
  /** Привязка handler из `command.bind`; в digest не входит (design D7). */
  readonly handler?: ScriptRef;
  readonly validate?: ScriptRef;
}

/** Вход коммита: содержимое, declared digest и подпись. */
export interface RevisionInput extends RevisionContent {
  readonly digest?: string;
  readonly signature?: RevisionSignature;
}

/** Неизменяемая ревизия; digest является её идентификатором. */
export interface Revision extends RevisionContent {
  readonly commandId: string;
  readonly name: string;
  readonly digest: string;
  readonly signature?: RevisionSignature;
}

export type RevisionErrorCode =
  | "revision_digest_mismatch"
  | "revision_signature_required"
  | "revision_key_unknown"
  | "revision_signature_invalid"
  | "revision_unknown";

/** Детали ошибки ревизии для `stream.error`. */
export interface RevisionErrorDetails {
  readonly commandId?: string;
  readonly expected?: string;
}

/** Ошибка digest, подписи или разрешения ревизии. */
export class RevisionError extends Error {
  readonly code: RevisionErrorCode;
  readonly details: RevisionErrorDetails;

  constructor(
    code: RevisionErrorCode,
    message: string,
    details: RevisionErrorDetails = {},
  ) {
    super(message);
    this.name = "RevisionError";
    this.code = code;
    this.details = details;
  }

  toJSON(): { code: RevisionErrorCode; message: string } & RevisionErrorDetails {
    return { code: this.code, message: this.message, ...this.details };
  }
}

export interface RevisionStoreOptions {
  readonly signaturePolicy?: SignaturePolicy;
  readonly trustedKeys?: Readonly<Record<string, Uint8Array>>;
}

/** Компактный JSON: ключи отсортированы по code point, массивы сохраняют порядок. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }

  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort(compareCodePoints);

    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(",")}}`;
  }

  if (typeof value === "number" && !Number.isFinite(value)) {
    throw new TypeError("non-finite numbers are not representable in canonical JSON");
  }

  const encoded = JSON.stringify(value);

  if (encoded === undefined) {
    throw new TypeError(`${typeof value} is not representable in canonical JSON`);
  }

  return encoded;
}

/** Digest запечатанного скрипта для `script.seal`. */
export function scriptDigest(source: string): string {
  return `sha256:${sha256Hex(source)}`;
}

/** Digest ревизии: canonical JSON над spec, хешами скриптов и метаданными. */
export function revisionDigest(content: RevisionContent): string {
  const scripts = [...content.scripts]
    .sort((left, right) => compareCodePoints(left.scriptId, right.scriptId))
    .map((script) => ({
      scriptId: script.scriptId,
      language: script.language,
      sha256: sha256Hex(script.source),
    }));

  const body = {
    commandId: content.metadata.commandId,
    metadata: content.metadata,
    scripts,
    spec: content.spec,
  };

  return `sha256:${sha256Hex(canonicalJson(body))}`;
}

/** Сравнивает declared digest с вычисленным; расхождение — `revision_digest_mismatch`. */
export function assertDigest(
  computed: string,
  declared: string | undefined,
  commandId?: string,
): void {
  if (declared === undefined || declared === computed) {
    return;
  }

  throw new RevisionError(
    "revision_digest_mismatch",
    `declared digest ${declared} does not match ${computed}`,
    {
      ...(commandId === undefined ? {} : { commandId }),
      expected: computed,
    },
  );
}

/**
 * Хранит неизменяемые ревизии по digest.
 * Коммит проверяет содержимое и подпись до регистрации, поэтому отказ не меняет latest.
 */
export class RevisionStore {
  readonly signaturePolicy: SignaturePolicy;
  readonly #trustedKeys: Readonly<Record<string, Uint8Array>>;
  readonly #latest = new Map<string, Revision>();
  readonly #digests = new Map<string, Revision>();
  readonly #history = new Map<string, Revision[]>();

  constructor(options: RevisionStoreOptions = {}) {
    this.signaturePolicy = options.signaturePolicy ?? "ignore";
    this.#trustedKeys = options.trustedKeys ?? {};
  }

  /** Коммитит ревизию; при любом отказе store остаётся прежним. */
  async commit(input: RevisionInput): Promise<Revision> {
    const digest = revisionDigest(input);
    assertDigest(digest, input.digest, input.metadata.commandId);

    if (this.signaturePolicy === "require") {
      await verifyRevisionSignature(input, digest, input.signature, this.#trustedKeys);
    }

    const revision = freezeRevision(input, digest, input.signature);
    const history = this.#history.get(revision.commandId) ?? [];
    history.push(revision);
    this.#history.set(revision.commandId, history);
    this.#latest.set(revision.commandId, revision);
    this.#digests.set(revision.digest, revision);

    return revision;
  }

  /** Ссылка — `latest` или явный `sha256:...`; неизвестная ссылка — `undefined`. */
  resolve(commandId: string, reference = "latest"): Revision | undefined {
    if (reference === "latest") {
      return this.#latest.get(commandId);
    }

    const revision = this.#digests.get(reference);

    return revision?.commandId === commandId ? revision : undefined;
  }

  /** Все ревизии команды в порядке коммита. */
  revisions(commandId: string): readonly Revision[] {
    return this.#history.get(commandId) ?? [];
  }

  /** Повторно хеширует сохранённые байты и проверяет подпись по политике. */
  async verify(revision: Revision): Promise<Revision> {
    const digest = revisionDigest(revision);

    if (digest !== revision.digest) {
      throw new RevisionError(
        "revision_digest_mismatch",
        `revision content does not match ${revision.digest}`,
        { commandId: revision.commandId, expected: revision.digest },
      );
    }

    if (this.signaturePolicy === "require") {
      await verifyRevisionSignature(
        revision,
        revision.digest,
        revision.signature,
        this.#trustedKeys,
      );
    }

    return revision;
  }

  /** Возвращает проверенную ревизию для запуска; дальнейшие коммиты её не меняют. */
  async pin(commandId: string, reference = "latest"): Promise<Revision> {
    const revision = this.resolve(commandId, reference);

    if (revision === undefined) {
      throw new RevisionError(
        "revision_unknown",
        `revision "${reference}" is not committed for command "${commandId}"`,
        { commandId },
      );
    }

    return this.verify(revision);
  }
}

function compareCodePoints(left: string, right: string): number {
  const a = [...left];
  const b = [...right];
  const length = Math.min(a.length, b.length);

  for (let index = 0; index < length; index += 1) {
    const difference = a[index]!.codePointAt(0)! - b[index]!.codePointAt(0)!;

    if (difference !== 0) {
      return difference;
    }
  }

  return a.length - b.length;
}

function sha256Hex(value: string | Uint8Array): string {
  return new Bun.CryptoHasher("sha256").update(value).digest("hex");
}

async function verifyRevisionSignature(
  content: RevisionContent,
  digest: string,
  signature: RevisionSignature | undefined,
  trustedKeys: Readonly<Record<string, Uint8Array>>,
): Promise<void> {
  const commandId = content.metadata.commandId;

  if (signature === undefined) {
    throw new RevisionError(
      "revision_signature_required",
      `revision ${digest} is not signed`,
      { commandId },
    );
  }

  const publicKey = trustedKeys[signature.keyId];

  if (publicKey === undefined) {
    throw new RevisionError(
      "revision_key_unknown",
      `signing key "${signature.keyId}" is not trusted`,
      { commandId },
    );
  }

  if (!(await verifyEd25519(publicKey, digest, signature.value))) {
    throw new RevisionError(
      "revision_signature_invalid",
      `signature for ${digest} does not verify`,
      { commandId },
    );
  }
}

/** Ed25519-подпись покрывает ASCII-байты digest, значение — base64url. */
async function verifyEd25519(
  publicKey: Uint8Array,
  digest: string,
  signature: string,
): Promise<boolean> {
  try {
    const key = (await crypto.subtle.importKey(
      "raw",
      publicKey as never,
      { name: "Ed25519" } as never,
      false,
      ["verify"] as never,
    )) as CryptoKey;

    return (await crypto.subtle.verify(
      "Ed25519" as never,
      key,
      new Uint8Array(Buffer.from(signature, "base64url")) as never,
      new TextEncoder().encode(digest) as never,
    )) as boolean;
  } catch {
    return false;
  }
}

function freezeRevision(
  content: RevisionContent,
  digest: string,
  signature?: RevisionSignature,
): Revision {
  const metadata = { ...content.metadata };
  const spec = JSON.parse(JSON.stringify(content.spec)) as CommandSpec;
  const scripts = content.scripts.map(({ scriptId, language, source }) => ({
    scriptId,
    language,
    source,
  }));

  return deepFreeze({
    commandId: metadata.commandId,
    name: metadata.name,
    digest,
    metadata,
    spec,
    scripts,
    ...(content.handler === undefined ? {} : { handler: { ...content.handler } }),
    ...(content.validate === undefined ? {} : { validate: { ...content.validate } }),
    ...(signature === undefined ? {} : { signature: { ...signature } }),
  });
}

function deepFreeze<T>(value: T): T {
  if (Array.isArray(value)) {
    value.forEach(deepFreeze);
    return Object.freeze(value) as T;
  }

  if (typeof value === "object" && value !== null) {
    Object.values(value).forEach(deepFreeze);
    return Object.freeze(value) as T;
  }

  return value;
}

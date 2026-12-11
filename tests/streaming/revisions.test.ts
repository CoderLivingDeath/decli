import { describe, expect, test } from "bun:test";
import {
  RevisionError,
  RevisionStore,
  assertDigest,
  canonicalJson,
  revisionDigest,
  scriptDigest,
  type Revision,
  type RevisionContent,
  type RevisionMetadata,
  type RevisionSignature,
  type SealedScript,
} from "../../packages/streaming/src";

const SCRIPT: SealedScript = {
  scriptId: "main",
  language: "ts",
  source: 'export function run(): number {\n  return 0;\n}\n',
};

const METADATA: RevisionMetadata = {
  streamId: "stream-1",
  protocolVersion: "1.0.0",
  commandId: "status",
  name: "status",
};

interface ContentOptions {
  readonly description?: string;
  readonly source?: string;
  readonly metadata?: Partial<RevisionMetadata>;
  readonly scripts?: readonly SealedScript[];
}

function content(options: ContentOptions = {}): RevisionContent {
  return {
    metadata: { ...METADATA, ...options.metadata },
    spec: { description: options.description ?? "Show status" },
    scripts: options.scripts ?? [{ ...SCRIPT, source: options.source ?? SCRIPT.source }],
  };
}

async function rejection(promise: Promise<unknown>): Promise<RevisionError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof RevisionError) {
      return error;
    }

    throw error;
  }

  throw new Error("expected the promise to reject");
}

function thrown(run: () => unknown): RevisionError {
  try {
    run();
  } catch (error) {
    if (error instanceof RevisionError) {
      return error;
    }

    throw error;
  }

  throw new Error("expected the call to throw");
}

interface KeyPair {
  readonly keyId: string;
  readonly publicKey: Uint8Array;
  readonly privateKey: CryptoKey;
}

let keyPair: KeyPair | undefined;

async function releaseKey(): Promise<KeyPair> {
  if (keyPair !== undefined) {
    return keyPair;
  }

  const pair = (await crypto.subtle.generateKey(
    { name: "Ed25519" } as never,
    true,
    ["sign", "verify"] as never,
  )) as CryptoKeyPair;
  const raw = await crypto.subtle.exportKey("raw", pair.publicKey);

  keyPair = {
    keyId: "release",
    publicKey: new Uint8Array(raw),
    privateKey: pair.privateKey,
  };

  return keyPair;
}

async function sign(key: KeyPair, digest: string): Promise<RevisionSignature> {
  const signature = await crypto.subtle.sign(
    "Ed25519" as never,
    key.privateKey,
    new TextEncoder().encode(digest) as never,
  );

  return {
    keyId: key.keyId,
    value: Buffer.from(new Uint8Array(signature)).toString("base64url"),
  };
}

describe("canonical digest", () => {
  test("canonical JSON sorts keys and keeps array order", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 }, list: [3, 1] })).toBe(
      '{"a":{"c":3,"d":2},"b":1,"list":[3,1]}',
    );
    expect(canonicalJson([{ b: 1, a: 2 }])).toBe('[{"a":2,"b":1}]');
  });

  test("the same content always yields the same sha256 identifier", () => {
    const first = revisionDigest(content());

    expect(first).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(revisionDigest(content())).toBe(first);
  });

  test("script order does not change the digest", () => {
    const other: SealedScript = {
      scriptId: "helper",
      language: "js",
      source: "export const value = 1;\n",
    };
    const first = revisionDigest(content({ scripts: [SCRIPT, other] }));
    const second = revisionDigest(content({ scripts: [other, SCRIPT] }));

    expect(second).toBe(first);
  });

  test("one changed script byte changes the digest", () => {
    const first = revisionDigest(content());

    expect(revisionDigest(content({ source: `${SCRIPT.source} ` }))).not.toBe(first);
    expect(
      revisionDigest(
        content({
          scripts: [{ ...SCRIPT, source: SCRIPT.source.replace("0", "1") }],
        }),
      ),
    ).not.toBe(first);
  });

  test("metadata changes the digest", () => {
    const first = revisionDigest(content());

    for (const metadata of [
      { streamId: "stream-2" },
      { protocolVersion: "1.1.0" },
      { commandId: "other" },
      { name: "other" },
    ]) {
      expect(revisionDigest(content({ metadata }))).not.toBe(first);
    }
  });

  test("a declared script digest is compared like a revision digest", () => {
    const digest = scriptDigest(SCRIPT.source);

    expect(digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(() => assertDigest(digest, digest)).not.toThrow();
    expect(() => assertDigest(digest, undefined)).not.toThrow();

    const error = thrown(() => assertDigest(digest, scriptDigest(`${SCRIPT.source} `), "status"));
    expect(error.code).toBe("revision_digest_mismatch");
    expect(error.details.commandId).toBe("status");
    expect(error.details.expected).toBe(digest);
  });
});

describe("revision store", () => {
  test("commit records an immutable revision addressable by digest", async () => {
    const store = new RevisionStore();
    const revision = await store.commit(content());

    expect(revision.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(revision.commandId).toBe("status");
    expect(revision.name).toBe("status");
    expect(revision.metadata).toEqual(METADATA);
    expect(revision.spec).toEqual({ description: "Show status" });
    expect(revision.scripts).toEqual([SCRIPT]);
    expect(store.resolve("status")).toBe(revision);
    expect(store.resolve("status", revision.digest)).toBe(revision);
    expect(store.resolve("status", `sha256:${"0".repeat(64)}`)).toBeUndefined();
    expect(store.revisions("status")).toEqual([revision]);

    expect(Object.isFrozen(revision)).toBe(true);
    expect(Object.isFrozen(revision.metadata)).toBe(true);
    expect(Object.isFrozen(revision.spec)).toBe(true);
    expect(Object.isFrozen(revision.scripts)).toBe(true);
    expect(Object.isFrozen(revision.scripts[0])).toBe(true);
  });

  test("a declared commit digest must match and a rejection keeps the previous revision", async () => {
    const store = new RevisionStore();
    const first = await store.commit(content());
    const computed = revisionDigest(content({ description: "Show status again" }));

    const accepted = await store.commit({
      ...content({ description: "Show status again" }),
      digest: computed,
    });

    expect(accepted.digest).toBe(computed);

    const error = await rejection(
      store.commit({
        ...content({ description: "Show status once more" }),
        digest: computed,
      }),
    );

    expect(error.code).toBe("revision_digest_mismatch");
    expect(error.details.commandId).toBe("status");
    expect(store.resolve("status")).toBe(accepted);
    expect(store.revisions("status")).toEqual([first, accepted]);
  });

  test("latest resolves to the newest revision while the earlier one stays addressable", async () => {
    const store = new RevisionStore();
    const first = await store.commit(content());
    const second = await store.commit(content({ description: "Show status again" }));

    expect(second.digest).not.toBe(first.digest);
    expect(store.resolve("status")).toBe(second);
    expect(store.resolve("status", first.digest)).toBe(first);
    expect(store.revisions("status")).toEqual([first, second]);
  });

  test("an unknown reference is refused without touching the store", async () => {
    const store = new RevisionStore();
    const revision = await store.commit(content());

    const error = await rejection(store.pin("status", `sha256:${"0".repeat(64)}`));

    expect(error.code).toBe("revision_unknown");
    expect(error.details.commandId).toBe("status");
    expect(store.resolve("status")).toBe(revision);
  });
});

describe("signature policy", () => {
  test("the default ignore policy accepts unsigned and unverified revisions", async () => {
    const store = new RevisionStore();
    const unsigned = await store.commit(content());

    expect(unsigned.signature).toBeUndefined();

    const withBogus = await store.commit({
      ...content({ description: "Show status with bogus signature" }),
      signature: { keyId: "ghost", value: "AAAA" },
    });

    expect(withBogus.signature).toEqual({ keyId: "ghost", value: "AAAA" });
    expect(await store.verify(withBogus)).toBe(withBogus);
  });

  test("require rejects an unsigned revision with revision_signature_required", async () => {
    const key = await releaseKey();
    const store = new RevisionStore({
      signaturePolicy: "require",
      trustedKeys: { [key.keyId]: key.publicKey },
    });

    const error = await rejection(store.commit(content()));

    expect(error.code).toBe("revision_signature_required");
    expect(store.resolve("status")).toBeUndefined();
    expect(store.revisions("status")).toEqual([]);
  });

  test("require rejects an unknown key with revision_key_unknown", async () => {
    const key = await releaseKey();
    const store = new RevisionStore({
      signaturePolicy: "require",
      trustedKeys: { [key.keyId]: key.publicKey },
    });

    const error = await rejection(
      store.commit({
        ...content(),
        signature: { keyId: "other", value: "AAAA" },
      }),
    );

    expect(error.code).toBe("revision_key_unknown");
  });

  test("require rejects a bad signature with revision_signature_invalid", async () => {
    const key = await releaseKey();
    const store = new RevisionStore({
      signaturePolicy: "require",
      trustedKeys: { [key.keyId]: key.publicKey },
    });

    const error = await rejection(
      store.commit({
        ...content(),
        signature: {
          keyId: key.keyId,
          value: Buffer.from(new Uint8Array(64)).toString("base64url"),
        },
      }),
    );

    expect(error.code).toBe("revision_signature_invalid");
  });

  test("a valid base64url signature over the ASCII digest is accepted", async () => {
    const key = await releaseKey();
    const store = new RevisionStore({
      signaturePolicy: "require",
      trustedKeys: { [key.keyId]: key.publicKey },
    });
    const digest = revisionDigest(content());
    const signature = await sign(key, digest);
    const revision = await store.commit({ ...content(), signature });

    expect(revision.signature).toEqual(signature);
    expect(signature.value).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(signature.value).not.toContain("=");
    expect(Buffer.from(signature.value, "base64url")).toHaveLength(64);

    const publicKey = (await crypto.subtle.importKey(
      "raw",
      key.publicKey as never,
      { name: "Ed25519" } as never,
      false,
      ["verify"] as never,
    )) as CryptoKey;
    const valid = (await crypto.subtle.verify(
      "Ed25519" as never,
      publicKey,
      new Uint8Array(Buffer.from(signature.value, "base64url")) as never,
      new TextEncoder().encode(digest) as never,
    )) as boolean;

    expect(valid).toBe(true);
    expect(await store.pin("status")).toBe(revision);
  });

  test("a rejected signature leaves the previous revision current", async () => {
    const key = await releaseKey();
    const store = new RevisionStore({
      signaturePolicy: "require",
      trustedKeys: { [key.keyId]: key.publicKey },
    });
    const first = await store.commit({
      ...content(),
      signature: await sign(key, revisionDigest(content())),
    });

    const error = await rejection(store.commit(content({ description: "Unsigned" })));

    expect(error.code).toBe("revision_signature_required");
    expect(store.resolve("status")).toBe(first);
    expect(store.revisions("status")).toEqual([first]);
  });
});

describe("execution verification and pinning", () => {
  test("verify re-hashes retained script bytes before execution", async () => {
    const store = new RevisionStore();
    const revision = await store.commit(content());
    const tampered: Revision = {
      ...revision,
      scripts: [{ ...revision.scripts[0]!, source: `${revision.scripts[0]!.source} ` }],
    };

    const error = await rejection(store.verify(tampered));

    expect(error.code).toBe("revision_digest_mismatch");
    expect(error.details.expected).toBe(revision.digest);
  });

  test("verify rejects tampered metadata and specification", async () => {
    const store = new RevisionStore();
    const revision = await store.commit(content());

    const metadata: Revision = {
      ...revision,
      metadata: { ...revision.metadata, streamId: "other-stream" },
    };
    const spec: Revision = {
      ...revision,
      spec: { ...revision.spec, description: "Tampered" },
    };

    expect((await rejection(store.verify(metadata))).code).toBe("revision_digest_mismatch");
    expect((await rejection(store.verify(spec))).code).toBe("revision_digest_mismatch");
  });

  test("require re-verifies the signature at execution time", async () => {
    const key = await releaseKey();
    const ignore = new RevisionStore();
    const unsigned = await ignore.commit(content());
    const requireStore = new RevisionStore({
      signaturePolicy: "require",
      trustedKeys: { [key.keyId]: key.publicKey },
    });

    expect((await rejection(requireStore.verify(unsigned))).code).toBe(
      "revision_signature_required",
    );

    const signed = await requireStore.commit({
      ...content(),
      signature: await sign(key, revisionDigest(content())),
    });

    expect(await requireStore.verify(signed)).toBe(signed);
  });

  test("a run stays pinned while a newer revision is committed", async () => {
    const store = new RevisionStore();
    const first = await store.commit(content({ description: "First" }));
    const pinned = await store.pin("status");
    const second = await store.commit(content({ description: "Second" }));

    expect(second.digest).not.toBe(first.digest);
    expect(pinned).toBe(first);
    expect(pinned.digest).toBe(first.digest);
    expect(pinned.spec.description).toBe("First");

    expect((await store.pin("status")).digest).toBe(second.digest);
    expect((await store.pin("status", first.digest)).digest).toBe(first.digest);
  });
});

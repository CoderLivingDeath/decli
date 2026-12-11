export interface S3Stub {
  endpoint: string;
  bucket: string;
  objects: Map<string, Uint8Array>;
  stop(): void;
}

export function startS3Stub(bucket = "test-bucket"): S3Stub {
  const objects = new Map<string, Uint8Array>();
  const prefix = `/${bucket}/`;

  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const path = decodeURIComponent(new URL(request.url).pathname);
      if (!path.startsWith(prefix)) {
        return new Response("", { status: 404 });
      }
      const key = path.slice(prefix.length);

      if (request.method === "PUT") {
        objects.set(key, new Uint8Array(await request.arrayBuffer()));
        return new Response("", { status: 200 });
      }
      if (request.method === "HEAD") {
        const body = objects.get(key);
        if (body === undefined) {
          return new Response("", { status: 404 });
        }
        return new Response("", {
          status: 200,
          headers: { "content-length": String(body.byteLength), etag: `"${key}"` },
        });
      }
      if (request.method === "GET") {
        const body = objects.get(key);
        if (body === undefined) {
          return new Response("", { status: 404 });
        }
        return new Response(body, { status: 200 });
      }
      if (request.method === "DELETE") {
        objects.delete(key);
        return new Response("", { status: 204 });
      }
      return new Response("", { status: 405 });
    },
  });

  return {
    endpoint: `http://127.0.0.1:${server.port}`,
    bucket,
    objects,
    stop: () => server.stop(true),
  };
}

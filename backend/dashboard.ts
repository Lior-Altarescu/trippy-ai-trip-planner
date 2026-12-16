// Standalone loopback-only developer view. Never mount this on the trips API.
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 4174,
  async fetch(req) {
    if (req.headers.get("host") !== "127.0.0.1:4174")
      return new Response(null, { status: 403 });
    const path = new URL(req.url).pathname;
    if (path === "/data") {
      const read = (name: string) =>
        Bun.file(".trippy-" + name + ".json")
          .json()
          .catch(() => null);
      return Response.json(
        { evals: await read("evals"), calls: (await read("calls")) ?? [] },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    return new Response(Bun.file(import.meta.dir + "/dashboard.html"));
  },
});
console.log("Trippy quality dashboard", server.url.href);

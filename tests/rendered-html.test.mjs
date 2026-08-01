import assert from "node:assert/strict";
import test from "node:test";

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  return worker.fetch(
    new Request("http://localhost/", { headers: { accept: "text/html" } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
}

test("renders the testerAI workspace", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);
  const html = await response.text();
  assert.match(html, /testerAI/);
  assert.match(html, /Usługa i API/);
  assert.match(html, /Przypadki testowe/);
  assert.match(html, /Schema i mapowanie/i);
  assert.match(html, /Uruchom testy/);
  assert.doesNotMatch(html, /Your site is taking shape|Building your site|SkeletonPreview/);
});

test("keeps the runner contract and dynamic mapping in the source", async () => {
  const [page, backend] = await Promise.all([
    (await import("node:fs/promises")).readFile(new URL("../app/page.tsx", import.meta.url), "utf8"),
    (await import("node:fs/promises")).readFile(new URL("../backend/src/index.ts", import.meta.url), "utf8"),
  ]);
  assert.match(page, /fieldMappings/);
  assert.match(page, /mappings: fieldMappings/);
  assert.match(page, /restoreHistory/);
  assert.match(page, /updateCase/);
  assert.match(page, /Popraw dane i uruchom ponownie/);
  assert.match(backend, /type FieldMapping/);
  assert.match(backend, /resolveSchema/);
  assert.match(backend, /Dozwolone metody/);
});

// Exercise the installed inference engine and the same authenticated API as the browser.
import assert from "node:assert/strict";
import request from "supertest";
import { studio } from "./server.js";
import { localRenderer, outputDir } from "./local.js";
import { join } from "node:path";
import { unlink } from "node:fs/promises";
const render = localRenderer();
assert.ok(render, "Install SD-Turbo first. See README.md.");
const app = studio(":memory:", null, "", render);
const agent = request.agent(app);
const files = [];
const state = await agent.get("/api/state").expect(200);
assert.ok(state.body.local && !state.body.live);
async function draw(input) {
  const res = await agent
    .post("/api/run")
    .send({ provider: "local", kind: "Image", ratio: "1:1", ...input })
    .expect(200);
  const events = res.text
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  const chat = events.at(-1).chat;
  const m = chat.messages.at(-1);
  assert.ok(!m.error, m.error);
  const src = m.files[0].url;
  const file = await agent.get(src).expect(200);
  assert.equal(file.type, "image/png");
  assert.ok(file.body.length > 10000, "Output is unexpectedly small");
  files.push(join(outputDir, m.asset));
  console.log(
    m.text,
    events.map((e) => e.phase).filter(Boolean),
    file.body.length,
    "bytes",
  );
  if (process.env.KEEP_TEST_IMAGES) console.log(files.at(-1));
  return { id: chat.id, png: file.body };
}
try {
  const original = await draw({
    prompt:
      "Studio photo of one turquoise ceramic mug on a peach background, soft side light, high detail.",
  });
  const remix = await draw({
    id: original.id,
    prompt:
      "A dark cobalt blue ceramic mug on a peach background, studio product photo",
    mime: "image/png",
    data: original.png.toString("base64"),
    model: "detail",
  });
  assert.notDeepEqual(remix.png, original.png);
  const wide = await draw({
    id: original.id,
    ratio: "16:9",
    prompt:
      "A lighthouse above a cliff at sunset, cinematic landscape, orange sky and ocean.",
  });
  assert.equal(wide.png.readUInt32BE(16) / wide.png.readUInt32BE(20), 16 / 9);
  assert.equal((await agent.get("/api/gallery").expect(200)).body.length, 3);
  console.log("Local generation, edit, widescreen and gallery passed.");
} finally {
  if (!process.env.KEEP_TEST_IMAGES)
    await Promise.all(files.map((path) => unlink(path)));
}

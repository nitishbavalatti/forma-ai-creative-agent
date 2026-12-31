import test from "node:test";
import assert from "node:assert/strict";
import http from "supertest";
import { studio } from "./server.js";
import { createFalClient } from "@fal-ai/client";
const base = { prompt: "A photo of a lemon", kind: "Image", ratio: "1:1" };
async function guest(app = studio(":memory:", null)) {
  const user = http.agent(app);
  await user.get("/api/state").expect(200);
  return user;
}
async function run(user, b = base) {
  const res = await user.post("/api/run").send(b).expect(200);
  return res.text
    .trim()
    .split("\n")
    .map((s) => JSON.parse(s))
    .at(-1).chat;
}
test("each local format returns a preview and persists follow-ups", async () => {
  const u = await guest();
  let id;
  for (const kind of ["Image", "Video", "Audio", "3D"]) {
    const c = await run(u, { ...base, kind, id });
    id = c.id;
    assert.ok(c.messages.at(-1).preview);
  }
  assert.equal((await u.get("/api/chat/" + id)).body.messages.length, 4);
});
test("registration upgrades guest, syncs workflows across sessions and separates users", async () => {
  const app = studio(":memory:", null),
    u = await guest(app),
    v = await guest(app);
  const c = await run(u),
    credentials = { name: "studio-test", password: "a-long-test-password" };
  await u.post("/api/recipes").send([base]).expect(200);
  await u
    .post("/api/account")
    .send({ ...credentials, action: "register" })
    .expect(200);
  await v.get("/api/chat/" + c.id).expect(404);
  await v
    .post("/api/run")
    .send({ ...base, id: c.id })
    .expect(404);
  await v
    .post("/api/account")
    .send({ ...credentials, password: "incorrect-value" })
    .expect(401);
  await v.post("/api/account").send(credentials).expect(200);
  assert.deepEqual((await v.get("/api/state")).body.recipes, [base]);
  await v.get("/api/chat/" + c.id).expect(200);
  await v.post("/api/account").send({ action: "logout" }).expect(200);
  await v.get("/api/chat/" + c.id).expect(401);
});
test("invalid inputs, cross-site requests and private paths are rejected", async () => {
  const u = await guest();
  for (const patch of [
    { prompt: "" },
    { kind: "x" },
    { ratio: "2:0" },
    { url: "javascript:alert(1)" },
    { data: "YQ==", mime: "text/html" },
    { answer: {} },
  ])
    await u
      .post("/api/run")
      .send({ ...base, ...patch })
      .expect(400);
  await u
    .post("/api/run")
    .set("Origin", "https://other.example")
    .send(base)
    .expect(403);
  for (const path of ["/.env", "/server.js", "/data/studio.db"])
    await u.get(path).expect(404);
});
test("real fal SDK with injected HTTP transport sends settings, resumes approval and reuses conversation", async () => {
  const calls = [];
  const client = createFalClient({
    credentials: "test:fake",
    fetch: async (url, opts) => {
      calls.push({ url: String(url), body: JSON.parse(opts.body) });
      const pending = calls.length === 1;
      return Response.json({
        id: "resp1",
        status: pending ? "in_progress" : "completed",
        fal: {
          conversation_id: "conv1",
          phase: pending ? "waiting_for_input" : "finished",
          sequence_number: calls.length,
          pending_input_ids: pending ? ["q1"] : [],
          final_artifact_ids: [],
        },
        output: pending
          ? [
              {
                id: "q1",
                type: "fal.input_request",
                status: "pending",
                prompt: "Generate?",
                kind: "approval",
                accepted_answers: ["approve", "reject"],
                target: { item_id: "x", revision: 1 },
              },
            ]
          : [
              {
                id: "img1",
                type: "fal.artifact",
                kind: "media",
                media_type: "image",
                files: [
                  {
                    role: "primary",
                    url: "https://example.org/result.png",
                    mime_type: "image/png",
                  },
                ],
              },
            ],
      });
    },
  });
  const u = await guest(studio(":memory:", client));
  const c = await run(u, {
    ...base,
    model: "demo-model",
    url: "https://example.org/ref.png",
    mime: "image/png",
  });
  assert.equal(c.pending?.id, "q1");
  const b = calls[0].body;
  assert.equal(
    b.fal.generation_settings_overrides.preferredModels["text-to-image"],
    "demo-model",
  );
  assert.equal(b.input[0].content[1].type, "input_image");
  await u
    .post("/api/run")
    .send({ id: c.id, answer: { kind: "approval", decision: "bad" } })
    .expect(400);
  const ready = await run(u, {
    id: c.id,
    answer: { kind: "approval", decision: "approve" },
  });
  assert.equal(ready.messages.at(-1).files[0].kind, "image");
  assert.equal(calls[1].body.input_request_id, "q1");
  await run(u, { ...base, id: c.id, prompt: "Change the color" });
  assert.equal(calls[2].body.conversation, "conv1");
});
test("upload and model routing use the agent and storage clients", async () => {
  let uploaded, request;
  const client = {
    storage: {
      upload: async (f) => {
        uploaded = f;
        return "https://example.org/movie.mp4";
      },
    },
    agent: {
      models: { list: async (q) => ({ items: q.categories }) },
      async *stream(r) {
        request = r;
        yield {
          id: "r",
          fal: { conversation_id: "c", phase: "finished" },
          output_text: "done",
        };
      },
    },
  };
  const u = await guest(studio(":memory:", client));
  assert.deepEqual((await u.get("/api/models?task=image-to-video")).body, [
    "image-to-video",
  ]);
  await run(u, { ...base, kind: "Video", data: "YQ==", mime: "video/mp4" });
  assert.equal(uploaded.size, 1);
  assert.equal(request.input[0].content[1].type, "input_file");
  await u
    .post("/api/run")
    .send({ ...base, kind: "3D" })
    .expect(400);
});
test("provider failures produce a safe error, release busy state and keep history", async () => {
  const u = await guest(
    studio(":memory:", {
      agent: {
        stream() {
          throw Error("sensitive detail");
        },
      },
    }),
  );
  for (let i = 0; i < 2; i++) {
    const c = await run(u);
    assert.match(c.messages[0].error, /fal/);
    assert.doesNotMatch(JSON.stringify(c), /sensitive/);
  }
});
test("model overrides route audio, 3D and image animation to their matching tasks", async () => {
  let requests = [];
  const u = await guest(
    studio(":memory:", {
      agent: {
        async *stream(r) {
          requests.push(r);
          yield {
            id: "r",
            fal: { conversation_id: "c", phase: "finished" },
            output_text: "done",
          };
        },
      },
    }),
  );
  for (const [kind, task] of [
    ["Audio", "sound-effects"],
    ["3D", "image-to-3d"],
    ["Video", "image-to-video"],
  ]) {
    await run(u, {
      ...base,
      kind,
      url: "https://example.org/ref.png",
      mime: "image/png",
      model: "custom",
    });
    assert.equal(
      requests.at(-1).fal.generation_settings_overrides.preferredModels[task],
      "custom",
    );
  }
});
test("clarification response continues through streamed completion", async () => {
  const agent = {
    async *stream() {
      yield {
        id: "resp",
        fal: { conversation_id: "c", phase: "waiting_for_input" },
        pending_inputs: [
          { id: "q", kind: "clarification", questions: [{ id: "color" }] },
        ],
      };
    },
    responses: {
      async answer(id, data) {
        assert.equal(data.answer.answers[0].text, "blue");
        return { id, fal: { conversation_id: "c", phase: "running" } };
      },
      async *stream(id) {
        yield {
          id,
          fal: { conversation_id: "c", phase: "finished" },
          output_text: "Finished",
        };
      },
    },
  };
  const u = await guest(studio(":memory:", { agent })),
    c = await run(u);
  const result = await run(u, {
    id: c.id,
    answer: {
      kind: "answers",
      answers: [
        { question_id: "color", text: "blue", selected_option_ids: [] },
      ],
    },
  });
  assert.equal(result.messages.at(-1).text, "Finished");
  assert.equal(result.pending, undefined);
});
test("overlapping turns on the same account cannot start duplicate jobs", async () => {
  let start, finish;
  const waiting = new Promise((r) => (start = r)),
    release = new Promise((r) => (finish = r));
  const u = await guest(
    studio(":memory:", {
      agent: {
        async *stream() {
          start();
          await release;
          yield {
            id: "resp",
            fal: { conversation_id: "c", phase: "finished" },
            output_text: "ok",
          };
        },
      },
    }),
  );
  const first = run(u);
  await waiting;
  try {
    await u.post("/api/run").send(base).expect(409);
  } finally {
    finish();
  }
  await first;
});
import { randomUUID } from "node:crypto";
import { mkdir, writeFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { outputDir } from "./local.js";
import { localMedia } from "./public/outputs.js";

test("local images are private, retrievable and independent of fal", async (t) => {
  const id = randomUUID(),
    path = join(outputDir, id + ".png");
  const sample = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
    "base64",
  );
  let falCalls = 0;
  const app = studio(
    ":memory:",
    {
      agent: {
        stream() {
          falCalls++;
        },
      },
    },
    "",
    async (b, progress) => {
      progress("Loading SD-Turbo");
      await mkdir(outputDir, { recursive: true });
      await writeFile(path, sample, { flag: "wx" });
      t.after(() => unlink(path));
      return { id, width: 1, height: 1, steps: 2, seed: 123 };
    },
  );
  const u = await guest(app),
    v = await guest(app);
  const state = (await u.get("/api/state")).body;
  assert.ok(state.local && state.live);
  const c = await run(u, { ...base, provider: "local" });
  assert.equal(c.provider, "local");
  const src = c.messages[0].files[0].url;
  const image = await u.get(src).expect(200);
  assert.deepEqual(image.body, sample);
  await v.get(src).expect(404);
  assert.equal(
    (await u.get("/api/gallery").expect(200)).body[0].asset,
    id + ".png",
  );
  assert.deepEqual((await v.get("/api/gallery").expect(200)).body, []);
  await u.get("/data/renders/" + id + ".png").expect(404);
  await u.get("/api/art/" + c.id + "/" + randomUUID() + ".png").expect(404);
  await u
    .post("/api/run")
    .send({ ...base, id: c.id, provider: "fal" })
    .expect(400);
  assert.equal(falCalls, 0);
});
test("missing local engine never silently sends a request to the paid provider", async () => {
  let calls = 0;
  const u = await guest(
    studio(":memory:", {
      agent: {
        stream() {
          calls++;
        },
      },
    }),
  );
  await u
    .post("/api/run")
    .send({ ...base, provider: "local" })
    .expect(400);
  await u
    .post("/api/run")
    .send({ ...base, provider: "unknown" })
    .expect(400);
  const c = await run(u, { ...base, provider: "preview" });
  assert.ok(c.messages[0].preview);
  assert.equal(calls, 0);
});
test("local mode rejects URLs, unsupported files and bad settings before inference", async () => {
  let calls = 0;
  const u = await guest(
    studio(":memory:", null, "", async () => {
      calls++;
    }),
  );
  for (const obj of [
    { url: "https://example.org/a.png", mime: "image/png" },
    { model: "invalid" },
    { data: "AAAA", mime: "video/webm" },
    { prompt: "a".repeat(1001) },
  ]) {
    await u
      .post("/api/run")
      .send({ ...base, provider: "local", ...obj })
      .expect(400);
  }
  assert.equal(calls, 0);
});
test("local workflows preserve provider, output settings and reference routing", async () => {
  const requests = [];
  const u = await guest(
    studio(":memory:", null, "", async (b) => {
      requests.push(b);
      return { id: randomUUID(), width: 512, height: 512, seed: 1, steps: 4 };
    }),
  );
  const recipe = { ...base, provider: "local", model: "detail", kind: "3D" };
  await u.post("/api/recipes").send([recipe]).expect(200);
  const saved = (await u.get("/api/state")).body.recipes[0];
  assert.deepEqual(saved, recipe);
  const result = await run(u, {
    ...saved,
    data: "iVBORw0KGgo=",
    mime: "image/png",
  });
  assert.equal(requests[0].quality, "detail");
  assert.ok(result.messages[0].asset);
  assert.equal(result.messages[0].reference, true);
  assert.ok(!JSON.stringify(result).includes("iVBOR"));
  const video = await run(u, { ...saved, id: result.id, kind: "Video" });
  assert.equal(video.messages[1].files[0].mime, "image/png");
});
test("local sound effects render repeatable WAVs without the GPU", async () => {
  const u = await guest(
    studio(":memory:", null, "", () => {
      throw Error("unexpected GPU job");
    }),
  );
  const outputs = [];
  for (const effect of ["wind", "rain", "surf"]) {
    const m = (
      await run(u, {
        ...base,
        kind: "Audio",
        prompt: effect,
        provider: "local",
      })
    ).messages[0];
    assert.equal(m.effect, effect);
    const wave = Buffer.from(await (await localMedia(m)).blob.arrayBuffer());
    assert.equal(wave.toString("ascii", 0, 4), "RIFF");
    assert.equal(wave.readUInt32LE(24), 24000);
    assert.equal(wave.length, 288044);
    assert.deepEqual(
      wave,
      Buffer.from(await (await localMedia(m)).blob.arrayBuffer()),
    );
    outputs.push(wave);
  }
  assert.notDeepEqual(outputs[0], outputs[1]);
});
test("GPU failures remain local and permit a new request", async () => {
  let calls = 0;
  const u = await guest(
    studio(":memory:", null, "", async () => {
      calls++;
      throw Error("test failure");
    }),
  );
  for (let i = 0; i < 2; i++) {
    const c = await run(u, { ...base, provider: "local" });
    assert.match(c.messages[0].error, /Local rendering failed/);
  }
  assert.equal(calls, 2);
});

import { PNG } from "pngjs";
import { cropOutput } from "./local.js";
test("landscape and portrait lose only the extra model padding", () => {
  for (const [w, h] of [
    [640, 360],
    [360, 640],
    [512, 512],
  ]) {
    const width = Math.ceil(w / 64) * 64,
      height = Math.ceil(h / 64) * 64;
    const img = new PNG({ width, height });
    const offset = (((height - h) / 2) * width + (width - w) / 2) * 4;
    img.data[offset] = 180;
    img.data[offset + 3] = 255;
    const png = PNG.sync.read(cropOutput(PNG.sync.write(img), w, h));
    assert.equal(png.width, w);
    assert.equal(png.height, h);
    assert.equal(png.data[0], 180);
  }
});

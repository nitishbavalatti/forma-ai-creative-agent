// Manual opt-in only. Never included in npm test.
import { studio } from "./server.js";
import { createFalClient } from "@fal-ai/client";
import http from "supertest";
import { createInterface } from "node:readline/promises";
import assert from "node:assert/strict";
if (!process.env.FAL_KEY) {
  console.error("Set FAL_KEY in .env first. No request sent.");
  process.exit(1);
}
const rl = createInterface({ input: process.stdin, output: process.stdout });
try {
  if (
    (await rl.question(
      "This uses paid fal credits. Type RUN to request one image: ",
    )) !== "RUN"
  )
    throw Error("Cancelled before sending.");
  const user = http.agent(
    studio(":memory:", createFalClient({ credentials: process.env.FAL_KEY })),
  );
  await user.get("/api/state").expect(200);
  let body = {
    prompt:
      "Generate exactly one small square image of a blue cup on a table, no text.",
    kind: "Image",
    ratio: "1:1",
  };
  for (let i = 0; ; i++) {
    assert.ok(i < 5, "Too many approval steps.");
    const res = await user.post("/api/run").send(body).expect(200);
    const c = JSON.parse(res.text.trim().split("\n").at(-1)).chat,
      m = c.messages.at(-1);
    console.log(m.text || m.error || "Response received");
    if (c.pending?.kind === "approval") {
      console.log(c.pending.prompt);
      const decision =
        (await rl.question(
          "Type APPROVE to continue or enter to decline: ",
        )) === "APPROVE"
          ? "approve"
          : "reject";
      body = { id: c.id, answer: { kind: "approval", decision } };
      continue;
    }
    assert.ok(!c.pending, "Please use the app to answer additional questions.");
    const image = m.files.find(
      (f) => f.kind === "image" || f.mime?.startsWith("image/"),
    );
    assert.ok(image, "No image returned. Inspect the response above.");
    const file = await fetch(image.url);
    assert.ok(
      file.ok &&
        file.headers.get("content-type")?.startsWith("image/") &&
        (await file.arrayBuffer()).byteLength > 0,
    );
    console.log("Live image received and downloaded successfully.");
    break;
  }
} finally {
  rl.close();
}

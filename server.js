import { localRenderer, outputDir } from "./local.js";
import express from "express";
import { DatabaseSync } from "node:sqlite";
import {
  randomUUID as uuid,
  randomBytes,
  scrypt,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";
import { createFalClient } from "@fal-ai/client";
import { mkdirSync } from "node:fs";
import { pathToFileURL } from "node:url";

const derive = promisify(scrypt);
const check = (v, msg = "Invalid request", code = 400) => {
  if (!v) throw Object.assign(new Error(msg), { codeHttp: code });
};
const web = (u) => {
  try {
    let a = new URL(u);
    return a.protocol === "https:" && !a.username && !a.password;
  } catch {
    return false;
  }
};
const types = {
  Image: "text-to-image",
  Video: "text-to-video",
  Audio: "sound-effects",
  "3D": "image-to-3d",
};
export function requestFor(b, chat) {
  const content = [
    {
      type: "input_text",
      text:
        "Create or edit one " +
        (b.kind === "Audio" ? "non-musical sound effect" : b.kind) +
        " result. " +
        b.prompt,
    },
  ];
  if (b.url)
    content.push(
      b.mime.startsWith("image/")
        ? { type: "input_image", image_url: b.url }
        : { type: "input_file", file_url: b.url, mime_type: b.mime },
    );
  const settings = { reviewBeforeGenerating: true };
  if (b.model) settings.preferredModels = { [b.task]: b.model };
  if (["Image", "Video"].includes(b.kind))
    settings.preferences = { aspect_ratio: b.ratio };
  return {
    conversation: chat.remote,
    input: [{ role: "user", content }],
    fal: { on_ambiguity: "ask", generation_settings_overrides: settings },
  };
}
async function* generate(client, b, chat) {
  const a = client.agent;
  if (chat.pending) {
    const r = await a.responses.answer(
      chat.response,
      { input_request_id: chat.pending.id, answer: b.answer },
      { idempotencyKey: chat.key },
    );
    yield r;
    if (["running", "queued"].includes(r.fal.phase))
      yield* a.responses.stream(r.id);
  } else {
    if (b.data)
      b.url = await client.storage.upload(
        new File(
          [Buffer.from(b.data, "base64")],
          "reference." + b.mime.split("/")[1],
          { type: b.mime },
        ),
      );
    yield* a.stream(requestFor(b, chat), { idempotencyKey: uuid() });
  }
}
export function studio(dbFile, client, invite = "", render = null) {
  const app = express(),
    db = new DatabaseSync(dbFile),
    busy = new Set(),
    attempts = new Map();
  db.exec(`CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,name TEXT UNIQUE,salt TEXT,hash BLOB,recipes TEXT DEFAULT '[]');
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,owner TEXT,expires INTEGER);
CREATE TABLE IF NOT EXISTS chats(id TEXT PRIMARY KEY,owner TEXT,updated INTEGER,body TEXT);`);
  const sql = (s) => db.prepare(s);
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res
      .set("X-Content-Type-Options", "nosniff")
      .set("Referrer-Policy", "no-referrer")
      .set("X-Frame-Options", "DENY");
    if (!invite && !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host))
      return res.sendStatus(403);
    if (
      req.headers.origin &&
      new URL(
        req.headers.origin === "null"
          ? "https://invalid.invalid"
          : req.headers.origin,
      ).host !== req.headers.host
    )
      return res.sendStatus(403);
    next();
  });
  app.use(express.static("public"));
  app.use("/three", express.static("node_modules/three/build"));
  app.use("/addons", express.static("node_modules/three/examples/jsm"));
  app.use("/api", express.json({ limit: "17mb" }), (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (req.method === "POST") check(req.is("application/json") && req.body);
    const token =
      req.headers.cookie?.match(/(?:^|; *)studio=([a-f0-9]+)/)?.[1] || "";
    req.user = sql(
      "SELECT users.* FROM users JOIN sessions ON owner=id WHERE token=? AND expires>?",
    ).get(token, Date.now());
    req.login = (id) => {
      const fresh = randomBytes(32).toString("hex");
      sql("DELETE FROM sessions WHERE token=? OR expires<=?").run(
        token,
        Date.now(),
      );
      sql("INSERT INTO sessions VALUES(?,?,?)").run(
        fresh,
        id,
        Date.now() + 2592000000,
      );
      res.cookie("studio", fresh, {
        httpOnly: true,
        sameSite: "strict",
        secure: !!invite,
        maxAge: 2592000000,
      });
    };
    if (!req.user && req.path === "/state") {
      const id = uuid();
      sql("INSERT INTO users(id) VALUES(?)").run(id);
      req.login(id);
      req.user = { id, recipes: "[]" };
    }
    check(req.user, "Refresh to start a session", 401);
    next();
  });
  app.get("/api/state", (req, res) => {
    const u = req.user;
    res.json({
      name: u.name,
      locked: !!invite && !u.name,
      live: !!client,
      local: !!render,
      recipes: JSON.parse(u.recipes),
      chats: sql(
        "SELECT id,updated,json_extract(body,'$.title') title,json_extract(body,'$.provider') provider FROM chats WHERE owner=? ORDER BY updated DESC",
      ).all(u.id),
    });
  });
  app.post("/api/account", async (req, res) => {
    const { name, password, action, code } = req.body;
    if (action === "logout") {
      sql("DELETE FROM sessions WHERE owner=?").run(req.user.id);
      res.clearCookie("studio");
      return res.json({});
    }
    const key = req.ip,
      now = Date.now(),
      recent = (attempts.get(key) || []).filter((x) => now - x < 60000);
    check(recent.length < 12, "Try again in a minute", 429);
    attempts.set(key, [...recent, now]);
    check(
      typeof name === "string" &&
        /^[\w.-]{3,32}$/.test(name) &&
        typeof password === "string" &&
        password.length >= 10 &&
        password.length <= 128,
      "Use a 3–32 character username and a 10–128 character password.",
    );
    const u = sql("SELECT * FROM users WHERE name=?").get(name),
      salt = u?.salt || uuid(),
      hash = await derive(password, salt, 64);
    if (action === "register") {
      check(
        !req.user.name && (!invite || code === invite),
        "Registration needs a valid invitation.",
      );
      check(
        sql(
          "UPDATE OR IGNORE users SET name=?,salt=?,hash=? WHERE id=? AND name IS NULL",
        ).run(name, salt, hash, req.user.id).changes,
        "Name unavailable",
      );
      req.login(req.user.id);
    } else {
      check(
        u && timingSafeEqual(hash, u.hash),
        "Check your username and password.",
        401,
      );
      req.login(u.id);
    }
    res.json({});
  });
  app.use("/api", (req, res, next) => {
    check(!invite || req.user.name, "Sign in to access this studio.", 403);
    next();
  });
  app.post("/api/recipes", (req, res) => {
    const items = req.body;
    check(
      Array.isArray(items) &&
        items.length <= 30 &&
        JSON.stringify(items).length < 120000 &&
        items.every(
          (x) =>
            Object.hasOwn(types, x.kind) &&
            typeof x.prompt === "string" &&
            x.prompt.trim(),
        ),
    );
    sql("UPDATE users SET recipes=? WHERE id=?").run(
      JSON.stringify(items),
      req.user.id,
    );
    res.json({});
  });
  app.get("/api/models", async (req, res) => {
    check([...Object.values(types), "image-to-video"].includes(req.query.task));
    res.json(
      client
        ? (
            await client.agent.models.list({
              categories: [req.query.task],
              limit: 50,
            })
          ).items
        : [],
    );
  });
  function read(id, owner) {
    const row = sql("SELECT body FROM chats WHERE id=? AND owner=?").get(
      id,
      owner,
    );
    check(row, "Conversation unavailable", 404);
    return JSON.parse(row.body);
  }
  app.get("/api/chat/:id", (req, res) =>
    res.json(read(req.params.id, req.user.id)),
  );
  app.get("/api/art/:chat/:file", (req, res) => {
    const c = read(req.params.chat, req.user.id);
    const name = req.params.file;
    check(
      /^[a-f0-9-]{36}\.png$/.test(name) &&
        c.provider === "local" &&
        c.messages.some((m) => m.asset === name),
      "Image unavailable",
      404,
    );
    res.sendFile(name, { root: outputDir });
  });
  app.get("/api/gallery", (req, res) => {
    const images =
      sql(`SELECT chats.id, json_extract(m.value,'$.asset') asset, json_extract(m.value,'$.prompt') prompt, json_extract(m.value,'$.ratio') ratio
 FROM chats, json_each(chats.body,'$.messages') m WHERE owner=? AND json_extract(m.value,'$.asset') IS NOT NULL
 ORDER BY updated DESC, m.key DESC LIMIT 60`).all(req.user.id);
    res.json(images);
  });
  app.post("/api/run", async (req, res) => {
    const b = req.body,
      u = req.user.id;
    check(!busy.has(u), "Wait for the current generation.", 409);
    check(!b.id || typeof b.id === "string");
    const provider =
      b.provider ?? (render ? "local" : client ? "fal" : "preview");
    check(["local", "fal", "preview"].includes(provider), "Unknown provider");
    check(provider !== "fal" || client, "Set FAL_KEY and restart to use fal.");
    check(
      provider !== "local" || render,
      "Install the local model and restart.",
    );
    const c = b.id
      ? read(b.id, u)
      : { id: uuid(), messages: [], provider, live: provider === "fal" };
    c.provider ??= c.live ? "fal" : "preview";
    check(c.provider === provider, "Mode changed. Start a new chat.");
    if (c.pending) {
      check(
        b.answer &&
          ((c.pending.kind === "approval" &&
            b.answer.kind === "approval" &&
            c.pending.accepted_answers.includes(b.answer.decision)) ||
            (c.pending.kind === "clarification" &&
              b.answer.kind === "answers" &&
              Array.isArray(b.answer.answers))),
      );
    } else {
      check(
        !b.answer &&
          typeof b.prompt === "string" &&
          b.prompt.trim() &&
          b.prompt.length <= 4000 &&
          Object.hasOwn(types, b.kind) &&
          ["1:1", "16:9", "9:16"].includes(b.ratio),
        "Check your prompt and format.",
      );
      check(!b.url || web(b.url), "Use an HTTPS reference URL.");
      check(
        !b.data ||
          (!b.url &&
            typeof b.data === "string" &&
            b.data.length <= 16777216 &&
            /^[a-zA-Z0-9+/]+=*$/.test(b.data)),
        "Maximum upload size is 12 MB.",
      );
      if (b.url || b.data)
        check(
          [
            "image/png",
            "image/jpeg",
            "image/webp",
            "video/mp4",
            "video/webm",
          ].includes(b.mime),
          "Choose a PNG, JPEG, WebP, MP4 or WebM.",
        );
      check(!b.model || (typeof b.model === "string" && b.model.length < 200));
      b.task =
        b.kind === "Video" && b.mime?.startsWith("image/")
          ? "image-to-video"
          : types[b.kind];
      if (b.kind === "3D" && provider === "fal")
        check(
          (b.data || b.url) && b.mime.startsWith("image/"),
          "Attach a reference image for 3D.",
        );
      if (provider === "local") {
        check(!b.url, "Local AI accepts uploaded images only.");
        check(
          !b.data ||
            (b.kind !== "Audio" &&
              b.mime === "image/png" &&
              b.data.startsWith("iVBORw0KGgo")),
          "Choose an image for this format.",
        );
        check(
          b.prompt.length <= 1000 && !b.prompt.includes("\0"),
          "Use up to 1000 characters for a local prompt.",
        );
        check(
          !b.model ||
            ["fast", "detail", "wind", "rain", "surf"].includes(b.model),
          "Choose a local setting.",
        );
      }
      c.title ||= b.prompt.slice(0, 56);
    }
    busy.add(u);
    const save = () =>
      sql("INSERT OR REPLACE INTO chats VALUES(?,?,?,?)").run(
        c.id,
        u,
        Date.now(),
        JSON.stringify(c),
      );
    const send = (x) => res.write(JSON.stringify(x) + "\n");
    try {
      res.type("application/x-ndjson");
      const msg = {
        prompt: b.answer ? b.answer.decision || "Submitted answers" : b.prompt,
        kind: b.kind,
        ratio: b.ratio,
        model: b.model,
        reference: !!(b.url || b.data),
        files: [],
      };
      c.messages.push(msg);
      save();
      send({ id: c.id, phase: "Preparing" });
      if (provider === "local") {
        if (b.kind === "Audio") {
          const preset =
            b.model ||
            (/rain|storm|drizzle/i.test(b.prompt)
              ? "rain"
              : /waves|sea|beach|ocean|surf/i.test(b.prompt)
                ? "surf"
                : "wind");
          msg.effect = ["rain", "surf", "wind"].includes(preset)
            ? preset
            : "wind";
          msg.text = "Local sound design · synthesized " + msg.effect;
          msg.seed = uuid();
        } else {
          const result = await render(
            {
              prompt: b.prompt,
              ratio: b.ratio,
              data: b.data,
              quality: b.model,
            },
            (phase) => send({ phase }),
          );
          msg.asset = result.id + ".png";
          msg.files = [
            {
              url: "/api/art/" + c.id + "/" + msg.asset,
              kind: "image",
              mime: "image/png",
            },
          ];
          msg.text =
            "SD-Turbo · " +
            result.width +
            " × " +
            result.height +
            " · " +
            result.steps +
            " steps · seed " +
            result.seed;
          if (b.kind === "3D") msg.text += " · 3D relief from image brightness";
          if (b.kind === "Video")
            msg.text += " · motion study from a 3D relief";
        }
      } else if (provider === "preview") {
        msg.preview = uuid();
        msg.text =
          "Local sample · procedural media. Connect fal for prompt-based generation and edits.";
      } else {
        let seen = false;
        for await (const r of generate(client, b, c)) {
          seen = true;
          c.remote = r.fal.conversation_id;
          c.response = r.id;
          const pending = r.pending_inputs?.[0];
          if (r.fal.pending_submission)
            msg.error =
              "Your answer was saved but fal could not resume. Retry the same answer.";
          if (pending?.id !== c.pending?.id) c.key = uuid();
          c.pending = pending;
          msg.text = r.output_text;
          msg.files = (
            r.final_artifacts?.length ? r.final_artifacts : r.artifacts || []
          ).flatMap((a) =>
            (a.files || [])
              .filter((f) => web(f.url))
              .map((f) => ({
                url: f.url,
                mime: f.mime_type,
                kind: a.media_type,
              })),
          );
          if (
            r.error ||
            ["failed", "cancelled", "incomplete"].includes(r.status)
          )
            msg.error =
              "Generation stopped. Check fal access, credits and input.";
          save();
          send({ phase: r.fal.phase, text: msg.text });
        }
        if (
          !seen ||
          (!msg.text && !msg.files.length && !c.pending && !msg.error)
        )
          msg.error = "No result returned. Check fal before retrying.";
      }
    } catch (e) {
      if (provider === "local")
        c.messages.at(-1).error =
          e.message === "GPU occupied"
            ? "Local renderer is busy. Try again shortly."
            : "Local rendering failed. Try a square image, close GPU-heavy apps, or check setup.";
      else msgError(c);
    } finally {
      busy.delete(u);
      save();
      send({ chat: c });
      res.end();
    }
  });
  app.use((e, req, res, next) =>
    res.status(e.codeHttp || e.status || 500).json({
      error: e.codeHttp
        ? e.message
        : "Request failed. Check the connection or input size.",
    }),
  );
  return app;
}
function msgError(c) {
  c.messages.at(-1).error =
    "Could not finish the fal request. Check your AGENT key, credits and connection before retrying.";
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const { FAL_KEY, PORT = 3210, STUDIO_INVITE } = process.env;
  mkdirSync("data", { recursive: true });
  studio(
    "data/studio.db",
    FAL_KEY ? createFalClient({ credentials: FAL_KEY }) : null,
    STUDIO_INVITE,
    localRenderer(),
  ).listen(Number(PORT), STUDIO_INVITE ? "0.0.0.0" : "127.0.0.1", () =>
    console.log("Studio running on port " + PORT),
  );
}

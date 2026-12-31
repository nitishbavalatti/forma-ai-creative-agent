import { localMedia, normalizeImage } from "./outputs.js";
import { paint, preview, viewer } from "./media.js";
const $ = (s) => document.querySelector(s),
  form = $("#composer"),
  prompt = $("textarea"),
  kind = $("#kind"),
  model = $("#model"),
  ratio = $("#ratio"),
  file = $("[type=file]"),
  url = $("#url"),
  thread = $("#thread"),
  dialog = $("dialog"),
  panel = $("#dialog");
const engine = $("#mode");
const providerOf = (c) => c.provider || (c.live ? "fal" : "preview");
function enabled(c) {
  return (
    !c ||
    providerOf(c) === "preview" ||
    (providerOf(c) === "local" ? state.local : state.live)
  );
}
const hints = {
  Image:
    "SD-Turbo · Allow a few minutes on CPU. Describe the full image or attach a reference.",
  Video:
    "SD-Turbo creates a still, then a moving 3D camera records a short WebM.",
  "3D": "Generate a textured relief mesh from image brightness. Drag to rotate, or save the GLB.",
  Audio:
    "Local synthesis · Choose rain, wind or surf. Describe a short effect to select automatically.",
};
engine.onchange = () => {
  const draft = prompt.value;
  reset();
  prompt.value = draft;
  models();
  notice();
};
let state,
  chat,
  busy = false,
  urls = [],
  version = 0;
const cache = new Map();
const thumb = $("#thumb");
function clearThumb() {
  if (thumb.src.startsWith("blob:")) URL.revokeObjectURL(thumb.src);
  thumb.hidden = true;
  thumb.removeAttribute("src");
}
async function useImage(src) {
  const response = await fetch(src);
  if (!response.ok) return notice("Image unavailable", true);
  const transfer = new DataTransfer();
  transfer.items.add(
    new File([await response.blob()], "Previous result.png", {
      type: "image/png",
    }),
  );
  if (kind.value === "Audio") kind.value = "Image";
  file.files = transfer.files;
  file.onchange();
  prompt.focus();
}
$("#library").onclick = async () => {
  if (busy) return;
  if (state.locked) return $("#account").click();
  $("aside").classList.remove("open");
  const images = await api("gallery");
  modal("Local gallery");
  if (!images.length)
    add(panel, "p", "Your local AI images and source frames will appear here.");
  const grid = add(panel, "div", "", "gallery");
  for (const item of images) {
    const src = "/api/art/" + item.id + "/" + item.asset;
    const tile = add(grid, "div");
    const open = button(tile, "", async () => {
      const c = await api("chat/" + item.id);
      dialog.close();
      engine.value = "local";
      kind.value = "Image";
      ratio.value = item.ratio;
      reset();
      show(c);
      const result = document.querySelector(
        'article[data-asset="' + item.asset + '"]',
      );
      result?.scrollIntoView({ block: "center" });
    });
    const img = add(open, "img");
    img.loading = "lazy";
    img.src = src;
    img.alt = item.prompt;
    open.title = "Open conversation";
    add(open, "span", item.prompt);
    const a = add(tile, "a", "PNG ↓");
    a.href = src;
    a.download = item.asset;
    if (state.local)
      button(tile, "Remix", async () => {
        dialog.close();
        engine.value = "local";
        kind.value = "Image";
        ratio.value = item.ratio;
        reset();
        prompt.value = item.prompt;
        await useImage(src);
      });
  }
};
function add(parent, tag, text = "", cls = "") {
  let e = document.createElement(tag);
  e.textContent = text;
  e.className = cls;
  parent.append(e);
  return e;
}
function button(parent, text, fn) {
  const el = add(parent, "button", text);
  el.onclick = fn;
  el.type = "button";
  return el;
}
function notice(msg = "", error = false) {
  $("#notice").textContent =
    msg ||
    (engine.value === "local"
      ? hints[kind.value]
      : engine.value === "fal"
        ? "fal Agent · Requests may use paid credits."
        : "Preview · Procedural samples only. Choose Local AI for prompt-based images.");
  $("#notice").className = error ? "error" : "";
}
async function api(path, body, stream = false) {
  const res = await fetch(
    "/api/" + path,
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : {},
  );
  if (!res.ok) throw Error((await res.json()).error || "Request failed");
  return stream ? res : res.json();
}
window.onunhandledrejection = (e) => {
  notice(e.reason.message, true);
  if (dialog.open) add(panel, "p", e.reason.message);
};
function modal(title) {
  dialog.classList.toggle("wide", title === "Local gallery");
  panel.replaceChildren();
  add(panel, "h2", title);
  dialog.showModal();
}
$("#dismiss").onclick = () => dialog.close();
$("#account").onclick = () => {
  modal(state.name || "Your studio");
  if (state.name) {
    add(
      panel,
      "p",
      "Your chats and workflows sync when you sign in to this server.",
    );
    button(panel, "Sign out", async () => {
      await api("account", { action: "logout" });
      location.reload();
    });
    return;
  }
  add(
    panel,
    "p",
    "Register to keep this guest history. Signing in to an existing account switches to its history.",
  );
  const name = add(panel, "input"),
    pass = add(panel, "input"),
    code = add(panel, "input");
  name.placeholder = "Username";
  pass.type = "password";
  pass.placeholder = "Password · 10 or more characters";
  code.hidden = !state.locked;
  code.placeholder = "Invitation code for registration";
  for (let action of ["login", "register"])
    button(panel, action === "login" ? "Sign in" : "Register", async () => {
      await api("account", {
        action,
        name: name.value,
        password: pass.value,
        code: code.value,
      });
      location.reload();
    });
};
async function refresh() {
  state = await api("state");
  if (!engine.options.length) {
    engine.add(new Option("Local AI", "local"));
    engine.options[0].disabled = !state.local;
    engine.add(new Option("fal Agent", "fal"));
    engine.options[1].disabled = !state.live;
    engine.add(new Option("Preview", "preview"));
    engine.value = state.local ? "local" : state.live ? "fal" : "preview";
    if (state.local) ratio.value = "1:1";
  }
  $("#account").textContent = "◎　" + (state.name || "Sign in");
  const nav = $("nav");
  nav.replaceChildren();
  if (!state.chats.length) add(nav, "small", "Your chats will appear here.");
  for (const item of state.chats) {
    const el = button(nav, item.title, async () => {
      if (!busy) {
        const next = await api("chat/" + item.id);
        if (!busy) {
          engine.value = providerOf(next);
          const last = next.messages.findLast((m) => m.kind);
          if (last) {
            kind.value = last.kind;
            ratio.value = last.ratio;
          }
          reset();
          show(next);
          el.className = "active";
        }
      }
    });
    el.title = (item.provider || "Chat") + " · " + item.title;
    if (item.id === chat?.id) el.className = "active";
  }
}
function reset() {
  if (busy) return;
  document.querySelectorAll("nav button").forEach((x) => (x.className = ""));
  $("aside").classList.remove("open");
  prompt.value = "";
  clearRef();
  show(null);
  prompt.focus();
}
$("#new").onclick = () => {
  if (!busy) {
    kind.value = "Image";
    if (!engine.selectedOptions[0] || engine.selectedOptions[0].disabled)
      engine.value = state.local ? "local" : state.live ? "fal" : "preview";
    reset();
  }
};
window.addEventListener("focus", async () => {
  if (!state || busy || dialog.open) return;
  const before = state;
  await refresh();
  if (before.name !== state.name) {
    location.reload();
    return;
  }
  if (chat && !busy && !prompt.value && !file.files.length && !url.value) {
    const old = before.chats.find((item) => item.id === chat.id);
    const current = state.chats.find((item) => item.id === chat.id);
    if (current && old?.updated !== current.updated) {
      const latest = await api("chat/" + current.id);
      if (!busy && chat?.id === latest.id) show(latest);
    }
  }
});
$("#menu").onclick = () => $("aside").classList.add("open");
$("#close").onclick = () => $("aside").classList.remove("open");
document.documentElement.classList.toggle(
  "dark",
  localStorage.theme === "dark",
);
$("#theme").onclick = () =>
  (localStorage.theme = document.documentElement.classList.toggle("dark")
    ? "dark"
    : "light");
function clearRef(preserve = false) {
  clearThumb();
  file.value = "";
  url.value = "";
  url.hidden = false;
  $("#filename").textContent = "";
  $("#ref").hidden = true;
  models(preserve === true ? model.value : "");
}
$("#clear").onclick = clearRef;
$("#attach").onclick = () => file.click();
$("#link").onclick = () => {
  clearRef();
  $("#ref").hidden = false;
  url.focus();
};
file.onchange = () => {
  const f = file.files[0];
  if (!f) return;
  if (f.size > 12582912) {
    clearRef();
    return notice("Choose a file up to 12 MB.", true);
  }
  clearThumb();
  if (f.type.startsWith("image/")) {
    thumb.src = URL.createObjectURL(f);
    thumb.hidden = false;
  }
  url.hidden = true;
  url.value = "";
  $("#ref").hidden = false;
  $("#filename").textContent = f.name;
  models(engine.value === "local" ? model.value : "");
};
const mime = () =>
  file.files[0]?.type ||
  (/\.webm(\?|$)/i.test(url.value)
    ? "video/webm"
    : /\.mp4(\?|$)/i.test(url.value)
      ? "video/mp4"
      : /\.png(\?|$)/i.test(url.value)
        ? "image/png"
        : /\.webp(\?|$)/i.test(url.value)
          ? "image/webp"
          : "image/jpeg");
async function models(preferred = "") {
  const v = ++version;
  prompt.maxLength = engine.value === "local" ? 1000 : 4000;
  ratio.hidden =
    kind.value === "Audio" || (kind.value === "3D" && engine.value !== "local");
  model.replaceChildren(new Option("Auto model", ""));
  const task = {
    Image: "text-to-image",
    Video:
      (file.files.length || url.value) && mime().startsWith("image/")
        ? "image-to-video"
        : "text-to-video",
    Audio: "sound-effects",
    "3D": "image-to-3d",
  }[kind.value];
  $("#link").hidden = engine.value !== "fal";
  $("#attach").hidden =
    engine.value === "preview" ||
    (engine.value === "local" && kind.value === "Audio");
  file.accept =
    engine.value === "local"
      ? "image/png,image/jpeg,image/webp"
      : "image/png,image/jpeg,image/webp,video/mp4,video/webm";
  if (engine.value === "local") {
    const audio = kind.value === "Audio";
    const choices = audio
      ? [
          ["Auto sound", ""],
          ["Rain", "rain"],
          ["Wind", "wind"],
          ["Surf", "surf"],
        ]
      : [
          ["Turbo", "fast"],
          ["Detail", "detail"],
        ];
    model.replaceChildren(...choices.map((pair) => new Option(...pair)));
    model.disabled = false;
    if (choices.some((x) => x[1] === preferred)) model.value = preferred;
    return;
  }
  if (engine.value !== "fal" || !state?.live) {
    model.options[0].textContent = "Local sample";
    model.disabled = true;
    return;
  }
  model.disabled = false;
  if (state.locked) return;
  try {
    let items = await api("models?task=" + task);
    if (v !== version) return;
    for (const m of items) model.add(new Option(m.title, m.modelId));
    if (preferred) {
      model.value = preferred;
      if (!model.value) {
        model.selectedIndex = 0;
        notice("Saved model unavailable. Auto selected.", true);
      }
    }
  } catch {
    if (v !== version) return;
    notice(
      state.local
        ? "fal model list unavailable. Choose Local AI to work offline."
        : "Model list unavailable. Auto selected.",
      true,
    );
  }
}
kind.onchange = () => {
  if (engine.value === "local" && kind.value === "Audio") clearRef();
  models();
  notice();
};
url.onchange = () => models();
const settings = () => ({
  provider: engine.value,
  prompt: prompt.value.trim(),
  kind: kind.value,
  ratio: ratio.value,
  model: model.value,
});
function load(m) {
  if (m.provider) {
    if (!enabled(m))
      return notice("This workflow needs " + m.provider + " configured.", true);
    engine.value = m.provider;
  }
  reset();
  prompt.value = m.prompt;
  kind.value = m.kind;
  ratio.value = m.ratio;
  models(m.model);
  notice();
  prompt.focus();
}
$("#save").onclick = async () => {
  if (!prompt.value.trim())
    return notice("Write a prompt to save a workflow.", true);
  await api("recipes", [settings(), ...state.recipes]);
  await refresh();
  notice("Workflow saved without attachments.");
};
$("#workflows").onclick = () => {
  if (busy) return;
  $("aside").classList.remove("open");
  modal("Saved workflows");
  if (!state.recipes.length)
    add(panel, "p", "Use ☆ beside Send to save a prompt and its settings.");
  state.recipes.forEach((item, i) => {
    const row = add(panel, "div");
    button(
      row,
      (item.provider || "") +
        " · " +
        item.kind +
        " · " +
        item.prompt.slice(0, 55),
      () => {
        dialog.close();
        load(item);
      },
    );
    if (item.provider === "local" && state.local)
      button(row, "Run locally", () => {
        dialog.close();
        load(item);
        run(settings());
      });
    button(row, "Remove", async () => {
      await api(
        "recipes",
        state.recipes.filter((_, j) => i !== j),
      );
      await refresh();
      dialog.close();
      $("#workflows").click();
    });
  });
};
function ask(p) {
  const el = add(thread, "article");
  add(el, "strong", p.prompt);
  if (p.kind === "approval") {
    for (const decision of p.accepted_answers)
      button(el, decision === "approve" ? "Approve generation" : "Reject", () =>
        run({ answer: { kind: "approval", decision } }),
      );
    return;
  }
  const answers = p.questions.map((q) => {
    add(el, "p", q.text);
    const choices = q.options.map((o) => {
      const line = add(el, "label"),
        input = add(line, "input");
      input.type = q.multiple ? "checkbox" : "radio";
      input.name = q.id;
      input.value = o.id;
      line.append(o.label);
      return input;
    });
    let other;
    if (q.allow_text) {
      other = add(el, "input");
      other.type = "text";
      other.placeholder = "Your answer";
    }
    return () => ({
      question_id: q.id,
      selected_option_ids: choices.filter((x) => x.checked).map((x) => x.value),
      text: other?.value.trim() || undefined,
    });
  });
  button(el, "Continue", () => {
    const data = answers.map((fn) => fn());
    if (data.some((a) => !a.text && !a.selected_option_ids.length))
      return notice("Answer each question first.", true);
    run({ answer: { kind: "answers", answers: data } });
  });
}
async function media(el, m, f) {
  const local = !!(m.effect || m.asset);
  const derived = local && m.kind !== "Image";
  if (derived && f) {
    const a = add(el, "a", "Source PNG");
    a.href = f.url;
    a.download = "forma.png";
  }
  if (derived) f = null;
  let src = f?.url,
    type = f?.kind,
    ext;
  if (!f) {
    const status = add(
      el,
      "small",
      derived ? "Building " + m.kind + "…" : "Rendering sample…",
    );
    try {
      const key = m.preview || (m.asset ? m.asset + m.kind : m.seed);
      if (!cache.has(key)) {
        if (cache.size >= 8) cache.delete(cache.keys().next().value);
        cache.set(key, derived ? localMedia(m) : preview(m));
      }
      const result = await cache.get(key).catch((e) => {
        cache.delete(key);
        throw e;
      });
      if (!el.isConnected) return;
      src = URL.createObjectURL(result.blob);
      urls.push(src);
      ext = result.ext;
      type = m.kind.toLowerCase();
    } catch {
      add(
        el,
        "p",
        "Rendering failed. Try a current browser with WebGL and WebM support.",
      );
      return;
    } finally {
      status.remove();
    }
  }
  if (!/^https:|^blob:/.test(src) && !src?.startsWith("/api/art/")) return;
  const subtype = f?.mime?.split("/")[0];
  if (["image", "audio", "video"].includes(subtype)) type = subtype;
  if (["image", "video", "audio"].includes(type)) {
    const e = add(el, type === "image" ? "img" : type);
    e.controls = true;
    e.alt = "Generated result";
    e.src = src;
    if (local && type === "image") {
      e.alt = m.prompt;
      e.onload = () => {
        if (el === thread.lastElementChild)
          el.scrollIntoView({ block: "nearest" });
      };
    }
    e.onerror = () => add(el, "small", "Media unavailable or expired.");
  } else if (type === "3d") {
    const canvas = add(el, "canvas");
    viewer(canvas, src).catch(() => canvas.remove());
  }
  const a = add(el, "a", f ? "Open file" : "Download");
  a.href = src;
  a.target = "_blank";
  a.rel = "noopener";
  if (!f) a.download = "forma." + ext;
  else {
    button(el, "Download", async () => {
      try {
        const res = await fetch(src);
        if (!res.ok) throw Error();
        const u = URL.createObjectURL(await res.blob());
        urls.push(u);
        const link = document.createElement("a");
        link.href = u;
        link.download = "forma." + (f.mime?.split("/")[1] || "bin");
        link.click();
      } catch {
        notice("Use Open file and save from your browser.", true);
      }
    });
    if (type === "image" || type === "video")
      button(el, "Use reference", async () => {
        if (local) return useImage(src);
        clearRef();
        $("#ref").hidden = false;
        url.value = src;
        models();
        prompt.focus();
      });
  }
}
function show(c) {
  chat = c;
  thread.replaceChildren();
  urls.forEach((x) => URL.revokeObjectURL(x));
  urls = [];
  $("#home").hidden = $("#ideas").hidden = !!c;
  form.hidden = !!c?.pending || !!(c && !enabled(c));
  notice(
    c && !enabled(c)
      ? "History from a different mode. Start a new chat to continue."
      : "",
  );
  for (const m of c?.messages || []) {
    const el = add(thread, "article");
    add(
      el,
      "p",
      m.prompt + (m.reference ? " · Reference attached" : ""),
      "user",
    );
    add(el, "strong", "✳ Forma");
    if (m.asset) el.dataset.asset = m.asset;
    if (m.text) add(el, "p", m.text);
    if (m.error) {
      add(el, "p", m.error, "working");
      if (c.live && state.local && m.prompt && m.kind)
        button(el, "Try locally", () => {
          if (!busy) load({ ...m, provider: "local", model: "" });
        });
    }
    if (m.preview || m.effect) media(el, m);
    for (const f of m.files) media(el, m, f);
    if (m.kind && !c.pending && enabled(c))
      button(
        el,
        m.error ? "Edit and retry" : m.reference ? "Edit prompt" : "Regenerate",
        () => {
          if (busy) return;
          if (m.reference || m.error) {
            prompt.value = m.prompt;
            kind.value = m.kind;
            ratio.value = m.ratio;
            clearRef();
            models(m.model);
            prompt.focus();
            return notice(
              m.reference
                ? "Reattach your reference before sending."
                : "Review the prompt before sending again.",
              true,
            );
          }
          run({
            kind: m.kind,
            ratio: m.ratio,
            model: m.model,
            prompt: m.prompt,
          });
        },
      );
  }
  if (c?.pending && enabled(c)) ask(c.pending);
  if (c)
    requestAnimationFrame(() =>
      thread.lastChild?.scrollIntoView({ block: "start" }),
    );
}
async function run(payload) {
  if (busy) return;
  if (state.locked) return $("#account").click();
  busy = true;
  engine.disabled = true;
  form.inert = true;
  thread.inert = true;
  $("#send").disabled = true;
  $("#home").hidden = $("#ideas").hidden = true;
  const el = add(thread, "article");
  if (payload.prompt) add(el, "p", payload.prompt, "user");
  const phase = add(el, "strong", "Connecting…", "working progress"),
    reply = add(el, "p");
  el.scrollIntoView();
  const started = Date.now();
  const clock = add(el, "small");
  const timer = setInterval(() => {
    clock.textContent = Math.floor((Date.now() - started) / 1000) + "s elapsed";
  }, 1000);
  let id = chat?.id;
  try {
    const res = await api(
      "run",
      { ...payload, id, provider: engine.value },
      true,
    );
    let buffer = "",
      done = false;
    for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
      buffer += chunk;
      let lines = buffer.split("\n");
      buffer = lines.pop();
      for (const line of lines) {
        const update = JSON.parse(line);
        if (update.id) id = update.id;
        if (update.chat) {
          done = true;
          prompt.value = "";
          clearRef(true);
          show(update.chat);
          await refresh();
        } else {
          phase.textContent = "✳ " + update.phase;
          reply.textContent = update.text || "";
        }
      }
    }
    if (!done)
      throw Error("Connection interrupted. Reopen history before retrying.");
  } catch (e) {
    el.remove();
    show(chat);
    notice(e.message, true);
    await refresh();
  } finally {
    clearInterval(timer);
    busy = false;
    engine.disabled = false;
    form.inert = false;
    thread.inert = false;
    $("#send").disabled = false;
  }
}
form.onsubmit = async (e) => {
  e.preventDefault();
  if (busy) return;
  const b = settings();
  const originalChat = chat?.id;
  if (!b.prompt) return notice("Describe what to create.", true);
  if (engine.value === "preview" && (file.files.length || url.value))
    return notice(
      "Reference editing requires live fal access. Clear the attachment to try a local sample.",
      true,
    );
  if (engine.value === "local" && file.files.length) {
    b.mime = "image/png";
    b.data = await normalizeImage(file.files[0], b.ratio);
  }
  if (engine.value === "fal" && (file.files.length || url.value)) {
    b.mime = mime();
    if (file.files.length)
      b.data = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(",")[1]);
        reader.onerror = reject;
        reader.readAsDataURL(file.files[0]);
      });
    else b.url = url.value;
  }
  if (engine.value !== b.provider || chat?.id !== originalChat)
    return notice(
      "Provider or chat changed. Review your draft and send again.",
      true,
    );
  await run(b);
};
prompt.onkeydown = (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    form.requestSubmit();
  }
};
const ideas = [
  [
    "Amber peaks",
    "A vintage screen print of birds above a vermilion mountain range at sunset",
  ],
  [
    "Orbital drift",
    "A slow tracking shot over indigo hills on a planet with a ringed moon",
  ],
  [
    "Jade valley",
    "Layered evergreen forest in blue green mist, Japanese woodcut style",
  ],
  ["Solar trail", "An orange sun behind distant pine trees, fine paper grain"],
  ["After midnight", "A time lapse of stars moving over violet ridges"],
  ["Coastal haze", "A teal alpine valley with soft golden sunlight"],
];
let offset = 0;
function cards() {
  $("#cards").replaceChildren();
  for (let i = 0; i < 3; i++) {
    const [title, text] = ideas[(offset + i) % ideas.length],
      b = button($("#cards"), "", () => {
        prompt.value = text;
        kind.value = (offset + i) % 3 === 1 ? "Video" : "Image";
        notice();
        models();
        prompt.focus();
      });
    paint(add(b, "canvas"), title, (offset + i) % 3);
    add(b, "span", title);
  }
}
$("#shuffle").onclick = () => {
  offset = (offset + 1) % ideas.length;
  cards();
};
cards();
await refresh();
notice();
models();

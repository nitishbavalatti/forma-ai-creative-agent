// Seeded landscape illustrations, drawn locally without network or model calls.
export function paint(canvas, seed, scene = 0, ratio = "16:9", time = 0) {
  let n = 17;
  for (let ch of seed) n = (31 * n + ch.charCodeAt(0)) >>> 0;
  const rand = () =>
    (n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 4294967296;
  let w = (canvas.width = 900),
    h = (canvas.height = ratio === "1:1" ? 900 : ratio === "9:16" ? 1600 : 540);
  const c = canvas.getContext("2d"),
    palette = [
      [
        "#ff663c",
        "#ffd58a",
        "#fff4c6",
        "#da5430",
        "#932d26",
        "#441b29",
        "#211729",
      ],
      [
        "#14204c",
        "#f8a5a1",
        "#ffdbad",
        "#846892",
        "#433e74",
        "#222654",
        "#0d1131",
      ],
      [
        "#128e9f",
        "#fff1b5",
        "#fff6cb",
        "#69aa98",
        "#207a75",
        "#144654",
        "#082c37",
      ],
    ][scene % 3];
  const grad = c.createLinearGradient(0, 0, 0, h * 0.73);
  grad.addColorStop(0, palette[0]);
  grad.addColorStop(1, palette[1]);
  c.fillStyle = grad;
  c.fillRect(0, 0, w, h);
  function circle(x, y, r, color) {
    c.beginPath();
    c.arc(x, y, r, 0, 7);
    c.fillStyle = color;
    c.fill();
  }
  let sx = scene === 1 ? 575 : 330 + rand() * 200,
    sy = h * 0.35 + time * 8;
  if (scene === 1)
    for (let j = 0; j < 350; j++)
      circle(rand() * w, rand() * h * 0.5, rand() * 1.9, "#ffffffaa");
  circle(sx, sy, scene === 1 ? 135 : 94, palette[2]);
  if (scene === 1) {
    c.beginPath();
    c.ellipse(sx, sy, 245, 26, -0.39, 0, Math.PI);
    c.strokeStyle = "#fff3da";
    c.lineWidth = 9;
    c.stroke();
  }
  for (let j = 0; j < 34; j++) {
    let x = rand() * w,
      y = h * (0.1 + rand() * 0.45);
    c.fillStyle = "#fff4cc30";
    c.fillRect(x + time * 24, y, rand() * 225, rand() * 6);
  }
  for (let l = 0; l < 4; l++) {
    const offset = rand() * 8;
    let ridge = (x) =>
      h * (0.61 + l * 0.115) +
      Math.sin(x / 105 + offset) * 45 +
      Math.cos(x / 53 + offset) * 13 +
      Math.sin(x / 18) * 4 -
      Math.abs(x - 460) * 0.19;
    c.beginPath();
    c.moveTo(0, h);
    for (let x = 0; x <= w; x += 2) c.lineTo(x, ridge(x) + rand() * 6);
    c.lineTo(w, h);
    c.fillStyle = palette[3 + l];
    c.fill();
    if (l >= 2)
      for (let j = 0; j < 350; j++) {
        let x = rand() * w,
          y = ridge(x) + 6,
          s = rand() * (l === 3 ? 110 : 30);
        c.beginPath();
        c.moveTo(x - s * 0.15, y);
        c.lineTo(x, y - s);
        c.lineTo(x + s * 0.15, y);
        c.fill();
      }
  }
  if (scene !== 1)
    for (let j = 0; j < 7; j++) {
      let x = 150 + rand() * 175 + time * 55,
        y = h * 0.24 + rand() * 65;
      c.beginPath();
      c.moveTo(x - 12, y - 5);
      c.quadraticCurveTo(x, y - 4, x, y + 4);
      c.quadraticCurveTo(x + 7, y - 5, x + 14, y - 5);
      c.strokeStyle = palette[6];
      c.lineWidth = 3;
      c.stroke();
    }
  let img = c.getImageData(0, 0, w, h);
  for (let j = 0; j < img.data.length; j += 4) {
    let v = rand() * 23 - 11;
    for (let k = 0; k < 3; k++) img.data[j + k] += v;
  }
  c.putImageData(img, 0, 0);
}
function wave(seed) {
  const n = 44100,
    buf = new ArrayBuffer(44 + n * 2),
    v = new DataView(buf);
  const str = (i, s) =>
    [...s].forEach((c, j) => v.setUint8(i + j, c.charCodeAt(0)));
  const int = (i, x) => v.setUint32(i, x, true),
    short = (i, x) => v.setUint16(i, x, true);
  str(0, "RIFF");
  int(4, 36 + n * 2);
  str(8, "WAVEfmt ");
  int(16, 16);
  short(20, 1);
  short(22, 1);
  int(24, 22050);
  int(28, 44100);
  short(32, 2);
  short(34, 16);
  str(36, "data");
  int(40, n * 2);
  let s = 0;
  for (let i = 0; i < n; i++) {
    s = 0.93 * s + 0.07 * (Math.random() - 0.5);
    short(44 + i * 2, s * 54000 * Math.sin((Math.PI * i) / n) ** 2);
  }
  return new Blob([buf], { type: "audio/wav" });
}
async function movie(seed, scene, ratio) {
  const c = document.createElement("canvas");
  paint(c, seed, scene, ratio);
  const stream = c.captureStream(15),
    rec = new MediaRecorder(stream, { mimeType: "video/webm" }),
    chunks = [];
  rec.ondataavailable = (e) => chunks.push(e.data);
  const result = new Promise(
    (resolve) =>
      (rec.onstop = () => resolve(new Blob(chunks, { type: "video/webm" }))),
  );
  rec.start();
  for (let i = 0; i < 32; i++) {
    paint(c, seed, scene, ratio, i / 16);
    await new Promise((r) => setTimeout(r, 60));
  }
  rec.stop();
  stream.getTracks().forEach((t) => t.stop());
  return result;
}
export async function preview(m) {
  let scene = parseInt(m.preview[0], 16) % 3;
  if (m.kind === "Image") {
    const canvas = document.createElement("canvas");
    paint(canvas, m.preview, scene, m.ratio);
    return { blob: await new Promise((r) => canvas.toBlob(r)), ext: "png" };
  }
  if (m.kind === "Video")
    return { blob: await movie(m.preview, scene, m.ratio), ext: "webm" };
  if (m.kind === "Audio") return { blob: wave(m.preview), ext: "wav" };
  const T = await import("three"),
    { GLTFExporter } = await import("three/addons/exporters/GLTFExporter.js");
  const mesh = new T.Mesh(
    new T.TorusKnotGeometry(1, 0.32, 150, 24),
    new T.MeshStandardMaterial({ color: 0xff6622 }),
  );
  return {
    blob: new Blob([
      await new GLTFExporter().parseAsync(mesh, { binary: true }),
    ]),
    ext: "glb",
  };
}
export async function viewer(canvas, url) {
  const T = await import("three"),
    { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js"),
    { OrbitControls } = await import("three/addons/controls/OrbitControls.js");
  const renderer = new T.WebGLRenderer({ canvas, antialias: true });
  renderer.setSize(800, 480, false);
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(42, 800 / 480, 0.01, 100);
  camera.position.z = 4;
  scene.background = new T.Color(0x25242a);
  const model = (await new GLTFLoader().loadAsync(url)).scene,
    box = new T.Box3().setFromObject(model);
  model.position.sub(box.getCenter(new T.Vector3()));
  const group = new T.Group();
  group.add(model);
  group.scale.setScalar(
    2.4 / Math.max(...box.getSize(new T.Vector3()).toArray()),
  );
  const sun = new T.DirectionalLight(0xffeeee, 4);
  sun.position.set(3, 4, 5);
  scene.add(group, sun, new T.HemisphereLight(0xffffff, 0xffaaaa, 1.8));
  const controls = new OrbitControls(camera, canvas);
  const render = () => renderer.render(scene, camera);
  controls.addEventListener("change", render);
  render();
}

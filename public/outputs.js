// The local renderer accepts only normalized PNGs. Strip metadata and crop to fit.
export async function normalizeImage(file, ratio) {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type))
    throw Error("Local mode accepts PNG, JPEG and WebP images.");
  const image = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  const w = (canvas.width =
    ratio === "16:9" ? 640 : ratio === "9:16" ? 360 : 512);
  const h = (canvas.height =
    ratio === "16:9" ? 360 : ratio === "9:16" ? 640 : 512);
  const ctx = canvas.getContext("2d");
  const s = Math.max(w / image.width, h / image.height);
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(
    image,
    (w - image.width * s) / 2,
    (h - image.height * s) / 2,
    image.width * s,
    image.height * s,
  );
  image.close();
  return canvas.toDataURL("image/png").split(",")[1];
}

// Seeded noise keeps the same texture when a saved sound is reopened.
function sound(m) {
  const rate = 24000,
    n = rate * 6,
    b = new ArrayBuffer(44 + 2 * n),
    d = new DataView(b);
  const write = (off, s) =>
    [...s].forEach((c, i) => d.setUint8(i + off, c.charCodeAt(0)));
  const word = (off, v) => d.setUint16(off, v, true),
    int = (off, v) => d.setUint32(off, v, true);
  write(0, "RIFF");
  int(4, b.byteLength - 8);
  write(8, "WAVEfmt ");
  int(16, 16);
  word(20, 1);
  word(22, 1);
  int(24, rate);
  int(28, rate * 2);
  word(32, 2);
  word(34, 16);
  write(36, "data");
  int(40, n * 2);
  let seed = parseInt(m.seed.slice(0, 8), 16);
  const rand = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  let low = 0,
    mid = 0,
    drop = 0,
    previous = 0,
    phase = 0,
    tone = 0;
  for (let i = 0; i < n; i++) {
    const t = i / rate,
      x = rand() * 2 - 1;
    low += 0.035 * (x - low);
    mid += 0.32 * (x - mid);
    let y = low * (0.9 + 0.4 * Math.sin(t * 2.8) + 0.25 * Math.sin(t * 5));
    if (m.effect === "rain") {
      if (rand() < 0.0016) {
        drop = 0.25 + rand() * 0.35;
        tone = 0.25 + rand() * 1.4;
      }
      phase += tone;
      drop *= 0.993;
      y = 0.095 * (x - previous) + drop * Math.sin(phase);
    } else if (m.effect === "surf") {
      const swell = 0.5 - 0.5 * Math.cos(t * Math.PI * 0.72);
      y = low * 0.72 + mid * 0.57 * swell + (x - mid) * 0.11 * swell ** 3;
    }
    previous = x;
    const fade = Math.min(1, t * 4, (6 - t) * 4);
    d.setInt16(44 + i * 2, Math.tanh(y * 1.7) * fade * 27500, true);
  }
  return { blob: new Blob([b], { type: "audio/wav" }), ext: "wav" };
}

async function sculpt(T, src) {
  const image = new Image();
  image.src = src;
  await image.decode();
  const canvas = document.createElement("canvas");
  const ar = image.naturalWidth / image.naturalHeight;
  const w = (canvas.width = Math.round(144 * Math.min(ar, 1))),
    h = (canvas.height = Math.round(w / ar));
  const c = canvas.getContext("2d");
  c.drawImage(image, 0, 0, w, h);
  const px = c.getImageData(0, 0, w, h).data;
  const mesh = new T.PlaneGeometry(2 * ar, 2, w - 1, h - 1);
  const levels = new Float32Array(w * h),
    colors = new Float32Array(3 * w * h);
  const color = new T.Color();
  for (let i = 0; i < w * h; i++) {
    const [r, g, b] = [px[i * 4], px[i * 4 + 1], px[i * 4 + 2]];
    levels[i] = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    color
      .setRGB(r / 255, g / 255, b / 255, T.SRGBColorSpace)
      .toArray(colors, i * 3);
  }
  // Smooth spatial noise before displacing the mesh along its normal.
  for (let i = 0; i < levels.length; i++) {
    let sum = 0,
      n = 0;
    for (
      let j = Math.max(0, Math.floor(i / w) - 2);
      j <= Math.min(h - 1, Math.floor(i / w) + 2);
      j++
    )
      for (
        let k = Math.max(0, (i % w) - 2);
        k <= Math.min(w - 1, (i % w) + 2);
        k++
      ) {
        sum += levels[j * w + k];
        n++;
      }
    mesh.attributes.position.setZ(i, 0.32 * (sum / n - 0.5));
  }
  mesh.setAttribute("color", new T.BufferAttribute(colors, 3));
  mesh.computeVertexNormals();
  const material = new T.MeshStandardMaterial({
    side: T.DoubleSide,
    vertexColors: true,
    roughness: 0.86,
  });
  return { object: new T.Mesh(mesh, material), ar };
}

async function film(T, object, ar) {
  const renderer = new T.WebGLRenderer({
    antialias: true,
    preserveDrawingBuffer: true,
  });
  renderer.setSize(
    ar > 1 ? 768 : ar < 1 ? 432 : 576,
    ar > 1 ? 432 : ar < 1 ? 768 : 576,
  );
  const scene = new T.Scene();
  scene.background = new T.Color(0x14151a);
  const camera = new T.PerspectiveCamera(42, ar, 0.01, 20);
  const sun = new T.DirectionalLight(0xfff1da, 1.25);
  scene.add(object, sun, new T.HemisphereLight(0xffffff, 0xdde2ff, 1.95));
  function frame(t) {
    const orbit = 2 * Math.PI * t;
    camera.position.set(
      0.52 * Math.sin(orbit) * Math.min(1, ar),
      0.16 * Math.cos(orbit),
      2.08 + 0.12 * Math.cos(orbit),
    );
    camera.lookAt(0, 0, 0);
    sun.position.set(2 * Math.cos(orbit), 1, 2.8);
    renderer.render(scene, camera);
  }
  let stream;
  try {
    frame(0);
    stream = renderer.domElement.captureStream(24);
    const recorder = new MediaRecorder(stream, {
      mimeType: "video/webm",
      videoBitsPerSecond: 3200000,
    });
    const parts = [];
    const complete = new Promise((resolve, reject) => {
      recorder.ondataavailable = (e) => parts.push(e.data);
      recorder.onerror = (e) => reject(e.error);
      recorder.onstop = () =>
        resolve({ blob: new Blob(parts, { type: "video/webm" }), ext: "webm" });
    });
    recorder.start();
    const start = performance.now();
    while (performance.now() - start < 4000) {
      frame((performance.now() - start) / 4000);
      await new Promise((done) => setTimeout(done, 33));
    }
    recorder.stop();
    return await complete;
  } finally {
    stream?.getTracks().forEach((t) => t.stop());
    renderer.dispose();
  }
}

export async function localMedia(m) {
  if (m.effect) return sound(m);
  const T = await import("three");
  const { object, ar } = await sculpt(T, m.files[0].url);
  try {
    if (m.kind === "Video") return await film(T, object, ar);
    const { GLTFExporter } =
      await import("three/addons/exporters/GLTFExporter.js");
    const binary = await new GLTFExporter().parseAsync(object, {
      binary: true,
    });
    return {
      blob: new Blob([binary], { type: "model/gltf-binary" }),
      ext: "glb",
    };
  } finally {
    object.geometry.dispose();
    object.material.dispose();
  }
}

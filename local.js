import { PNG } from "pngjs";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { readFile, writeFile, unlink } from "node:fs/promises";
import { randomUUID, randomInt } from "node:crypto";
import { join, resolve } from "node:path";
import { homedir } from "node:os";

export const localHome =
  process.env.FORMA_HOME ||
  join(process.env.LOCALAPPDATA || homedir(), "FormaAI");
export const engine = join(
  localHome,
  "bin",
  process.platform === "win32" ? "sd-cli.exe" : "sd-cli",
);
export const checkpoint = join(localHome, "sd_turbo.safetensors");
export const outputDir = resolve("data", "renders");
const dimensions = {
  "1:1": [512, 512],
  "16:9": [640, 360],
  "9:16": [360, 640],
};
function preferredDevice() {
  return process.env.FORMA_DEVICE || "cpu";
}
// SD rounds latent dimensions to whole blocks. Remove only the padded border.
export function cropOutput(buffer, w, h) {
  const source = PNG.sync.read(buffer);
  const dx = source.width - w,
    dy = source.height - h;
  if (dx < 0 || dy < 0 || dx >= 64 || dy >= 64)
    throw Error("Unexpected render size");
  if (!dx && !dy) return buffer;
  const result = new PNG({ width: w, height: h });
  PNG.bitblt(
    source,
    result,
    Math.floor(dx / 2),
    Math.floor(dy / 2),
    w,
    h,
    0,
    0,
  );
  return PNG.sync.write(result);
}
let running = false;
export function localRenderer() {
  if (!existsSync(engine) || !existsSync(checkpoint)) return null;
  return async function render({ prompt, ratio, data, quality }, progress) {
    if (running) throw Error("GPU occupied");
    running = true;
    const id = randomUUID(),
      input = join(outputDir, id + "-input.png"),
      output = join(outputDir, id + ".png");
    try {
      mkdirSync(outputDir, { recursive: true });
      const [w, h] = dimensions[ratio];
      const steps = quality === "detail" ? 4 : 2,
        seed = randomInt(1, 2147483647);
      const args = [
        "-m",
        checkpoint,
        "-o",
        output,
        "-W",
        String(w),
        "-H",
        String(h),
        "--cfg-scale",
        "1",
        "--sampling-method",
        "euler_a",
        "--steps",
        String(steps),
        "-s",
        String(seed),
        "--type",
        "q8_0",
        "--mmap",
        "--backend",
        preferredDevice(),
        "-t",
        "4",
        "--vae-tiling",
        "--vae-tile-size",
        "256x256",
      ];
      if (data) {
        const ref = Buffer.from(data, "base64");
        if (
          ref.length < 33 ||
          ref.toString("ascii", 12, 16) !== "IHDR" ||
          ref.readUInt32BE(16) !== w ||
          ref.readUInt32BE(20) !== h
        )
          throw Error("Invalid normalized image");
        await writeFile(input, ref, { flag: "wx" });
        args.push("-i", input, "--strength", "0.6");
      }
      args.push("-p", prompt.trim());
      progress("Loading SD-Turbo");
      await new Promise((ok, fail) => {
        // The prompt is a single argument. Never pass it to a shell.
        const env = { ...process.env };
        delete env.FAL_KEY;
        delete env.STUDIO_INVITE;
        const p = spawn(engine, args, {
          env,
          windowsHide: true,
          timeout: 480000,
          stdio: ["ignore", "pipe", "pipe"],
        });
        let tail = "",
          stage = 0;
        function log(chunk) {
          const s = chunk.toString();
          tail = (tail + s).slice(-1500);
          if (
            stage === 0 &&
            /sampling|generating image|conditioning/i.test(s)
          ) {
            progress("Generating pixels");
            stage = 1;
          }
          if (stage < 2 && /decoding|decode latent/i.test(s)) {
            progress("Decoding image");
            stage = 2;
          }
        }
        p.stdout.on("data", log);
        p.stderr.on("data", log);
        p.on("error", fail);
        p.on("close", (code) => {
          if (code === 0) ok();
          else {
            if (process.env.FORMA_DEBUG) console.error(tail);
            fail(Error("Local engine stopped"));
          }
        });
      });
      const png = await readFile(output);
      const final = cropOutput(png, w, h);
      if (final !== png) await writeFile(output, final);
      return { id, seed, width: w, height: h, steps };
    } finally {
      running = false;
      if (data) await unlink(input).catch(() => {});
    }
  };
}

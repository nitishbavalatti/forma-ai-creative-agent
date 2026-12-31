# Forma • GoStudio.ai Product Engineering Assignment

**V1 — Core flow**. A creative chat with fal Agent SDK integration, streamed status and responses, questions, approvals, media uploads, reference URLs, downloads, history, regeneration and responsive light/dark themes.

**V2 — Extensions included, in priority order**

1. Accounts, history sync and a private gallery help creators return to earlier work on the same server.
2. Saved workflows retain the prompt, provider, format, model and aspect ratio for repeated briefs.
3. Provider and model controls give creators a choice between the fal catalog and offline generation. The local path uses SD-Turbo and requires no API key.
4. Audio, video and 3D views let creators try other formats. Their capabilities depend on the provider.

Both stages share one application. See [the one-page product note](WRITEUP.md). The separate local engine cannot verify the assignment's required fal integration. The installed fal SDK has been tested with simulated responses. Live fal requests returned an account lock during testing.

## Run the app

Use Node.js 24 LTS with npm and a modern Chromium browser. The server uses Node's experimental built-in SQLite module. From the project folder run

```sh
npm ci
npm start
```

Open http://127.0.0.1:3210. The top-right selector shows which engine will receive the prompt. Changing it starts a fresh conversation and clears references. A saved thread stays with its original provider. There is no silent retry through a different provider.

| Mode | Image | Video | Audio | 3D |
|---|---|---|---|---|
| Local AI | SD-Turbo text-to-image or reference remix | Four-second camera move across a relief made from the generated frame | Six-second wind, surf or rain synthesis | Textured relief mesh from image brightness |
| fal Agent | Agent-directed generation or editing | Agent-directed generation or editing | Sound effects | Image-to-3D with a reference |
| Preview | Procedural illustration | Sample WebM | Wind sample | Sample knot |

Preview is available without installing a model. It demonstrates the interface with samples and does not interpret prompts. With local assets installed, Local AI is selected on startup. Otherwise the server offers fal if a key is configured, or Preview.

## Set up Local AI on Windows x64

This machine needs the setup step only once. The default uses four CPU threads. GPU acceleration is optional and needs a Vulkan-capable GPU and current drivers. Allow at least 7 GB free for the engine and weights. In PowerShell, from the project directory, run

```powershell
.\setup-local.ps1
npm start
```

Restart an already running server after setup. The script downloads one pinned [stable-diffusion.cpp release](https://github.com/leejet/stable-diffusion.cpp/releases/tag/master-1352-400a530) and the [SD-Turbo weights](https://huggingface.co/stabilityai/sd-turbo) to `%LOCALAPPDATA%\FormaAI`. SHA-256 checks run before installation. The model is about 5.21 GB. The ZIP does not redistribute the model or the executable. Review the linked model card and license before commercial use.

- Try “Studio photo of a turquoise ceramic cup on a peach background, soft side lighting.” Start at 1:1. Turbo runs two denoising steps and Detail runs four.
- Use **Use reference** or the gallery's **Remix** action to transform a result. Describe the complete target image in each turn. Local AI has no conversation reasoning. References are center-cropped to the chosen ratio. Prompt text and temporary reference images stay on the machine running the app.
- Use **Audio** to select a synthesized effect. **Video** and **3D** generate an image with SD-Turbo, then use a displaced, colored triangle mesh in the browser. These are motion studies and reliefs, not independent generative video models or full object reconstructions. Keep the tab visible while recording WebM. WebGL is required. The source PNG remains available.
- Local images persist in `data/renders`. Each image is accessible through its owner's session. Video and GLB files are derived in the browser when reopened. Download exports you want to keep. The gallery shows the 60 latest source images.
- If several jobs compete for the GPU, wait for the first to finish. To change hardware, run `& "$env:LOCALAPPDATA\FormaAI\bin\sd-cli.exe" --list-devices` in PowerShell and set `FORMA_DEVICE` in .env to a listed device. CPU rendering can be slow. The server stops the local process after eight minutes.

## Enable fal Agent

1. Use a funded account with an AGENT-permission key. See the [fal SDK quickstart](https://fal.ai/docs/documentation/agent/sdk/quickstart).
2. If .env is missing, copy .env.example to .env. Set FAL_KEY there. Keep it private.
3. Restart the server. Choose **fal Agent** in the top-right selector. Configuring a key does not verify access. Model runs may use credits. Review plans and costs before approving.
4. Try a product photo, then ask for a color change in the same thread. Use the plus button for PNG, JPEG, WebP, MP4 or WebM up to 12 MiB or attach an HTTPS reference. For 3D, attach an image. Auto delegates selection to the agent. Explicit model choices are preferences.

Live prompts and references go to fal. Download assets promptly because provider links can expire. Losing a connection does not cancel a job already accepted by fal. Check history and your dashboard before retrying.

## Configuration

| Variable | Purpose |
|---|---|
| FAL_KEY | Only needed for fal Agent. Server-side. |
| PORT | HTTP port, default 3210. |
| STUDIO_INVITE | Optional private-host registration code. Leave empty for desktop use. |
| FORMA_HOME | Optional absolute path containing bin/sd-cli.exe and sd_turbo.safetensors. Set it in the shell too when using a custom setup directory. |
| FORMA_DEVICE | Optional inference device override, e.g. Vulkan1 or cpu. |

## Testing

- `npm test` runs 16 automated tests. Includes the installed SDK with a simulated HTTP transport, mock uploads, account isolation, local render routing, waveform output and error paths.
- `npm run test:local` runs three real local inferences with an in-memory test database. It checks a square image, a reference remix, widescreen output, authenticated file reads and the gallery. It does not call fal.
- `npm run test:live` is an interactive paid test requiring FAL_KEY. It requests one fal image and verifies the returned bytes. It deliberately asks for confirmation first.

## Architecture and deployment

`server.js` manages server-side credentials, hashed passwords, HTTP-only cookies and SQLite. Agent snapshots are streamed as newline-delimited JSON. The conversation ID and pending question identifiers are stored separately so approvals resume the correct response. `local.js` launches an isolated CLI process for each local render. `public/app.js` manages UI state. `public/outputs.js` builds local sound, video and 3D exports. `public/media.js` draws sample media and provides the GLB viewer.

Guest history belongs to a browser session. Register to keep that history across logins. Signing into an existing account switches histories. Signing out revokes the account's sessions. Workflows exclude uploaded files. The app refreshes history on focus.

For private hosting use one Node process, a persistent data volume, an HTTPS reverse proxy with buffering disabled, and a long random STUDIO_INVITE. Setting the invite binds all interfaces, requires registration and enables secure cookies. Restrict direct backend access. Devices connected to the same hosted server share their account data. No external hosting is provisioned. Local AI executes on the server, so install its model there if needed.

Use with trusted collaborators only. Users share the operator's fal account, context and budget. Public rollout would require provider isolation, per-user spending limits, retention controls, abuse prevention and durable job recovery. Keep secrets and history out of submissions.

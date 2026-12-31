# Forma — From a brief to a usable asset

**V1 · Core flow** — Image and video chat through the fal Agent SDK, reference edits, progress, clarification and approval forms, conversation history, regeneration and downloads.

**V2 · Extensions built in priority order**

1. Account sync and a local gallery help a creator find previous work and resume it on the same server.
2. Saved workflows reuse a prompt, provider and output settings across a series of assets.
3. Model controls and local image generation let a creator experiment before committing to paid runs.
4. Sound, video and 3D exports let a creator explore a product concept in other formats.

## The user problem

A shop owner has a product photo and a direction like “warm morning light.” They need to see a first draft quickly, refine it without losing the original, and know when they are spending money. A long model list is a poor starting point for that task.

## The first session

Three starter illustrations fill the prompt so someone can try a brief without writing it from scratch. The provider selector and composer explain where the work happens. With fal, a reviewer can follow the agent's progress and answer questions in the thread. With Local AI, the creator can generate an image, select **Use reference**, describe a new variation and compare the results. An existing thread stays with its original provider.

## Trade-offs

I prioritized one complete request and refinement loop. A saved workflow stores the creative brief without copying private uploads. Accounts and the gallery use a single server and persistent storage. Local outputs remain accessible there, while fal links can expire.

When the fal account returned a lock error, I added an explicit offline path. SD-Turbo runs on the host and can remix an image. It does not reason over chat history. For local 3D and video, the browser turns an image into a relief mesh, then exports it or records a moving camera. Ambient sounds use seeded synthesis. These inexpensive studies have less range than dedicated generation models.

## What testing taught me

A generation can pause for input while remaining healthy. The SDK tests showed why the conversation ID, response ID and pending question ID must be stored separately. Provider isolation matters too. A missing local engine must never turn into a paid request.

Sixteen automated tests cover provider routing, approvals, saved workflows, account boundaries, generated file access and error handling. Live fal generation remains unverified because the account rejected API access. The next evaluation would measure whether a first-time user can create and refine an image without help, along with the cost and latency of the live path.
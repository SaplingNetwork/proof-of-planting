/**
 * A Classifier backed by Cloudflare Workers AI (Llama 4 Scout, vision).
 *
 * It calls the OpenAI-compatible Chat Completions endpoint and sends the photo
 * as a base64 data URI in an image_url part. Cloudflare's model page lists
 * Vision as supported but does not document the image field, so this request
 * shape is the standard OpenAI one and HAS NOT BEEN TRIED AGAINST THE LIVE API
 * YET. The first real run is the test; if it is refused, the error text says
 * so and every photo is reported as NOT SCREENED, never as a pass.
 *
 * Phone photos run to several megabytes. If the endpoint rejects them for size,
 * the photo has to be downscaled for screening only — the hash check in
 * screenPackage always runs on the original, sealed bytes first.
 *
 * fetch is injected so the request and the answer handling can be tested
 * without a network or a token.
 */

import { parseVerdict, SCREEN_PROMPT, type Classifier } from "./screen.ts";

export const WORKERS_AI_VISION_MODEL = "@cf/meta/llama-4-scout-17b-16e-instruct";

export interface WorkersAiOptions {
  accountId: string;
  apiToken: string;
  model?: string;
  fetch?: typeof fetch;
}

function base64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function workersAiClassifier(opts: WorkersAiOptions): Classifier {
  const doFetch = opts.fetch ?? fetch;
  const url = `https://api.cloudflare.com/client/v4/accounts/${opts.accountId}/ai/v1/chat/completions`;
  return async (image, mime) => {
    const res = await doFetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${opts.apiToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: opts.model ?? WORKERS_AI_VISION_MODEL,
        temperature: 0,
        max_tokens: 120,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: SCREEN_PROMPT },
              { type: "image_url", image_url: { url: `data:${mime};base64,${base64(image)}` } },
            ],
          },
        ],
      }),
    });
    const body = await res.text();
    if (!res.ok) throw new Error(`Workers AI ${res.status}: ${body.slice(0, 200)}`);
    let content: unknown;
    try {
      content = JSON.parse(body)?.choices?.[0]?.message?.content;
    } catch {
      throw new Error(`Workers AI answered with something that is not JSON: ${body.slice(0, 200)}`);
    }
    if (typeof content !== "string") throw new Error(`Workers AI answer has no message text: ${body.slice(0, 200)}`);
    return parseVerdict(content);
  };
}

# HOON Studio Agent Backend

## What this first increment provides

- Cloudflare Worker API: `GET /api/health`, `POST /api/agent/chat`, and `GET /api/agent/history?projectId=...`.
- A Durable Object session per project, with a bounded conversation history stored persistently.
- Hybrid model routing: an external OpenAI-compatible chat-completions endpoint is preferred when configured; Cloudflare Workers AI is the fallback.
- Honest local mode when neither provider is configured. It does not pretend that an AI model ran.
- Project context is reduced to a small allow-listed set of fields before it is sent to a model.
- Basic input validation and per-project request throttling.

## Deploy

1. Install Node.js on a computer or use a trusted Cloudflare development environment. A phone browser alone is not a complete Wrangler development environment.
2. From the repository root, install Wrangler as a development dependency: `npm install --save-dev wrangler`.
3. Review `wrangler.toml` and confirm the Cloudflare account and Worker name before deployment.
4. Authenticate Wrangler: `npx wrangler login`.
5. Configure the optional external provider secrets (never put keys in app.js, GitHub files, or chat):
   - `npx wrangler secret put OPENAI_API_KEY`
   - `npx wrangler secret put OPENAI_MODEL`
   - Optional: `npx wrangler secret put OPENAI_BASE_URL` for an OpenAI-compatible provider.
6. If the web app is served from a different origin, set `ALLOWED_ORIGIN` to that exact origin as a Worker variable. Same-origin deployment is preferred.
7. Deploy with `npx wrangler deploy`.

Cloudflare Workers AI is configured through the `AI` binding in `wrangler.toml`. Check that Workers AI is enabled for the account and review current model availability, quotas, and pricing before relying on it.

## API example

```http
POST /api/agent/chat
Content-Type: application/json

{
  "projectId": "your-project-id",
  "message": "현재 프로젝트의 첫 장면을 더 흥미롭게 구성해 줘.",
  "project": {
    "title": "작품 제목",
    "description": "작품 소개",
    "scenes": [],
    "characters": []
  }
}
```

Response fields include `reply`, `provider`, and `mode`. A `mode` of `local` means no model inference happened. A `mode` of `live` means a configured provider returned the answer.

## Important current limitations

This is the first agent foundation, not the complete production agent system. It does not yet execute tools, edit project data, create images/videos, manage user accounts, or synchronize projects between devices. Authentication and per-user authorization must be added before exposing private project data publicly. Do not treat a project ID as an access-control mechanism. Add authenticated sessions, D1 ownership records, and stricter abuse controls before multi-user production use.

## Media generation endpoints

- `POST /api/media/image`: runs Cloudflare Workers AI FLUX Schnell (`@cf/black-forest-labs/flux-1-schnell`) and returns a base64 image payload. Requires the `AI` binding. Default output is 1024×576.
- `POST /api/media/video`: submits a text-to-video job to fal.ai Queue using `FAL_VIDEO_MODEL` (default `fal-ai/ltx-video`). Requires Worker secret `FAL_KEY`.
- `GET /api/media/video/:requestId`: checks the queue and returns the completed video URL.

Set the fal.ai key as a Worker secret, never in frontend JavaScript:
```sh
npx wrangler secret put FAL_KEY
``

Image generation consumes Workers AI usage. Video generation uses a third-party service and may incur charges under the provider's current pricing. A submitted job is not proof that a video has completed; poll until status is `COMPLETED`. Generated image data is stored in the selected browser project only when attached to a scene; there is no R2 asset library yet. Video output is currently returned as a provider URL, not copied into durable storage.

The current MVP has no user authentication or per-user quotas. Do not expose paid generation endpoints publicly without adding authentication, usage limits, and abuse protection.


## Media endpoint safety gate

Paid or quota-consuming media endpoints are disabled unless `MEDIA_GENERATION_ENABLED=true`. Before enabling this variable, protect the Worker hostname (including `workers.dev`) with Cloudflare Access and confirm only authorized users can reach it. The current application does not yet implement user accounts or per-user quotas. Do not enable public generation on an unrestricted Worker. Set the variable in the Cloudflare Worker configuration only after the access policy is verified. Store `FAL_KEY` as a Worker secret; never add it to GitHub or browser JavaScript.

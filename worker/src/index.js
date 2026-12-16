import { AgentSession } from "./session.js";

export { AgentSession };

function extractAiText(value, depth = 0) {
  if (depth > 5 || value == null) return "";
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) return value.map((item) => extractAiText(item, depth + 1)).filter(Boolean).join("\\n").trim();
  if (typeof value !== "object") return "";
  for (const candidate of [value.response, value.output_text, value.generated_text, value.text, value.result, value.data, value.choices?.[0]?.message?.content, value.choices?.[0]?.text, value.message?.content, value.content]) {
    const text = extractAiText(candidate, depth + 1);
    if (text) return text;
  }
  return "";
}

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers }
});

function corsHeaders(request, env) {
  const origin = request.headers.get("origin") || "";
  const allowed = env.ALLOWED_ORIGIN || "";
  const headers = { "vary": "Origin" };
  if (allowed && origin === allowed) {
    headers["access-control-allow-origin"] = origin;
    headers["access-control-allow-headers"] = "content-type, authorization";
    headers["access-control-allow-methods"] = "GET, POST, OPTIONS";
  }
  return headers;
}

export default {
  async fetch(request, env) {
    const headers = corsHeaders(request, env);
    const url = new URL(request.url);

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (url.pathname === "/api/health" && request.method === "GET") {
      const configuredModel = String(env.WORKERS_AI_MODEL || "").trim();
      const model = !configuredModel || configuredModel === "@cf/meta/llama-3.1-8b-instruct"
        ? "@cf/meta/llama-3.1-8b-instruct-fast"
        : configuredModel;
      let workersAIReady = Boolean(env.AI);
      let aiProbeError = null;
      if (url.searchParams.get("probe") === "1" && env.AI) {
        try {
          const probe = await env.AI.run(model, {
            messages: [{ role: "user", content: "Reply with OK." }],
            max_tokens: 8
          });
          workersAIReady = Boolean(extractAiText(probe));
          if (!workersAIReady) aiProbeError = `모델이 텍스트 응답을 반환하지 않았습니다. 반환 형식: ${probe && typeof probe === "object" ? Object.keys(probe).slice(0, 10).join(",") : typeof probe}`;
        } catch (error) {
          workersAIReady = false;
          aiProbeError = String(error?.message || error || "모델 연결 확인 실패").slice(0, 300);
        }
      }
      const configuredVideoModel = String(env.FAL_VIDEO_MODEL || "").trim();
      const configuredImageVideoModel = String(env.FAL_IMAGE_TO_VIDEO_MODEL || "").trim();
      const videoModel = !configuredVideoModel || configuredVideoModel === "fal-ai/ltx-video"
        ? "fal-ai/ltx-2.3/text-to-video/fast" : configuredVideoModel;
      const imageVideoModel = !configuredImageVideoModel || configuredImageVideoModel === "fal-ai/ltx-video/image-to-video"
        ? "fal-ai/ltx-2.3/image-to-video/fast" : configuredImageVideoModel;
      return json({
        ok: true,
        service: "hoon-agent-api",
        agent: "session-orchestrator",
        model,
        imageModel: String(env.IMAGE_MODEL || "@cf/black-forest-labs/flux-1-schnell"),
        videoModel,
        imageVideoModel,
        mediaEnabled: env.MEDIA_GENERATION_ENABLED === "true",
        probe: url.searchParams.get("probe") === "1",
        aiProbeError,
        providers: {
          workersAI: workersAIReady,
          workersAIConfigured: Boolean(env.AI),
          external: Boolean(env.OPENAI_API_KEY && env.OPENAI_MODEL),
          image: Boolean(env.AI && env.MEDIA_GENERATION_ENABLED === "true"),
          video: Boolean(env.FAL_KEY && env.MEDIA_GENERATION_ENABLED === "true")
        }
      }, 200, headers);
    }

    if (url.pathname === "/api/media/image" && request.method === "POST") {
      if (env.MEDIA_GENERATION_ENABLED !== "true") return json({ error: "미디어 생성 기능은 보안 설정 후 활성화해야 합니다. Cloudflare Access로 Worker 접근을 보호한 뒤 MEDIA_GENERATION_ENABLED=true로 설정하세요." }, 403, headers);
      if (!env.AI) return json({ error: "Cloudflare Workers AI 바인딩이 설정되지 않았습니다." }, 503, headers);
      let body; try { body = await request.json(); } catch { return json({ error: "올바른 JSON 요청이 아닙니다." }, 400, headers); }
      const prompt = String(body.prompt || "").trim();
      if (!prompt || prompt.length > 1800) return json({ error: "이미지 프롬프트는 1~1800자여야 합니다." }, 400, headers);
      try {
        const result = await env.AI.run(env.IMAGE_MODEL || "@cf/black-forest-labs/flux-1-schnell", { prompt, steps: 4 });
        const image = result && (result.image || (result.result && result.result.image));
        if (typeof image !== "string" || !image) throw new Error("모델이 이미지 데이터를 반환하지 않았습니다.");
        return json({ ok: true, provider: "cloudflare-workers-ai", mimeType: "image/jpeg", image }, 200, headers);
      } catch (error) { return json({ error: "이미지 생성에 실패했습니다.", detail: String(error && (error.message || error)) }, 502, headers); }
    }

    if (url.pathname === "/api/media/video" && request.method === "POST") {
      if (env.MEDIA_GENERATION_ENABLED !== "true") return json({ error: "미디어 생성 기능은 보안 설정 후 활성화해야 합니다. Cloudflare Access로 Worker 접근을 보호한 뒤 MEDIA_GENERATION_ENABLED=true로 설정하세요." }, 403, headers);
      if (!env.FAL_KEY) return json({ error: "영상 생성 Provider 키가 설정되지 않았습니다. Worker Secret FAL_KEY가 필요합니다." }, 503, headers);
      let body; try { body = await request.json(); } catch { return json({ error: "올바른 JSON 요청이 아닙니다." }, 400, headers); }
      const prompt = String(body.prompt || "").trim();
      if (!prompt || prompt.length > 1800) return json({ error: "영상 프롬프트는 1~1800자여야 합니다." }, 400, headers);
      const imageData = typeof body.imageData === "string" ? body.imageData : "";
      if (imageData && (!imageData.startsWith("data:image/") || imageData.length > 12000000)) return json({ error: "참조 이미지는 이미지 Data URI 형식이며 9MB 이하여야 합니다." }, 400, headers);
      const configuredVideoModel = String(env.FAL_VIDEO_MODEL || "").trim();
      const configuredImageVideoModel = String(env.FAL_IMAGE_TO_VIDEO_MODEL || "").trim();
      const model = imageData
        ? (!configuredImageVideoModel || configuredImageVideoModel === "fal-ai/ltx-video/image-to-video" ? "fal-ai/ltx-2.3/image-to-video/fast" : configuredImageVideoModel)
        : (!configuredVideoModel || configuredVideoModel === "fal-ai/ltx-video" ? "fal-ai/ltx-2.3/text-to-video/fast" : configuredVideoModel);
      try {
        const input = { prompt, duration: "6", resolution: "1080p", aspect_ratio: "16:9", fps: 25, generate_audio: true, enable_safety_checker: true };
        if (imageData) input.image_url = imageData;
        const response = await fetch("https://queue.fal.run/" + model, { method: "POST", headers: { authorization: "Key " + env.FAL_KEY, "content-type": "application/json" }, body: JSON.stringify(input), signal: AbortSignal.timeout(30000) });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) return json({ error: "영상 생성 요청이 거절되었습니다.", detail: data.detail || data.message || response.statusText }, response.status, headers);
        if (!data.request_id) return json({ error: "영상 Provider가 작업 ID를 반환하지 않았습니다." }, 502, headers);
        return json({ ok: true, provider: "fal-ltx-video", model: model, requestId: data.request_id, status: "IN_QUEUE" }, 202, headers);
      } catch (error) { return json({ error: "영상 생성 요청 중 네트워크 오류가 발생했습니다.", detail: String(error && (error.message || error)) }, 502, headers); }
    }

    const videoMatch = url.pathname.startsWith("/api/media/video/") ? url.pathname.slice("/api/media/video/".length).match(/^([a-zA-Z0-9_-]{8,160})$/) : null;
    if (videoMatch && request.method === "GET") {
      if (env.MEDIA_GENERATION_ENABLED !== "true") return json({ error: "미디어 생성 기능이 비활성화되어 있습니다." }, 403, headers);
      if (!env.FAL_KEY) return json({ error: "FAL_KEY가 설정되지 않았습니다." }, 503, headers);
      const mode = url.searchParams.get("mode") === "image" ? "image" : "text";
      const configuredVideoModel = String(env.FAL_VIDEO_MODEL || "").trim();
      const configuredImageVideoModel = String(env.FAL_IMAGE_TO_VIDEO_MODEL || "").trim();
      const model = String(mode === "image"
        ? (!configuredImageVideoModel || configuredImageVideoModel === "fal-ai/ltx-video/image-to-video" ? "fal-ai/ltx-2.3/image-to-video/fast" : configuredImageVideoModel)
        : (!configuredVideoModel || configuredVideoModel === "fal-ai/ltx-video" ? "fal-ai/ltx-2.3/text-to-video/fast" : configuredVideoModel)).replace(/[^a-zA-Z0-9/_-]/g, "");
      const requestId = videoMatch[1];
      try {
        const base = "https://queue.fal.run/" + model + "/requests/" + requestId;
        const statusResponse = await fetch(base + "/status", { headers: { authorization: "Key " + env.FAL_KEY }, signal: AbortSignal.timeout(15000) });
        const statusData = await statusResponse.json().catch(() => ({}));
        if (!statusResponse.ok) return json({ error: "영상 작업 상태를 확인하지 못했습니다.", detail: statusData.detail || statusResponse.statusText }, statusResponse.status, headers);
        if (statusData.status !== "COMPLETED") return json({ ok: true, status: statusData.status || "IN_PROGRESS" }, 200, headers);
        const resultResponse = await fetch(base, { headers: { authorization: "Key " + env.FAL_KEY }, signal: AbortSignal.timeout(20000) });
        const resultData = await resultResponse.json().catch(() => ({}));
        if (!resultResponse.ok) return json({ error: "완성된 영상 결과를 가져오지 못했습니다." }, 502, headers);
        const videoUrl = resultData.video && resultData.video.url || resultData.videos && resultData.videos[0] && resultData.videos[0].url;
        return json({ ok: true, status: "COMPLETED", videoUrl: videoUrl || null, provider: "fal-ltx-video" }, 200, headers);
      } catch (error) { return json({ error: "영상 상태 조회에 실패했습니다.", detail: String(error && (error.message || error)) }, 502, headers); }
    }
    if (url.pathname === "/api/agent/chat" && request.method === "POST") {
      let body;
      try { body = await request.json(); } catch {
        return json({ error: "요청 본문은 올바른 JSON이어야 합니다." }, 400, headers);
      }
      const projectId = String(body.projectId || "studio-general").trim();
      const attachmentContext = Array.isArray(body.attachments) ? body.attachments.slice(0, 8).map((file) => `첨부 파일 ${String(file?.name || "이름 없는 파일").slice(0, 160)} (${String(file?.type || "알 수 없는 형식")}): ${String(file?.text || file?.description || "본문 텍스트를 추출할 수 없는 파일입니다. 파일명과 형식만 참고하세요.").slice(0, 3500)}`).join("\\n\\n") : "";
      const message = [String(body.message || "").trim(), attachmentContext].filter(Boolean).join("\\n\\n[첨부 파일 참고 정보]\\n");
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(projectId)) {
        return json({ error: "projectId 형식이 올바르지 않습니다." }, 400, headers);
      }
      if (!message || message.length > 14000) {
        return json({ error: "메시지와 첨부 파일 내용은 합계 1~14000자여야 합니다." }, 400, headers);
      }
      const sessionId = env.AGENT_SESSIONS.idFromName(projectId);
      const session = env.AGENT_SESSIONS.get(sessionId);
      const response = await session.fetch("https://agent-session/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          message,
          project: sanitizeProject(body.project),
          reset: Boolean(body.reset),
          responseFormat: body.responseFormat?.type === "json_object" ? { type: "json_object" } : undefined
        })
      });
      const result = await response.json().catch(() => ({ error: "에이전트 응답을 읽지 못했습니다." }));
      return json(result, response.status, headers);
    }

    if (url.pathname === "/api/agent/history" && request.method === "GET") {
      const projectId = String(url.searchParams.get("projectId") || "").trim();
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(projectId)) {
        return json({ error: "projectId 형식이 올바르지 않습니다." }, 400, headers);
      }
      const session = env.AGENT_SESSIONS.get(env.AGENT_SESSIONS.idFromName(projectId));
      const response = await session.fetch("https://agent-session/history");
      return json(await response.json(), response.status, headers);
    }

    if (url.pathname.startsWith("/api/")) return json({ error: "요청한 API 경로를 찾을 수 없습니다." }, 404, headers);
    const assetResponse = await env.ASSETS.fetch(request);
    const assetHeaders = new Headers(assetResponse.headers);
    if (url.pathname === "/" || url.pathname.endsWith(".html")) {
      assetHeaders.set("cache-control", "no-store, no-cache, must-revalidate");
      assetHeaders.set("pragma", "no-cache");
      assetHeaders.set("expires", "0");
    } else if (/\\.(js|css|webmanifest)$/i.test(url.pathname)) {
      assetHeaders.set("cache-control", "no-cache, must-revalidate");
    }
    return new Response(assetResponse.body, {
      status: assetResponse.status,
      statusText: assetResponse.statusText,
      headers: assetHeaders
    });
  }
};

function sanitizeProject(project) {
  if (!project || typeof project !== "object") return null;
  const pick = (value, max = 500) => String(value || "").slice(0, max);
  return {
    title: pick(project.title, 120),
    description: pick(project.description, 1200),
    genre: pick(project.genre, 100),
    style: pick(project.style, 200),
    storyIdea: pick(project.storyIdea, 5000),
    synopsis: pick(project.synopsis, 3000),
    runtime: Math.max(1, Math.min(240, Number(project.runtime) || 60)),
    ratio: pick(project.ratio || "16:9", 20),
    sequences: Array.isArray(project.sequences) ? project.sequences.slice(0, 8).map((sequence, index) => ({
      number: Number(sequence?.number) || index + 1,
      act: Number(sequence?.act) || (index < 2 ? 1 : index < 6 ? 2 : 3),
      title: pick(sequence?.title, 120),
      purpose: pick(sequence?.purpose, 500),
      conflict: pick(sequence?.conflict, 500),
      turningPoint: pick(sequence?.turningPoint, 500),
      estimatedMinutes: Math.max(0, Math.min(120, Number(sequence?.estimatedMinutes) || 0))
    })) : [],
    production: {
      status: pick(project.production?.status, 60),
      approvalRequiredForMedia: project.production?.approvalRequiredForMedia !== false,
      stages: Array.isArray(project.production?.stages) ? project.production.stages.slice(0, 12).map((item) => pick(item, 80)) : []
    },
    scenes: Array.isArray(project.scenes) ? project.scenes.slice(0, 16).map((scene) => ({
      sequenceNumber: Number(scene?.sequenceNumber) || 0,
      title: pick(scene?.title, 120),
      description: pick(scene?.description, 600),
      dialogue: pick(scene?.dialogue, 600),
      location: pick(scene?.location, 120),
      mood: pick(scene?.mood, 120),
      camera: pick(scene?.camera, 300),
      imagePrompt: pick(scene?.imagePrompt, 1000),
      videoPrompt: pick(scene?.videoPrompt, 1000),
      charactersInScene: Array.isArray(scene?.charactersInScene) ? scene.charactersInScene.slice(0, 12).map((item) => pick(item, 80)) : []
    })) : [],
    characters: Array.isArray(project.characters) ? project.characters.slice(0, 20).map((character) => ({
      name: pick(character?.name, 80),
      age: pick(character?.age, 60),
      personality: pick(character?.personality, 250),
      appearance: pick(character?.appearance, 500),
      notes: pick(character?.notes, 300),
      characterSeedPrompt: pick(character?.characterSeedPrompt, 1000)
    })) : [],
    agentMemory: {
      preferences: Array.isArray(project.agentMemory?.preferences) ? project.agentMemory.preferences.slice(-20).map((item) => pick(item, 280)) : [],
      updatedAt: pick(project.agentMemory?.updatedAt, 40)
    }
  };
}

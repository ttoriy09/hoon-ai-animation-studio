import { AgentSession } from "./session.js";

export { AgentSession };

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
      return json({
        ok: true,
        service: "hoon-agent-api",
        agent: "session-orchestrator",
        providers: {
          workersAI: Boolean(env.AI),
          external: Boolean(env.OPENAI_API_KEY && env.OPENAI_MODEL)
        }
      }, 200, headers);
    }

    if (url.pathname === "/api/agent/chat" && request.method === "POST") {
      let body;
      try { body = await request.json(); } catch {
        return json({ error: "요청 본문은 올바른 JSON이어야 합니다." }, 400, headers);
      }
      const projectId = String(body.projectId || "").trim();
      const message = String(body.message || "").trim();
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(projectId)) {
        return json({ error: "projectId 형식이 올바르지 않습니다." }, 400, headers);
      }
      if (!message || message.length > 4000) {
        return json({ error: "메시지는 1~4000자여야 합니다." }, 400, headers);
      }
      const sessionId = env.AGENT_SESSIONS.idFromName(projectId);
      const session = env.AGENT_SESSIONS.get(sessionId);
      const response = await session.fetch("https://agent-session/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          message,
          project: sanitizeProject(body.project),
          reset: Boolean(body.reset)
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
    return env.ASSETS.fetch(request);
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
    scenes: Array.isArray(project.scenes) ? project.scenes.slice(0, 30).map((scene) => ({
      title: pick(scene?.title, 120),
      description: pick(scene?.description, 600),
      dialogue: pick(scene?.dialogue, 600),
      location: pick(scene?.location, 120)
    })) : [],
    characters: Array.isArray(project.characters) ? project.characters.slice(0, 20).map((character) => ({
      name: pick(character?.name, 80),
      personality: pick(character?.personality, 250),
      appearance: pick(character?.appearance, 300)
    })) : []
  };
}

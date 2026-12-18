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
        ok: true, service: "hoon-agent-api", agent: "session-orchestrator",
        providers: {
          workersAI: Boolean(env.AI),
          external: Boolean(env.OPENAI_API_KEY && env.OPENAI_MODEL),
          image: Boolean(env.AI),
          video: false,
          imageFal: false,
          imageWorkersAI: Boolean(env.AI),
          videoLocal: true
        }
      }, 200, headers);
    }

    const imageModels = new Set(["fal-ai/gemini-3.1-flash-image-preview"]);
    const workersImageModels = {
      "cloudflare-flux": "@cf/black-forest-labs/flux-1-schnell",
      "flux-2-klein-9b": "black-forest-labs/flux-2-klein-9b",
      "flux-2-max": "black-forest-labs/flux-2-max"
    };
    const videoModels = new Set([
      "bytedance/seedance-2.0/text-to-video",
      "bytedance/seedance-2.0/image-to-video",
      "fal-ai/ltx-video",
      "fal-ai/ltx-video/image-to-video"
    ]);

    if (url.pathname === "/api/media/image" && request.method === "POST") {
      let body; try { body = await request.json(); } catch { return json({ error: "올바른 JSON 요청이 아닙니다." }, 400, headers); }
      const prompt = String(body.prompt || "").trim();
      if (!prompt || prompt.length > 1800) return json({ error: "이미지 프롬프트는 1~1800자여야 합니다." }, 400, headers);
      const model = String(body.model || "cloudflare-flux");
      if (Object.hasOwn(workersImageModels, model)) {
        if (!env.AI) return json({ error: "Cloudflare Workers AI 바인딩이 설정되지 않았습니다." }, 503, headers);
        if (model === "flux-2-klein-9b" && !env.AI_GATEWAY_ID) {
          return json({ error: "FLUX.2 Klein 9B는 Cloudflare AI Gateway 연결이 필요합니다. 현재 기본 FLUX.1 Schnell을 사용하거나 운영자가 Gateway 설정을 완료한 뒤 다시 시도해 주세요." }, 503, headers);
        }
        try {
          const ratio = String(body.aspectRatio || "16:9");
          const resolution = String(body.resolution || "1K");
          const dimensions = resolution === "2K" ? { "16:9":[2048,1152], "9:16":[1152,2048], "1:1":[1536,1536], "4:3":[2048,1536] } : { "16:9":[1024,576], "9:16":[576,1024], "1:1":[1024,1024], "4:3":[1024,768] };
          const [width,height] = dimensions[ratio] || dimensions["16:9"];
          const input = model === "cloudflare-flux"
            ? { prompt, steps: 4, width: 1024, height: 576 }
            : model === "flux-2-klein-9b"
              ? { prompt, width, height, num_steps: 30, guidance: 7.5 }
              : { prompt, width, height, output_format: "jpeg" };
          const result = model === "flux-2-klein-9b"
            ? await env.AI.run(workersImageModels[model], input, { gateway: { id: env.AI_GATEWAY_ID } })
            : await env.AI.run(workersImageModels[model], input);
          const image = result && (result.image || (result.result && result.result.image));
          if (typeof image !== "string" || !image) throw new Error("모델이 이미지 결과를 반환하지 않았습니다.");
          if (/^https:\/\//i.test(image)) return json({ ok:true, provider:"cloudflare-ai", imageUrl:image, model }, 200, headers);
          return json({ ok:true, provider:"cloudflare-ai", mimeType:"image/jpeg", image, model }, 200, headers);
        } catch (error) { return json({ error: "선택한 FLUX 이미지 모델 실행에 실패했습니다.", detail: String(error && (error.message || error)) }, 502, headers); }
      }
      if (env.MEDIA_GENERATION_ENABLED !== "true") return json({ error: "외부 이미지 Provider는 기본 무료 모드에서 비활성화되어 있습니다." }, 403, headers);
      if (!imageModels.has(model)) return json({ error: "지원하지 않는 이미지 모델입니다." }, 400, headers);
      if (!env.FAL_KEY) return json({ error: "Gemini 이미지 API를 사용하려면 Worker Secret FAL_KEY가 필요합니다." }, 503, headers);
      try {
        const input = { prompt, aspect_ratio: String(body.aspectRatio || "16:9"), resolution: String(body.resolution || "1K"), output_format: "png" };
        const response = await fetch("https://queue.fal.run/" + model, { method:"POST", headers:{ authorization:"Key " + env.FAL_KEY, "content-type":"application/json" }, body:JSON.stringify(input), signal:AbortSignal.timeout(30000) });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) return json({ error:"Gemini 이미지 요청이 거절되었습니다.", detail:data.detail || data.message || response.statusText }, response.status, headers);
        if (!data.request_id) return json({ error:"이미지 Provider가 작업 ID를 반환하지 않았습니다." }, 502, headers);
        return json({ ok:true, provider:"fal-gemini-image", model, requestId:data.request_id, status:"IN_QUEUE" }, 202, headers);
      } catch (error) { return json({ error:"Gemini 이미지 요청 중 네트워크 오류가 발생했습니다.", detail:String(error && (error.message || error)) }, 502, headers); }
    }

    const imageMatch = url.pathname.startsWith("/api/media/image/") ? url.pathname.slice("/api/media/image/".length).match(/^([a-zA-Z0-9_-]{8,160})$/) : null;
    if (imageMatch && request.method === "GET") {
      if (env.MEDIA_GENERATION_ENABLED !== "true" || !env.FAL_KEY) return json({ error:"이미지 생성 Provider 설정이 필요합니다." }, 503, headers);
      const model = String(url.searchParams.get("model") || "fal-ai/gemini-3.1-flash-image-preview");
      if (!imageModels.has(model)) return json({ error:"지원하지 않는 이미지 모델입니다." }, 400, headers);
      const base = "https://queue.fal.run/" + model + "/requests/" + imageMatch[1];
      try {
        const statusResponse=await fetch(base+"/status",{headers:{authorization:"Key "+env.FAL_KEY},signal:AbortSignal.timeout(15000)});
        const statusData=await statusResponse.json().catch(()=>({}));
        if(!statusResponse.ok)return json({error:"이미지 작업 상태를 확인하지 못했습니다.",detail:statusData.detail||statusResponse.statusText},statusResponse.status,headers);
        if(statusData.status!=="COMPLETED")return json({ok:true,status:statusData.status||"IN_PROGRESS"},200,headers);
        const resultResponse=await fetch(base,{headers:{authorization:"Key "+env.FAL_KEY},signal:AbortSignal.timeout(20000)});
        const resultData=await resultResponse.json().catch(()=>({}));
        if(!resultResponse.ok)return json({error:"완성된 이미지 결과를 가져오지 못했습니다."},502,headers);
        const imageUrl=resultData.images?.[0]?.url||resultData.image?.url||null;
        return json({ok:true,status:"COMPLETED",imageUrl,model},200,headers);
      } catch(error){return json({error:"이미지 상태 조회에 실패했습니다.",detail:String(error&& (error.message||error))},502,headers);}
    }

    if (url.pathname === "/api/media/video" && request.method === "POST") {
      if (env.MEDIA_GENERATION_ENABLED !== "true") return json({ error:"미디어 생성 기능이 비활성화되어 있습니다. Cloudflare Access 보호와 MEDIA_GENERATION_ENABLED=true 설정이 필요합니다." },403,headers);
      if (!env.FAL_KEY) return json({ error:"영상 생성 Provider 키가 설정되지 않았습니다. Worker Secret FAL_KEY가 필요합니다." },503,headers);
      let body;try{body=await request.json();}catch{return json({error:"올바른 JSON 요청이 아닙니다."},400,headers);}
      const prompt=String(body.prompt||"").trim();
      if(!prompt||prompt.length>1800)return json({error:"영상 프롬프트는 1~1800자여야 합니다."},400,headers);
      const requestedModel=String(body.model||"bytedance/seedance-2.0/text-to-video");
      const hasImage=typeof body.imageUrl==="string"&&/^https:\/\//i.test(body.imageUrl);
      let model=requestedModel;
      if(requestedModel==="bytedance/seedance-2.0/text-to-video"&&hasImage)model="bytedance/seedance-2.0/image-to-video";
      if(requestedModel==="fal-ai/ltx-video"&&hasImage)model="fal-ai/ltx-video/image-to-video";
      if(!videoModels.has(model))return json({error:"지원하지 않는 영상 모델입니다."},400,headers);
      if(model.endsWith("/image-to-video")&&!hasImage)return json({error:"이미지→영상 모델에는 공개 HTTPS 참조 이미지가 필요합니다. 먼저 이미지 생성 결과를 공개 URL로 준비하거나 텍스트→영상 모델을 선택해 주세요."},400,headers);
      try{
        const duration=String(body.duration||"5");
        const resolution=String(body.resolution||"720p");
        let input;
        if(model.startsWith("bytedance/seedance-2.0/")) {
          input={prompt,duration,resolution,aspect_ratio:String(body.aspectRatio||"16:9"),generate_audio:Boolean(body.generateAudio)};
          if(hasImage)input.image_url=body.imageUrl;
        } else {
          input={prompt,num_inference_steps:30,guidance_scale:3,enable_safety_checker:true};
          if(hasImage)input.image_url=body.imageUrl;
        }
        const response=await fetch("https://queue.fal.run/"+model,{method:"POST",headers:{authorization:"Key "+env.FAL_KEY,"content-type":"application/json"},body:JSON.stringify(input),signal:AbortSignal.timeout(30000)});
        const data=await response.json().catch(()=>({}));
        if(!response.ok)return json({error:"영상 생성 요청이 거절되었습니다.",detail:data.detail||data.message||response.statusText},response.status,headers);
        if(!data.request_id)return json({error:"영상 Provider가 작업 ID를 반환하지 않았습니다."},502,headers);
        return json({ok:true,provider:"fal",model,requestId:data.request_id,status:"IN_QUEUE"},202,headers);
      }catch(error){return json({error:"영상 생성 요청 중 네트워크 오류가 발생했습니다.",detail:String(error&&(error.message||error))},502,headers);}
    }

    const videoMatch=url.pathname.startsWith("/api/media/video/")?url.pathname.slice("/api/media/video/".length).match(/^([a-zA-Z0-9_-]{8,160})$/):null;
    if(videoMatch&&request.method==="GET"){
      if(env.MEDIA_GENERATION_ENABLED!=="true"||!env.FAL_KEY)return json({error:"영상 Provider 설정이 필요합니다."},503,headers);
      const model=String(url.searchParams.get("model")||"bytedance/seedance-2.0/text-to-video");
      if(!videoModels.has(model))return json({error:"지원하지 않는 영상 모델입니다."},400,headers);
      const base="https://queue.fal.run/"+model+"/requests/"+videoMatch[1];
      try{
        const statusResponse=await fetch(base+"/status",{headers:{authorization:"Key "+env.FAL_KEY},signal:AbortSignal.timeout(15000)});
        const statusData=await statusResponse.json().catch(()=>({}));
        if(!statusResponse.ok)return json({error:"영상 작업 상태를 확인하지 못했습니다.",detail:statusData.detail||statusResponse.statusText},statusResponse.status,headers);
        if(statusData.status!=="COMPLETED")return json({ok:true,status:statusData.status||"IN_PROGRESS"},200,headers);
        const resultResponse=await fetch(base,{headers:{authorization:"Key "+env.FAL_KEY},signal:AbortSignal.timeout(20000)});
        const resultData=await resultResponse.json().catch(()=>({}));
        if(!resultResponse.ok)return json({error:"완성된 영상 결과를 가져오지 못했습니다."},502,headers);
        const videoUrl=resultData.video?.url||resultData.videos?.[0]?.url||null;
        return json({ok:true,status:"COMPLETED",videoUrl,provider:"fal",model},200,headers);
      }catch(error){return json({error:"영상 상태 조회에 실패했습니다.",detail:String(error&&(error.message||error))},502,headers);}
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
      if ((!message && !Array.isArray(body.attachments)) || message.length > 4000) {
        return json({ error: "메시지는 4000자 이내여야 합니다." }, 400, headers);
      }
      const attachments = Array.isArray(body.attachments) ? body.attachments.slice(0, 8) : [];
      let attachmentBytes = 0;
      for (const item of attachments) {
        if (!item || !["image/jpeg", "image/png", "image/webp", "image/gif"].includes(item.type) || typeof item.dataUrl !== "string" || !item.dataUrl.startsWith(`data:${item.type};base64,`)) return json({ error: "지원하지 않는 참고 이미지 형식입니다." }, 400, headers);
        attachmentBytes += Math.ceil(item.dataUrl.length * 0.75);
        if (attachmentBytes > 12 * 1024 * 1024) return json({ error: "참고 이미지 전체 용량은 12MB까지 가능합니다." }, 413, headers);
      }
      if (!message && !attachments.length) return json({ error: "메시지 또는 참고 이미지를 첨부해 주세요." }, 400, headers);
      const sessionId = env.AGENT_SESSIONS.idFromName(projectId);
      const session = env.AGENT_SESSIONS.get(sessionId);
      const response = await session.fetch("https://agent-session/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          message,
          attachments,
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
      id: pick(scene?.id, 100),
      title: pick(scene?.title, 120),
      description: pick(scene?.description, 600),
      dialogue: pick(scene?.dialogue, 600),
      location: pick(scene?.location, 120),
      camera: pick(scene?.camera, 300),
      imagePrompt: pick(scene?.imagePrompt, 1200)
    })) : [],
    characters: Array.isArray(project.characters) ? project.characters.slice(0, 20).map((character) => ({
      name: pick(character?.name, 80),
      age: pick(character?.age, 80),
      personality: pick(character?.personality, 500),
      appearance: pick(character?.appearance, 700),
      voice: pick(character?.voice, 250),
      notes: pick(character?.notes, 500)
    })) : []
  };
}

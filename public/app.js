import { deleteProject, listProjects, openDatabase, saveProject } from './db.js';

const app = document.querySelector('#app');
const id = () => globalThis.crypto?.randomUUID?.() || `id-${Date.now()}-${Math.random().toString(16).slice(2)}`;
const now = () => new Date().toISOString();
const escapeHtml = (value = '') => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const formatDate = (value) => new Intl.DateTimeFormat('ko-KR', { month: 'short', day: 'numeric' }).format(new Date(value));

let projects = [];
let activeProjectId = localStorage.getItem('hoon-active-project');
let currentPage = sessionStorage.getItem('hoon-studio-entered') === '1' ? 'home' : 'intro';
let activeStudioPane = 'chat';
let accountMode = 'login';
let profile = (() => { try { return JSON.parse(localStorage.getItem('hoon-profile') || '{}'); } catch { return {}; } })();
let demoSession = localStorage.getItem('hoon-demo-session') === '1';
let selectedSceneId = null;
let chat = [];
let chatThreads = (() => { try { return JSON.parse(localStorage.getItem('hoon-chat-threads') || '[]'); } catch { return []; } })();
let activeChatThreadId = localStorage.getItem('hoon-active-chat-thread') || null;
let canvasTab = 'storyboard';
let showChatHistory = false;
let showChatCanvas = false;
let agentWork = null;
let agentWorkTimer = null;
let agentApiStatus = 'checking';
let agentApiProvider = '확인 중';
let mediaProviders = { image: false, video: false };
let activeVideoJob = null;
let lastGeneratedImage = null;
let pendingChatAttachments = [];
let saveTimer;
let introScrollBound = false;

const statusLabel = { queued: '대기 중', ready: '실행 준비', running: '처리 중', review: '검토 필요', done: '완료', failed: '실패', blocked: '연결 필요', cancelled: '취소됨' };
const navItems = [
  ['home', '⌂', '대시보드'], ['projects', '▧', '프로젝트'], ['story', '▤', '대본 · 스토리보드'],
  ['characters', '♙', '캐릭터'], ['queue', '◷', '작업 큐'], ['media', '▧', '미디어 생성'], ['agent', '✳', 'AI 에이전트'], ['settings', '⚙', '설정']
];

function activeProject() { return projects.find((project) => project.id === activeProjectId) || projects[0]; }
function saveChatThreads() {
  const current = chatThreads.find((thread) => thread.id === activeChatThreadId);
  if (current) { current.messages = chat; current.projectId = activeProject()?.id || null; current.updatedAt = now(); }
  localStorage.setItem('hoon-chat-threads', JSON.stringify(chatThreads.slice(0, 60)));
  if (activeChatThreadId) localStorage.setItem('hoon-active-chat-thread', activeChatThreadId);
}
function updateAgentWork(stage, progress, detail = '') {
  agentWork = stage ? { stage, progress: Math.max(0, Math.min(100, Number(progress) || 0)), detail } : null;
  document.querySelectorAll('#agent-work-progress-slot, [data-agent-work-progress-slot]').forEach((host) => { host.innerHTML = agentWork ? agentWorkMarkup() : ''; });
}
function agentWorkMarkup() {
  if (!agentWork) return '';
  const steps = ['요청 분석', '시나리오 · 캐릭터', '스토리보드', '이미지 생성', '영상 생성', '결과 저장'];
  const active = /실패|오류/.test(agentWork.stage) ? -1 : agentWork.progress >= 96 ? 5 : agentWork.progress >= 68 ? 4 : agentWork.progress >= 30 ? 3 : agentWork.progress >= 20 ? 2 : agentWork.progress >= 12 ? 1 : 0;
  return `<section class="agent-work-progress agent-work-vertical" role="status" aria-live="polite">
    <div class="agent-work-top"><span class="agent-work-indicator"><i></i> AI 작업 진행 현황</span><b>${agentWork.progress}%</b></div>
    <ol class="agent-work-steps">${steps.map((step,index)=>'<li class="'+(index<active?'is-done':index===active?'is-active':'')+'"><span class="agent-work-step-dot">'+(index<active?'✓':String(index+1).padStart(2,'0'))+'</span><span>'+step+'</span></li>').join('')}</ol>
    <div class="agent-work-stage"><b>${escapeHtml(agentWork.stage)}</b><small>${escapeHtml(agentWork.detail || '현재 단계가 진행 중입니다.')}</small></div>
    <small class="agent-work-note">단계별 상태 표시이며 모델 내부의 실시간 처리율과는 다를 수 있습니다.</small>
  </section>`;
}
function finishAgentWork(detail = '요청한 작업이 완료되었습니다.', stage = '완료') {
  updateAgentWork(stage, 100, detail);
  const finished = agentWork;
  clearTimeout(agentWorkTimer);
  agentWorkTimer = setTimeout(() => { if (agentWork === finished) { updateAgentWork(null); const host = document.querySelector('#agent-work-progress-slot'); if (host) host.innerHTML = ''; } }, 2400);
}
function ensureChatThread() {
  if (!chatThreads.length) {
    const thread = { id: id(), title: '새 대화', projectId: activeProject()?.id || null, updatedAt: now(), messages: chat };
    chatThreads.unshift(thread); activeChatThreadId = thread.id;
  }
  let current = chatThreads.find((thread) => thread.id === activeChatThreadId);
  if (!current) { current = chatThreads[0]; activeChatThreadId = current.id; }
  chat = Array.isArray(current.messages) ? current.messages : [];
  if (!chat.length) chat = [];
  saveChatThreads();
}
function createChatThread() {
  const thread = { id: id(), title: '새 대화', projectId: activeProject()?.id || null, updatedAt: now(), messages: [] };
  chatThreads.unshift(thread); activeChatThreadId = thread.id; chat = thread.messages; saveChatThreads(); currentPage = 'agent'; render();
}
function openChatThread(threadId) {
  const thread = chatThreads.find((item) => item.id === threadId);
  if (!thread) return;
  activeChatThreadId = thread.id; chat = Array.isArray(thread.messages) ? thread.messages : [];
  if (thread.projectId && projects.some((project) => project.id === thread.projectId)) { activeProjectId = thread.projectId; localStorage.setItem('hoon-active-project', activeProjectId); }
  localStorage.setItem('hoon-active-chat-thread', activeChatThreadId); currentPage = 'agent'; render();
}
function setSaved(message = '모든 변경사항이 기기에 저장됩니다') {
  const element = document.querySelector('[data-save-state]');
  if (element) element.textContent = message;
}
async function persist(project = activeProject()) {
  if (!project) return;
  project.updatedAt = now();
  setSaved('저장 중…');
  try {
    await saveProject(project);
    setSaved('기기에 저장됨');
    const updated = document.querySelector('[data-updated]');
    if (updated) updated.textContent = '방금 저장됨';
  } catch (error) {
    setSaved('저장 실패');
    toast(`저장하지 못했습니다: ${error.message}`, 'error');
  }
}
function scheduleSave(project = activeProject()) {
  setSaved('변경사항 저장 중…');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => persist(project), 250);
}
function toast(message, type = 'success') {
  const host = document.querySelector('#toast');
  if (!host) return;
  host.textContent = message;
  host.dataset.type = type;
  host.classList.add('visible');
  setTimeout(() => host.classList.remove('visible'), 3200);
}
function percent(project) {
  const total = project.tasks?.length || 0;
  if (!total) return 0;
  return Math.round(project.tasks.reduce((sum, task) => sum + (task.status === 'done' ? 100 : task.progress || 0), 0) / total);
}
function projectCard(project) {
  const progress = percent(project);
  return `<button class="project-card" data-action="open-project" data-id="${escapeHtml(project.id)}">
    <span class="project-art art-${Math.abs(project.title.length % 4)}"><span>✦</span><small>${escapeHtml(project.style || '새로운 이야기')}</small></span>
    <span class="project-card-body"><span class="project-card-title">${escapeHtml(project.title)}</span><span class="muted">${escapeHtml(project.genre || '장르 미정')} · ${project.scenes?.length || 0}개 장면</span><span class="progress-line"><i style="width:${progress}%"></i></span><span class="project-meta"><small>제작 진행률</small><small>${progress}%</small></span></span>
  </button>`;
}
function taskRow(task, compact = false) {
  return `<div class="task-row ${compact ? 'compact' : ''}"><span class="task-icon">${task.kind === '이미지 생성' ? '▧' : task.kind === '시나리오' ? '▤' : '✦'}</span><span class="task-copy"><b>${escapeHtml(task.title)}</b><small>${escapeHtml(task.kind)} · ${escapeHtml(task.note || '')}</small></span><span class="badge badge-${escapeHtml(task.status)}">${statusLabel[task.status] || escapeHtml(task.status)}</span></div>`;
}
function renderIntro() {
  return `
    <main class="intro-page">
      <div class="intro-nav"><a class="intro-brand" href="#" data-action="enter-studio"><span class="brand-mark">H<span>✦</span></span><span><b>HOON</b><small>AI ANIMATION STUDIO</small></span></a><span class="intro-nav-tag">AGENT-POWERED CREATIVE WORKSPACE</span><button class="button button-glass" data-page="account">로그인 · 회원가입</button></div>
      <section class="intro-hero" data-reveal><div class="intro-copy"><span class="intro-overline"><i></i> AUTONOMOUS CREATIVE WORKSPACE</span><h1>상상한 이야기를<br>하나의 작품으로.<br><em>AI와 함께 만드는 스튜디오.</em></h1><p>아이디어에서 시나리오, 캐릭터, 스토리보드까지.<br>제작의 모든 단계를 하나의 창작 워크스페이스에서 설계하세요.</p><div class="intro-actions"><button class="button button-primary intro-start" data-action="enter-studio">스튜디오 시작하기 <span>↗</span></button><span class="intro-caption">PLAN · DESIGN · CREATE</span></div><div class="intro-proof-row"><span><i></i> CREATIVE WORKSPACE</span><span>01 / IDEA TO STORY</span></div></div>
      <div class="intro-art" aria-hidden="true"><div class="intro-glow"></div><div class="intro-film-ring film-ring-one"></div><div class="intro-film-ring film-ring-two"></div><div class="intro-film-core"><span>✳</span><b>HOON</b><small>AI PRODUCTION STUDIO</small><i class="intro-core-orbit"></i></div><div class="intro-float intro-float-a"><small>01 / STORY ENGINE</small><b>시나리오 설계</b><span>IDEA → SCRIPT</span></div><div class="intro-float intro-float-b"><small>02 / VISUAL DESIGN</small><b>캐릭터 · 스토리보드</b><span>DESIGN → SCENES</span></div><div class="intro-float intro-float-c"><small>03 / MEDIA LAB</small><b>이미지 · 영상 제작</b><span>IMAGE → MOTION</span></div><div class="intro-art-index">H / 2026<br>CREATIVE SYSTEM</div></div></section>
      <section class="intro-benefits" data-reveal><article><span>01</span><b>기획부터 한곳에서</b><small>프로젝트와 스토리를 체계적으로 정리</small></article><article><span>02</span><b>에이전트와 협업</b><small>대화로 다음 제작 단계를 구상</small></article><article><span>03</span><b>제작 흐름을 한눈에</b><small>장면, 미디어, 작업 상태를 통합 관리</small></article></section>
      <section class="intro-capabilities" data-reveal><div class="intro-section-kicker"><span>01 / CREATIVE SYSTEM</span><i></i><span>ONE WORKSPACE, MANY POSSIBILITIES</span></div><div class="intro-capabilities-heading"><span class="eyebrow">A STUDIO BUILT AROUND YOUR IDEAS</span><h2>창작의 시작부터<br><em>마지막 장면까지.</em></h2><p>복잡한 제작 과정을 하나의 흐름으로 연결합니다. 감독은 작품의 방향과 중요한 선택에 집중하고, AI 에이전트는 기획 자료와 제작 단계를 정리합니다.</p></div><div class="intro-capability-grid"><article><span>01</span><b>STORY DEVELOPMENT</b><h3>이야기와 세계관</h3><p>짧은 발상에서 출발해 로그라인, 시놉시스, 세계관, 3막 구조와 시퀀스 구성을 발전시킵니다.</p></article><article><span>02</span><b>CHARACTER DESIGN</b><h3>캐릭터 바이블</h3><p>인물의 성격과 외형, 의상, 색상, 실루엣을 정리해 장면마다 일관성을 유지할 수 있도록 돕습니다.</p></article><article><span>03</span><b>STORYBOARD</b><h3>장면과 컷 설계</h3><p>씬, 샷 크기, 카메라 연출, 액션, 대사와 사운드를 구체적인 스토리보드로 정리합니다.</p></article><article><span>04</span><b>MEDIA PRODUCTION</b><h3>이미지와 영상 제작</h3><p>연결된 생성 모델을 이용해 장면별 이미지와 영상 작업을 요청하고 결과를 프로젝트에 모읍니다.</p></article><article><span>05</span><b>PRODUCTION CONTROL</b><h3>진행 상황 관리</h3><p>프로젝트, 장면, 생성 작업의 상태를 한눈에 확인하고 필요한 작업을 다시 검토합니다.</p></article><article><span>06</span><b>DIRECTOR'S REVIEW</b><h3>감독 중심의 승인</h3><p>AI가 초안을 주도적으로 준비하되 작품의 중요한 방향과 외부 실행은 감독의 판단과 승인을 존중합니다.</p></article></div></section>
      <section class="intro-showcase" data-reveal><div class="intro-showcase-copy"><span class="eyebrow">02 / PRODUCTION PIPELINE</span><h2>아이디어는 흐름이 되고,<br>흐름은 작품이 됩니다.</h2><p>단계를 따로따로 관리하느라 창작의 리듬을 놓치지 않도록, 기획과 제작 데이터를 하나의 작업 공간에서 이어갑니다.</p><div class="intro-pipeline-list"><div><b>01</b><span><strong>DEVELOPMENT</strong><small>로그라인 · 시놉시스 · 아트 디렉션</small></span><i>↗</i></div><div><b>02</b><span><strong>SCREENPLAY</strong><small>3막 구조 · 시퀀스 · 장면 대본</small></span><i>↗</i></div><div><b>03</b><span><strong>STORYBOARD</strong><small>컷 구성 · 카메라 · 액션 · 대사</small></span><i>↗</i></div><div><b>04</b><span><strong>MEDIA & POST</strong><small>이미지 · 영상 · 사운드 · 편집 가이드</small></span><i>↗</i></div></div></div><div class="intro-showcase-visual" aria-label="HOON 제작 파이프라인 그래픽"><div class="showcase-grid"></div><div class="showcase-window"><div class="showcase-window-bar"><i></i><i></i><i></i><span>HOON / PRODUCTION FLOW</span></div><div class="showcase-screen"><div class="showcase-screen-orb">✳</div><div class="showcase-screen-lines"><i></i><i></i><i></i></div><div class="showcase-screen-track"><span></span><span></span><span></span><span></span></div></div><div class="showcase-caption"><b>FROM CONCEPT TO FRAME</b><small>ONE CONNECTED CREATIVE WORKSPACE</small></div></div><span class="showcase-coordinate">37° 33' / CREATIVE LAB</span></div></section>
      <section class="intro-director" data-reveal><span class="eyebrow">03 / YOU ARE THE DIRECTOR</span><h2>당신은 방향을 정하고,<br><em>에이전트는 제작을 전진시킵니다.</em></h2><p>처음부터 모든 기술적 단계를 알 필요는 없습니다. 만들고 싶은 작품을 자연어로 설명하면 AI가 구체적인 초안을 제안합니다. 결과를 확인하고 수정 의견을 전달하면서 작품을 완성해 나가세요.</p><div class="intro-director-points"><span>● 아이디어를 자유롭게 설명</span><span>● 중요한 창작 결정은 직접 검토</span><span>● 생성 결과와 제작 상태를 한곳에서 관리</span></div><button class="button button-primary intro-start" data-action="enter-studio">나만의 스튜디오 열기 <span>↗</span></button></section>
      <section class="intro-faq" data-reveal><div class="intro-faq-heading"><span class="eyebrow">HELP CENTER</span><h2>자주 묻는 질문</h2><p>HOON AI Animation Studio를 처음 이용할 때 궁금한 점을 확인하세요.</p></div><div class="intro-faq-list">
        <details><summary>HOON AI Animation Studio는 어떤 서비스인가요?</summary><p>아이디어를 프로젝트로 정리하고, AI 에이전트와 대본·스토리보드·캐릭터·미디어 제작 과정을 관리하는 창작 워크스페이스입니다.</p></details>
        <details><summary>프로젝트와 대화는 어디에 저장되나요?</summary><p>현재 프로젝트 데이터는 사용 중인 브라우저의 로컬 저장소에 보관됩니다. 채팅 목록도 이 기기의 브라우저에 저장되며, 다른 기기와 자동 동기화되지는 않습니다.</p></details>
        <details><summary>AI가 스토리보드를 자동으로 만들 수 있나요?</summary><p>프로젝트에 스토리나 키워드를 입력하면 AI가 장면과 캐릭터 구성을 분석해 스토리보드 초안을 만들도록 설계되어 있습니다. 생성된 초안은 직접 검토하고 수정할 수 있습니다.</p></details>
        <details><summary>이미지와 동영상도 실제로 생성되나요?</summary><p>가능합니다. 다만 이미지 모델 활성화와 영상 Provider 계정·서버 비밀 키 등 외부 연결이 완료되어야 합니다. 제공자 사용료가 발생할 수 있습니다.</p></details>
        <details><summary>체험 회원가입은 실제 계정인가요?</summary><p>현재 체험 프로필은 브라우저에 저장되는 로컬 데모입니다. 이메일·비밀번호 기반의 실제 계정이나 기기 간 로그인은 아직 제공하지 않습니다.</p></details>
      </div></section>
      <section class="intro-process" data-reveal><div><span class="eyebrow">SIMPLE CREATIVE FLOW</span><h2>아이디어에서 작품까지, 한 단계씩.</h2></div><div class="intro-process-grid"><article><b>1. 이야기 들려주기</b><small>자연어로 아이디어와 원하는 분위기를 설명하세요.</small></article><article><b>2. 에이전트와 구체화</b><small>시놉시스, 캐릭터, 장면 구성을 함께 다듬으세요.</small></article><article><b>3. 직접 검토하고 제작</b><small>결과를 확인하고 필요한 부분을 수정하며 진행하세요.</small></article></div><p class="intro-disclosure">AI 기능은 연결된 모델과 제공자 상태에 따라 달라집니다. 미디어 생성·클라우드 동기화 등 일부 기능은 별도 연결이 필요합니다.</p></section><nav class="intro-legal-links" aria-label="서비스 법률 문서"><a href="./privacy.html"><span>POLICY</span><b>개인정보 처리방침</b><i>↗</i></a><a href="./terms.html"><span>TERMS</span><b>서비스 이용약관</b><i>↗</i></a></nav><footer class="intro-footer" data-reveal><span>HOON AI ANIMATION STUDIO · <a href="./terms.html">이용약관</a> · <a href="./privacy.html">개인정보 처리방침</a></span><span>YOUR STORY DESERVES A STUDIO.</span></footer>
    </main>`;
}
function initIntroScrollEffects() {
  const page = document.querySelector('.intro-page');
  if (!page) return;
  const targets = page.querySelectorAll('.intro-hero, .intro-benefits, .intro-capabilities, .intro-showcase, .intro-director, .intro-faq, .intro-process, .intro-footer');
  targets.forEach((element) => element.classList.add('intro-reveal'));
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -6% 0px' });
    targets.forEach((element) => observer.observe(element));
  } else {
    targets.forEach((element) => element.classList.add('is-visible'));
  }
  const updateArtwork = () => {
    const artwork = document.querySelector('.intro-page .intro-art');
    if (!artwork) return;
    const rect = artwork.getBoundingClientRect();
    const progress = Math.max(0, Math.min(1, (window.innerHeight - rect.top) / (window.innerHeight + rect.height)));
    const shift = Math.round((0.5 - progress) * 84);
    const mix = (from, to) => (from + (to - from) * progress).toFixed(1) + '%';
    artwork.style.setProperty('--intro-morph-radius', `${mix(48,62)} ${mix(52,38)} ${mix(63,34)} ${mix(37,66)} / ${mix(43,58)} ${mix(38,63)} ${mix(62,37)} ${mix(57,42)}`);
    artwork.style.setProperty('--intro-parallax', shift + 'px');
    artwork.style.setProperty('--intro-parallax-near', Math.round(shift * 0.42) + 'px');
    artwork.style.setProperty('--intro-parallax-far', Math.round(shift * -0.34) + 'px');
    artwork.style.setProperty('--intro-progress', String(progress));
    artwork.style.setProperty('--intro-scale', String(1 + progress * 0.055));
    artwork.style.setProperty('--intro-tilt', ((0.5 - progress) * 3.2).toFixed(2) + 'deg');
  };
  let artworkFrame = 0;
  const scheduleArtworkUpdate = () => {
    if (artworkFrame) return;
    artworkFrame = requestAnimationFrame(() => { artworkFrame = 0; updateArtwork(); });
  };
  if (!introScrollBound) {
    window.addEventListener('scroll', scheduleArtworkUpdate, { passive: true });
    window.addEventListener('resize', scheduleArtworkUpdate, { passive: true });
    introScrollBound = true;
  }
  updateArtwork();
}
function render() {
  const preservedPageScroll = window.scrollY;
  const previousChatPanel = document.querySelector('#chat-messages');
  const previousChatScroll = previousChatPanel?.scrollTop ?? null;
  const previousChatNearBottom = previousChatPanel ? previousChatPanel.scrollHeight - previousChatPanel.clientHeight - previousChatPanel.scrollTop < 100 : true;
  if (currentPage === 'intro') { app.innerHTML = renderIntro(); initIntroScrollEffects(); return; }
  const project = activeProject();
  const navButton = ([key, icon, label]) => `<button class="nav-link ${currentPage === key ? 'active' : ''}" data-page="${key}"><span class="nav-icon">${icon}</span>${label}${key === 'queue' && project?.tasks?.some((task) => ['queued', 'blocked', 'failed'].includes(task.status)) ? '<i class="nav-dot"></i>' : ''}</button>`;
  const nav = `<div class="nav-group-label">WORKSPACE</div>${navItems.slice(0,2).map(navButton).join('')}<div class="nav-group-label tools-label">PRODUCTION TOOLS</div>${navItems.slice(2).map(navButton).join('')}`;
  const content = currentPage === 'home' ? renderHome(project) : currentPage === 'projects' ? renderProjects(project) : currentPage === 'story' ? renderStory(project) : currentPage === 'characters' ? renderCharacters(project) : currentPage === 'queue' ? renderQueue(project) : currentPage === 'media' ? renderMedia(project) : currentPage === 'agent' ? renderAgent(project) : currentPage === 'account' ? renderAccount() : renderSettings();
  app.innerHTML = `<div class="app-shell"><aside class="sidebar"><a class="brand" href="#home" data-page="home"><span class="brand-mark">H<span>✦</span></span><span><b>HOON</b><small>ANIMATION STUDIO</small></span></a><div class="workspace-label">MY STUDIO</div><div class="project-switcher"><span class="switcher-dot"></span><span><b>${escapeHtml(project?.title || '프로젝트 선택')}</b><small>로컬 프로젝트</small></span><button aria-label="프로젝트 목록" data-page="projects">⌄</button></div><nav>${nav}</nav><div class="sidebar-bottom"><button class="profile profile-button" data-page="account"><span class="avatar">${escapeHtml((profile.displayName || '감독').slice(0,1))}</span><span><b>${escapeHtml(profile.displayName || '감독 워크스페이스')}</b><small>프로필 및 계정 설정</small></span><span class="more">↗</span></button></div></aside><main class="main-area"><header class="topbar"><div class="breadcrumbs"><span>HOON Studio</span><span>/</span><b>${(currentPage === 'account' ? '프로필 · 계정' : navItems.find(([key]) => key === currentPage)?.[2]) || '대시보드'}</b></div><div class="top-actions"><span class="connection"><i></i><span data-network>확인 중</span></span><span class="save-status"><i>✓</i><span data-save-state>모든 변경사항이 기기에 저장됩니다</span></span><button class="button button-quiet button-small" data-page="intro">소개 페이지</button><button class="icon-button account-top-button" data-page="account" title="프로필 및 계정">◉</button><button class="icon-button import-top-button" data-action="import" title="프로젝트 가져오기">⇧</button><button class="button button-primary button-small" data-action="new-project"><span>＋</span> 새 프로젝트</button></div></header><div class="page-content">${content}</div><footer class="footer-note"><span>HOON Studio · 로컬 제작 공간</span><span>AI 생성 · 제공자 연결 상태에 따라 사용 가능</span></footer></main><nav class="bottom-nav" aria-label="주요 메뉴"><button data-page="home" class="${currentPage === 'home' ? 'active' : ''}"><span>⌂</span>홈</button><button data-page="projects" class="${currentPage === 'projects' ? 'active' : ''}"><span>▧</span>프로젝트</button><button data-page="agent" class="${currentPage === 'agent' ? 'active' : ''}"><span>✳</span>AI 채팅</button><button data-page="story" class="${currentPage === 'story' ? 'active' : ''}"><span>▤</span>스토리</button><button data-page="media" class="${currentPage === 'media' ? 'active' : ''}"><span>◈</span>미디어</button></nav></div><input id="import-file" type="file" accept="application/json,.json" hidden /><div id="toast" role="status" class="toast"></div><dialog id="project-dialog" class="modal"><form id="project-form"><div class="modal-heading"><span class="eyebrow">새로운 시작</span><button type="button" class="icon-button" data-action="close-modal">×</button></div><h2>새 프로젝트 만들기</h2><p class="muted">프로젝트 정보는 이 기기에 저장되며 오프라인에서도 수정할 수 있어요.</p><label>작품 제목<input name="title" required maxlength="80" placeholder="예: 별빛을 배달하는 토끼" /></label><label>한 줄 소개<textarea name="description" rows="3" placeholder="어떤 이야기를 만들고 싶나요?"></textarea></label><div class="form-row"><label>장르<input name="genre" placeholder="판타지 · 어드벤처" /></label><label>러닝타임(분)<input name="runtime" type="number" min="1" value="10" /></label></div><label>화면 비율<select name="ratio"><option>16:9</option><option>9:16</option><option>1:1</option><option>2.39:1</option></select></label><div class="modal-actions"><button type="button" class="button button-quiet" data-action="close-modal">취소</button><button class="button button-primary" type="submit">프로젝트 만들기 <span>→</span></button></div></form></dialog>`;
  updateNetwork();
  requestAnimationFrame(() => {
    window.scrollTo({ top: preservedPageScroll, behavior: 'auto' });
    if (currentPage === 'agent') {
      const panel = document.querySelector('#chat-messages');
      if (panel) panel.scrollTop = previousChatScroll !== null && !previousChatNearBottom
        ? Math.min(previousChatScroll, panel.scrollHeight)
        : panel.scrollHeight;
    }
  });
}
function pageHeader(eyebrow, title, description, action = '') {
  return `<div class="page-heading"><div><span class="eyebrow">${eyebrow}</span><h1>${title}</h1><p>${description}</p></div>${action}</div>`;
}
function renderHome(project) {
  ensureChatThread();
  const allTasks = projects.flatMap((item) => item.tasks || []);
  const needsAttention = allTasks.filter((task) => ['queued','blocked','failed','review'].includes(task.status)).length;
  const scenes = projects.reduce((sum, item) => sum + (item.scenes?.length || 0), 0);
  const recentMessages = chat.slice(-4).map((message, index) => '<article class="home-chat-message ' + escapeHtml(message.role) + '"><span>' + (message.role === 'assistant' ? '✳ HOON AI' : '나') + '</span><div>' + formatChatText(message.text) + '</div></article>').join('');
  const features = [['agent','✳','AI 에이전트','아이디어부터 제작 계획까지 대화로 설계','에이전트 작업실'],['projects','▧','프로젝트 관리','작품과 제작 데이터를 한곳에서 관리','프로젝트 라이브러리'],['story','▤','대본 · 스토리보드','시놉시스, 대본, 장면과 컷 구성','스토리 워크벤치'],['characters','♙','캐릭터 관리','등장인물의 설정과 디자인 정보 정리','캐릭터 바이블'],['media','▣','이미지 · 영상 생성','연결된 생성 모델로 미디어 작업 요청','미디어 랩'],['queue','◷','제작 작업 큐','대기·검토·완료 상태와 진행 흐름 확인','작업 모니터']];
  return `
    <section class="home-command-hero">
      <div class="home-command-copy"><span class="eyebrow"><i class="home-eyebrow-dot"></i> HOON AI · CREATIVE COMMAND CENTER</span><h1>무엇을 기획해 볼까요?</h1><p>여러분의 아이디어를 마음껏 펼쳐보세요!</p><small>한 문장으로 시작해도 괜찮아요. AI 총괄 에이전트가 이야기와 캐릭터, 장면 구성부터 제작 계획까지 함께 발전시킵니다.</small></div>
      <div class="home-command-orbit" aria-hidden="true"><span class="orbit-core">H<span>✦</span></span><i class="orbit-ring orbit-ring-a"></i><i class="orbit-ring orbit-ring-b"></i><b>IDEA</b><small>→ STORY → SCREEN</small></div>
      <form id="home-chat-form" class="home-chat-composer">
        <label class="sr-only" for="home-chat-input">만들고 싶은 작품이나 아이디어</label>
        <textarea id="home-chat-input" name="message" rows="2" maxlength="12000" placeholder="예: 평범한 초등학생이 신비한 시계탑을 발견하는 2D 판타지 애니메이션을 기획해 줘." aria-label="만들고 싶은 작품이나 아이디어를 입력하세요"></textarea>
        <div class="home-composer-bottom"><span>✳ AI SHOWRUNNER · 기획부터 제작 단계까지</span><button type="submit">기획 시작 <b>↑</b></button></div>
      </form>
      <div class="home-command-foot"><span><i></i> 아이디어를 입력하면 대화가 바로 시작됩니다.</span><span>16:9 · 2D ANIMATION WORKSPACE</span></div>
    </section>
    ${recentMessages ? '<section class="home-recent-chat"><div class="home-section-label"><span>현재 대화</span><button data-page="agent">전체 작업실 열기 ↗</button></div><div class="home-recent-chat-list">' + recentMessages + '</div></section>' : ''}
    <section class="studio-overview home-overview"><article class="overview-card overview-main"><span class="overview-label">ACTIVE PROJECT</span><div class="overview-project"><span class="overview-art">✦</span><div><b>${escapeHtml(project?.title || '아직 프로젝트가 없습니다')}</b><small>${escapeHtml(project?.genre || '새로운 작품을 시작해 보세요')} · ${project?.scenes?.length || 0}개 장면</small></div></div><div class="overview-progress"><div><span>제작 진행률</span><b>${project ? percent(project) : 0}%</b></div><i><span style="width:${project ? percent(project) : 0}%"></span></i></div><button class="overview-link" data-page="projects">프로젝트 열기 <b>→</b></button></article><article class="overview-card"><span class="overview-label">ALL PROJECTS</span><strong>${projects.length.toString().padStart(2,'0')}</strong><small>등록된 작품</small><span class="overview-symbol">▧</span></article><article class="overview-card"><span class="overview-label">STORY SCENES</span><strong>${scenes.toString().padStart(2,'0')}</strong><small>전체 장면 수</small><span class="overview-symbol">▤</span></article><article class="overview-card"><span class="overview-label">TASKS TO REVIEW</span><strong>${needsAttention.toString().padStart(2,'0')}</strong><small>대기 및 확인 필요</small><span class="overview-symbol">◷</span></article></section>
    <section class="feature-section"><div class="section-heading"><div><span class="eyebrow">YOUR CREATIVE TOOLKIT</span><h2>제작 워크스페이스</h2><p>AI 에이전트가 준비한 결과를 각 전문 도구에서 검토하고 다듬으세요.</p></div><span class="feature-section-note">6 CORE TOOLS</span></div><div class="feature-grid">${features.map(([page,icon,title,desc,tag],index)=>`<button class="feature-card" data-page="${page}"><span class="feature-card-top"><i>${icon}</i><small>0${index+1}</small></span><b>${title}</b><p>${desc}</p><span class="feature-card-bottom"><small>${tag}</small><strong>↗</strong></span></button>`).join('')}</div></section>
  `;
}
function renderProjects(project) {
  return `${pageHeader('PROJECT LIBRARY', '프로젝트', '작품별 데이터와 제작 흐름을 독립적으로 관리하세요.', '<button class="button button-primary" data-action="new-project">＋ 새 프로젝트</button>')}<div class="project-toolbar"><span>${projects.length}개의 프로젝트</span><button class="button button-quiet button-small" data-action="export-all">⇩ 전체 백업 내보내기</button></div>${projects.length ? `<div class="projects-grid">${projects.map(projectCard).join('')}</div>` : '<div class="empty-inline">아직 프로젝트가 없습니다. 새 프로젝트를 만들어 보세요.</div>'}${project ? `<section class="panel project-editor"><div class="section-heading"><div><span class="eyebrow">PROJECT DETAILS</span><h2>현재 프로젝트 설정</h2></div><button class="button button-quiet button-small" data-action="export-project">⇩ 이 프로젝트 백업</button></div><div class="editor-grid"><label>작품 제목<input data-project-field="title" value="${escapeHtml(project.title)}" maxlength="80" /></label><label>장르<input data-project-field="genre" value="${escapeHtml(project.genre || '')}" /></label><label>러닝타임(분)<input data-project-field="runtime" type="number" min="1" value="${escapeHtml(project.runtime || '')}" /></label><label>화면 비율<select data-project-field="ratio">${['16:9', '9:16', '1:1', '2.39:1'].map((ratio) => `<option ${project.ratio === ratio ? 'selected' : ''}>${ratio}</option>`).join('')}</select></label><label class="wide">작품 설명<textarea data-project-field="description" rows="3">${escapeHtml(project.description || '')}</textarea></label><label class="wide">제작 스타일<input data-project-field="style" value="${escapeHtml(project.style || '')}" /></label></div><div class="danger-zone"><span><b>프로젝트 삭제</b><small>이 기기에 저장된 프로젝트와 모든 작업 데이터를 삭제합니다.</small></span><button class="button button-danger button-small" data-action="delete-project">삭제</button></div></section>` : ''}`;
}
function renderStory(project) {
  if (!project) return '<div class="empty-inline">먼저 프로젝트를 만들어 주세요.</div>';
  const scenes = project.scenes || [];
  return `${pageHeader('SCRIPT & STORYBOARD', '대본 · 스토리보드', '장면별 이야기, 대사와 연출 메모를 정리하세요. 변경사항은 자동 저장됩니다.', '<button class="button button-primary" data-action="add-scene">＋ 장면 추가</button>')}<div class="story-summary"><div><b>${escapeHtml(project.title)}</b><small>${scenes.length}개 장면 · ${escapeHtml(project.ratio || '16:9')} · ${project.runtime || '—'}분</small></div><span class="badge badge-local">오프라인 편집 가능</span></div>${scenes.length ? `<div class="scene-list">${scenes.map((scene, index) => `<article class="scene-card"><div class="scene-number"><span>SCENE</span><b>${String(index + 1).padStart(2, '0')}</b><button class="icon-button danger-icon" data-action="delete-scene" data-id="${escapeHtml(scene.id)}" aria-label="장면 삭제">×</button></div><div class="scene-fields"><label class="scene-title-label">장면 제목<input data-scene-field="title" data-id="${escapeHtml(scene.id)}" value="${escapeHtml(scene.title)}" /></label><div class="form-row"><label>장소<input data-scene-field="location" data-id="${escapeHtml(scene.id)}" value="${escapeHtml(scene.location || '')}" placeholder="장소" /></label><label>분위기<input data-scene-field="mood" data-id="${escapeHtml(scene.id)}" value="${escapeHtml(scene.mood || '')}" placeholder="분위기" /></label></div><label>장면 설명<textarea data-scene-field="description" data-id="${escapeHtml(scene.id)}" rows="2">${escapeHtml(scene.description || '')}</textarea></label><label>대사<textarea data-scene-field="dialogue" data-id="${escapeHtml(scene.id)}" rows="2" placeholder="대사 입력">${escapeHtml(scene.dialogue || '')}</textarea></label><label>카메라 연출<input data-scene-field="camera" data-id="${escapeHtml(scene.id)}" value="${escapeHtml(scene.camera || '')}" placeholder="예: 와이드 샷에서 천천히 줌인" /></label><label>이미지 프롬프트 메모<textarea data-scene-field="imagePrompt" data-id="${escapeHtml(scene.id)}" rows="2" placeholder="생성용 메모. Provider 연결 전에는 이미지가 만들어지지 않습니다.">${escapeHtml(scene.imagePrompt || '')}</textarea></label></div></article>`).join('')}</div>` : '<div class="empty-inline">아직 장면이 없습니다. 첫 장면을 추가해 보세요.</div>'}`;
}
function renderCharacters(project) {
  if (!project) return '<div class="empty-inline">먼저 프로젝트를 만들어 주세요.</div>';
  const characters = project.characters || [];
  return `${pageHeader('CAST & WORLD', '캐릭터', '인물의 외모와 성격을 프로젝트별로 기록해 일관성을 유지하세요.', '<button class="button button-primary" data-action="add-character">＋ 캐릭터 추가</button>')}<div class="character-grid">${characters.map((character) => `<article class="character-card"><div class="character-avatar">${escapeHtml((character.name || '?').slice(0, 1))}<span>✦</span></div><div class="character-details"><div class="character-title"><div><h2>${escapeHtml(character.name)}</h2><small>${escapeHtml(character.age || '나이 미정')}</small></div><button class="icon-button danger-icon" data-action="delete-character" data-id="${escapeHtml(character.id)}" aria-label="캐릭터 삭제">×</button></div><label>성격<input data-character-field="personality" data-id="${escapeHtml(character.id)}" value="${escapeHtml(character.personality || '')}" placeholder="성격" /></label><label>외모 설정<textarea data-character-field="appearance" data-id="${escapeHtml(character.id)}" rows="2" placeholder="외모 설정">${escapeHtml(character.appearance || '')}</textarea></label><label>목소리<input data-character-field="voice" data-id="${escapeHtml(character.id)}" value="${escapeHtml(character.voice || '')}" placeholder="목소리" /></label><label>관계 · 메모<input data-character-field="notes" data-id="${escapeHtml(character.id)}" value="${escapeHtml(character.notes || '')}" placeholder="관계 및 특징" /></label><div class="character-foot"><span>참조 이미지</span><span class="badge badge-planned">미등록</span></div></div></article>`).join('')}</div>${characters.length ? '<p class="helper-note">캐릭터 참조 이미지 업로드 및 생성 Provider 연동은 개발 예정입니다. 현재 외형 설정은 텍스트로 로컬 저장됩니다.</p>' : '<div class="empty-inline">아직 캐릭터가 없습니다.</div>'}`;
}
function renderQueue(project) {
  if (!project) return '<div class="empty-inline">먼저 프로젝트를 만들어 주세요.</div>';
  const tasks = project.tasks || [];
  return `${pageHeader('WORKFLOW QUEUE', '작업 큐', '로컬 작업과 AI Provider 연결이 필요한 작업을 구분해 확인하세요.', '<button class="button button-primary" data-action="add-task">＋ 작업 등록</button>')}<div class="queue-summary"><span class="badge badge-queued">대기 ${tasks.filter((task) => ['queued', 'ready'].includes(task.status)).length}</span><span class="badge badge-review">검토 ${tasks.filter((task) => task.status === 'review').length}</span><span class="badge badge-blocked">연결 필요 ${tasks.filter((task) => task.status === 'blocked').length}</span><span class="queue-note">작업 등록은 가능하지만 AI 생성은 Provider 연결 전 실행되지 않습니다.</span></div><div class="queue-list">${tasks.map((task) => `<article class="queue-card"><div class="queue-card-top"><span class="task-icon large">${task.kind === '이미지 생성' ? '▧' : task.kind === '시나리오' ? '▤' : '✳'}</span><span class="queue-card-title"><b>${escapeHtml(task.title)}</b><small>${escapeHtml(task.kind)} · 등록 ${formatDate(task.updatedAt || now())}</small></span><span class="badge badge-${escapeHtml(task.status)}">${statusLabel[task.status] || escapeHtml(task.status)}</span><button class="icon-button danger-icon" data-action="delete-task" data-id="${escapeHtml(task.id)}" aria-label="작업 삭제">×</button></div><p>${escapeHtml(task.note || '작업 설명 없음')}</p>${task.progress ? `<div class="progress-track"><i style="width:${Math.min(100, task.progress)}%"></i></div>` : ''}<div class="queue-card-bottom"><small>진행률 ${task.progress || 0}% · ${task.status === 'blocked' ? '실행되지 않음' : '로컬 작업 항목'}</small><div>${task.status === 'blocked' || task.status === 'failed' ? `<button class="button button-quiet button-small" data-action="retry-task" data-id="${escapeHtml(task.id)}">다시 확인</button>` : ''}<select class="status-select" data-task-status="${escapeHtml(task.id)}" aria-label="작업 상태"><option value="queued" ${task.status === 'queued' ? 'selected' : ''}>대기 중</option><option value="ready" ${task.status === 'ready' ? 'selected' : ''}>실행 준비</option><option value="review" ${task.status === 'review' ? 'selected' : ''}>검토 필요</option><option value="done" ${task.status === 'done' ? 'selected' : ''}>완료</option><option value="cancelled" ${task.status === 'cancelled' ? 'selected' : ''}>취소됨</option><option value="blocked" ${task.status === 'blocked' ? 'selected' : ''}>연결 필요</option></select></div></div></article>`).join('') || '<div class="empty-inline">등록된 작업이 없습니다.</div>'}</div>`;
}
function formatChatText(value = '') {
  const normalized = String(value ?? '').replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').trim();
  if (!normalized) return '<p></p>';
  return normalized.split(/\n{2,}/).map((block) => {
    const lines = block.split('\n').map((line) => line.trim()).filter(Boolean);
    if (!lines.length) return '';
    const heading = lines[0].match(/^#{1,3}\s+(.+)$/);
    if (heading && lines.length === 1) return '<h4>' + escapeHtml(heading[1]) + '</h4>';
    if (lines.every((line) => /^[-*•]\s+/.test(line))) return '<ul>' + lines.map((line) => '<li>' + escapeHtml(line.replace(/^[-*•]\s+/, '')) + '</li>').join('') + '</ul>';
    if (lines.every((line) => /^\d+[.)]\s+/.test(line))) return '<ol>' + lines.map((line) => '<li>' + escapeHtml(line.replace(/^\d+[.)]\s+/, '')) + '</li>').join('') + '</ol>';
    return '<p>' + lines.map(escapeHtml).join('<br>') + '</p>';
  }).join('');
}
function deleteChatThread(threadId) {
  const target = chatThreads.find((thread) => thread.id === threadId);
  if (!target) return;
  if (!confirm('“' + (target.title || '선택한 채팅방') + '” 대화와 메시지를 삭제할까요? 이 작업은 되돌릴 수 없습니다.')) return;
  chatThreads = chatThreads.filter((thread) => thread.id !== threadId);
  if (activeChatThreadId === threadId) {
    const next = chatThreads[0];
    if (next) { activeChatThreadId = next.id; chat = Array.isArray(next.messages) ? next.messages : []; }
    else {
      const fresh = { id: id(), title: '새 대화', projectId: activeProject()?.id || null, updatedAt: now(), messages: [] };
      chatThreads.unshift(fresh); activeChatThreadId = fresh.id; chat = fresh.messages;
    }
  }
  saveChatThreads(); render(); toast('채팅방을 삭제했어요.');
}
function renderAgent(project) {
  ensureChatThread();
  const threads = chatThreads.map((thread) => `<div class="chat-thread-row ${thread.id === activeChatThreadId ? 'active' : ''}"><button class="chat-thread-open" type="button" data-chat-thread="${escapeHtml(thread.id)}"><b>${escapeHtml(thread.title || '새 대화')}</b><small>${escapeHtml(thread.updatedAt ? formatDate(thread.updatedAt) : '방금')}</small></button><button class="chat-thread-delete" type="button" data-chat-thread-delete="${escapeHtml(thread.id)}" aria-label="채팅방 삭제" title="채팅방 삭제">×</button></div>`).join('');
  const messages = chat.map((message, index) => { const files = (message.attachments || []).map((file) => '<span class="chat-attachment-chip">📎 ' + escapeHtml(file.name) + '</span>').join(''); const asset = project?.mediaAssets?.find((item) => item.id === message.mediaAssetId); const image = asset?.dataUrl ? '<div class="chat-generated-media"><img src="' + asset.dataUrl + '" alt="생성 이미지"><small>' + escapeHtml(asset.name || '생성 이미지') + '</small></div>' : ''; return '<article class="mm-message ' + message.role + '"><span class="mm-avatar">' + (message.role === 'assistant' ? '✳' : '나') + '</span><div class="mm-message-body"><div class="mm-message-head"><small>' + (message.role === 'assistant' ? (message.provider === 'error' ? '응답 오류' : 'HOON AI AGENT') : '나') + '</small><button type="button" class="chat-copy-button" data-copy-message="' + index + '" aria-label="메시지 내용 복사" title="내용 복사">복사</button></div><div class="mm-message-text">' + formatChatText(message.text) + '</div>' + files + image + (message.provider === 'error' ? '<div class="chat-retry-row"><button type="button" class="chat-retry-button" data-retry-last>↻ 다시 보내기</button></div>' : '') + '</div></article>'; }).join('');
  const scenes = project?.scenes || [];
  const characters = project?.characters || [];
  const productionStatus = project?.production ? '<section class="canvas-production-status"><div><small>PRODUCTION PIPELINE</small><b>' + escapeHtml(({planning:'제작 기획 중',storyboard_ready:'스토리보드 준비 완료',images_ready:'장면 이미지 생성 완료',media_queued:'영상 생성 대기열 접수',video_generating:'영상 생성 중',video_ready:'영상 생성 완료',video_failed:'영상 생성 실패'})[project.production.status] || project.production.status) + '</b></div><span>' + (project.videoJobs || []).filter((job) => job.status === 'COMPLETED').length + ' / ' + (project.videoJobs || []).length + ' clips</span></section>' : '';
  const sequenceMarkup = project?.sequences?.length ? '<section class="canvas-sequence-overview"><div class="canvas-sequence-heading"><b>3막 · ' + project.sequences.length + '시퀀스 마스터 플랜</b><small>' + (project.runtime || 60) + '분 목표 러닝타임</small></div><div class="canvas-sequence-grid">' + project.sequences.map((sequence,index)=>'<article class="canvas-sequence-card"><span>SEQ ' + String(sequence.number || index+1).padStart(2,'0') + ' · ACT ' + String(sequence.act || (index<2?1:index<6?2:3)) + '</span><b>' + escapeHtml(sequence.title || '시퀀스 '+(index+1)) + '</b><p>' + escapeHtml(sequence.purpose || sequence.conflict || '') + '</p><small>' + (Number(sequence.estimatedMinutes)||0) + '분 예상</small></article>').join('') + '</div></section>' : '';
  const storyboardCanvas = `<div class="canvas-content">${productionStatus}<div class="canvas-section-head"><div><span class="eyebrow">STORYBOARD</span><h3>스토리보드</h3><p>AI가 분석한 장면 구성을 확인하고 수정할 수 있습니다.</p></div><button class="button button-quiet button-small" data-page="story">전체 편집 ↗</button></div>${sequenceMarkup}
    <form id="storyboard-form" class="storyboard-idea-form"><label for="storyboard-idea">스토리 또는 핵심 키워드</label><textarea id="storyboard-idea" name="idea" rows="3" maxlength="5000" placeholder="예: 어느 날 평범한 초등학생이 오래된 시계탑에서 미래의 편지를 발견한다. 모험, 우정, 미스터리…">${escapeHtml(project?.storyIdea || project?.description || '')}</textarea><button class="button button-primary" type="submit" ${project ? '' : 'disabled'}>✦ AI로 스토리 분석 및 스토리보드 생성</button></form>
    <div class="canvas-list">${scenes.length ? scenes.map((scene,index)=>`<article class="canvas-list-card"><span class="canvas-index">${String(index+1).padStart(2,'0')}</span><div><b>${escapeHtml(scene.title || '이름 없는 장면')}</b><p>${escapeHtml(scene.description || scene.location || '장면 설명을 추가해 주세요.')}</p><small>${escapeHtml(scene.location || '장소 미정')} · ${escapeHtml(scene.mood || '분위기 미정')}</small>${scene.charactersInScene?.length ? '<small class="canvas-scene-cast">등장: ' + escapeHtml(scene.charactersInScene.join(', ')) + '</small>' : ''}</div>${scene.videoUrl ? '<a class="canvas-video-link" href="' + escapeHtml(scene.videoUrl) + '" target="_blank" rel="noopener">영상 보기 ↗</a>' : scene.generatedImage ? '<span class="canvas-image-mark">IMAGE</span>' : ''}</article>`).join('') : '<div class="canvas-empty">아직 스토리보드가 비어 있습니다. 위에 이야기나 키워드를 입력하고 AI 분석을 실행해 보세요.</div>'}</div></div>`;
  const sceneCanvas = `<div class="canvas-content"><div class="canvas-section-head"><div><span class="eyebrow">SCENES</span><h3>씬 목록</h3><p>프로젝트의 장면 단위 제작 정보입니다.</p></div><button class="button button-quiet button-small" data-action="add-scene" ${project ? '' : 'disabled'}>＋ 씬 추가</button></div><div class="canvas-list">${scenes.length ? scenes.map((scene,index)=>`<article class="canvas-list-card"><span class="canvas-index">${String(index+1).padStart(2,'0')}</span><div><b>${escapeHtml(scene.title || '새 씬')}</b><p>${escapeHtml(scene.description || '장면 설명 없음')}</p><small>${escapeHtml(scene.camera || '카메라 연출 미설정')}</small></div></article>`).join('') : '<div class="canvas-empty">아직 등록된 씬이 없습니다.</div>'}</div></div>`;
  const characterCanvas = `<div class="canvas-content"><div class="canvas-section-head"><div><span class="eyebrow">CHARACTERS</span><h3>캐릭터 보드</h3><p>이 프로젝트에서 직접 지정한 등장인물입니다.</p></div><button class="button button-quiet button-small" data-action="add-character" ${project ? '' : 'disabled'}>＋ 캐릭터 추가</button></div><div class="canvas-list">${characters.length ? characters.map(character=>`<article class="canvas-list-card character-canvas-card"><span class="canvas-character-avatar">${escapeHtml((character.name || '?').slice(0,1))}</span><div><b>${escapeHtml(character.name || '이름 미정')}</b><p>${escapeHtml(character.personality || '성격 미설정')}</p><small>${escapeHtml(character.appearance || '외형 미설정')}</small></div></article>`).join('') : '<div class="canvas-empty">기본 캐릭터는 제공하지 않습니다. 스토리에서 캐릭터를 생성하거나 직접 추가하세요.</div>'}</div></div>`;
  const canvasContent = canvasTab === 'scenes' ? sceneCanvas : canvasTab === 'characters' ? characterCanvas : storyboardCanvas;
  return `<main class="agent-fullscreen">
    <header class="chat-appbar">
      <div class="chat-appbar-left">
        <button class="chat-menu-trigger" type="button" data-chat-history-toggle aria-label="채팅 기록 열기" aria-expanded="${showChatHistory}"><span></span><span></span><span></span></button>
        <div class="chat-appbar-brand"><b>HOON AI</b><small>${escapeHtml(chatThreads.find((thread)=>thread.id===activeChatThreadId)?.title || '새 대화')}</small></div>
      </div>
      <div class="chat-appbar-actions">
        <span class="agent-live-pill ${agentApiStatus}">${agentApiStatus === 'online' ? 'AI 연결됨' : agentApiStatus === 'checking' ? '연결 확인 중' : '연결 확인 필요'}</span>
        <button class="chat-canvas-trigger ${showChatCanvas?'active':''}" type="button" data-chat-canvas-toggle aria-expanded="${showChatCanvas}"><span>▦</span> Canvas</button>
        <button class="chat-exit-trigger" type="button" data-page="home" aria-label="대시보드로 돌아가기">×</button>
      </div>
    </header>
    <section class="chat-main-column">
      <div id="agent-work-progress-slot">${agentWorkMarkup()}</div><div class="agent-chat-messages" id="chat-messages">${messages || '<div class="chat-empty-state">메시지를 입력해 대화를 시작하세요.</div>'}<button type="button" class="chat-scroll-bottom" data-chat-scroll-bottom aria-label="채팅 맨 아래로 이동" title="최신 메시지로 이동">↓</button></div>
      <form id="chat-form" class="agent-chat-composer">
        <div class="chat-composer-attachment-row"><button type="button" class="chat-attach-trigger" data-action="attach-chat-file">＋</button><span>파일 첨부</span><small>텍스트 문서 · 이미지</small></div>
        <div id="chat-pending-files" class="chat-pending-files"></div>
        <input id="chat-attachment-input" type="file" accept=".txt,.md,.json,.csv,.pdf,.png,.jpg,.jpeg,.webp" multiple hidden>
        <div class="chat-input-row"><textarea name="message" rows="1" maxlength="12000" placeholder="메시지를 입력하세요…" aria-label="AI 에이전트에게 메시지 보내기"></textarea><button type="submit" aria-label="메시지 보내기">↑</button></div>
        <div class="chat-composer-disclaimer"><span>AI가 생성한 결과는 확인 후 프로젝트에 반영하세요.</span><span>Enter 대신 전송 버튼을 눌러주세요.</span></div>
      </form>
    </section>
    ${showChatHistory ? `<div class="chat-drawer-backdrop" data-chat-overlay-close></div><aside class="chat-history-drawer" aria-label="채팅 기록"><div class="chat-drawer-heading"><div><span class="eyebrow">YOUR CONVERSATIONS</span><h2>채팅 기록</h2></div><button type="button" data-chat-history-toggle aria-label="기록 닫기">×</button></div><button class="chat-new-conversation" type="button" data-chat-new>＋ 새 채팅</button><div class="chat-drawer-list">${threads || '<p class="canvas-empty">아직 대화가 없습니다.</p>'}</div><p class="chat-drawer-note">대화 기록은 현재 브라우저에 저장됩니다.</p></aside>` : ''}
    ${showChatCanvas ? `<div class="canvas-drawer-backdrop" data-chat-overlay-close></div><aside class="chat-canvas-drawer" aria-label="Canvas"><div class="canvas-drawer-heading"><div><span class="eyebrow">CREATIVE WORKSPACE</span><h2>Canvas</h2></div><button type="button" data-chat-canvas-toggle aria-label="Canvas 닫기">×</button></div><div data-agent-work-progress-slot class="canvas-agent-work-slot">${agentWorkMarkup()}</div><nav class="canvas-tabs" aria-label="Canvas sections"><button data-canvas-tab="storyboard" class="${canvasTab==='storyboard'?'active':''}">Storyboard</button><button data-canvas-tab="scenes" class="${canvasTab==='scenes'?'active':''}">Scenes</button><button data-canvas-tab="characters" class="${canvasTab==='characters'?'active':''}">Characters</button></nav>${canvasContent}</aside>` : ''}
  </main>`;
}
function renderMedia(project) {
  const options = '<option value="">프로젝트 공통 미디어</option>' + (project?.scenes || []).map((scene) => '<option value="' + escapeHtml(scene.id) + '">' + escapeHtml(scene.title || '이름 없는 씬') + '</option>').join('');
  const assets = project?.mediaAssets || [];
  return pageHeader('MEDIA GENERATION LAB', '미디어 생성', '연결 상태를 확인하고 이미지와 영상을 제작하세요.', '<button class="button button-quiet button-small" data-page="agent">AI 대화로 제작하기 ↗</button>') +
    `<section class="panel media-provider-summary"><div><span class="eyebrow">MODEL CONNECTION</span><h2>생성 모델 연결 상태</h2><p>이미지는 Cloudflare Workers AI의 FLUX Schnell, 영상은 Lightricks LTX-2.3 Fast 모델을 사용합니다.</p></div><div class="media-provider-badges"><span class="badge ${mediaProviders.image?'badge-ready':'badge-blocked'}">이미지 ${mediaProviders.image?'사용 가능':'연결 확인 필요'}</span><span class="badge ${mediaProviders.video?'badge-ready':'badge-blocked'}">영상 ${mediaProviders.video?'사용 가능':'연결 확인 필요'}</span><button class="button button-quiet button-small" data-action="refresh-provider-status">연결 상태 확인</button></div><small>LTX-2.3은 공개 가중치 모델이며 별도 모델 라이선스가 적용됩니다. fal.ai 호스팅 사용량에 따라 비용이 발생할 수 있습니다.</small></section>` +
    '<div class="media-generation-grid"><section class="panel media-generation-card"><h2>이미지 만들기 <small>FLUX Schnell</small></h2><form id="media-image-form"><label>장면 설명<textarea name="prompt" rows="4" maxlength="1800" required placeholder="원하는 이미지 장면과 화풍을 설명하세요."></textarea></label><label>연결할 씬<select name="sceneId">' + options + '</select></label><button class="button button-primary" type="submit">✦ 이미지 생성 요청</button></form><div id="media-image-result"></div></section>' +
    '<section class="panel media-generation-card"><h2>동영상 만들기 <small>LTX-2.3 Fast</small></h2><form id="media-video-form"><label>영상 설명<textarea name="prompt" rows="4" maxlength="1800" required placeholder="원하는 움직임과 카메라 연출을 설명하세요."></textarea></label><label>참조 이미지가 있는 씬<select name="sceneId">' + options + '</select></label><button class="button button-primary" type="submit">▶ 영상 생성 요청</button></form><div id="media-video-result"></div></section></div>' +
    '<section class="panel media-library"><h2>프로젝트 미디어 보관함</h2><div class="media-asset-grid">' + (assets.length ? assets.map((asset) => asset.dataUrl ? '<article><img src="' + asset.dataUrl + '" alt="프로젝트 이미지"><b>' + escapeHtml(asset.name || '이미지') + '</b><small>' + escapeHtml(asset.source || 'project') + '</small></article>' : '').join('') : '<p>저장된 미디어가 없습니다.</p>') + '</div></section>';
}
function renderSettings() {
  return `${pageHeader('PROVIDERS & STORAGE', '연결 설정', 'API 키는 서버 비밀 값으로만 관리합니다. 브라우저 코드에 넣지 마세요.', '')}<div class="settings-grid"><section class="panel settings-panel"><span class="eyebrow">AI PROVIDERS</span><h2>AI 연결 상태</h2>
  <div class="provider-row"><span class="provider-dot"></span><span><b>대화형 AI · Workers AI</b><small>@cf/meta/llama-3.1-8b-instruct · Cloudflare AI 바인딩</small></span><span class="badge ${agentApiStatus === 'online' ? 'badge-ready' : 'badge-blocked'}">${agentApiStatus === 'online' ? '확인됨' : '확인 필요'}</span></div>
  <div class="provider-row"><span class="provider-dot"></span><span><b>이미지 생성 · FLUX Schnell</b><small>Cloudflare Workers AI</small></span><span class="badge ${mediaProviders.image ? 'badge-ready' : 'badge-blocked'}">${mediaProviders.image ? '연결됨' : '미연결'}</span></div>
  <div class="provider-row"><span class="provider-dot"></span><span><b>영상 생성 · LTX-2.3 Fast</b><small>fal.ai Queue API · 공개 가중치 모델</small></span><span class="badge ${mediaProviders.video ? 'badge-ready' : 'badge-blocked'}">${mediaProviders.video ? '연결됨' : 'Secret 필요'}</span></div>
  <div class="provider-row"><span class="provider-dot"></span><span><b>음성 합성</b><small>캐릭터 음성 · 내레이션</small></span><span class="badge badge-blocked">후속 구현</span></div></section>
  <section class="panel settings-panel"><span class="eyebrow">LOCAL-FIRST STORAGE</span><h2>데이터 및 오프라인</h2><div class="storage-info"><div><span>프로젝트 저장소</span><b>IndexedDB · 이 브라우저</b></div><div><span>클라우드 동기화</span><b>미구현</b></div><div><span>이미지 결과</span><b>브라우저 로컬</b></div><div><span>영상 결과</span><b>Provider 결과 URL</b></div></div><p class="helper-note">프로젝트 백업은 프로젝트 탭의 JSON 내보내기를 이용하세요. 브라우저 데이터 삭제 전 백업을 권장합니다.</p><div class="setting-actions"><button class="button button-quiet" data-action="export-all">⇩ 전체 프로젝트 백업</button><button class="button button-quiet" data-action="import">⇧ 백업 가져오기</button></div></section></div>
  <section class="panel account-legal"><span class="eyebrow">LEGAL & ACCOUNT</span><h2>계정 및 서비스 문서</h2><div class="setting-actions"><button class="button button-quiet" data-page="account">프로필 · 계정 설정</button><a class="button button-quiet" href="./terms.html">서비스 이용약관 ↗</a><a class="button button-quiet" href="./privacy.html">개인정보 처리방침 ↗</a></div><p class="helper-note">계정 인증은 아직 연결되지 않았습니다. 현재 프로필은 이 브라우저에만 저장됩니다. 약관과 개인정보 처리방침은 운영자 정보 및 실제 운영 정책 확인 후 확정해야 하는 초안입니다.</p></section><section class="panel roadmap"><span class="eyebrow">IMPLEMENTATION STATUS</span><h2>현재 구현 범위</h2><div class="roadmap-grid"><span><i class="roadmap-done">✓</i>프로젝트 · 대본 · 캐릭터 관리</span><span><i class="roadmap-done">✓</i>로컬 저장 · JSON 백업</span><span><i class="roadmap-done">✓</i>대화형 AI API 기초</span><span><i class="roadmap-done">✓</i>FLUX 이미지 생성 API</span><span><i class="roadmap-done">✓</i>LTX Video 비동기 작업 API</span><span><i class="roadmap-next">6</i>타임라인 · 모션 · 음성 · 클라우드 미디어 보관</span></div></section>`;
}
function renderAccount() {
  const displayName = escapeHtml(profile.displayName || '');
  const bio = escapeHtml(profile.bio || '');
  const modeLabel = accountMode === 'login' ? '체험 로그인' : '체험 계정 만들기';
  const accountPanel = accountMode === 'signup'
    ? `<form id="demo-signup-form"><label>사용할 표시 이름<input name="displayName" value="${displayName}" maxlength="40" placeholder="예: 나의 스튜디오" required /></label><button class="button button-primary" type="submit">체험 계정 만들기</button></form>`
    : `<div class="demo-login-state"><span class="account-lock">✦</span><b>${demoSession ? '체험 계정에 로그인되어 있어요' : (profile.displayName ? `${displayName} 프로필로 체험할 수 있어요` : '아직 이 기기에 체험 프로필이 없습니다')}</b><p>${profile.displayName ? '이 기기에 저장된 프로필로 체험 세션을 시작합니다.' : '회원가입 탭에서 표시 이름을 정하면 이 기기에서 체험 프로필을 만들 수 있어요.'}</p><button class="button button-primary" type="button" data-demo-action="login" ${profile.displayName ? '' : 'disabled'}>체험 로그인</button>${demoSession ? '<button class="button button-quiet" type="button" data-demo-action="logout">체험 로그아웃</button>' : ''}</div>`;
  return `${pageHeader('YOUR ACCOUNT', '프로필 및 계정', '정식 인증 전 시험용 로컬 계정 모드입니다.', '')}
    <div class="account-layout">
      <section class="panel account-panel"><span class="eyebrow">LOCAL PROFILE</span><h2>내 프로필</h2><form id="profile-form"><label>표시 이름<input name="displayName" value="${displayName}" maxlength="40" placeholder="예: 감독" required /></label><label>소개<textarea name="bio" rows="3" maxlength="240" placeholder="나의 창작 활동을 소개해 보세요.">${bio}</textarea></label><button class="button button-primary" type="submit">프로필 저장</button></form><p class="helper-note">프로필은 현재 브라우저에만 저장됩니다.</p></section>
      <section class="panel account-panel"><span class="eyebrow">EARLY ACCESS · DEMO</span><h2>로그인 · 회원가입</h2><div class="account-tabs"><button type="button" data-account-mode="login" class="${accountMode === 'login' ? 'active' : ''}">로그인</button><button type="button" data-account-mode="signup" class="${accountMode === 'signup' ? 'active' : ''}">회원가입</button></div><div class="account-auth-preview"><b>${modeLabel}</b><div class="demo-mode-notice">시험 운영 모드 · 이메일과 비밀번호를 수집하지 않습니다. 계정과 세션은 이 기기의 브라우저에만 저장됩니다.</div>${accountPanel}<small>실제 서버 계정, 다른 기기 동기화, 비밀번호 재설정은 아직 제공되지 않습니다.</small></div></section>
    </div>
    <section class="panel account-legal"><span class="eyebrow">SERVICE INFORMATION</span><h2>서비스 문서</h2><div class="setting-actions"><a class="button button-quiet" href="./terms.html">서비스 이용약관 ↗</a><a class="button button-quiet" href="./privacy.html">개인정보 처리방침 ↗</a></div></section>`;
}

async function prepareChatAttachments(files) {
  const project = activeProject();
  for (const file of Array.from(files).slice(0, 5)) {
    if (file.size > 2 * 1024 * 1024) { toast(file.name + ': 2MB 이하 파일만 첨부할 수 있어요.', 'error'); continue; }
    const ext = file.name.split('.').pop().toLowerCase();
    const readable = file.type.startsWith('text/') || ['txt','md','json','csv','xml'].includes(ext);
    if (readable) pendingChatAttachments.push({ name: file.name, type: file.type || ext, text: (await file.text()).slice(0, 6000) });
    else if (file.type.startsWith('image/') && project) {
      const dataUrl = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result || '')); reader.onerror = () => reject(new Error('이미지 파일을 읽지 못했습니다.')); reader.readAsDataURL(file); });
      project.mediaAssets ||= []; const assetId = id(); project.mediaAssets.unshift({ id: assetId, name: file.name, type: file.type, dataUrl, createdAt: now(), source: 'attachment' }); await persist(project);
      pendingChatAttachments.push({ name: file.name, type: file.type, assetId, description: '프로젝트 미디어 보관함에 참조 이미지로 저장했습니다. 영상 생성 요청 시 참조 이미지로 사용할 수 있습니다.' });
    } else pendingChatAttachments.push({ name: file.name, type: file.type || ext, description: '파일명과 형식 정보만 전달됩니다. PDF 본문 분석은 아직 연결되지 않았습니다.' });
  }
  const tray = document.querySelector('#chat-pending-files'); if (tray) tray.textContent = pendingChatAttachments.map((file) => '📎 ' + file.name).join(' · ');
}
function updateNetwork() {
  const output = document.querySelector('[data-network]');
  if (output) output.textContent = navigator.onLine ? '온라인' : '오프라인';
  const parent = output?.closest('.connection');
  if (parent) parent.classList.toggle('is-offline', !navigator.onLine);
}
function openModal() { document.querySelector('#project-dialog')?.showModal(); }
function newProject(form) {
  const data = new FormData(form);
  const title = String(data.get('title') || '').trim();
  if (!title) return;
  const project = { id: id(), title, description: String(data.get('description') || '').trim(), genre: String(data.get('genre') || '').trim(), runtime: Number(data.get('runtime')) || 10, ratio: String(data.get('ratio') || '16:9'), style: '제작 스타일 미정', updatedAt: now(), scenes: [], characters: [], tasks: [] };
  projects.unshift(project);
  activeProjectId = project.id;
  localStorage.setItem('hoon-active-project', activeProjectId);
  saveProject(project).then(() => { setSaved('기기에 저장됨'); toast('새 프로젝트를 만들고 이 기기에 저장했어요.'); }).catch((error) => toast(`저장하지 못했습니다: ${error.message}`, 'error'));
  currentPage = 'projects';
  document.querySelector('#project-dialog')?.close();
  render();
}
function addScene() {
  const project = activeProject();
  if (!project) return toast('먼저 프로젝트를 만들어 주세요.', 'error');
  project.scenes ||= [];
  project.scenes.push({ id: id(), title: `새 장면 ${project.scenes.length + 1}`, location: '', mood: '', description: '', dialogue: '', camera: '', imagePrompt: '', status: 'planning' });
  scheduleSave(); render(); toast('장면을 추가했어요.');
}
function addCharacter() {
  const project = activeProject();
  if (!project) return toast('먼저 프로젝트를 만들어 주세요.', 'error');
  project.characters ||= [];
  project.characters.push({ id: id(), name: '새 캐릭터', age: '', personality: '', appearance: '', voice: '', notes: '' });
  scheduleSave(); render(); toast('캐릭터를 추가했어요.');
}
function addTask() {
  const project = activeProject();
  if (!project) return toast('먼저 프로젝트를 만들어 주세요.', 'error');
  const title = prompt('작업 이름을 입력하세요.');
  if (!title?.trim()) return;
  const kind = prompt('작업 유형을 입력하세요. (예: 시나리오, 이미지 생성, 모션)', '시나리오') || '일반';
  project.tasks ||= [];
  const requiresProvider = /이미지|영상|음성|렌더|생성/i.test(kind);
  project.tasks.unshift({ id: id(), title: title.trim(), kind: kind.trim(), status: requiresProvider ? 'blocked' : 'queued', progress: 0, note: requiresProvider ? '호환 Provider가 연결되지 않아 실행되지 않았습니다.' : '로컬 작업 항목으로 등록됨. 자동 실행은 되지 않습니다.', updatedAt: now() });
  scheduleSave(); render(); toast(requiresProvider ? '작업을 등록했지만 Provider 미연결로 실행되지 않았어요.' : '작업 목록에 등록했어요. 자동 실행은 아직 지원하지 않습니다.', requiresProvider ? 'error' : 'success');
}
function downloadJson(data, filename) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = filename; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function exportProject() {
  const project = activeProject();
  if (!project) return toast('내보낼 프로젝트가 없습니다.', 'error');
  downloadJson({ format: 'hoon-animation-project', version: 1, exportedAt: now(), project }, `${project.title.replace(/[^\p{L}\p{N}-]+/gu, '-').replace(/^-|-$/g, '') || 'hoon-project'}.json`);
  toast('프로젝트 JSON 백업을 만들었어요.');
}
function exportAll() {
  downloadJson({ format: 'hoon-animation-backup', version: 1, exportedAt: now(), projects }, 'hoon-studio-backup.json');
  toast('전체 프로젝트 백업을 만들었어요.');
}
async function importFile(file) {
  let parsed;
  try { parsed = JSON.parse(await file.text()); } catch { return toast('JSON 파일을 읽지 못했습니다.', 'error'); }
  let incoming = parsed?.format === 'hoon-animation-project' ? [parsed.project] : parsed?.format === 'hoon-animation-backup' ? parsed.projects : null;
  if (!Array.isArray(incoming) || !incoming.length || incoming.some((item) => !item || typeof item.title !== 'string' || !Array.isArray(item.scenes) || !Array.isArray(item.characters) || !Array.isArray(item.tasks))) return toast('HOON Studio 백업 파일 형식이 올바르지 않습니다.', 'error');
  const normalized = incoming.map((item) => ({ ...item, id: projects.some((project) => project.id === item.id) ? id() : item.id || id(), updatedAt: now() }));
  for (const project of normalized) await saveProject(project);
  projects = [...normalized, ...projects];
  activeProjectId = normalized[0].id;
  localStorage.setItem('hoon-active-project', activeProjectId);
  currentPage = 'projects'; render(); toast(`${normalized.length}개 프로젝트를 가져왔어요.`);
}
function localCommand(message) {
  const normalized = message.trim().toLowerCase();
  if (/^(프로젝트 목록|프로젝트 보여줘|프로젝트 목록 확인)$/.test(normalized)) return projects.length ? projects.map((project) => `• ${project.title} (${project.scenes?.length || 0}개 장면)`).join('\n') : '아직 프로젝트가 없습니다. 먼저 새 프로젝트를 만들어 주세요.';
  if (/^(작업 목록|작업 목록 확인|큐 확인)$/.test(normalized)) {
    const tasks = activeProject()?.tasks || [];
    return tasks.length ? tasks.map((task) => `• ${task.title} — ${statusLabel[task.status] || task.status}`).join('\n') : '현재 프로젝트에 등록된 작업이 없습니다.';
  }
  if (/^(장면 추가|새 장면 추가)$/.test(normalized)) { addScene(); return '현재 프로젝트에 빈 장면을 추가해 저장했어요. 장면의 대사나 연출은 스토리보드에서 직접 작성해 주세요.'; }
  if (/^(도움말|help)$/.test(normalized)) return '사용 가능한 빠른 명령: “프로젝트 목록”, “작업 목록”, “장면 추가”. 일반적인 질문과 대본 기획은 AI 채팅으로 요청할 수 있어요. 이미지·영상 생성은 별도의 미디어 Provider 연결 상태에 따라 사용할 수 있습니다.';
  return '이 요청은 빠른 명령이 아닙니다. AI 채팅에서 자연어로 질문해 주세요. “도움말”을 입력하면 사용 가능한 빠른 명령을 볼 수 있습니다.';
}
async function generateSceneImage(form) {
  const data = new FormData(form); const prompt = String(data.get('prompt') || '').trim(); if (!prompt) return toast('이미지 프롬프트를 입력해 주세요.', 'error');
  const button = form.querySelector('button[type="submit"]'); button.disabled = true; button.textContent = '이미지 생성 중…';
  try {
    const response = await fetch('/api/media/image', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt, imageData: activeProject()?.scenes?.find((scene) => scene.id === String(data.get('sceneId') || ''))?.generatedImage || '' }) }); const result = await response.json();
    if (!response.ok) throw new Error(result.error || result.detail || '이미지 생성 실패');
    lastGeneratedImage = 'data:' + (result.mimeType || 'image/jpeg') + ';base64,' + result.image;
    const target = document.querySelector('#media-image-result'); if (target) target.innerHTML = '<img src="' + lastGeneratedImage + '" alt="생성된 스토리보드 이미지"><a href="' + lastGeneratedImage + '" download="hoon-storyboard.jpg">이미지 저장</a>';
    const sceneId = String(data.get('sceneId') || ''); const project = activeProject(); const scene = project?.scenes?.find((item) => item.id === sceneId);
    if (project) { project.mediaAssets ||= []; project.mediaAssets.unshift({ id: id(), name: 'AI 생성 이미지', type: result.mimeType || 'image/jpeg', dataUrl: lastGeneratedImage, prompt, createdAt: now(), source: 'generated' }); if (scene) { scene.generatedImage = lastGeneratedImage; scene.imagePrompt = prompt; } await persist(project); }
    mediaProviders.image = true; toast('이미지 생성이 완료됐어요.');
  } catch (error) { toast(error.message, 'error'); } finally { if (button) { button.disabled = false; button.textContent = '✦ 이미지 생성'; } }
}

async function requestSceneVideo(form) {
  const data = new FormData(form); const prompt = String(data.get('prompt') || '').trim(); if (!prompt) return toast('영상 프롬프트를 입력해 주세요.', 'error');
  const button = form.querySelector('button[type="submit"]'); button.disabled = true; button.textContent = '요청 제출 중…';
  try {
    const response = await fetch('/api/media/video', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt, imageData: activeProject()?.scenes?.find((scene) => scene.id === String(data.get('sceneId') || ''))?.generatedImage || '' }) }); const result = await response.json();
    if (!response.ok) throw new Error(result.error || result.detail || '영상 생성 요청 실패');
    activeVideoJob = { requestId: result.requestId, status: result.status, model: result.model, prompt, mode: activeProject()?.scenes?.find((scene) => scene.id === String(data.get('sceneId') || ''))?.generatedImage ? 'image' : 'text' };
    const target = document.querySelector('#media-video-result'); if (target) target.innerHTML = '<p>작업이 접수됐어요. ID: ' + escapeHtml(result.requestId) + '</p><p class="muted">상태: ' + escapeHtml(result.status) + '</p><button class="button button-quiet" data-action="check-video">생성 상태 확인</button>';
    mediaProviders.video = true; toast('영상 생성 작업을 접수했어요. 완료까지 시간이 걸릴 수 있어요.');
  } catch (error) { toast(error.message, 'error'); } finally { if (button) { button.disabled = false; button.textContent = '▶ 영상 생성 요청'; } }
}

async function refreshProviderStatus() {
  try {
    const response = await fetch('/api/health');
    const health = await response.json();
    if (!response.ok) throw new Error(health.error || '연결 상태를 확인하지 못했습니다.');
    mediaProviders = { image: Boolean(health.providers?.image), video: Boolean(health.providers?.video) };
    if (currentPage === 'media' || currentPage === 'settings') render();
    toast('모델 연결 상태를 갱신했어요.');
  } catch (error) { toast(error.message, 'error'); }
}

async function checkSceneVideo() {
  if (!activeVideoJob?.requestId) return toast('확인할 영상 작업이 없습니다.', 'error');
  const target = document.querySelector('#media-video-result'); if (target) target.innerHTML = '<div class="media-placeholder">영상 상태를 확인하고 있어요…</div>';
  try {
    const response = await fetch('/api/media/video/' + encodeURIComponent(activeVideoJob.requestId) + (activeVideoJob.mode === 'image' ? '?mode=image' : '')); const result = await response.json(); if (!response.ok) throw new Error(result.error || '상태 확인 실패');
    activeVideoJob.status = result.status;
    if (result.status === 'COMPLETED' && result.videoUrl) {
      if (target) target.innerHTML = '<video controls playsinline src="' + escapeHtml(result.videoUrl) + '"></video><a href="' + escapeHtml(result.videoUrl) + '" target="_blank" rel="noopener">영상 열기 / 저장</a>';
      const project = activeProject(); if (project) { project.tasks ||= []; project.tasks.unshift({ id: id(), title: 'LTX Video 생성 결과', kind: '영상 생성', status: 'review', progress: 100, note: 'fal.ai 결과 링크 생성 완료', resultUrl: result.videoUrl, updatedAt: now() }); await persist(project); }
      toast('영상 생성이 완료됐어요.');
    } else if (target) { target.innerHTML = '<p>현재 상태: ' + escapeHtml(result.status || 'IN_PROGRESS') + '</p><button class="button button-quiet" data-action="check-video">다시 확인</button>'; toast('아직 영상 생성 중이에요.'); }
  } catch (error) { if (target) target.innerHTML = '<p class="media-error">' + escapeHtml(error.message) + '</p><button class="button button-quiet" data-action="check-video">다시 시도</button>'; toast(error.message, 'error'); }
}


function parseAgentJson(reply) {
  const raw = String(reply || '').replace(/^\uFEFF/, '').replace(/^\s*\x60{3}(?:json)?\s*/i, '').replace(/\s*\x60{3}\s*$/, '').trim();
  const start = raw.indexOf('{'); if (start < 0) throw new Error('AI 응답에서 JSON 데이터를 찾지 못했습니다.');
  let depth = 0, quoted = false, escaped = false, end = -1;
  for (let i = start; i < raw.length; i++) {
    const ch = raw[i];
    if (quoted) { if (escaped) escaped = false; else if (ch === '\\') escaped = true; else if (ch === '"') quoted = false; }
    else if (ch === '"') quoted = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) { end = i + 1; break; }
  }
  if (end < 0) throw new Error('AI가 완성된 JSON을 반환하지 않았습니다.');
  return JSON.parse(raw.slice(start, end));
}
function learnProductionPreferences(project, text) {
  if (!project || !/(앞으로|항상|선호|좋아하|싫어하|원하는 스타일|스타일은|분위기는|비율은|길이는|기억해)/i.test(text)) return;
  project.agentMemory ||= { preferences: [], updatedAt: now() };
  const value = String(text).trim().slice(0, 280);
  if (!project.agentMemory.preferences.includes(value)) project.agentMemory.preferences = [...project.agentMemory.preferences, value].slice(-20);
  project.agentMemory.updatedAt = now();
}
async function callAgentJson(projectId, message, project) {
  const response = await fetch('/api/agent/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId, message, responseFormat: { type: 'json_object' }, reset: true, project }) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.reply) throw new Error([result.error, result.detail].filter(Boolean).join(' · ') || 'AI 제작 계획을 받지 못했습니다.');
  return { data: parseAgentJson(result.reply), provider: result.provider || 'AI' };
}
async function summarizeActiveThread() {
  const thread = chatThreads.find((item) => item.id === activeChatThreadId); if (!thread) return;
  const messages = (thread.messages || []).filter((item) => item.role === 'user').map((item) => String(item.text || '').trim()).filter(Boolean);
  if (!messages.length || (messages.length !== 1 && messages.length % 4 !== 0)) return;
  try {
    const response = await fetch('/api/agent/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId: 'thread-title-' + thread.id, message: '다음 대화의 핵심 주제를 한국어 12자 이내의 짧은 채팅방 제목 하나로 요약하세요. 제목만 반환하세요.\n' + messages.slice(-8).join('\n'), reset: true }) });
    const result = await response.json().catch(() => ({}));
    const title = String(result.reply || '').replace(/["'“”]/g, '').trim().split('\n')[0].slice(0, 28);
    if (response.ok && title) { thread.title = title; thread.updatedAt = now(); saveChatThreads(); if (currentPage === 'agent') render(); }
  } catch (error) { console.warn('채팅 제목 요약을 건너뜁니다.', error); }
}
function createAutonomousProject(idea) {
  const title = String(idea).replace(/^(애니메이션|영상|동영상|만화)\s*/i, '').replace(/(만들어\s*줘|만들고\s*싶어|제작해\s*줘|만들자|제작하고\s*싶어).*$/i, '').trim().slice(0, 36) || '새로운 애니메이션';
  const project = { id: id(), title: title.endsWith('애니메이션') ? title : title + ' 애니메이션', description: idea.slice(0, 1200), storyIdea: idea.slice(0, 5000), genre: '판타지 · 일상', runtime: 60, ratio: '16:9', style: '따뜻한 2D 애니메이션', updatedAt: now(), sequences: [], scenes: [], characters: [], tasks: [], mediaAssets: [], videoJobs: [], agentMemory: { preferences: [] } };
  projects.unshift(project); activeProjectId = project.id; localStorage.setItem('hoon-active-project', activeProjectId); return project;
}
const autonomousVideoTimers = new Map();
async function pollAutonomousVideoJobs(projectId) {
  if (autonomousVideoTimers.has(projectId)) clearTimeout(autonomousVideoTimers.get(projectId));
  const project = projects.find((item) => item.id === projectId); if (!project) return;
  const pending = (project.videoJobs || []).filter((job) => job.requestId && !['COMPLETED','FAILED'].includes(job.status));
  for (const job of pending) {
    try {
      const response = await fetch('/api/media/video/' + encodeURIComponent(job.requestId) + (job.mode === 'image' ? '?mode=image' : ''));
      const result = await response.json().catch(() => ({}));
      if (!response.ok) { job.lastError = result.error || '상태 확인 실패'; continue; }
      job.status = result.status || job.status; job.checkedAt = now();
      if (result.status === 'COMPLETED' && result.videoUrl) {
        job.videoUrl = result.videoUrl;
        const scene = project.scenes?.find((item) => item.id === job.sceneId); if (scene) { scene.videoUrl = result.videoUrl; scene.videoStatus = 'completed'; }
        const task = project.tasks?.find((item) => item.requestId === job.requestId); if (task) { task.status = 'done'; task.progress = 100; task.resultUrl = result.videoUrl; task.note = '영상 생성 완료'; task.updatedAt = now(); }
      }
      if (['FAILED','ERROR'].includes(result.status)) {
        job.status = 'FAILED';
        const task = project.tasks?.find((item) => item.requestId === job.requestId); if (task) { task.status = 'failed'; task.note = '영상 생성 실패'; task.updatedAt = now(); }
      }
    } catch (error) { job.lastError = String(error.message || error).slice(0, 180); }
  }
  project.production ||= {}; project.production.status = 'video_generating'; project.production.updatedAt = now();
  project.tasks ||= [];
  const completedCount = (project.videoJobs || []).filter((job) => job.status === 'COMPLETED').length;
  updateAgentWork('영상 생성 진행 중', Math.min(96, 72 + Math.round(completedCount / Math.max(1, project.videoJobs.length) * 24)), completedCount + '/' + project.videoJobs.length + '개 장면 영상이 완료됐습니다.');
  if (currentPage === 'agent') render();
  await persist(project);
  const stillPending = (project.videoJobs || []).some((job) => job.requestId && !['COMPLETED','FAILED'].includes(job.status));
  if (stillPending) {
    const timer = setTimeout(() => pollAutonomousVideoJobs(projectId), 15000); autonomousVideoTimers.set(projectId, timer);
  } else {
    project.production.status = project.videoJobs.some((job) => job.status === 'COMPLETED') ? 'video_ready' : 'video_failed';
    project.production.completedAt = now(); await persist(project);
    if (activeProjectId === projectId) { finishAgentWork('장면별 영상 생성 결과를 프로젝트에 저장했습니다.', '영상 생성 완료'); if (currentPage === 'agent') render(); }
  }
}
function resumeAutonomousVideoMonitoring() {
  for (const project of projects) if ((project.videoJobs || []).some((job) => job.requestId && !['COMPLETED','FAILED'].includes(job.status))) pollAutonomousVideoJobs(project.id);
}
async function runAutonomousAnimation(idea, existingProject, threadId) {
  const project = existingProject || createAutonomousProject(idea);
  learnProductionPreferences(project, idea);
  const thread = chatThreads.find((item) => item.id === threadId);
  if (thread) { thread.projectId = project.id; thread.title = '애니메이션 제작 · ' + project.title.slice(0, 18); }
  project.storyIdea = project.storyIdea || idea;
  const shortForm = /단편|파일럿|테스트 영상|1분|2분|3분|5분|10분/i.test(idea);
  const runtime = shortForm ? (existingProject && Number(project.runtime) > 1 && Number(project.runtime) < 60 ? Number(project.runtime) : 1) : Math.max(60, Number(project.runtime) || 60);
  const sequenceCount = shortForm ? 4 : 8;
  const baseProject = { title: project.title, description: project.description, storyIdea: idea, synopsis: project.synopsis || '', genre: project.genre, style: project.style, runtime, ratio: project.ratio || '16:9', sequences: project.sequences || [], scenes: project.scenes || [], characters: project.characters || [], agentMemory: project.agentMemory || {} };
  updateAgentWork('제작 방향과 시나리오 설계', 12, '아이디어를 제작 가능한 이야기와 장면으로 확장합니다.');
  const prompt = '당신은 HOON의 자율형 애니메이션 총괄 제작 감독입니다. 감독이 짧은 아이디어를 주면 완성 가능한 제작 마스터 플랜을 만드세요. 질문을 반복하지 말고 합리적인 기본값을 사용하며 기존 캐릭터의 정체성과 기존 장면을 보존하세요. 목표 러닝타임 ' + runtime + '분, 화면비 16:9입니다. ' + (shortForm ? '단편/파일럿이므로 4개 시퀀스와 4~6개 핵심 장면으로 구성하세요.' : '장편 기본값이므로 3막 8시퀀스로 구성하세요. 각 시퀀스의 목적, 갈등 상승, 전환점, 예상 러닝타임을 명시하고 각 시퀀스를 대표하는 장면을 정확히 8개 만드세요. Act 1은 1~2번, Act 2는 3~6번, Act 3은 7~8번 시퀀스입니다.') + ' 장면마다 상세 영문 imagePrompt와 5~6초 영문 videoPrompt를 작성하고 모든 장면에서 캐릭터 외형·의상을 일관되게 유지하세요. JSON만 반환: {"title":"제목","genre":"장르","style":"비주얼 스타일","synopsis":"시놉시스","sequences":[{"number":1,"act":1,"title":"시퀀스 제목","purpose":"극적 목적","conflict":"갈등","turningPoint":"전환점","estimatedMinutes":7}],"characters":[{"name":"이름","age":"연령대","personality":"성격","appearance":"외형·의상 고정 설정","notes":"역할","characterSeedPrompt":"English character consistency prompt"}],"scenes":[{"sequenceNumber":1,"title":"장면 제목","location":"장소","mood":"분위기","description":"사건","dialogue":"대사","camera":"카메라 연출","imagePrompt":"detailed English image prompt","videoPrompt":"English motion prompt","charactersInScene":["등장 캐릭터"]}]}. 아이디어: ' + idea + '\n제작 선호: ' + JSON.stringify(baseProject.agentMemory) + '\n기존 프로젝트: ' + JSON.stringify(baseProject);
  const planned = await callAgentJson('auto-plan-' + project.id, prompt, baseProject);
  const plan = planned.data;
  if (!Array.isArray(plan.scenes) || !plan.scenes.length) throw new Error('제작 계획에 장면 데이터가 없습니다.');
  project.title = String(plan.title || project.title).slice(0, 80);
  project.genre = String(plan.genre || project.genre).slice(0, 100);
  project.style = String(plan.style || project.style).slice(0, 200);
  project.synopsis = String(plan.synopsis || '').slice(0, 5000);
  project.runtime = runtime;
  project.ratio = '16:9';
  const sequenceData = Array.isArray(plan.sequences) ? plan.sequences.slice(0, 8) : [];
  project.sequences = Array.from({ length: sequenceCount }, (_, index) => { const sequence = sequenceData[index] || {}; const anchorScene = plan.scenes[index] || {}; return { number: Number(sequence.number) || index + 1, act: Number(sequence.act) || (index < 2 ? 1 : index < 6 ? 2 : 3), title: String(sequence.title || anchorScene.title || '시퀀스 ' + (index + 1)).slice(0, 120), purpose: String(sequence.purpose || anchorScene.description || '').slice(0, 500), conflict: String(sequence.conflict || '').slice(0, 500), turningPoint: String(sequence.turningPoint || '').slice(0, 500), estimatedMinutes: Math.max(0.25, Number(sequence.estimatedMinutes) || Math.round(runtime / sequenceCount * 10) / 10) }; });
  const cast = [...(project.characters || [])];
  for (const item of (Array.isArray(plan.characters) ? plan.characters : []).slice(0, 12)) {
    const name = String(item.name || '이름 미정').slice(0, 80);
    const found = cast.find((character) => character.name.trim().toLowerCase() === name.trim().toLowerCase());
    const data = { name, age: String(item.age || ''), personality: String(item.personality || ''), appearance: String(item.appearance || ''), notes: String(item.notes || ''), characterSeedPrompt: String(item.characterSeedPrompt || '') };
    if (found) Object.assign(found, data); else cast.push({ id: id(), ...data, voice: '' });
  }
  project.characters = cast.slice(0, 20);
  const plannedScenes = plan.scenes.slice(0, shortForm ? 6 : 8).map((scene, index) => ({ id: id(), sequenceNumber: Number(scene.sequenceNumber) || index + 1, title: String(scene.title || '장면 ' + (index + 1)).slice(0, 120), location: String(scene.location || ''), mood: String(scene.mood || ''), description: String(scene.description || ''), dialogue: String(scene.dialogue || ''), camera: String(scene.camera || ''), imagePrompt: String(scene.imagePrompt || ''), videoPrompt: String(scene.videoPrompt || scene.imagePrompt || ''), charactersInScene: Array.isArray(scene.charactersInScene) ? scene.charactersInScene.map(String) : [], status: 'planning' }));
  if (project.scenes?.length) project.scenes = [...project.scenes, ...plannedScenes].slice(0, 24); else project.scenes = plannedScenes;
  project.production = { status: 'storyboard_ready', startedAt: project.production?.startedAt || now(), plannedAt: now(), planProvider: planned.provider, approvalRequiredForMedia: true, stages: ['개발', '3막·8시퀀스', '캐릭터 바이블', '스토리보드'] };
  await persist(project);
  updateAgentWork('제작 마스터 플랜 저장', 42, (shortForm ? '단편' : '장편') + ' 기획과 ' + project.scenes.length + '개 장면, ' + project.characters.length + '명의 캐릭터를 프로젝트에 저장했습니다.');
  let health = {}; try { const response = await fetch('/api/health'); health = await response.json(); } catch {}
  return { project, canImage: Boolean(health.providers?.image), canVideo: Boolean(health.providers?.video), queuedVideos: 0, failedVideos: 0, mediaRequiresApproval: true };
}
async function generateApprovedSceneMedia(project, kind) {
  if (!project || !project.scenes?.length) throw new Error('먼저 AI 기획으로 스토리보드를 만들어 주세요.');
  let health = {}; try { const response = await fetch('/api/health'); health = await response.json(); } catch {}
  const available = kind === 'image' ? Boolean(health.providers?.image) : Boolean(health.providers?.video);
  if (!available) throw new Error(kind === 'image' ? '이미지 생성 모델이 연결되어 있지 않거나 미디어 보안 설정이 비활성화되어 있습니다.' : '영상 생성 Provider가 연결되어 있지 않거나 미디어 보안 설정이 비활성화되어 있습니다.');
  if (kind === 'image') {
    let completed = 0;
    for (let i = 0; i < project.scenes.length; i++) {
      const scene = project.scenes[i];
      updateAgentWork('장면별 이미지 생성', 25 + Math.round(i / project.scenes.length * 65), (i + 1) + '/' + project.scenes.length + '개 장면 이미지 생성 중');
      const response = await fetch('/api/media/image', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: String(scene.imagePrompt || scene.description).slice(0, 1800) }) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.image) { scene.imageError = result.error || result.detail || '이미지 생성 실패'; scene.status = 'image_failed'; }
      else {
        const dataUrl = 'data:' + (result.mimeType || 'image/jpeg') + ';base64,' + result.image;
        scene.generatedImage = dataUrl; scene.status = 'image_ready'; project.mediaAssets ||= [];
        project.mediaAssets.unshift({ id: id(), name: scene.title + ' 이미지', type: result.mimeType || 'image/jpeg', dataUrl, prompt: scene.imagePrompt, createdAt: now(), source: 'approved-agent', sceneId: scene.id });
        completed++;
      }
      await persist(project);
    }
    project.production ||= {}; project.production.status = completed ? 'images_ready' : 'image_failed'; project.production.updatedAt = now(); await persist(project);
    return { completed, total: project.scenes.length };
  }
  project.videoJobs ||= []; project.tasks ||= [];
  const results = await Promise.all(project.scenes.map(async (scene) => {
    const response = await fetch('/api/media/video', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: String(scene.videoPrompt || scene.description).slice(0, 1800), imageData: scene.generatedImage || '' }) });
    const result = await response.json().catch(() => ({}));
    return response.ok && result.requestId ? { sceneId: scene.id, requestId: result.requestId, model: result.model, mode: scene.generatedImage ? 'image' : 'text', prompt: scene.videoPrompt || scene.description, status: result.status || 'IN_QUEUE', createdAt: now() } : { sceneId: scene.id, status: 'failed', error: result.error || result.detail || '영상 요청 실패' };
  }));
  project.videoJobs.push(...results);
  const queued = results.filter((job) => job.requestId).length;
  for (const job of results.filter((item) => item.requestId)) project.tasks.unshift({ id: id(), title: '영상 생성 · ' + (project.scenes.find((scene) => scene.id === job.sceneId)?.title || '장면'), kind: '영상 생성', status: 'running', progress: 10, note: '감독 승인 후 LTX 영상 모델 대기열에 접수됨', provider: 'fal-ltx-2.3', requestId: job.requestId, updatedAt: now() });
  project.production ||= {}; project.production.status = queued ? 'media_queued' : 'video_failed'; project.production.updatedAt = now(); await persist(project);
  if (queued) pollAutonomousVideoJobs(project.id);
  return { queued, failed: results.length - queued, total: results.length };
}

async function sendChat(message, attachments = []) {
  const baseText = String(message || '').trim();
  const text = baseText || (attachments.length ? '첨부한 파일을 참고해 핵심 내용을 정리해 주세요.' : '');
  if (!text) return;
  ensureChatThread();
  const activeThread = chatThreads.find((thread) => thread.id === activeChatThreadId);
  if (activeThread && activeThread.title === '새 대화') activeThread.title = text.slice(0, 34) || '새 대화';
  chat.push({ role: 'user', text: baseText, attachments: attachments.map((file) => ({ name: file.name, type: file.type, assetId: file.assetId || null })) });
  chat.push({ role: 'assistant', text: '요청을 처리하고 있어요…', provider: 'pending' });
  clearTimeout(agentWorkTimer);
  updateAgentWork('요청 분석', 12, '메시지와 첨부 자료를 확인하고 있습니다.');
  saveChatThreads();
  render();
  const scrollChat = () => { const panel = document.querySelector('#chat-messages'); if (panel) panel.scrollTo({ top: panel.scrollHeight, behavior: 'auto' }); };
  scrollChat();
  const isLocalCommand = /^(프로젝트 목록|프로젝트 보여줘|프로젝트 목록 확인|작업 목록|작업 목록 확인|큐 확인|장면 추가|새 장면 추가|도움말|help)$/i.test(text);
  if (isLocalCommand) {
    chat.pop();
    chat.push({ role: 'assistant', text: localCommand(text), provider: 'none' });
    finishAgentWork('로컬 명령을 처리했습니다.');
    saveChatThreads();
    render();
    scrollChat();
    return;
  }
  try {
    const project = activeProject();
    learnProductionPreferences(project, baseText);
    const autonomousIntent = /(?:애니메이션|동영상|영상|만화).{0,28}(?:만들고 싶|만들어 ?(?:줘|주세요)|제작해 ?(?:줘|주세요)|제작하고 싶|만들자|만들어볼래)|(?:만들고 싶|만들어 ?줘|제작해 ?줘).{0,24}(?:애니메이션|동영상|영상|만화)/i.test(baseText);
    if (autonomousIntent) {
      const result = await runAutonomousAnimation(baseText, project, activeChatThreadId);
      const summary = '자율 기획 1차 단계가 완료됐어요.\\n프로젝트: ' + result.project.title + '\\n러닝타임: ' + result.project.runtime + '분 · 화면비: 16:9\\n구성: ' + (result.project.sequences?.length || 0) + '개 시퀀스 · ' + result.project.scenes.length + '개 핵심 장면 · 캐릭터 ' + result.project.characters.length + '명\\n이미지 모델: ' + (result.canImage ? '연결 확인됨' : '연결 필요') + '\\n영상 모델: ' + (result.canVideo ? '연결 확인됨' : '연결 필요') + '\\n\\nCanvas에서 기획안을 검토해 주세요. 비용이 발생할 수 있는 이미지·영상 생성은 자동 실행하지 않았습니다. 감독이 승인하면 “장면별 이미지 생성해 줘” 또는 “장면별 영상 생성해 줘”라고 요청해 실행할 수 있어요.';
      chat.pop(); chat.push({ role: 'assistant', text: summary, provider: 'autonomous-agent' });
      finishAgentWork(result.canVideo ? '시나리오·이미지·영상 작업을 생성 대기열에 전달했습니다.' : '시나리오와 스토리보드를 저장했습니다. 미디어 모델 연결 후 이미지와 영상을 생성할 수 있습니다.', result.canVideo ? '영상 생성 접수 완료' : '스토리보드 준비 완료');
      saveChatThreads(); canvasTab = 'storyboard'; currentPage = 'agent'; render(); summarizeActiveThread(); return;
    }
    const batchMediaKind = /(?:장면별|모든 장면|전체 장면).{0,24}(?:이미지|그림).{0,16}(?:생성|만들)|(?:이미지|그림).{0,16}(?:장면별|모든 장면|전체 장면).{0,16}(?:생성|만들)/i.test(baseText) ? 'image' : /(?:장면별|모든 장면|전체 장면).{0,24}(?:영상|동영상).{0,16}(?:생성|만들)|(?:영상|동영상).{0,16}(?:장면별|모든 장면|전체 장면).{0,16}(?:생성|만들)/i.test(baseText) ? 'video' : '';
    if (batchMediaKind) {
      const project = activeProject();
      if (!project) throw new Error('먼저 AI 기획으로 프로젝트와 스토리보드를 만들어 주세요.');
      updateAgentWork(batchMediaKind === 'image' ? '감독 승인 · 장면 이미지 생성' : '감독 승인 · 장면 영상 생성', 20, '명시적인 생성 요청을 확인했습니다. 프로젝트의 모든 장면을 처리합니다.');
      const generated = await generateApprovedSceneMedia(project, batchMediaKind);
      const note = batchMediaKind === 'image' ? generated.completed + '/' + generated.total + '개 장면 이미지 생성 완료' : generated.queued + '/' + generated.total + '개 장면 영상 작업 접수';
      chat.pop(); chat.push({ role: 'assistant', text: note + '\\n결과는 프로젝트의 Canvas와 작업 큐에서 확인할 수 있습니다.', provider: 'autonomous-agent' });
      finishAgentWork(note, batchMediaKind === 'image' ? '이미지 생성 완료' : '영상 생성 접수 완료');
      saveChatThreads(); render(); summarizeActiveThread(); return;
    }
    const storyboardIntent = /(?:스토리보드|콘티).*(?:생성|만들|작성|반영|적용|업데이트|갱신)|(?:시나리오|대본|원안).*(?:스토리보드|콘티).*(?:반영|적용|만들|작성|구성)|(?:반영|적용|옮겨|변환).*(?:스토리보드|콘티)|(?:씬|장면).*(?:구성|생성|스토리보드로)/i.test(baseText);
    if (storyboardIntent) {
      if (!project) throw new Error('스토리보드를 반영할 프로젝트를 먼저 선택해 주세요.');
      const recentContext = chat.slice(-12).map((item) => (item.role === 'user' ? '사용자: ' : '에이전트: ') + String(item.text || '').slice(0, 1800)).join('\\n');
      const sceneContext = (project.scenes || []).map((scene, i) => '기존 장면 ' + (i + 1) + ': ' + [scene.title, scene.location, scene.description, scene.dialogue, scene.camera].filter(Boolean).join(' / ')).join('\\n');
      const castContext = (project.characters || []).map((character) => [character.name, character.age, character.personality, character.appearance, character.notes].filter(Boolean).join(' | ')).join('\\n');
      const storyboardBrief = ['사용자 요청: ' + baseText, '프로젝트 원안: ' + (project.storyIdea || project.description || ''), '현재 시놉시스: ' + (project.synopsis || ''), '기존 시나리오 및 장면: ' + sceneContext, '기존 캐릭터 설정(이름·외형·성격 유지): ' + castContext, '최근 대화 맥락: ' + recentContext].join('\\n\\n');
      updateAgentWork('시나리오를 스토리보드로 변환', 24, '대화와 프로젝트의 시나리오·캐릭터 정보를 모아 장면별 구성으로 변환합니다.');
      await buildStoryboardFromIdea(baseText, true, storyboardBrief); return;
    }
    const mediaIntent = /(?:이미지|그림|포스터|일러스트).{0,24}(?:생성해 ?줘|만들어 ?줘|그려 ?줘)|(?:그려줘|이미지로 만들어|그림으로 만들어)/i.test(baseText) ? 'image' : /(?:영상|동영상).{0,24}(?:생성해 ?줘|만들어 ?줘|변환해 ?줘)|(?:영상으로 만들어|사진을 움직여|이미지를 움직여|움직이는 장면으로 만들어)/i.test(baseText) ? 'video' : '';
    if (mediaIntent) {
      updateAgentWork(mediaIntent === 'image' ? '이미지 생성 요청' : '영상 생성 요청', 32, '프롬프트와 참조 자료를 생성 모델에 전달합니다.');
      if (!project) throw new Error('미디어 생성 결과를 저장할 프로젝트를 먼저 선택해 주세요.');
      if (mediaIntent === 'image') {
        const mediaResponse = await fetch('/api/media/image', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: baseText.slice(0, 1800) }) });
        updateAgentWork('이미지 생성 결과 처리', 82, '이미지 응답을 받아 프로젝트 보관함에 저장합니다.');
        const mediaResult = await mediaResponse.json().catch(() => ({}));
        if (!mediaResponse.ok) throw new Error([mediaResult.error, mediaResult.detail].filter(Boolean).join(' · ') || '이미지 생성 요청 실패');
        const dataUrl = 'data:' + (mediaResult.mimeType || 'image/jpeg') + ';base64,' + mediaResult.image;
        project.mediaAssets ||= []; const asset = { id: id(), name: '대화에서 생성한 이미지', type: mediaResult.mimeType || 'image/jpeg', dataUrl, prompt: baseText, createdAt: now(), source: 'generated' }; project.mediaAssets.unshift(asset); await persist(project);
        chat.pop(); chat.push({ role: 'assistant', text: '이미지를 생성해 프로젝트 미디어 보관함에 저장했어요.', provider: mediaResult.provider || 'cloudflare-workers-ai', mediaAssetId: asset.id }); mediaProviders.image = true; agentApiStatus = 'online'; finishAgentWork('이미지 생성 및 저장 완료'); saveChatThreads(); render(); return;
      }
      const attachedImage = attachments.find((file) => file.assetId && project.mediaAssets?.some((asset) => asset.id === file.assetId));
      const referenceImage = attachedImage ? project.mediaAssets.find((asset) => asset.id === attachedImage.assetId)?.dataUrl : project.scenes?.find((scene) => scene.generatedImage)?.generatedImage || '';
      updateAgentWork('영상 생성 작업 접수', 42, 'LTX 영상 모델에 생성 요청을 전달합니다.');
      const mediaResponse = await fetch('/api/media/video', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: baseText.slice(0, 1800), imageData: referenceImage }) });
      updateAgentWork('영상 작업 상태 확인', 82, '생성 서버의 작업 접수 결과를 확인합니다.');
      const mediaResult = await mediaResponse.json().catch(() => ({}));
      if (!mediaResponse.ok) throw new Error([mediaResult.error, mediaResult.detail].filter(Boolean).join(' · ') || '영상 생성 요청 실패');
      activeVideoJob = { requestId: mediaResult.requestId, status: mediaResult.status, model: mediaResult.model, prompt: baseText, mode: referenceImage ? 'image' : 'text' };
      chat.pop(); chat.push({ role: 'assistant', text: '영상 생성 작업을 접수했어요. 작업 ID: ' + mediaResult.requestId + '\\n미디어 페이지에서 생성 상태를 확인할 수 있습니다.', provider: 'fal-ltx-video' }); mediaProviders.video = true; agentApiStatus = 'online'; finishAgentWork('영상 서버가 작업을 접수했습니다. 실제 영상 완성은 미디어 작업 상태에서 확인할 수 있습니다.', '요청 접수 완료'); saveChatThreads(); render(); return;
    }
    updateAgentWork('AI 응답 생성', 48, 'AI 모델에 요청을 전달했고 응답을 기다리고 있습니다.');
    const response = await fetch('/api/agent/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        projectId: activeChatThreadId ? ('thread-' + activeChatThreadId) : (project?.id || 'studio-general'),
        message: text,
        attachments: attachments.map((file) => ({ name: file.name, type: file.type, text: file.text || '', description: file.description || '' })),
        project: project ? {
          title: project.title,
          description: project.description,
          storyIdea: project.storyIdea || '',
          synopsis: project.synopsis || '',
          genre: project.genre,
          style: project.style,
          runtime: project.runtime || 60,
          ratio: project.ratio || '16:9',
          sequences: project.sequences || [],
          production: project.production || {},
          scenes: project.scenes || [],
          characters: project.characters || [],
          agentMemory: project.agentMemory || {}
        } : null
      })
    });
    updateAgentWork('응답 검증 및 정리', 86, 'AI 응답을 확인하고 대화 기록에 반영합니다.');
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error([result.error, result.detail].filter(Boolean).join(' · ') || `에이전트 API 오류(${response.status})`);
    if (!result.reply || result.provider === 'none' || result.provider === 'error') throw new Error(result.error || 'AI 모델이 답변을 반환하지 않았습니다.');
    agentApiStatus = 'online';
    agentApiProvider = result.provider || 'none';
    chat.pop();
    chat.push({ role: 'assistant', text: result.reply || '응답이 비어 있습니다.', provider: result.provider || 'none' });
  } catch (error) {
    agentApiStatus = 'offline';
    agentApiProvider = 'none';
    chat.pop();
    const rawError = String(error?.message || '알 수 없는 오류');
    const friendlyError = /MEDIA_GENERATION_ENABLED|Cloudflare Access|미디어 생성 기능은 보안 설정/i.test(rawError)
      ? '현재 이미지·영상 생성 기능이 비활성화되어 있어요. 하지만 시나리오 기획, 캐릭터 설정, 스토리보드 작성과 일반 대화는 계속할 수 있습니다. 미디어 생성은 관리자가 보안 접근 설정을 완료한 뒤 별도로 활성화해야 합니다.'
      : rawError;
    const reply = '요청을 처리하지 못했어요.\\n' + friendlyError + '\\n\\n아래의 ‘다시 보내기’를 누르면 같은 메시지를 다시 요청합니다.';
    chat.push({ role: 'assistant', text: reply, provider: 'error' });
  }
  finishAgentWork(chat.at(-1)?.provider === 'error' ? '오류 내용을 확인하고 재시도할 수 있습니다.' : 'AI 응답을 대화에 반영했습니다.');
  saveChatThreads();
  render();
  scrollChat();
  summarizeActiveThread();
}

async function buildStoryboardFromIdea(form, fromChat = false, sourceContext = '') {
  const project = activeProject();
  if (!project) { finishAgentWork('먼저 프로젝트를 선택해 주세요.'); return toast('먼저 프로젝트를 만들어 주세요.', 'error'); }
  const idea = String(typeof form === 'string' ? form : new FormData(form).get('idea') || '').trim();
  if (!idea) { finishAgentWork('스토리나 키워드를 입력해 주세요.'); return toast('스토리나 키워드를 입력해 주세요.', 'error'); }
  clearTimeout(agentWorkTimer);
  updateAgentWork('스토리 분석', fromChat ? 30 : 18, '원안과 프로젝트 설정을 정리합니다.');
  const button = typeof form === 'string' ? null : form.querySelector('button[type="submit"]');
  if (button) { button.disabled = true; button.textContent = 'AI가 스토리를 분석하고 있어요…'; }
  if (!fromChat || !sourceContext) { project.storyIdea = idea; await persist(project); }
  if (!fromChat) { chat.push({ role: 'user', text: '스토리보드 생성 요청: ' + idea }); chat.push({ role: 'assistant', text: '스토리와 키워드를 분석하고 씬을 구성하고 있어요…', provider: 'pending' }); }
  saveChatThreads();
  try {
    const brief = sourceContext || idea;
    const prompt = '당신은 애니메이션 시나리오 작가이자 스토리보드 디렉터입니다. 제공된 시나리오와 대화 맥락을 실제 제작 가능한 스토리보드 데이터로 변환하세요. 원안의 사건 순서와 결말을 임의로 바꾸지 마세요. 기존 캐릭터가 있으면 이름·외형·성격·관계를 그대로 유지하고, 장면마다 등장하는 캐릭터 이름을 charactersInScene 배열에 넣으세요. 시나리오에 새로 등장하는 인물이 있으면 캐릭터 목록에 추가하세요. 캐릭터를 누락하거나 기존 캐릭터를 임의로 교체하지 마세요. JSON 객체만 출력하고 코드펜스나 설명은 쓰지 마세요. 스키마: {"synopsis":"시놉시스","characters":[{"name":"이름","age":"연령","personality":"성격","appearance":"외형","notes":"관계·특징"}],"scenes":[{"title":"장면 제목","location":"장소","mood":"분위기","description":"행동과 사건 2~3문장","dialogue":"대사","camera":"카메라 연출","imagePrompt":"영문 이미지 프롬프트","charactersInScene":["등장인물 이름"]}]}. 장면은 원안 분량에 맞게 4~8개로 구성하고 시작-전개-위기-결말의 흐름을 유지하세요. 사용자 시나리오와 프로젝트 참고 정보: ' + brief;
    updateAgentWork('AI 장면 구성 생성', 46, '시놉시스·캐릭터·씬 구성을 생성 모델에 요청했습니다.');
    const response = await fetch('/api/agent/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectId: 'storyboard-' + project.id, message: prompt, responseFormat: { type: 'json_object' }, reset: true, project: { title: project.title, description: project.description, storyIdea: idea, synopsis: project.synopsis || '', genre: project.genre, style: project.style, scenes: project.scenes || [], characters: project.characters || [] } }) });
    updateAgentWork('스토리보드 데이터 검증', 78, 'AI 응답에서 장면과 캐릭터 구조를 확인합니다.');
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.reply) throw new Error([result.error, result.detail].filter(Boolean).join(' · ') || 'AI 분석 응답을 받지 못했습니다.');
    const raw = String(result.reply).replace(/^\uFEFF/, '').replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '').trim();
    const start = raw.indexOf('{'); if (start < 0) throw new Error('AI 응답에서 JSON 객체를 찾지 못했습니다.');
    let depth = 0, quoted = false, escaped = false, end = -1;
    for (let i = start; i < raw.length; i++) { const ch = raw[i]; if (quoted) { if (escaped) escaped = false; else if (ch === '\\') escaped = true; else if (ch === '"') quoted = false; } else if (ch === '"') quoted = true; else if (ch === '{') depth++; else if (ch === '}') { depth--; if (depth === 0) { end = i + 1; break; } } }
    if (end < 0) throw new Error('AI 응답 JSON이 완성되지 않았습니다. 장면 수를 줄여 다시 요청해 주세요.');
    const data = JSON.parse(raw.slice(start, end));
    if (!Array.isArray(data.scenes) || !data.scenes.length) throw new Error('스토리보드 장면 데이터가 비어 있습니다. 다시 생성해 주세요.');
    project.synopsis = String(data.synopsis || '').slice(0, 3000);
    const existingCharacters = Array.isArray(project.characters) ? project.characters : [];
    const generatedCharacters = Array.isArray(data.characters) ? data.characters.slice(0, 12) : [];
    const normalizedName = (value) => String(value || '').trim().toLocaleLowerCase('ko-KR').replace(/\s+/g, '');
    const mergedCharacters = [...existingCharacters];
    for (const character of generatedCharacters) {
      const name = String(character.name || '이름 미정').slice(0, 80);
      const existing = mergedCharacters.find((item) => normalizedName(item.name) === normalizedName(name));
      if (existing) {
        existing.age = String(character.age || existing.age || '');
        existing.personality = String(character.personality || existing.personality || '');
        existing.appearance = String(character.appearance || existing.appearance || '');
        existing.notes = String(character.notes || existing.notes || '');
      } else {
        mergedCharacters.push({ id: id(), name, age: String(character.age || ''), personality: String(character.personality || ''), appearance: String(character.appearance || ''), voice: '', notes: String(character.notes || '') });
      }
    }
    project.characters = mergedCharacters.slice(0, 20);
    project.scenes = data.scenes.slice(0, 20).map((scene,index) => ({ id: id(), title: String(scene.title || '장면 ' + (index+1)).slice(0,120), location: String(scene.location || ''), mood: String(scene.mood || ''), description: String(scene.description || ''), dialogue: String(scene.dialogue || ''), camera: String(scene.camera || ''), imagePrompt: String(scene.imagePrompt || ''), charactersInScene: Array.isArray(scene.charactersInScene) ? scene.charactersInScene.map((name) => String(name).slice(0,80)).filter(Boolean) : [], status: 'planning' }));
    updateAgentWork('프로젝트에 결과 저장', 92, '검증한 씬과 캐릭터를 프로젝트에 반영합니다.');
    await persist(project);
    chat.pop();
    chat.push({ role: 'assistant', text: '스토리 분석을 마쳤어요. ' + project.scenes.length + '개 씬과 ' + project.characters.length + '명의 캐릭터를 Canvas에 반영했습니다. 내용을 검토한 뒤 수정할 수 있어요.', provider: result.provider || 'external' });
    finishAgentWork('스토리보드와 캐릭터 구성을 저장했습니다.');
    saveChatThreads(); canvasTab = 'storyboard'; currentPage = 'agent'; render(); toast('스토리보드와 캐릭터 구성을 프로젝트에 반영했어요.');
  } catch (error) { chat.pop(); chat.push({ role: 'assistant', text: '스토리보드 생성에 실패했습니다. ' + error.message + '\\n\\n연결 상태를 확인하거나 장면 수를 줄여 다시 요청해 주세요.', provider: 'error' }); finishAgentWork(error.message || '스토리보드 생성에 실패했습니다.', '생성 실패'); saveChatThreads(); render(); toast('스토리보드 생성 실패: ' + error.message, 'error'); }
  finally { const current = document.querySelector('#storyboard-form button[type="submit"]'); if (current) { current.disabled = false; current.textContent = '✦ AI로 스토리 분석 및 스토리보드 생성'; } }
}

app.addEventListener('click', async (event) => {
  if (event.target.closest('[data-chat-scroll-bottom]')) {
    const panel = document.querySelector('#chat-messages');
    if (panel) panel.scrollTo({ top: panel.scrollHeight, behavior: 'smooth' });
    return;
  }

  const copyButton = event.target.closest('[data-copy-message]');
  if (copyButton) {
    const index = Number(copyButton.dataset.copyMessage);
    const content = chat[index]?.text || '';
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(content);
      else {
        const field = document.createElement('textarea'); field.value = content; field.style.position = 'fixed'; field.style.opacity = '0'; document.body.appendChild(field); field.select();
        const copied = document.execCommand('copy'); field.remove(); if (!copied) throw new Error('복사 권한이 없습니다.');
      }
      toast('메시지 내용을 복사했어요.');
    } catch (error) { toast('복사하지 못했습니다. 브라우저의 클립보드 권한을 확인해 주세요.', 'error'); }
    return;
  }
  if (event.target.closest('[data-retry-last]')) {
    const lastUserMessage = [...chat].reverse().find((item) => item.role === 'user');
    if (lastUserMessage) sendChat(lastUserMessage.text || '', []);
    return;
  }
  if (event.target.closest('[data-action="attach-chat-file"]')) { document.querySelector('#chat-attachment-input')?.click(); return; }
  if (event.target.closest('[data-chat-history-toggle]')) { showChatHistory = !showChatHistory; showChatCanvas = false; render(); return; }
  if (event.target.closest('[data-chat-canvas-toggle]')) { showChatCanvas = !showChatCanvas; showChatHistory = false; render(); return; }
  if (event.target.closest('[data-chat-overlay-close]')) { showChatHistory = false; showChatCanvas = false; render(); return; }
  const demoButton = event.target.closest('[data-demo-action]');
  if (demoButton) {
    if (demoButton.dataset.demoAction === 'login' && profile.displayName) { demoSession = true; localStorage.setItem('hoon-demo-session', '1'); toast('이 기기에서 체험 로그인했어요.'); render(); }
    if (demoButton.dataset.demoAction === 'logout') { demoSession = false; localStorage.removeItem('hoon-demo-session'); toast('체험 로그아웃했어요.'); render(); }
    return;
  }
  const modeButton = event.target.closest('[data-account-mode]');
  if (modeButton) { accountMode = modeButton.dataset.accountMode; render(); return; }
  const pageButton = event.target.closest('[data-page]');
  if (pageButton) { event.preventDefault(); currentPage = pageButton.dataset.page; showChatHistory = false; showChatCanvas = false; render(); return; }
  const paneButton = event.target.closest('[data-pane]');
  if (paneButton) { activeStudioPane = paneButton.dataset.pane; render(); return; }
  const deleteThreadButton = event.target.closest('[data-chat-thread-delete]');
  if (deleteThreadButton) { event.preventDefault(); event.stopPropagation(); deleteChatThread(deleteThreadButton.dataset.chatThreadDelete); return; }
  const threadButton = event.target.closest('[data-chat-thread]');
  if (threadButton) { showChatHistory = false; openChatThread(threadButton.dataset.chatThread); return; }
  if (event.target.closest('[data-chat-new]')) { showChatHistory = false; createChatThread(); return; }
  const removeFile = event.target.closest('[data-remove-attachment]'); if (removeFile) { pendingChatAttachments.splice(Number(removeFile.dataset.removeAttachment), 1); const tray = document.querySelector('#chat-pending-files'); if (tray) tray.textContent = pendingChatAttachments.map((file) => file.name).join(', '); return; }
  const canvasButton = event.target.closest('[data-canvas-tab]');
  if (canvasButton) { canvasTab = canvasButton.dataset.canvasTab; showChatCanvas = true; showChatHistory = false; render(); return; }
  const sceneButton = event.target.closest('[data-select-scene]');
  if (sceneButton) { selectedSceneId = sceneButton.dataset.selectScene; render(); return; }
  const command = event.target.closest('[data-command]');
  if (command) { sendChat(command.dataset.command); return; }
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const action = button.dataset.action;
  if (action === 'enter-studio') { sessionStorage.setItem('hoon-studio-entered','1'); currentPage = 'home'; showChatHistory = false; showChatCanvas = false; render(); return; }
  if (action === 'new-project') openModal();
  if (action === 'close-modal') document.querySelector('#project-dialog')?.close();
  if (action === 'open-project') { activeProjectId = button.dataset.id; localStorage.setItem('hoon-active-project', activeProjectId); currentPage = 'projects'; render(); }
  if (action === 'add-scene') addScene();
  if (action === 'add-character') addCharacter();
  if (action === 'add-task') addTask();
  if (action === 'export-project') exportProject();
  if (action === 'export-all') exportAll();
  if (action === 'import') document.querySelector('#import-file')?.click();
  if (action === 'delete-project') {
    const project = activeProject();
    if (project && confirm(`“${project.title}” 프로젝트와 모든 로컬 데이터를 삭제할까요? 이 작업은 되돌릴 수 없습니다.`)) {
      try { await deleteProject(project.id); projects = projects.filter((item) => item.id !== project.id); activeProjectId = projects[0]?.id || null; if (activeProjectId) localStorage.setItem('hoon-active-project', activeProjectId); else localStorage.removeItem('hoon-active-project'); render(); toast('프로젝트를 삭제했어요.'); } catch (error) { toast(`삭제하지 못했습니다: ${error.message}`, 'error'); }
    }
  }
  if (action === 'delete-scene') {
    const project = activeProject(); project.scenes = (project.scenes || []).filter((scene) => scene.id !== button.dataset.id); scheduleSave(); render(); toast('장면을 삭제했어요.');
  }
  if (action === 'delete-character') {
    const project = activeProject(); project.characters = (project.characters || []).filter((character) => character.id !== button.dataset.id); scheduleSave(); render(); toast('캐릭터를 삭제했어요.');
  }
  if (action === 'delete-task') {
    const project = activeProject(); project.tasks = (project.tasks || []).filter((task) => task.id !== button.dataset.id); scheduleSave(); render(); toast('작업을 삭제했어요.');
  }
  if (action === 'refresh-provider-status') { refreshProviderStatus(); return; }
  if (action === 'check-video') { checkSceneVideo(); return; }
  if (action === 'retry-task') {
    const task = activeProject()?.tasks?.find((item) => item.id === button.dataset.id);
    if (task) { task.status = 'blocked'; task.progress = 0; task.note = 'Provider 미연결 상태를 확인했습니다. 작업은 실행되지 않았습니다.'; scheduleSave(); render(); toast('Provider 연결 전이라 실행할 수 없어요.', 'error'); }
  }
});
app.addEventListener('submit', (event) => {
  if (event.target.id === 'project-form') { event.preventDefault(); newProject(event.target); }
  if (event.target.id === 'profile-form') { event.preventDefault(); const data = new FormData(event.target); profile = { displayName: String(data.get('displayName') || '').trim(), bio: String(data.get('bio') || '').trim() }; localStorage.setItem('hoon-profile', JSON.stringify(profile)); render(); toast('프로필을 이 기기에 저장했어요.'); }
  if (event.target.id === 'demo-signup-form') { event.preventDefault(); const data = new FormData(event.target); const name = String(data.get('displayName') || '').trim(); if (!name) return; profile = { ...profile, displayName: name }; localStorage.setItem('hoon-profile', JSON.stringify(profile)); demoSession = true; localStorage.setItem('hoon-demo-session', '1'); accountMode = 'login'; render(); toast('시험용 체험 계정을 만들었어요.'); }
  if (event.target.id === 'chat-form') { event.preventDefault(); const input = event.target.elements.message; const message = input.value; input.value = ''; const files = pendingChatAttachments; pendingChatAttachments = []; const tray = document.querySelector('#chat-pending-files'); if (tray) tray.innerHTML = ''; sendChat(message, files); }
  if (event.target.id === 'home-chat-form') { event.preventDefault(); const input = event.target.elements.message; const message = input.value; input.value = ''; currentPage = 'agent'; sendChat(message); }
  if (event.target.id === 'storyboard-form') { event.preventDefault(); buildStoryboardFromIdea(event.target); }
  if (event.target.id === 'media-image-form') { event.preventDefault(); generateSceneImage(event.target); }
  if (event.target.id === 'media-video-form') { event.preventDefault(); requestSceneVideo(event.target); }
});
app.addEventListener('input', (event) => {
  const field = event.target;
  if (field.matches('[data-project-field]')) {
    const project = activeProject();
    const key = field.dataset.projectField;
    project[key] = key === 'runtime' ? Number(field.value) || 0 : field.value;
    scheduleSave(project);
  }
  if (field.matches('[data-scene-field]')) {
    const scene = activeProject()?.scenes?.find((item) => item.id === field.dataset.id);
    if (scene) { scene[field.dataset.sceneField] = field.value; scheduleSave(); }
  }
  if (field.matches('[data-character-field]')) {
    const character = activeProject()?.characters?.find((item) => item.id === field.dataset.id);
    if (character) { character[field.dataset.characterField] = field.value; scheduleSave(); }
  }
});
app.addEventListener('change', (event) => {
  const field = event.target;
  if (field.id === 'import-file' && field.files?.[0]) { importFile(field.files[0]).catch((error) => toast(`가져오지 못했습니다: ${error.message}`, 'error')); field.value = ''; }
  if (field.id === 'chat-attachment-input' && field.files?.length) { prepareChatAttachments(field.files).catch((error) => toast(error.message, 'error')); field.value = ''; }
  if (field.matches('[data-task-status]')) {
    const task = activeProject()?.tasks?.find((item) => item.id === field.dataset.taskStatus);
    if (task) {
      if (field.value === 'done' && task.status === 'blocked') { toast('실행되지 않은 AI 작업을 완료로 표시할 수 없습니다.', 'error'); render(); return; }
      task.status = field.value; task.progress = field.value === 'done' ? 100 : field.value === 'review' ? task.progress : 0; task.updatedAt = now(); scheduleSave(); render();
    }
  }
  if (field.matches('[data-project-field]')) scheduleSave();
});
function syncChatViewport() {
  const viewport = window.visualViewport;
  const height = viewport?.height || window.innerHeight;
  document.documentElement.style.setProperty('--chat-visual-height', `${Math.round(height)}px`);
}
window.addEventListener('resize', syncChatViewport, { passive: true });
window.visualViewport?.addEventListener('resize', syncChatViewport, { passive: true });
window.visualViewport?.addEventListener('scroll', syncChatViewport, { passive: true });
app.addEventListener('focusin', (event) => {
  if (event.target.matches('.agent-fullscreen textarea, .agent-fullscreen input')) {
    syncChatViewport();
    window.setTimeout(() => event.target.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 120);
  }
});
syncChatViewport();
window.addEventListener('online', updateNetwork);
window.addEventListener('offline', updateNetwork);

async function start() {
  try {
    await openDatabase();
    projects = await listProjects();
    const untouchedSample = projects.find((project) => project.title === '별빛을 배달하는 토끼' && project.description === '달빛 우체국의 신입 배달부 볼리가 길을 잃은 별들을 집으로 데려다주는 따뜻한 모험.' && project.scenes?.length === 2 && project.scenes[0]?.title === '달빛 우체국' && project.scenes[1]?.title === '길 잃은 작은 별' && project.characters?.length === 2 && project.characters[0]?.name === '볼리' && project.characters[1]?.name === '꼬마별' && project.tasks?.length === 3 && project.tasks[0]?.title === '1화 스토리 초안 정리');
    if (untouchedSample) { await deleteProject(untouchedSample.id); projects = projects.filter((project) => project.id !== untouchedSample.id); }
    if (!projects.some((project) => project.id === activeProjectId)) activeProjectId = projects[0]?.id || null;
    if (activeProjectId) localStorage.setItem('hoon-active-project', activeProjectId); else localStorage.removeItem('hoon-active-project');
    ensureChatThread();
    render();
    resumeAutonomousVideoMonitoring();
    fetch('/api/health?probe=1').then((response) => response.ok ? response.json() : Promise.reject(new Error('AI 상태 확인 API에 접근할 수 없습니다.'))).then((health) => { agentApiStatus = health.ok && (health.providers?.external || health.providers?.workersAI) ? 'online' : 'offline'; agentApiProvider = health.providers?.external ? 'external' : health.providers?.workersAI ? 'cloudflare-workers-ai' : 'none'; if (!health.providers?.workersAI && health.aiProbeError) console.warn('Workers AI probe failed:', health.aiProbeError); mediaProviders = { image: Boolean(health.providers?.image), video: Boolean(health.providers?.video) }; if (currentPage === 'agent' || currentPage === 'home') render(); }).catch((error) => { agentApiStatus = 'offline'; agentApiProvider = 'none'; console.warn('AI status check failed:', error); if (currentPage === 'agent' || currentPage === 'home') render(); });
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').then(() => { const status = document.querySelector('[data-pwa-status]'); if (status) status.textContent = '앱 셸 캐시 활성'; }).catch((error) => { console.error('Service worker registration failed:', error); const status = document.querySelector('[data-pwa-status]'); if (status) status.textContent = '캐시 등록 실패'; });
    } else {
      const status = document.querySelector('[data-pwa-status]'); if (status) status.textContent = 'HTTPS 웹 서버에서 사용 가능';
    }
  } catch (error) {
    console.error('Studio startup failed:', error);
    app.innerHTML = `<main class="startup-error"><span class="agent-emblem">!</span><h1>로컬 저장소를 열지 못했습니다</h1><p>${escapeHtml(error.message)}</p><p>브라우저에서 IndexedDB를 허용하고 HTTPS 또는 localhost 환경에서 다시 열어 주세요.</p><button class="button button-primary" onclick="location.reload()">다시 시도</button></main>`;
  }
}
start();

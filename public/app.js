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
let chat = [{ role: 'assistant', text: '안녕하세요. HOON AI 에이전트 연결 상태를 확인하고 있어요.' }];
let agentApiStatus = 'checking';
let agentApiProvider = '확인 중';
let mediaProviders = { image: false, video: false };
let activeVideoJob = null;
let lastGeneratedImage = null;
let saveTimer;

const seedProjects = () => {
  const projectId = id();
  return [{
    id: projectId,
    title: '별빛을 배달하는 토끼',
    description: '달빛 우체국의 신입 배달부 볼리가 길을 잃은 별들을 집으로 데려다주는 따뜻한 모험.',
    genre: '판타지 · 어드벤처',
    runtime: 24,
    ratio: '16:9',
    style: '따뜻한 2D 애니메이션',
    updatedAt: now(),
    scenes: [
      { id: id(), title: '달빛 우체국', location: '구름마을 우체국', mood: '설렘', description: '볼리가 첫 번째 별빛 소포를 건네받는다.', dialogue: '오늘은 내가 별을 배달하는 날이야!', camera: '와이드 샷에서 미디엄 샷으로 천천히 줌인', imagePrompt: '포근한 밤하늘, 둥근 우체국, 작은 토끼 배달부', status: 'planning' },
      { id: id(), title: '길 잃은 작은 별', location: '은하수 언덕', mood: '신비로움', description: '언덕 위에서 길을 잃고 울고 있는 작은 별을 발견한다.', dialogue: '', camera: '별을 따라 부드럽게 패닝', imagePrompt: '', status: 'planning' }
    ],
    characters: [
      { id: id(), name: '볼리', age: '어린 토끼', personality: '호기심 많고 다정함', appearance: '크림색 털, 긴 귀, 파란 배달 가방', voice: '밝고 부드러운 목소리', notes: '항상 파란 별 브로치를 착용' },
      { id: id(), name: '꼬마별', age: '어린 별', personality: '수줍지만 용감함', appearance: '작고 노란빛이 나는 별', voice: '맑고 작은 목소리', notes: '' }
    ],
    tasks: [
      { id: id(), title: '1화 스토리 초안 정리', kind: '시나리오', status: 'review', progress: 100, note: '로컬 초안 — 감독 검토 필요', updatedAt: now() },
      { id: id(), title: '장면 스틸 이미지 생성', kind: '이미지 생성', status: 'blocked', progress: 0, note: '이미지 Provider 연결 필요. 실행되지 않았습니다.', updatedAt: now() },
      { id: id(), title: '장면 01 카메라 모션 설정', kind: '모션', status: 'queued', progress: 0, note: '브라우저 모션 편집 기능은 개발 예정입니다.', updatedAt: now() }
    ]
  }];
};

const statusLabel = { queued: '대기 중', ready: '실행 준비', running: '처리 중', review: '검토 필요', done: '완료', failed: '실패', blocked: '연결 필요', cancelled: '취소됨' };
const navItems = [
  ['home', '⌂', '대시보드'], ['projects', '▧', '프로젝트'], ['story', '▤', '대본 · 스토리보드'],
  ['characters', '♙', '캐릭터'], ['queue', '◷', '작업 큐'], ['media', '▧', '미디어 생성'], ['agent', '✳', 'AI 에이전트'], ['settings', '⚙', '설정']
];

function activeProject() { return projects.find((project) => project.id === activeProjectId) || projects[0]; }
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
      <section class="intro-hero"><div class="intro-copy"><span class="intro-overline"><i></i> YOUR AI FILM CREW IS READY</span><h1>이제, 시네마틱 영상과<br>단편 영화는<br><em>AI 에이전트에게 맡기세요.</em></h1><p>창작의 부담에서 벗어나세요.<br>아이디어를 들려주면 에이전트와 함께 기획하고, 장면을 구성하고, 제작 과정을 관리할 수 있습니다.</p><div class="intro-actions"><button class="button button-primary intro-start" data-action="enter-studio">나만의 스튜디오 시작하기 <span>→</span></button><span class="intro-caption">IDEA IN. STORY OUT. YOUR VISION.</span></div></div>
      <div class="intro-art" aria-hidden="true"><div class="intro-glow"></div><div class="intro-film-ring film-ring-one"></div><div class="intro-film-ring film-ring-two"></div><div class="intro-film-core"><span>✦</span><b>HOON AI</b><small>CREATIVE DIRECTOR</small></div><div class="intro-float intro-float-a">✧ <b>STORY</b><small>아이디어를 이야기로</small></div><div class="intro-float intro-float-b">▣ <b>SCENES</b><small>장면과 스토리보드</small></div><div class="intro-float intro-float-c">▶ <b>MOTION</b><small>이미지와 영상 워크플로</small></div></div></section>
      <section class="intro-benefits"><article><span>01</span><b>기획부터 한곳에서</b><small>프로젝트와 스토리를 체계적으로 정리</small></article><article><span>02</span><b>에이전트와 협업</b><small>대화로 다음 제작 단계를 구상</small></article><article><span>03</span><b>제작 흐름을 한눈에</b><small>장면, 미디어, 작업 상태를 통합 관리</small></article></section>
      <section class="intro-process"><div><span class="eyebrow">SIMPLE CREATIVE FLOW</span><h2>아이디어에서 작품까지, 한 단계씩.</h2></div><div class="intro-process-grid"><article><b>1. 이야기 들려주기</b><small>자연어로 아이디어와 원하는 분위기를 설명하세요.</small></article><article><b>2. 에이전트와 구체화</b><small>시놉시스, 캐릭터, 장면 구성을 함께 다듬으세요.</small></article><article><b>3. 직접 검토하고 제작</b><small>결과를 확인하고 필요한 부분을 수정하며 진행하세요.</small></article></div><p class="intro-disclosure">AI 기능은 연결된 모델과 제공자 상태에 따라 달라집니다. 미디어 생성·클라우드 동기화 등 일부 기능은 별도 연결이 필요합니다.</p></section><footer class="intro-footer"><span>HOON AI ANIMATION STUDIO · <a href="./terms.html">이용약관</a> · <a href="./privacy.html">개인정보 처리방침</a></span><span>YOUR STORY DESERVES A STUDIO.</span></footer>
    </main>`;
}
function render() {
  if (currentPage === 'intro') { app.innerHTML = renderIntro(); return; }
  const project = activeProject();
  const navButton = ([key, icon, label]) => `<button class="nav-link ${currentPage === key ? 'active' : ''}" data-page="${key}"><span class="nav-icon">${icon}</span>${label}${key === 'queue' && project?.tasks?.some((task) => ['queued', 'blocked', 'failed'].includes(task.status)) ? '<i class="nav-dot"></i>' : ''}</button>`;
  const nav = `<div class="nav-group-label">WORKSPACE</div>${navItems.slice(0,2).map(navButton).join('')}<div class="nav-group-label tools-label">PRODUCTION TOOLS</div>${navItems.slice(2).map(navButton).join('')}`;
  const content = currentPage === 'home' ? renderHome(project) : currentPage === 'projects' ? renderProjects(project) : currentPage === 'story' ? renderStory(project) : currentPage === 'characters' ? renderCharacters(project) : currentPage === 'queue' ? renderQueue(project) : currentPage === 'media' ? renderMedia(project) : currentPage === 'agent' ? renderAgent(project) : currentPage === 'account' ? renderAccount() : renderSettings();
  app.innerHTML = `<div class="app-shell"><aside class="sidebar"><a class="brand" href="#home" data-page="home"><span class="brand-mark">H<span>✦</span></span><span><b>HOON</b><small>ANIMATION STUDIO</small></span></a><div class="workspace-label">MY STUDIO</div><div class="project-switcher"><span class="switcher-dot"></span><span><b>${escapeHtml(project?.title || '프로젝트 선택')}</b><small>로컬 프로젝트</small></span><button aria-label="프로젝트 목록" data-page="projects">⌄</button></div><nav>${nav}</nav><div class="sidebar-bottom"><div class="offline-card"><span class="offline-light"></span><span><b>오프라인 우선 모드</b><small>프로젝트는 이 기기에 저장돼요</small></span></div><button class="profile profile-button" data-page="account"><span class="avatar">${escapeHtml((profile.displayName || '감독').slice(0,1))}</span><span><b>${escapeHtml(profile.displayName || '감독 워크스페이스')}</b><small>프로필 및 계정 설정</small></span><span class="more">↗</span></button></div></aside><main class="main-area"><header class="topbar"><div class="breadcrumbs"><span>HOON Studio</span><span>/</span><b>${(currentPage === 'account' ? '프로필 · 계정' : navItems.find(([key]) => key === currentPage)?.[2]) || '대시보드'}</b></div><div class="top-actions"><span class="connection"><i></i><span data-network>확인 중</span></span><span class="save-status"><i>✓</i><span data-save-state>모든 변경사항이 기기에 저장됩니다</span></span><button class="icon-button account-top-button" data-page="account" title="프로필 및 계정">◉</button><button class="icon-button import-top-button" data-action="import" title="프로젝트 가져오기">⇧</button><button class="button button-primary button-small" data-action="new-project"><span>＋</span> 새 프로젝트</button></div></header><div class="page-content">${content}</div><footer class="footer-note"><span>HOON Studio · 로컬 제작 공간</span><span>AI 생성 · 미연결 <b>실제 모델 실행 없음</b></span></footer></main></div><input id="import-file" type="file" accept="application/json,.json" hidden /><div id="toast" role="status" class="toast"></div><dialog id="project-dialog" class="modal"><form id="project-form"><div class="modal-heading"><span class="eyebrow">새로운 시작</span><button type="button" class="icon-button" data-action="close-modal">×</button></div><h2>새 프로젝트 만들기</h2><p class="muted">프로젝트 정보는 이 기기에 저장되며 오프라인에서도 수정할 수 있어요.</p><label>작품 제목<input name="title" required maxlength="80" placeholder="예: 별빛을 배달하는 토끼" /></label><label>한 줄 소개<textarea name="description" rows="3" placeholder="어떤 이야기를 만들고 싶나요?"></textarea></label><div class="form-row"><label>장르<input name="genre" placeholder="판타지 · 어드벤처" /></label><label>러닝타임(분)<input name="runtime" type="number" min="1" value="10" /></label></div><label>화면 비율<select name="ratio"><option>16:9</option><option>9:16</option><option>1:1</option><option>2.39:1</option></select></label><div class="modal-actions"><button type="button" class="button button-quiet" data-action="close-modal">취소</button><button class="button button-primary" type="submit">프로젝트 만들기 <span>→</span></button></div></form></dialog>`;
  updateNetwork();
}
function pageHeader(eyebrow, title, description, action = '') {
  return `<div class="page-heading"><div><span class="eyebrow">${eyebrow}</span><h1>${title}</h1><p>${description}</p></div>${action}</div>`;
}
function renderQuickChat(project) {
  const providerText = agentApiStatus === 'online' ? (agentApiProvider === 'cloudflare-workers-ai' ? 'Cloudflare Workers AI · Llama 3.1 8B Fast' : '외부 AI 모델 연결됨') : agentApiStatus === 'checking' ? '실제 AI 모델 응답 확인 중' : 'AI 모델 연결 확인 필요';
  const recent = chat.slice(-4).map((message) => `<article class="mm-message ${message.role}"><span class="mm-avatar">${message.role === 'assistant' ? '✳' : '감'}</span><div class="mm-message-body"><small>${message.role === 'assistant' ? 'HOON AI' : '감독'}</small><p>${escapeHtml(message.text).replace(/\\n/g, '<br>')}</p></div></article>`).join('');
  return `<section class="dashboard-chat"><div class="dashboard-chat-head"><div><span class="eyebrow">AI CREATIVE PARTNER</span><h2>에이전트와 바로 대화하기</h2><p>아이디어를 입력하면 현재 프로젝트 정보를 참고해 답변합니다.</p></div><span class="dashboard-ai-status ${agentApiStatus}"><i></i>${escapeHtml(providerText)}</span></div><div class="dashboard-chat-messages" id="chat-messages">${recent || '<p class="dashboard-chat-empty">예: “이 이야기의 3막 구조를 제안해 줘.”</p>'}</div><form id="chat-form" class="dashboard-chat-form"><textarea name="message" rows="2" maxlength="4000" placeholder="만들고 싶은 이야기나 궁금한 점을 입력하세요…" aria-label="HOON AI 에이전트에게 메시지 보내기"></textarea><button type="submit" aria-label="메시지 보내기">보내기 ↑</button></form><div class="dashboard-chat-foot"><span>✦ 프로젝트 맥락을 참고합니다</span><button type="button" data-page="agent">전체 채팅 작업실 열기 ↗</button></div></section>`;
}

function renderHome(project) {
  const allTasks = projects.flatMap((item) => item.tasks || []);
  const needsAttention = allTasks.filter((task) => ['queued','blocked','failed','review'].includes(task.status)).length;
  const scenes = projects.reduce((sum, item) => sum + (item.scenes?.length || 0), 0);
  const features = [['agent','✳','AI 에이전트','아이디어부터 제작 계획까지 대화로 설계','에이전트 작업실'],['projects','▧','프로젝트 관리','작품과 제작 데이터를 한곳에서 관리','프로젝트 라이브러리'],['story','▤','대본 · 스토리보드','시놉시스, 대본, 장면과 컷 구성','스토리 워크벤치'],['characters','♙','캐릭터 관리','등장인물의 설정과 디자인 정보 정리','캐릭터 바이블'],['media','▣','이미지 · 영상 생성','연결된 생성 모델로 미디어 작업 요청','미디어 랩'],['queue','◷','제작 작업 큐','대기·검토·완료 상태와 진행 흐름 확인','작업 모니터']];
  return `
    <section class="studio-welcome"><div><span class="eyebrow">HOON AI · CREATIVE COMMAND CENTER</span><h1>스튜디오 대시보드</h1><p>오늘의 창작 작업을 확인하고, 필요한 도구를 바로 실행하세요.</p></div><div class="welcome-actions"><span class="studio-live"><i></i> WORKSPACE READY</span><button class="button button-primary" data-action="new-project">＋ 새 프로젝트</button></div></section>
    ${renderQuickChat(project)}
    <section class="studio-overview"><article class="overview-card overview-main"><span class="overview-label">ACTIVE PROJECT</span><div class="overview-project"><span class="overview-art">✦</span><div><b>${escapeHtml(project?.title || '아직 프로젝트가 없습니다')}</b><small>${escapeHtml(project?.genre || '새로운 작품을 시작해 보세요')} · ${project?.scenes?.length || 0}개 장면</small></div></div><div class="overview-progress"><div><span>제작 진행률</span><b>${project ? percent(project) : 0}%</b></div><i><span style="width:${project ? percent(project) : 0}%"></span></i></div><button class="overview-link" data-page="projects">프로젝트 열기 <b>→</b></button></article><article class="overview-card"><span class="overview-label">ALL PROJECTS</span><strong>${projects.length.toString().padStart(2,'0')}</strong><small>등록된 작품</small><span class="overview-symbol">▧</span></article><article class="overview-card"><span class="overview-label">STORY SCENES</span><strong>${scenes.toString().padStart(2,'0')}</strong><small>전체 장면 수</small><span class="overview-symbol">▤</span></article><article class="overview-card"><span class="overview-label">TASKS TO REVIEW</span><strong>${needsAttention.toString().padStart(2,'0')}</strong><small>대기 및 확인 필요</small><span class="overview-symbol">◷</span></article></section>
    <section class="feature-section"><div class="section-heading"><div><span class="eyebrow">YOUR CREATIVE TOOLKIT</span><h2>무엇을 만들어 볼까요?</h2><p>여섯 가지 핵심 도구를 선택해 제작을 시작하세요.</p></div><span class="feature-section-note">6 CORE TOOLS</span></div><div class="feature-grid">${features.map(([page,icon,title,desc,tag],index)=>`<button class="feature-card" data-page="${page}"><span class="feature-card-top"><i>${icon}</i><small>0${index+1}</small></span><b>${title}</b><p>${desc}</p><span class="feature-card-bottom"><small>${tag}</small><strong>↗</strong></span></button>`).join('')}</div></section>
    <p class="dashboard-help-note">작업 도구는 위 메뉴에서 언제든 다시 열 수 있어요. 프로젝트와 대화 내용은 현재 저장 방식에 따라 이 기기 또는 서비스 서버에 보관됩니다.</p>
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
function renderAgent(project) {
  const scenes = project?.scenes || [];
  const characters = project?.characters || [];
  if (project && !scenes.some((scene) => scene.id === selectedSceneId)) selectedSceneId = scenes[0]?.id || null;
  const selected = scenes.find((scene) => scene.id === selectedSceneId) || scenes[0] || null;
  const index = Math.max(0, scenes.findIndex((scene) => scene.id === selected?.id));
  const providerLabel = { external: '외부 AI', 'cloudflare-workers-ai': 'Workers AI', none: 'AI 미연결', error: '요청 실패', pending: '응답 생성 중' };
  const statusTitle = agentApiStatus === 'online' ? '에이전트 API 연결됨' : agentApiStatus === 'checking' ? '연결 확인 중' : 'API 미연결';
  const statusDescription = agentApiStatus === 'online' ? '실제 AI 모델 응답 확인 완료' : agentApiStatus === 'checking' ? 'AI 모델에 실제 응답을 요청하고 있어요.' : '모델 연결 또는 추론 요청을 확인해야 합니다.';
  const messages = chat.map((message) => `<article class="mm-message ${message.role}"><span class="mm-avatar">${message.role === 'assistant' ? '✳' : '감'}</span><div class="mm-message-body"><small>${message.role === 'assistant' ? (providerLabel[message.provider] || 'HOON SHOWRUNNER') : '감독'}</small><p>${escapeHtml(message.text).replace(/\\n/g, '<br>')}</p></div></article>`).join('');
  const sceneList = scenes.map((scene, i) => `<button class="mm-scene-row ${scene.id === selected?.id ? 'active' : ''}" data-select-scene="${escapeHtml(scene.id)}"><span class="mm-scene-thumb"><i>${String(i + 1).padStart(2, '0')}</i><b>✦</b></span><span class="mm-scene-copy"><b>${escapeHtml(scene.title || `장면 ${i + 1}`)}</b><small>${escapeHtml(scene.location || scene.mood || '장소 미설정')}</small></span><span class="mm-scene-time">${escapeHtml(scene.duration || '—')}</span></button>`).join('');
  const cast = characters.slice(0, 5).map((character) => `<div class="mm-cast-chip"><span>${escapeHtml((character.name || '?').slice(0,1))}</span><b>${escapeHtml(character.name)}</b></div>`).join('');
  const chatPanel = `<section class="mm-pane mm-chat-pane ${activeStudioPane === 'chat' ? 'is-active' : ''}" data-studio-panel="chat"><div class="mm-pane-head"><div><span class="eyebrow">AI SHOWRUNNER</span><h2>제작 어시스턴트</h2></div><span class="badge ${agentApiStatus === 'online' ? 'badge-ready' : 'badge-blocked'}">${agentApiStatus === 'online' ? 'ONLINE' : agentApiStatus === 'checking' ? 'CHECKING' : 'OFFLINE'}</span></div><div class="mm-chat-context"><span class="mm-context-orb">✳</span><div><b>${escapeHtml(project?.title || '프로젝트 미선택')}</b><small>${escapeHtml(statusDescription)}</small></div></div><div class="mm-chat-messages" id="chat-messages">${messages}</div><form id="chat-form" class="mm-chat-form"><div class="mm-suggestions"><button type="button" data-command="현재 프로젝트의 전체 스토리 구조를 분석하고 개선점을 제안해 줘.">스토리 분석</button><button type="button" data-command="첫 번째 장면의 대본과 카메라 연출을 구체화해 줘.">장면 구체화</button><button type="button" data-command="캐릭터 설정의 일관성을 점검해 줘.">캐릭터 점검</button></div><div class="mm-composer"><textarea name="message" rows="2" placeholder="작품에 관해 무엇이든 요청하세요..." aria-label="AI 에이전트 메시지"></textarea><button type="submit" aria-label="메시지 보내기">↑</button></div><div class="mm-composer-foot"><span>✦ 프로젝트 맥락을 참고해 답변합니다</span><span>Enter ↵</span></div></form></section>`;
  if (!project) return `${pageHeader('AI FILM WORKSPACE', '제작 어시스턴트', '프로젝트 없이도 아이디어를 자유롭게 대화할 수 있어요.', '<button class="button button-primary" data-action="new-project">＋ 새 프로젝트</button>')}<div class="agent-empty-layout">${chatPanel}<aside class="panel agent-no-project"><span class="eyebrow">WORKSPACE</span><h2>아직 선택한 작품이 없어요</h2><p>먼저 AI와 아이디어를 정리한 다음, 마음에 드는 기획이 생기면 새 프로젝트로 저장할 수 있어요.</p><button class="button button-primary" data-action="new-project">새 프로젝트 만들기</button></aside></div>`;
  return `<div class="mm-studio">
    <header class="mm-studio-top"><div class="mm-title-block"><span class="eyebrow">HOON AI · CREATIVE PRODUCTION SUITE</span><h1>${escapeHtml(project.title)}</h1><p>${escapeHtml(project.genre || '장르 미정')} <i>·</i> ${escapeHtml(project.ratio || '16:9')} <i>·</i> ${scenes.length}개 장면</p></div><div class="mm-top-controls"><span class="mm-save-indicator"><i></i> 자동 저장</span><button class="button button-quiet button-small" data-page="story">대본 편집</button><button class="button button-primary button-small" data-action="add-scene">＋ 장면 추가</button></div></header>
    <nav class="mm-mobile-tabs" aria-label="스튜디오 패널"><button data-pane="board" class="${activeStudioPane === 'board' ? 'active' : ''}">스토리보드</button><button data-pane="preview" class="${activeStudioPane === 'preview' ? 'active' : ''}">미리보기</button><button data-pane="chat" class="${activeStudioPane === 'chat' ? 'active' : ''}">AI 어시스턴트</button></nav>
    <div class="mm-studio-grid">
      <aside class="mm-pane mm-left-pane ${activeStudioPane === 'board' ? 'is-active' : ''}" data-studio-panel="board"><div class="mm-pane-head"><div><span class="eyebrow">PROJECT CONTENT</span><h2>스토리보드</h2></div><span class="count">${scenes.length}</span></div><div class="mm-section-label">SCENES <button data-action="add-scene">＋ 추가</button></div><div class="mm-scene-list">${sceneList || '<div class="mm-empty">장면을 추가해 제작을 시작하세요.</div>'}</div><div class="mm-cast-section"><div class="mm-section-label">CHARACTER BOARD <button data-page="characters">관리 ↗</button></div><div class="mm-cast-list">${cast || '<span class="mm-empty">등록된 캐릭터가 없습니다.</span>'}</div></div><div class="mm-left-foot"><span>PROJECT DATA</span><b>${escapeHtml(project.style || '제작 스타일 미설정')}</b></div></aside>
      <section class="mm-pane mm-preview-pane ${activeStudioPane === 'preview' ? 'is-active' : ''}" data-studio-panel="preview"><div class="mm-pane-head"><div><span class="eyebrow">SCENE PREVIEW</span><h2>장면 미리보기</h2></div><span class="badge badge-local">${escapeHtml(project.ratio || '16:9')}</span></div><div class="mm-preview-stage">${selected?.generatedImage ? `<img class="mm-preview-image" src="${selected.generatedImage}" alt="${escapeHtml(selected.title || '선택 장면 이미지')}">` : `<div class="mm-preview-empty"><span>▧</span><b>아직 미리보기 이미지가 없습니다</b><small>장면 이미지를 생성하면 이곳에서 확인할 수 있어요.</small></div>`}</div><div class="mm-scene-inspector"><div class="mm-inspector-title"><div><span class="eyebrow">SELECTED SCENE</span><h3>${escapeHtml(selected?.title || '선택된 장면 없음')}</h3></div><span class="badge badge-planned">${selected ? '기획 중' : '장면 없음'}</span></div><div class="mm-inspector-grid"><div><small>장소</small><b>${escapeHtml(selected?.location || '미설정')}</b></div><div><small>분위기</small><b>${escapeHtml(selected?.mood || '미설정')}</b></div><div><small>카메라</small><b>${escapeHtml(selected?.camera || '연출 미설정')}</b></div></div><p>${escapeHtml(selected?.description || '장면 설명이 아직 없습니다.')}</p>${selected?.dialogue ? `<blockquote>${escapeHtml(selected.dialogue)}</blockquote>` : ''}</div><div class="mm-timeline"><div class="mm-timeline-head"><b>SCENE TIMELINE</b><span>${scenes.length} CUTS</span></div><div class="mm-timeline-track">${scenes.map((scene,i)=>`<button data-select-scene="${escapeHtml(scene.id)}" class="${scene.id === selected?.id ? 'active' : ''}"><i>${String(i+1).padStart(2,'0')}</i><b>${escapeHtml(scene.title || '장면')}</b></button>`).join('') || '<span class="mm-empty">장면 없음</span>'}</div></div></section>
      ${chatPanel}
    </div><div class="mm-statusbar"><span><i></i> ${statusTitle}</span><span>현재는 기획·스토리보드 중심 MVP · 이미지/영상 생성 미연결</span><button data-page="queue">작업 큐 확인 ↗</button></div>
  </div>`;
}

function renderMedia(project) {
  if (!project) return '<div class="empty-inline">먼저 프로젝트를 만들어 주세요.</div>';
  const scenes = project.scenes || [];
  const selected = scenes.find((scene) => scene.id === selectedSceneId) || scenes[0];
  const prompt = selected && selected.imagePrompt || [project.style, selected && selected.description, selected && selected.location].filter(Boolean).join(', ');
  const sceneImage = selected && selected.generatedImage || lastGeneratedImage;
  return `${pageHeader('GENERATIVE MEDIA LAB', '이미지 · 영상 생성', '장면별 스틸 이미지를 만들고 LTX Video로 영상 생성 작업을 요청합니다.', '')}
  <div class="media-provider-strip"><span><i class="${mediaProviders.image ? 'online' : ''}"></i><b>이미지</b> ${mediaProviders.image ? 'Workers AI 연결됨' : 'Workers AI 바인딩 확인 필요'}</span><span><i class="${mediaProviders.video ? 'online' : ''}"></i><b>영상</b> ${mediaProviders.video ? 'fal.ai 연결됨' : 'FAL_KEY Secret 필요'}</span></div>
  <div class="media-grid">
    <section class="panel media-panel"><div class="media-panel-head"><span class="eyebrow">01 · IMAGE GENERATION</span><span class="badge ${mediaProviders.image ? 'badge-ready' : 'badge-blocked'}">${mediaProviders.image ? 'READY' : 'SETUP REQUIRED'}</span></div><h2>스토리보드 스틸 이미지</h2><p class="muted">Cloudflare Workers AI의 FLUX 모델로 이미지를 생성합니다.</p>
      <form id="media-image-form"><label>대상 장면<select name="sceneId"><option value="">장면에 연결하지 않음</option>${scenes.map((scene) => `<option value="${escapeHtml(scene.id)}" ${scene.id === selected?.id ? 'selected' : ''}>${escapeHtml(scene.title)}</option>`).join('')}</select></label><label>이미지 프롬프트<textarea name="prompt" rows="5" maxlength="1800" required placeholder="구도, 캐릭터 외형, 조명, 배경, 그림체를 구체적으로 입력하세요.">${escapeHtml(prompt)}</textarea></label><div class="media-hint">기본 출력: FLUX Schnell 모델 기본 해상도 · 프롬프트 기반</div><button class="button button-primary" type="submit" ${mediaProviders.image ? '' : 'disabled'}>✦ 이미지 생성</button></form>
      <div id="media-image-result" class="media-result">${sceneImage ? `<img src="${sceneImage}" alt="최근 생성된 스틸 이미지"><a href="${sceneImage}" download="hoon-storyboard.jpg">이미지 저장</a>` : '<div class="media-placeholder">생성한 이미지가 여기에 표시됩니다.</div>'}</div></section>
    <section class="panel media-panel"><div class="media-panel-head"><span class="eyebrow">02 · VIDEO GENERATION</span><span class="badge ${mediaProviders.video ? 'badge-ready' : 'badge-blocked'}">${mediaProviders.video ? 'READY' : 'SETUP REQUIRED'}</span></div><h2>LTX Video 장면 생성</h2><p class="muted">fal.ai의 LTX Video 큐에 영상 생성 작업을 제출합니다. 사용량에 따라 비용이 발생할 수 있습니다.</p>
      <form id="media-video-form"><input type="hidden" name="sceneId" value="${escapeHtml(selected?.id || '')}"><label>영상 프롬프트<textarea name="prompt" rows="5" maxlength="1800" required placeholder="카메라 움직임, 캐릭터 동작, 배경 움직임을 입력하세요.">${escapeHtml([selected?.description, selected?.camera, project.style].filter(Boolean).join('. '))}</textarea></label><div class="media-hint">${sceneImage ? '선택한 장면의 생성 이미지를 첫 프레임으로 사용해 이미지→영상으로 변환합니다.' : '선택 장면에 생성 이미지가 없으면 텍스트→영상으로 생성합니다.'}</div><div class="media-hint">기본 출력: 16:9 · LTX Video · 텍스트 기반 생성</div><button class="button button-primary" type="submit" ${mediaProviders.video ? '' : 'disabled'}>▶ 영상 생성 요청</button></form>
      <div id="media-video-result" class="media-result">${activeVideoJob ? `<p>작업 ID: ${escapeHtml(activeVideoJob.requestId)}</p><button class="button button-quiet" data-action="check-video">생성 상태 확인</button>` : '<div class="media-placeholder">영상 생성 결과가 여기에 표시됩니다.</div>'}</div></section>
  </div><div class="media-footnote">이미지는 Workers AI 계정 활성화 및 사용량 한도가 필요합니다. 영상은 Worker Secret FAL_KEY와 fal.ai 계정이 필요합니다. API 키는 브라우저에 저장하지 않습니다. 미디어 라이브러리와 영상 편집 타임라인은 아직 후속 작업입니다.</div>`;
}

function renderSettings() {
  return `${pageHeader('PROVIDERS & STORAGE', '연결 설정', 'API 키는 서버 비밀 값으로만 관리합니다. 브라우저 코드에 넣지 마세요.', '')}<div class="settings-grid"><section class="panel settings-panel"><span class="eyebrow">AI PROVIDERS</span><h2>AI 연결 상태</h2>
  <div class="provider-row"><span class="provider-dot"></span><span><b>대화형 AI · Workers AI</b><small>@cf/meta/llama-3.1-8b-instruct · Cloudflare AI 바인딩</small></span><span class="badge ${agentApiStatus === 'online' ? 'badge-ready' : 'badge-blocked'}">${agentApiStatus === 'online' ? '확인됨' : '확인 필요'}</span></div>
  <div class="provider-row"><span class="provider-dot"></span><span><b>이미지 생성 · FLUX Schnell</b><small>Cloudflare Workers AI</small></span><span class="badge ${mediaProviders.image ? 'badge-ready' : 'badge-blocked'}">${mediaProviders.image ? '연결됨' : '미연결'}</span></div>
  <div class="provider-row"><span class="provider-dot"></span><span><b>영상 생성 · LTX Video</b><small>fal.ai Queue API</small></span><span class="badge ${mediaProviders.video ? 'badge-ready' : 'badge-blocked'}">${mediaProviders.video ? '연결됨' : 'Secret 필요'}</span></div>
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
  if (/^(도움말|help)$/.test(normalized)) return '사용 가능한 로컬 명령: “프로젝트 목록”, “작업 목록”, “장면 추가”. 대본 자동 작성이나 이미지·영상 생성은 AI Provider 미연결로 실행할 수 없습니다.';
  return '이 요청은 로컬 명령 범위를 벗어납니다. 대화형 AI Provider가 연결되지 않아 대본 생성, 분석, 이미지·영상 생성은 실행하지 않았어요. “도움말”을 입력하면 현재 가능한 로컬 명령을 볼 수 있습니다.';
}
async function generateSceneImage(form) {
  const data = new FormData(form); const prompt = String(data.get('prompt') || '').trim(); if (!prompt) return toast('이미지 프롬프트를 입력해 주세요.', 'error');
  const button = form.querySelector('button[type="submit"]'); button.disabled = true; button.textContent = '이미지 생성 중…';
  try {
    const response = await fetch('/api/media/image', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt, imageData: activeProject()?.scenes?.find((scene) => scene.id === String(data.get('sceneId') || ''))?.generatedImage || '' }) }); const result = await response.json();
    if (!response.ok) throw new Error(result.error || result.detail || '이미지 생성 실패');
    lastGeneratedImage = 'data:' + (result.mimeType || 'image/jpeg') + ';base64,' + result.image;
    const target = document.querySelector('#media-image-result'); if (target) target.innerHTML = '<img src="' + lastGeneratedImage + '" alt="생성된 스토리보드 이미지"><a href="' + lastGeneratedImage + '" download="hoon-storyboard.jpg">이미지 저장</a>';
    const sceneId = String(data.get('sceneId') || ''); const scene = activeProject()?.scenes?.find((item) => item.id === sceneId);
    if (scene) { scene.generatedImage = lastGeneratedImage; scene.imagePrompt = prompt; await persist(); }
    mediaProviders.image = true; toast('이미지 생성이 완료됐어요.');
  } catch (error) { toast(error.message, 'error'); } finally { if (button) { button.disabled = !mediaProviders.image; button.textContent = '✦ 이미지 생성'; } }
}

async function requestSceneVideo(form) {
  const data = new FormData(form); const prompt = String(data.get('prompt') || '').trim(); if (!prompt) return toast('영상 프롬프트를 입력해 주세요.', 'error');
  const button = form.querySelector('button[type="submit"]'); button.disabled = true; button.textContent = '요청 제출 중…';
  try {
    const response = await fetch('/api/media/video', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt }) }); const result = await response.json();
    if (!response.ok) throw new Error(result.error || result.detail || '영상 생성 요청 실패');
    activeVideoJob = { requestId: result.requestId, status: result.status, model: result.model, prompt, mode: activeProject()?.scenes?.find((scene) => scene.id === String(data.get('sceneId') || ''))?.generatedImage ? 'image' : 'text' };
    const target = document.querySelector('#media-video-result'); if (target) target.innerHTML = '<p>작업이 접수됐어요. ID: ' + escapeHtml(result.requestId) + '</p><p class="muted">상태: ' + escapeHtml(result.status) + '</p><button class="button button-quiet" data-action="check-video">생성 상태 확인</button>';
    mediaProviders.video = true; toast('영상 생성 작업을 접수했어요. 완료까지 시간이 걸릴 수 있어요.');
  } catch (error) { toast(error.message, 'error'); } finally { if (button) { button.disabled = !mediaProviders.video; button.textContent = '▶ 영상 생성 요청'; } }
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

async function sendChat(message) {
  const text = String(message || '').trim();
  if (!text) return;
  chat.push({ role: 'user', text });
  chat.push({ role: 'assistant', text: '요청을 처리하고 있어요…', provider: 'pending' });
  render();
  const scrollChat = () => document.querySelector('#chat-messages')?.scrollTo({ top: 99999, behavior: 'smooth' });
  scrollChat();
  const isLocalCommand = /^(프로젝트 목록|프로젝트 보여줘|프로젝트 목록 확인|작업 목록|작업 목록 확인|큐 확인|장면 추가|새 장면 추가|도움말|help)$/i.test(text);
  if (isLocalCommand) {
    chat.pop();
    chat.push({ role: 'assistant', text: localCommand(text), provider: 'none' });
    render();
    scrollChat();
    return;
  }
  try {
    const project = activeProject();
    const response = await fetch('/api/agent/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        projectId: project?.id || 'studio-general',
        message: text,
        project: project ? {
          title: project.title,
          description: project.description,
          genre: project.genre,
          style: project.style,
          scenes: project.scenes || [],
          characters: project.characters || []
        } : null
      })
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error([result.error, result.detail].filter(Boolean).join(' · ') || `에이전트 API 오류(${response.status})`);
    if (!result.reply || result.provider === 'none' || result.provider === 'error') throw new Error(result.error || 'AI 모델이 답변을 반환하지 않았습니다.');
    agentApiStatus = 'online';
    agentApiProvider = result.provider || 'none';
    chat.pop();
    chat.push({ role: 'assistant', text: result.reply || '응답이 비어 있습니다.', provider: result.provider || 'none' });
  } catch (error) {
    chat.pop();
    const reply = `AI 응답 생성에 실패했습니다.\\n${error.message}\\n\\n연결 상태를 다시 확인하거나 잠시 후 재시도해 주세요.`;
    chat.push({ role: 'assistant', text: reply, provider: 'error' });
  }
  render();
  scrollChat();
}

app.addEventListener('click', async (event) => {
  const demoButton = event.target.closest('[data-demo-action]');
  if (demoButton) {
    if (demoButton.dataset.demoAction === 'login' && profile.displayName) { demoSession = true; localStorage.setItem('hoon-demo-session', '1'); toast('이 기기에서 체험 로그인했어요.'); render(); }
    if (demoButton.dataset.demoAction === 'logout') { demoSession = false; localStorage.removeItem('hoon-demo-session'); toast('체험 로그아웃했어요.'); render(); }
    return;
  }
  const modeButton = event.target.closest('[data-account-mode]');
  if (modeButton) { accountMode = modeButton.dataset.accountMode; render(); return; }
  const pageButton = event.target.closest('[data-page]');
  if (pageButton) { event.preventDefault(); currentPage = pageButton.dataset.page; render(); return; }
  const paneButton = event.target.closest('[data-pane]');
  if (paneButton) { activeStudioPane = paneButton.dataset.pane; render(); return; }
  const sceneButton = event.target.closest('[data-select-scene]');
  if (sceneButton) { selectedSceneId = sceneButton.dataset.selectScene; render(); return; }
  const command = event.target.closest('[data-command]');
  if (command) { sendChat(command.dataset.command); return; }
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const action = button.dataset.action;
  if (action === 'enter-studio') { sessionStorage.setItem('hoon-studio-entered','1'); currentPage = 'home'; render(); return; }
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
  if (event.target.id === 'chat-form') { event.preventDefault(); const input = event.target.elements.message; const message = input.value; input.value = ''; sendChat(message); }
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
  if (field.matches('[data-task-status]')) {
    const task = activeProject()?.tasks?.find((item) => item.id === field.dataset.taskStatus);
    if (task) {
      if (field.value === 'done' && task.status === 'blocked') { toast('실행되지 않은 AI 작업을 완료로 표시할 수 없습니다.', 'error'); render(); return; }
      task.status = field.value; task.progress = field.value === 'done' ? 100 : field.value === 'review' ? task.progress : 0; task.updatedAt = now(); scheduleSave(); render();
    }
  }
  if (field.matches('[data-project-field]')) scheduleSave();
});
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
    render();
    fetch('/api/health?probe=1').then((response) => response.ok ? response.json() : Promise.reject(new Error('AI 상태 확인 API에 접근할 수 없습니다.'))).then((health) => { agentApiStatus = health.ok && (health.providers?.external || health.providers?.workersAI) ? 'online' : 'offline'; agentApiProvider = health.providers?.external ? 'external' : health.providers?.workersAI ? 'cloudflare-workers-ai' : 'none'; if (!health.providers?.workersAI && health.aiProbeError) console.warn('Workers AI probe failed:', health.aiProbeError); mediaProviders = { image: Boolean(health.providers?.image), video: Boolean(health.providers?.video) }; const project = activeProject(); const historyId = project?.id || 'studio-general'; fetch(`/api/agent/history?projectId=${encodeURIComponent(historyId)}`).then((response) => response.ok ? response.json() : Promise.reject(new Error('history unavailable'))).then((data) => { if (Array.isArray(data.messages) && data.messages.length) { chat = data.messages.map((item) => ({ role: item.role, text: item.content, provider: item.provider })); if (currentPage === 'agent' || currentPage === 'home') render(); } }).catch(() => {}); if (currentPage === 'agent' || currentPage === 'home') render(); }).catch((error) => { agentApiStatus = 'offline'; agentApiProvider = 'none'; console.warn('AI status check failed:', error); if (currentPage === 'agent' || currentPage === 'home') render(); });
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

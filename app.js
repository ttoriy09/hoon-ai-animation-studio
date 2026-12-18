import { deleteProject, listProjects, openDatabase, saveProject } from './db.js';

const app = document.querySelector('#app');
const id = () => globalThis.crypto?.randomUUID?.() || `id-${Date.now()}-${Math.random().toString(16).slice(2)}`;
const now = () => new Date().toISOString();
const escapeHtml = (value = '') => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const formatDate = (value) => new Intl.DateTimeFormat('ko-KR', { month: 'short', day: 'numeric' }).format(new Date(value));

let projects = [];
let activeProjectId = localStorage.getItem('hoon-active-project');
let currentPage = localStorage.getItem('hoon-intro-seen') === '1' ? 'agent' : 'intro';
let activeStudioPane = 'chat';
let selectedSceneId = null;
let selectedCharacterId = null;
let chat = [{ role: 'assistant', text: '안녕하세요. HOON AI 에이전트 연결 상태를 확인하고 있어요.' }];
let chatProjectId = null;
let historyLoadToken = 0;
let agentApiStatus = 'checking';
let agentApiProvider = '확인 중';
let mediaProviders = { image: false, video: false };
let activeVideoJob = null;
let activeImageJob = null;
let lastGeneratedImage = null;
let pendingReferenceImages = [];
let chatDraft = '';
const MAX_REFERENCE_IMAGES = 8;
const MAX_REFERENCE_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_REFERENCE_TOTAL_BYTES = 12 * 1024 * 1024;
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
  ['characters', '♙', '캐릭터'], ['queue', '◷', '작업 큐'], ['media', '▧', '미디어 생성'], ['agent', '✳', 'AI 에이전트'], ['settings', '⚙', '연결 설정']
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
    return true;
  } catch (error) {
    setSaved('저장 실패');
    toast(`저장하지 못했습니다: ${error.message}`, 'error');
    return false;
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
function scrollChatToLatest(behavior = 'auto') {
  const messages = document.querySelector('#chat-messages');
  if (!messages) return;
  const scroll = () => {
    if (!messages.isConnected) return;
    messages.scrollTop = messages.scrollHeight;
    const latest = messages.lastElementChild;
    if (latest) {
      const box = messages.getBoundingClientRect(), last = latest.getBoundingClientRect();
      if (last.bottom > box.bottom) messages.scrollTop += last.bottom - box.bottom + 18;
    }
  };
  scroll(); requestAnimationFrame(scroll); requestAnimationFrame(() => requestAnimationFrame(scroll));
  if (behavior === 'smooth') requestAnimationFrame(() => messages.scrollTo({top:messages.scrollHeight,behavior:'smooth'}));
}

async function loadChatHistory(projectId, { renderAfter = true } = {}) {
  if (!projectId) return;
  const token = ++historyLoadToken;
  try {
    const response = await fetch(`/api/agent/history?projectId=${encodeURIComponent(projectId)}`, { cache: 'no-store' });
    if (!response.ok) return;
    const data = await response.json();
    if (token !== historyLoadToken || activeProject()?.id !== projectId) return;
    chat = Array.isArray(data.messages) && data.messages.length
      ? data.messages.map((item) => ({ role: item.role, text: item.content || '', provider: item.provider || 'none' }))
      : [{ role: 'assistant', text: '안녕하세요. 프로젝트 제작을 도와드릴게요.' }];
    chatProjectId = projectId;
    if (renderAfter && currentPage === 'agent') { render(); scrollChatToLatest(); }
  } catch (error) {
    console.warn('Chat history could not be loaded:', error);
  }
}

function render() {
  if (currentPage === 'intro') { app.innerHTML = `<main class="intro-page">${renderIntro()}</main><div id="toast" role="status" class="toast"></div>`; return; }
  const project = activeProject();
  const nav = navItems.map(([key, icon, label]) => `<button class="nav-link ${currentPage === key ? 'active' : ''}" data-page="${key}"><span class="nav-icon">${icon}</span>${label}${key === 'queue' && project?.tasks?.some((task) => ['queued', 'blocked', 'failed'].includes(task.status)) ? '<i class="nav-dot"></i>' : ''}</button>`).join('');
  const content = currentPage === 'home' ? renderHome(project) : currentPage === 'projects' ? renderProjects(project) : currentPage === 'story' ? renderStory(project) : currentPage === 'characters' ? renderCharacters(project) : currentPage === 'queue' ? renderQueue(project) : currentPage === 'media' ? renderMedia(project) : currentPage === 'agent' ? renderAgent(project) : renderSettings();
  app.innerHTML = `<div class="app-shell"><aside class="sidebar"><a class="brand" href="#home" data-page="home"><span class="brand-mark">H<span>✦</span></span><span><b>HOON</b><small>ANIMATION STUDIO</small></span></a><div class="workspace-label">WORKSPACE</div><div class="project-switcher"><span class="switcher-dot"></span><span><b>${escapeHtml(project?.title || '프로젝트 선택')}</b><small>로컬 프로젝트</small></span><button aria-label="프로젝트 목록" data-page="projects">⌄</button></div><nav>${nav}</nav><div class="sidebar-bottom"><div class="offline-card"><span class="offline-light"></span><span><b>오프라인 우선 모드</b><small>프로젝트는 이 기기에 저장돼요</small></span></div><button class="nav-link" data-page="settings"><span class="nav-icon">⚙</span>설정</button><div class="profile"><span class="avatar">감</span><span><b>감독 워크스페이스</b><small>로컬 작업공간</small></span><span class="more">···</span></div></div></aside><main class="main-area"><header class="topbar"><div class="breadcrumbs"><span>HOON Studio</span><span>/</span><b>${navItems.find(([key]) => key === currentPage)?.[2] || '대시보드'}</b></div><div class="top-actions"><span class="connection"><i></i><span data-network>확인 중</span></span><span class="save-status"><i>✓</i><span data-save-state>모든 변경사항이 기기에 저장됩니다</span></span><button class="icon-button" data-action="import" title="프로젝트 가져오기">⇧</button><button class="button button-primary button-small" data-action="new-project"><span>＋</span> 새 프로젝트</button></div></header><div class="page-content">${content}</div><footer class="footer-note"><span>HOON Studio · 로컬 제작 공간</span><span>무료 AI 이미지 · 로컬 모션 렌더링 <b>사용량 한도 적용</b></span></footer></main></div><input id="import-file" type="file" accept="application/json,.json" hidden /><div id="toast" role="status" class="toast"></div><dialog id="project-dialog" class="modal"><form id="project-form"><div class="modal-heading"><span class="eyebrow">새로운 시작</span><button type="button" class="icon-button" data-action="close-modal">×</button></div><h2>새 프로젝트 만들기</h2><p class="muted">프로젝트 정보는 이 기기에 저장되며 오프라인에서도 수정할 수 있어요.</p><label>작품 제목<input name="title" required maxlength="80" placeholder="예: 별빛을 배달하는 토끼" /></label><label>한 줄 소개<textarea name="description" rows="3" placeholder="어떤 이야기를 만들고 싶나요?"></textarea></label><div class="form-row"><label>장르<input name="genre" placeholder="판타지 · 어드벤처" /></label><label>러닝타임(분)<input name="runtime" type="number" min="1" value="10" /></label></div><label>화면 비율<select name="ratio"><option>16:9</option><option>9:16</option><option>1:1</option><option>2.39:1</option></select></label><div class="modal-actions"><button type="button" class="button button-quiet" data-action="close-modal">취소</button><button class="button button-primary" type="submit">프로젝트 만들기 <span>→</span></button></div></form></dialog>`;
  updateNetwork();
  if (currentPage === 'agent') scrollChatToLatest();
}
function renderIntro() {
  return `
    <header class="intro-nav"><a class="brand" href="#" data-page="intro"><span class="brand-mark">H<span>✦</span></span><span><b>HOON</b><small>ANIMATION STUDIO</small></span></a><div><a href="#mission">창작 철학</a><a href="#features">기능</a><button class="button button-glass button-small" data-action="enter-studio">작업실 입장 <span>→</span></button></div></header>
    <section class="intro-hero"><div class="intro-copy"><span class="eyebrow"><i>✦</i> A CREATIVE HOME FOR EVERYONE</span><h1>상상하는 누구나,<br/><em>자신만의 이야기를</em><br/>작품으로.</h1><p>아이디어만 있다면 충분합니다. 기획부터 스토리보드, 장면 제작과 애니메틱까지. 창작의 모든 과정을 한곳에서 이어가세요.</p><div class="intro-actions"><button class="button button-primary" data-action="enter-studio">무료 작업실 시작하기 <span>→</span></button><a class="intro-secondary" href="#features">기능 둘러보기 ↓</a></div><div class="intro-proof"><span>✳ API 키 직접 연결 없이 시작</span><span>◉ 로컬 저장 · 오프라인 작업</span><span>♡ 창작자 누구나 환영</span></div></div><div class="intro-art" aria-hidden="true"><div class="intro-orbit orbit-a"></div><div class="intro-orbit orbit-b"></div><div class="intro-glow"></div><div class="intro-card card-a"><span>01 · STORY</span><b>작은 아이디어</b><i>✦</i></div><div class="intro-card card-b"><span>02 · SCENE</span><b>장면으로 확장</b><i>▧</i></div><div class="intro-card card-c"><span>03 · MOTION</span><b>움직임을 더하다</b><i>▶</i></div><div class="intro-star">✧</div></div></section>
    <section class="intro-mission" id="mission"><span class="eyebrow">OUR CREATIVE PROMISE</span><h2>창작에 필요한 건<br/><em>비싼 장비나 큰 예산이 아니라,</em><br/>시작할 수 있는 기회입니다.</h2><p>HOON은 창작자의 비용 부담을 낮추고, 아이디어를 실현할 수 있도록 돕는 무료 중심의 창작 도구를 지향합니다. 처음 만드는 사람도, 혼자 작업하는 사람도, 함께 만드는 팀도 환영합니다.</p><strong>창작자라면 누구나 환영합니다. 💟</strong></section>
    <section class="intro-features" id="features"><div class="intro-section-head"><span class="eyebrow">ONE WORKSPACE · MANY TOOLS</span><h2>대화 하나로 이어지는<br/>통합 제작 워크플로</h2><p>채팅을 중심으로 필요한 도구를 곁에 두고, 흐름을 끊지 않고 작업하세요.</p></div><div class="intro-feature-grid"><article><i>✳</i><b>AI 쇼러너</b><p>아이디어를 제작 단계로 나누고, 대본과 다음 작업을 제안합니다.</p></article><article><i>▤</i><b>스토리 · 스토리보드</b><p>장면, 대사, 카메라 연출과 이야기의 흐름을 관리합니다.</p></article><article><i>♙</i><b>캐릭터 보드</b><p>캐릭터의 외형과 성격, 작품 속 설정을 정리합니다.</p></article><article><i>▧</i><b>이미지 생성</b><p>Cloudflare Workers AI 무료 제공량을 활용해 스틸 이미지를 만듭니다.</p></article><article><i>▶</i><b>무료 모션 애니메틱</b><p>이미지와 장면을 카메라 움직임으로 연결해 영상 파일로 출력합니다.</p></article><article><i>◷</i><b>작업 큐 · 프로젝트</b><p>작업 진행과 승인, 프로젝트 백업을 한곳에서 관리합니다.</p></article></div></section>
    <section class="intro-cta"><span class="eyebrow">YOUR STORY STARTS HERE</span><h2>완벽한 준비가 아니어도 괜찮아요.</h2><p>지금 떠오른 한 가지 아이디어부터 시작해 보세요.</p><button class="button button-primary" data-action="enter-studio">내 작업실 열기 <span>→</span></button></section>
    <footer class="intro-footer"><span>© HOON AI Animation Studio</span><span>Made for creators · Free-first creative tools</span><a href="#mission">창작자 누구나 환영 💟</a></footer>`;
}

function pageHeader(eyebrow, title, description, action = '') {
  return `<div class="page-heading"><div><span class="eyebrow">${eyebrow}</span><h1>${title}</h1><p>${description}</p></div>${action}</div>`;
}
function renderHome(project) {
 if(!project)return `<section class="dashboard-welcome"><span class="eyebrow">WELCOME TO HOON</span><h1>당신의 첫 번째 이야기를<br/><em>여기서 시작해 보세요.</em></h1><p>새 프로젝트를 만들면 AI 쇼러너와 함께 기획부터 장면 제작까지 이어갈 수 있습니다.</p><button class="button button-primary" data-action="new-project">＋ 첫 프로젝트 만들기</button></section>`;
 const pending=(project.pendingAgentApprovals||[]).length;
 return `<section class="dashboard-hero"><div><span class="eyebrow">YOUR CREATIVE WORKSPACE</span><h1>오늘의 상상을,<br/><em>한 장면씩 현실로.</em></h1><p>지금 작업 중인 이야기를 이어가거나, AI 쇼러너와 새로운 아이디어를 구체화하세요.</p><div class="dashboard-actions"><button class="button button-primary" data-page="agent">✳ AI와 대화하며 작업하기 <span>→</span></button><button class="button button-glass" data-action="new-project">＋ 새 프로젝트</button></div></div><div class="dashboard-art"><span>✦</span><i></i><b>CREATE<br/>WITHOUT<br/>LIMITS</b></div></section>
 <section class="dashboard-stats"><article><small>프로젝트</small><b>${projects.length.toString().padStart(2,'0')}</b><span>내 창작 작업</span></article><article><small>등록된 장면</small><b>${projects.reduce((sum,item)=>sum+(item.scenes?.length||0),0).toString().padStart(2,'0')}</b><span>스토리보드 컷</span></article><article><small>진행률</small><b>${percent(project)}%</b><span>현재 프로젝트</span></article><article><small>검토 대기</small><b>${pending.toString().padStart(2,'0')}</b><span>AI 승인 제안</span></article></section>
 <div class="dashboard-main-grid"><section class="panel dashboard-current"><div class="section-heading"><div><span class="eyebrow">CONTINUE CREATING</span><h2>이어서 작업하기</h2></div><span class="badge badge-local">LOCAL SAVE</span></div><div class="dashboard-project-art"><span>✦</span><div><small>NOW CREATING</small><b>${escapeHtml(project.title)}</b><p>${escapeHtml(project.description||'작품 설명을 추가해 보세요.')}</p></div></div><div class="dashboard-progress"><div><span>제작 진행 상황</span><b>${percent(project)}%</b></div><i><span style="width:${percent(project)}%"></span></i></div><div class="dashboard-shortcuts"><button data-page="story">▤ 대본 · 스토리보드</button><button data-page="characters">♙ 캐릭터 보드</button><button data-page="media">▧ 이미지 · 모션</button><button data-page="queue">◷ 작업 큐</button></div></section><section class="panel dashboard-agent"><span class="eyebrow">AI SHOWRUNNER</span><div class="dashboard-agent-icon">✳</div><h2>어떤 장면을 만들까요?</h2><p>짧은 아이디어도 괜찮아요. 제작 단계로 정리하고 다음 작업을 제안할게요.</p><button class="button button-primary" data-page="agent">에이전트와 대화 시작 <span>→</span></button><div class="dashboard-prompts"><button data-page="agent" data-command="새로운 단편 애니메이션 아이디어를 기획하고 제작 워크플로를 구성해 줘.">새 작품 기획</button><button data-page="agent" data-command="현재 프로젝트의 스토리보드를 점검하고 다음 장면을 제안해 줘.">스토리 발전</button></div></section></div>
 <section class="dashboard-bottom"><div><span class="eyebrow">CREATORS FIRST</span><b>창작자라면 누구나 환영합니다. 💟</b><small>비용 부담은 낮추고, 창작의 가능성은 넓히는 무료 중심 도구를 만들어 갑니다.</small></div><button class="text-button" data-page="intro">서비스 소개 ↗</button></section>
 <section class="panel dashboard-recent"><div class="section-heading"><div><span class="eyebrow">RECENT PROJECTS</span><h2>내 프로젝트</h2></div><button class="text-button" data-page="projects">전체 보기 →</button></div><div class="project-list">${projects.slice(0,3).map(projectCard).join('')}</div></section>`;
}

function renderProjects(project) {
  return `${pageHeader('PROJECT LIBRARY', '프로젝트', '작품별 데이터와 제작 흐름을 독립적으로 관리하세요.', '<button class="button button-primary" data-action="new-project">＋ 새 프로젝트</button>')}<div class="project-toolbar"><span>${projects.length}개의 프로젝트</span><button class="button button-quiet button-small" data-action="export-all">⇩ 전체 백업 내보내기</button></div>${projects.length ? `<div class="projects-grid">${projects.map(projectCard).join('')}</div>` : '<div class="empty-inline">아직 프로젝트가 없습니다. 새 프로젝트를 만들어 보세요.</div>'}${project ? `<section class="panel project-editor"><div class="section-heading"><div><span class="eyebrow">PROJECT DETAILS</span><h2>현재 프로젝트 설정</h2></div><button class="button button-quiet button-small" data-action="export-project">⇩ 이 프로젝트 백업</button></div><div class="editor-grid"><label>작품 제목<input data-project-field="title" value="${escapeHtml(project.title)}" maxlength="80" /></label><label>장르<input data-project-field="genre" value="${escapeHtml(project.genre || '')}" /></label><label>러닝타임(분)<input data-project-field="runtime" type="number" min="1" value="${escapeHtml(project.runtime || '')}" /></label><label>화면 비율<select data-project-field="ratio">${['16:9', '9:16', '1:1', '2.39:1'].map((ratio) => `<option ${project.ratio === ratio ? 'selected' : ''}>${ratio}</option>`).join('')}</select></label><label class="wide">작품 설명<textarea data-project-field="description" rows="3">${escapeHtml(project.description || '')}</textarea></label><label class="wide">제작 스타일<input data-project-field="style" value="${escapeHtml(project.style || '')}" /></label></div><div class="danger-zone"><span><b>프로젝트 삭제</b><small>이 기기에 저장된 프로젝트와 모든 작업 데이터를 삭제합니다.</small></span><button class="button button-danger button-small" data-action="delete-project">삭제</button></div></section>` : ''}`;
}
function renderStory(project) {
  if (!project) return '<div class="empty-inline">먼저 프로젝트를 만들어 주세요.</div>';
  const scenes = project.scenes || [];
  return `${pageHeader('SCRIPT & STORYBOARD', '대본 · 스토리보드', '장면별 이야기, 대사와 연출 메모를 정리하세요. 변경사항은 자동 저장됩니다.', '<button class="button button-quiet" data-action="generate-storyboard">✦ AI 스토리보드 생성</button><button class="button button-primary" data-action="add-scene">＋ 장면 추가</button>')}<div class="story-summary"><div><b>${escapeHtml(project.title)}</b><small>${scenes.length}개 장면 · ${escapeHtml(project.ratio || '16:9')} · ${project.runtime || '—'}분</small></div><span class="badge badge-local">오프라인 편집 가능</span></div>${scenes.length ? `<div class="scene-list">${scenes.map((scene, index) => `<article class="scene-card"><div class="scene-number"><span>SCENE</span><b>${String(index + 1).padStart(2, '0')}</b><button class="icon-button danger-icon" data-action="delete-scene" data-id="${escapeHtml(scene.id)}" aria-label="장면 삭제">×</button></div><div class="scene-fields"><label class="scene-title-label">장면 제목<input data-scene-field="title" data-id="${escapeHtml(scene.id)}" value="${escapeHtml(scene.title)}" /></label><div class="form-row"><label>장소<input data-scene-field="location" data-id="${escapeHtml(scene.id)}" value="${escapeHtml(scene.location || '')}" placeholder="장소" /></label><label>분위기<input data-scene-field="mood" data-id="${escapeHtml(scene.id)}" value="${escapeHtml(scene.mood || '')}" placeholder="분위기" /></label></div><label>장면 설명<textarea data-scene-field="description" data-id="${escapeHtml(scene.id)}" rows="2">${escapeHtml(scene.description || '')}</textarea></label><label>대사<textarea data-scene-field="dialogue" data-id="${escapeHtml(scene.id)}" rows="2" placeholder="대사 입력">${escapeHtml(scene.dialogue || '')}</textarea></label><label>카메라 연출<input data-scene-field="camera" data-id="${escapeHtml(scene.id)}" value="${escapeHtml(scene.camera || '')}" placeholder="예: 와이드 샷에서 천천히 줌인" /></label><label>이미지 프롬프트 메모<textarea data-scene-field="imagePrompt" data-id="${escapeHtml(scene.id)}" rows="2" placeholder="생성용 메모. Provider 연결 전에는 이미지가 만들어지지 않습니다.">${escapeHtml(scene.imagePrompt || '')}</textarea></label></div></article>`).join('')}</div>` : '<div class="empty-inline">아직 장면이 없습니다. 첫 장면을 추가해 보세요.</div>'}`;
}
function renderCharacters(project) {
  if (!project) return '<div class="empty-inline">먼저 프로젝트를 만들어 주세요.</div>';
  const characters = project.characters || [];
  return `${pageHeader('CAST & WORLD', '캐릭터', '인물의 외모와 성격을 프로젝트별로 기록해 일관성을 유지하세요.', '<button class="button button-primary" data-action="add-character">＋ 캐릭터 추가</button>')}<div class="character-grid">${characters.map((character) => `<article class="character-card ${character.id === selectedCharacterId ? 'character-card-selected' : ''}" data-char-editor="${escapeHtml(character.id)}"><div class="character-avatar">${escapeHtml((character.name || '?').slice(0, 1))}<span>✦</span></div><div class="character-details"><div class="character-title"><div><h2>${escapeHtml(character.name)}</h2><small>${escapeHtml(character.age || '나이 미정')}</small></div><button class="icon-button danger-icon" data-action="delete-character" data-id="${escapeHtml(character.id)}" aria-label="캐릭터 삭제">×</button></div><label>이름<input data-character-field="name" data-id="${escapeHtml(character.id)}" value="${escapeHtml(character.name || '')}" placeholder="캐릭터 이름" /></label><label>나이 · 연령<input data-character-field="age" data-id="${escapeHtml(character.id)}" value="${escapeHtml(character.age || '')}" placeholder="나이 또는 연령대" /></label><label>성격<input data-character-field="personality" data-id="${escapeHtml(character.id)}" value="${escapeHtml(character.personality || '')}" placeholder="성격" /></label><label>외모 설정<textarea data-character-field="appearance" data-id="${escapeHtml(character.id)}" rows="2" placeholder="외모 설정">${escapeHtml(character.appearance || '')}</textarea></label><label>목소리<input data-character-field="voice" data-id="${escapeHtml(character.id)}" value="${escapeHtml(character.voice || '')}" placeholder="목소리" /></label><label>관계 · 메모<input data-character-field="notes" data-id="${escapeHtml(character.id)}" value="${escapeHtml(character.notes || '')}" placeholder="관계 및 특징" /></label><div class="character-foot"><span>참조 이미지</span><span class="badge badge-planned">미등록</span></div></div></article>`).join('')}</div>${characters.length ? '<p class="helper-note">캐릭터 참조 이미지 업로드 및 생성 Provider 연동은 개발 예정입니다. 현재 외형 설정은 텍스트로 로컬 저장됩니다.</p>' : '<div class="empty-inline">아직 캐릭터가 없습니다.</div>'}`;
}
async function executeQueuedMediaTask(taskId) {
  const project=activeProject();
  const task=project?.tasks?.find((item)=>item.id===taskId);
  const action=task?.mediaAction;
  if(!project||!task||!action||!['image','video'].includes(action.kind))return;
  const providerReady=action.kind==='image'?mediaProviders.image:true;
  if(!providerReady){task.status='blocked';task.note='무료 Cloudflare 이미지 생성 기능을 사용할 수 없습니다. 잠시 후 다시 시도해 주세요.';await persist(project);render();return toast(task.note,'error');}
  if(action.kind==='video') { task.status='running';task.progress=20;task.note='기기에서 무료 모션 애니메틱을 렌더링하고 있습니다.';await persist(project);render();try{const blob=await createLocalAnimatic(project);const url=URL.createObjectURL(blob);task.status='review';task.progress=100;task.resultUrl=url;task.note='무료 로컬 애니메틱 렌더링 완료 · 영상 파일을 저장할 수 있습니다.';task.updatedAt=now();await persist(project);render();const link=document.createElement('a');link.href=url;link.download=(project.title||'hoon-animatic')+'.webm';link.click();toast('무료 애니메틱 영상이 만들어졌어요.');}catch(error){task.status='failed';task.progress=0;task.note=error.message||'로컬 영상 렌더링 실패';await persist(project);render();toast(task.note,'error');}return;}
  const scene=project.scenes?.find((item)=>item.id===action.sceneId);
  const model=String(action.model||(action.kind==='image'?'cloudflare-flux':'local-animatic'));
  const prompt=String(action.prompt||scene?.imagePrompt||scene?.description||'').trim().slice(0,1800);
  if(!prompt)return toast('작업 프롬프트가 없어 실행할 수 없습니다. 에이전트에게 장면 프롬프트를 먼저 작성해 달라고 요청해 주세요.','error');
  if(!confirm('Cloudflare Workers AI 무료 제공량을 사용해 이미지를 생성합니다. 일일 무료 한도를 초과하면 요청이 거절될 수 있습니다. 계속할까요?'))return;
  task.status='running';task.progress=10;task.note='무료 Cloudflare 이미지 생성 요청을 전송하고 있습니다.';task.updatedAt=now();await persist(project);render();
  try{
    const isImage=action.kind==='image';
    const payload=isImage
      ?{prompt,model,aspectRatio:action.aspectRatio||'16:9',resolution:action.resolution||'1K',sceneId:action.sceneId||''}
      :{prompt,model,duration:String(action.duration||'5'),resolution:action.resolution||'720p',sceneId:action.sceneId||'',imageUrl:scene?.generatedImage||''};
    const response=await fetch(isImage?'/api/media/image':'/api/media/video',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)});
    const result=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(result.error||result.detail||'Provider 요청 실패');
    if(isImage&&(result.image||result.imageUrl)){
      const imageUrl=result.imageUrl||('data:'+(result.mimeType||'image/jpeg')+';base64,'+result.image);
      if(scene)scene.generatedImage=imageUrl;
      task.resultUrl=imageUrl;task.status='review';task.progress=100;task.note='무료 Workers AI 이미지 생성 완료 · 결과를 검토해 주세요.';
    }else if(result.requestId){
      task.providerRequestId=result.requestId;task.providerModel=result.model||model;task.status='running';task.progress=25;task.note='Provider 작업 대기열에 등록됐습니다. 상태 확인을 눌러 진행 상황을 확인하세요.';
    }else throw new Error('Provider가 결과 또는 작업 ID를 반환하지 않았습니다.');
    task.updatedAt=now();await persist(project);render();toast('작업 큐에 생성 요청이 연결됐어요.');
  }catch(error){task.status='failed';task.progress=0;task.note=String(error.message||error).slice(0,500);task.updatedAt=now();await persist(project);render();toast(task.note,'error');}
}

async function checkQueuedMediaTask(taskId) {
  const project=activeProject();
  const task=project?.tasks?.find((item)=>item.id===taskId);
  if(!project||!task?.providerRequestId||!task.mediaAction)return;
  const isImage=task.mediaAction.kind==='image';
  try{
    const response=await fetch((isImage?'/api/media/image/':'/api/media/video/')+encodeURIComponent(task.providerRequestId)+'?model='+encodeURIComponent(task.providerModel||''));
    const result=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(result.error||'작업 상태 확인 실패');
    if(result.status==='COMPLETED'){
      const resultUrl=isImage?result.imageUrl:result.videoUrl;
      if(!resultUrl)throw new Error('완료 응답에 결과 파일 주소가 없습니다.');
      task.resultUrl=resultUrl;
      const scene=project.scenes?.find((item)=>item.id===task.mediaAction.sceneId);
      if(scene){if(isImage)scene.generatedImage=resultUrl;else scene.generatedVideo=resultUrl;}
      task.status='review';task.progress=100;task.note=(isImage?'이미지':'영상')+' 생성 완료 · 감독 검토가 필요합니다.';delete task.providerRequestId;
      toast('생성 결과가 작업 큐와 장면에 반영됐어요.');
    }else if(['FAILED','CANCELLED'].includes(result.status)){
      task.status='failed';task.progress=0;task.note='Provider 작업이 '+result.status+' 상태로 종료됐습니다.';
    }else{task.status='running';task.progress=Math.max(task.progress||25,50);task.note='Provider에서 생성 중입니다. 잠시 후 다시 확인해 주세요.';toast('아직 생성 중이에요.');}
    task.updatedAt=now();await persist(project);render();
  }catch(error){task.note=String(error.message||error).slice(0,500);task.updatedAt=now();await persist(project);render();toast(task.note,'error');}
}

function renderQueue(project) {
  if (!project) return '<div class="empty-inline">먼저 프로젝트를 만들어 주세요.</div>';
  const tasks = project.tasks || [];
  const mediaReady = (task) => task.mediaAction?.kind === 'image' ? mediaProviders.image : task.mediaAction?.kind === 'video' ? mediaProviders.video : false;
  return `${pageHeader('WORKFLOW QUEUE', '작업 큐', 'AI가 제안하고 승인된 작업을 실행·검토하는 공간입니다.', '<button class="button button-primary" data-action="add-task">＋ 작업 등록</button>')}<div class="queue-summary"><span class="badge badge-queued">대기 ${tasks.filter((task) => ['queued', 'ready'].includes(task.status)).length}</span><span class="badge badge-review">검토 ${tasks.filter((task) => task.status === 'review').length}</span><span class="badge badge-blocked">연결 필요 ${tasks.filter((task) => task.status === 'blocked').length}</span><span class="queue-note">생성 작업은 승인 후 실행 버튼을 눌러 전송합니다.</span></div><div class="queue-list">${tasks.map((task) => `<article class="queue-card"><div class="queue-card-top"><span class="task-icon large">${task.kind === '이미지 생성' ? '▧' : task.kind === '영상 생성' ? '▶' : task.kind === '시나리오' ? '▤' : '✳'}</span><span class="queue-card-title"><b>${escapeHtml(task.title)}</b><small>${escapeHtml(task.kind)} · 등록 ${formatDate(task.updatedAt || now())}</small></span><span class="badge badge-${escapeHtml(task.status)}">${statusLabel[task.status] || escapeHtml(task.status)}</span><button class="icon-button danger-icon" data-action="delete-task" data-id="${escapeHtml(task.id)}" aria-label="작업 삭제">×</button></div><p>${escapeHtml(task.note || '작업 설명 없음')}</p>${task.resultUrl ? (task.mediaAction?.kind==='image'? `<a href="${escapeHtml(task.resultUrl)}" target="_blank" rel="noopener">생성 이미지 열기</a>` : task.mediaAction?.kind==='video' ? `<a href="${escapeHtml(task.resultUrl)}" target="_blank" rel="noopener">생성 영상 열기</a>` : '') : ''}${task.progress ? `<div class="progress-track"><i style="width:${Math.min(100, task.progress)}%"></i></div>` : ''}<div class="queue-card-bottom"><small>진행률 ${task.progress || 0}% · ${task.mediaAction ? '생성 Provider 작업' : task.status === 'blocked' ? '실행되지 않음' : '로컬 작업 항목'}</small><div>${task.mediaAction && task.status === 'ready' ? `<button class="button button-primary button-small" data-action="run-media-task" data-id="${escapeHtml(task.id)}" ${mediaReady(task)?'':'disabled'}>생성 실행</button>` : ''}${task.mediaAction && task.status === 'running' && task.providerRequestId ? `<button class="button button-quiet button-small" data-action="check-media-task" data-id="${escapeHtml(task.id)}">상태 확인</button>` : ''}${task.status === 'blocked' || task.status === 'failed' ? `<button class="button button-quiet button-small" data-action="retry-task" data-id="${escapeHtml(task.id)}">다시 확인</button>` : ''}<select class="status-select" data-task-status="${escapeHtml(task.id)}" aria-label="작업 상태"><option value="queued" ${task.status === 'queued' ? 'selected' : ''}>대기 중</option><option value="ready" ${task.status === 'ready' ? 'selected' : ''}>실행 준비</option><option value="running" ${task.status === 'running' ? 'selected' : ''}>처리 중</option><option value="review" ${task.status === 'review' ? 'selected' : ''}>검토 필요</option><option value="done" ${task.status === 'done' ? 'selected' : ''}>완료</option><option value="cancelled" ${task.status === 'cancelled' ? 'selected' : ''}>취소됨</option><option value="blocked" ${task.status === 'blocked' ? 'selected' : ''}>연결 필요</option></select></div></div></article>`).join('') || '<div class="empty-inline">등록된 작업이 없습니다.</div>'}</div>`;
}

function renderAgent(project) {
  const scenes = project?.scenes || [];
  const characters = project?.characters || [];
  if (project && !scenes.some((scene) => scene.id === selectedSceneId)) selectedSceneId = scenes[0]?.id || null;
  const selected = scenes.find((scene) => scene.id === selectedSceneId) || scenes[0] || null;
  const index = Math.max(0, scenes.findIndex((scene) => scene.id === selected?.id));
  const providerLabel = { external: '외부 AI', 'cloudflare-workers-ai': 'Workers AI', none: 'AI 미연결', error: '요청 실패', pending: '응답 생성 중' };
  const statusTitle = agentApiStatus === 'online' ? '에이전트 API 연결됨' : agentApiStatus === 'checking' ? '연결 확인 중' : 'API 미연결';
  const statusDescription = agentApiStatus === 'online' ? '프로젝트별 대화 세션 사용 가능' : agentApiStatus === 'checking' ? 'Cloudflare 연결 상태를 확인하고 있어요.' : 'Worker 배포 후 AI 에이전트를 사용할 수 있어요.';
  const messages = chat.map((message) => { const refs = (message.attachments || []).map((item) => item.dataUrl ? `<img src="${item.dataUrl}" alt="${escapeHtml(item.name || '참고 이미지')}" />` : `<span class="mm-reference-name">▧ ${escapeHtml(item.name || '참고 이미지')}</span>`).join(''); return `<article class="mm-message ${message.role}"><span class="mm-avatar">${message.role === 'assistant' ? '✳' : '감'}</span><div class="mm-message-body"><small>${message.role === 'assistant' ? (providerLabel[message.provider] || 'HOON SHOWRUNNER') : '감독'}</small><p>${escapeHtml(message.text).replace(/\\n/g, '<br>')}</p>${refs ? `<div class="mm-message-refs">${refs}</div>` : ''}</div></article>`; }).join('');
  const workflow = project?.activeWorkflow;
  const workflowTasks = workflow?.taskIds?.map((taskId) => project.tasks?.find((task) => task.id === taskId)).filter(Boolean) || [];
  const workflowDone = workflowTasks.filter((task) => task.status === 'done').length;
  const workflowCurrent = workflowTasks.find((task) => !['done', 'cancelled'].includes(task.status));
  const workflowPanel = workflowTasks.length ? `<section class="mm-workflow-panel"><div class="mm-workflow-top"><div><span class="eyebrow">SHORT FILM WORKFLOW</span><b>${escapeHtml(workflow.title || '단편 애니메이션 제작')}</b></div><span>${workflowDone}/${workflowTasks.length} 완료</span></div><div class="mm-workflow-track"><i style="width:${Math.round(workflowDone / workflowTasks.length * 100)}%"></i></div><div class="mm-workflow-current">${workflowCurrent ? `다음 단계 · ${escapeHtml(workflowCurrent.title)}` : '등록된 제작 단계가 모두 완료됐어요.'}</div></section>` : '';
  const pendingPlans = Array.isArray(project?.pendingAgentApprovals) ? project.pendingAgentApprovals : [];
  const approvalCards = pendingPlans.map((plan) => `<article class="agent-approval-card"><div class="agent-approval-heading"><span>✦ 승인 대기 중</span><b>${escapeHtml(plan.title || 'AI 제작 계획')}</b></div><p>${escapeHtml(plan.summary || 'AI가 준비한 제작 변경사항을 확인해 주세요.')}</p><small>${(plan.actions || []).length}개 작업 제안 · 승인 전에는 프로젝트 데이터가 변경되지 않습니다.</small><div class="agent-approval-actions"><button class="button button-quiet button-small" data-reject-agent-plan="${escapeHtml(plan.id)}">거절</button><button class="button button-primary button-small" data-approve-agent-plan="${escapeHtml(plan.id)}">✓ 승인하고 반영</button></div></article>`).join('');
  const sceneList = scenes.map((scene, i) => `<button class="mm-scene-row ${scene.id === selected?.id ? 'active' : ''}" data-select-scene="${escapeHtml(scene.id)}"><span class="mm-scene-thumb"><i>${String(i + 1).padStart(2, '0')}</i><b>✦</b></span><span class="mm-scene-copy"><b>${escapeHtml(scene.title || `장면 ${i + 1}`)}</b><small>${escapeHtml(scene.location || scene.mood || '장소 미설정')}</small></span><span class="mm-scene-time">${escapeHtml(scene.duration || '—')}</span></button>`).join('');
  const cast = characters.map((character) => `<article class="mm-cast-card"><span class="mm-cast-avatar">${escapeHtml((character.name || '?').slice(0,1))}</span><div class="mm-cast-copy"><b>${escapeHtml(character.name || '이름 미정')}</b><small>${escapeHtml(character.age || '연령 미정')} · ${escapeHtml(character.personality || '성격 미설정')}</small></div><div class="mm-cast-actions"><button type="button" data-action="edit-character" data-id="${escapeHtml(character.id)}">수정</button><button type="button" data-action="delete-character" data-id="${escapeHtml(character.id)}" aria-label="${escapeHtml(character.name)} 삭제">삭제</button></div></article>`).join('');
  const chatPanel = `<section class="mm-pane mm-chat-pane ${activeStudioPane === 'chat' ? 'is-active' : ''}" data-studio-panel="chat"><div class="mm-pane-head"><div><span class="eyebrow">AI SHOWRUNNER</span><h2>제작 어시스턴트</h2></div><span class="badge ${agentApiStatus === 'online' ? 'badge-ready' : 'badge-blocked'}">${agentApiStatus === 'online' ? 'ONLINE' : agentApiStatus === 'checking' ? 'CHECKING' : 'OFFLINE'}</span></div><div class="mm-chat-context"><span class="mm-context-orb">✳</span><div><b>${escapeHtml(project?.title || '프로젝트 미선택')}</b><small>${escapeHtml(statusDescription)}</small></div></div><div class="mm-chat-messages" id="chat-messages">${messages}</div>${approvalCards}<form id="chat-form" class="mm-chat-form"><div class="mm-suggestions"><button type="button" data-command="현재 프로젝트의 전체 스토리 구조를 분석하고 개선점을 제안해 줘.">스토리 분석</button><button type="button" data-command="첫 번째 장면의 대본과 카메라 연출을 구체화해 줘.">장면 구체화</button><button type="button" data-command="캐릭터 설정의 일관성을 점검해 줘.">캐릭터 점검</button></div><div class="mm-reference-tray" id="reference-image-tray">${pendingReferenceImages.map((item,i)=>`<div class="mm-reference-chip"><img src="${item.dataUrl}" alt="${escapeHtml(item.name)}" /><span>${escapeHtml(item.name)}</span><button type="button" data-remove-reference="${i}" aria-label="${escapeHtml(item.name)} 삭제">×</button></div>`).join('')}</div><div class="mm-composer"><button type="button" class="mm-attach-button" data-action="add-reference-images" aria-label="참고 이미지 추가" title="참고 이미지 추가">＋</button><input id="reference-image-input" type="file" accept="image/*" multiple hidden /><textarea name="message" rows="2" placeholder="작품에 관해 무엇이든 요청하세요..." aria-label="AI 에이전트 메시지">${escapeHtml(chatDraft)}</textarea><button type="submit" aria-label="메시지 보내기">↑</button></div><div class="mm-composer-foot"><span>✦ 참고 이미지 최대 8장 · 자동 최적화</span><span>Enter ↵</span></div></form></section>`;
  if (!project) return `${pageHeader('AI FILM WORKSPACE', '제작 스튜디오', '프로젝트를 선택하면 스토리보드와 AI 제작 어시스턴트가 열립니다.', '<button class="button button-primary" data-action="new-project">＋ 새 프로젝트</button>')}<div class="empty-inline">먼저 프로젝트를 만들어 주세요.</div>`;
  return `<div class="mm-studio">
    <header class="mm-studio-top"><div class="mm-title-block"><span class="eyebrow">HOON AI · CREATIVE PRODUCTION SUITE</span><h1>${escapeHtml(project.title)}</h1><p>${escapeHtml(project.genre || '장르 미정')} <i>·</i> ${escapeHtml(project.ratio || '16:9')} <i>·</i> ${scenes.length}개 장면</p></div><div class="mm-top-controls"><span class="mm-save-indicator"><i></i> 자동 저장</span><button class="button button-quiet button-small" data-page="story">대본 편집</button><button class="button button-primary button-small" data-action="add-scene">＋ 장면 추가</button></div></header>
    ${workflowPanel}
    <nav class="mm-mobile-tabs" aria-label="스튜디오 패널"><button data-pane="board" class="${activeStudioPane === 'board' ? 'active' : ''}">스토리보드</button><button data-pane="preview" class="${activeStudioPane === 'preview' ? 'active' : ''}">미리보기</button><button data-pane="chat" class="${activeStudioPane === 'chat' ? 'active' : ''}">AI 어시스턴트</button></nav>
    <div class="mm-studio-grid">
      <aside class="mm-pane mm-left-pane ${activeStudioPane === 'board' ? 'is-active' : ''}" data-studio-panel="board"><div class="mm-pane-head"><div><span class="eyebrow">PROJECT CONTENT</span><h2>스토리보드</h2></div><span class="count">${scenes.length}</span></div><div class="mm-section-label">SCENES <span class="mm-board-actions"><button data-action="generate-storyboard">✦ AI 생성</button><button data-action="add-scene">＋ 추가</button></span></div><div class="mm-scene-list">${sceneList || '<div class="mm-empty">장면을 추가해 제작을 시작하세요.</div>'}</div><div class="mm-cast-section"><div class="mm-section-label">CHARACTER BOARD <button data-page="characters">관리 ↗</button></div><div class="mm-cast-list">${cast || '<span class="mm-empty">등록된 캐릭터가 없습니다.</span>'}</div></div><div class="mm-left-foot"><span>PROJECT DATA</span><b>${escapeHtml(project.style || '제작 스타일 미설정')}</b></div></aside>
      <section class="mm-pane mm-preview-pane ${activeStudioPane === 'preview' ? 'is-active' : ''}" data-studio-panel="preview"><div class="mm-pane-head"><div><span class="eyebrow">ANIMATIC CANVAS</span><h2>장면 미리보기</h2></div><span class="badge badge-local">${escapeHtml(project.ratio || '16:9')}</span></div><div class="mm-preview-stage"><div class="mm-preview-frame"><div class="mm-frame-sky"></div><div class="mm-frame-hill"></div><div class="mm-frame-moon">✦</div><div class="mm-frame-subject">${escapeHtml((characters[0]?.name || 'H').slice(0,1))}</div><div class="mm-frame-caption"><span>SCENE ${String(index + 1).padStart(2, '0')}</span><b>${escapeHtml(selected?.title || '장면을 선택하세요')}</b></div><div class="mm-frame-grain"></div></div></div><div class="mm-preview-controls"><button class="icon-button" data-select-scene="${escapeHtml(scenes[Math.max(0,index - 1)]?.id || '')}" aria-label="이전 장면">‹</button><button class="mm-play-button" type="button" disabled title="실제 애니메틱 재생은 후속 구현 예정">▶</button><button class="icon-button" data-select-scene="${escapeHtml(scenes[Math.min(scenes.length - 1,index + 1)]?.id || '')}" aria-label="다음 장면">›</button><span>정지 미리보기 · ${index + 1} / ${Math.max(1,scenes.length)}</span><button class="text-button" data-page="story">씬 편집 ↗</button></div><div class="mm-scene-inspector"><div class="mm-inspector-title"><div><span class="eyebrow">SELECTED SCENE</span><h3>${escapeHtml(selected?.title || '선택된 장면 없음')}</h3></div><span class="badge badge-planned">기획 중</span></div><div class="mm-inspector-grid"><div><small>장소</small><b>${escapeHtml(selected?.location || '미설정')}</b></div><div><small>분위기</small><b>${escapeHtml(selected?.mood || '미설정')}</b></div><div><small>카메라</small><b>${escapeHtml(selected?.camera || '연출 미설정')}</b></div></div><p>${escapeHtml(selected?.description || '장면 설명이 아직 없습니다.')}</p>${selected?.dialogue ? `<blockquote>${escapeHtml(selected.dialogue)}</blockquote>` : ''}</div><div class="mm-timeline"><div class="mm-timeline-head"><b>SCENE TIMELINE</b><span>${scenes.length} CUTS</span></div><div class="mm-timeline-track">${scenes.map((scene,i)=>`<button data-select-scene="${escapeHtml(scene.id)}" class="${scene.id === selected?.id ? 'active' : ''}"><i>${String(i+1).padStart(2,'0')}</i><b>${escapeHtml(scene.title || '장면')}</b></button>`).join('') || '<span class="mm-empty">장면 없음</span>'}</div></div></section>
      ${chatPanel}
    </div><div class="mm-statusbar"><span><i></i> ${statusTitle}</span><span>이미지 AI ${mediaProviders.image ? '사용 가능' : '미연결'} · 영상 모션 렌더러 ${mediaProviders.video ? '사용 가능' : '미지원'}</span><button data-page="queue">작업 큐 확인 ↗</button></div>
  </div>`;
}

function renderMedia(project) {
 if(!project)return '<div class="empty-inline">먼저 프로젝트를 만들어 주세요.</div>';
 const scenes=project.scenes||[];const selected=scenes.find(scene=>scene.id===selectedSceneId)||scenes[0];const prompt=selected?.imagePrompt||[project.style,selected?.description,selected?.location].filter(Boolean).join(', ');const sceneImage=selected?.generatedImage||lastGeneratedImage;
 const imageModels=[
  {id:'cloudflare-flux',name:'FLUX.1 Schnell',tier:'초안 · 빠름',desc:'빠른 시안과 반복 작업에 적합 · 기본 제공량 경로',cost:'낮은 사용량'},
  {id:'flux-2-klein-9b',name:'FLUX.2 Klein 9B',tier:'고품질 · 레퍼런스 편집',desc:'더 세밀한 장면 표현과 이미지 편집 · AI Gateway 연결 필요',cost:'사용량에 따라 차감'},
  {id:'flux-2-max',name:'FLUX.2 Max',tier:'프리미엄 · 최고 품질',desc:'복잡한 프롬프트와 정교한 편집 · 외부 모델 사용량 과금 가능',cost:'사용량에 따라 차감'}
 ];
 return `${pageHeader('CREATOR IMAGE LAB','이미지 · 영상 작업실','원하는 이미지 모델을 직접 선택해 장면 스틸을 제작하세요.','')}
 <div class="media-provider-strip"><span><i class="${mediaProviders.image?'online':''}"></i><b>이미지 AI</b> ${mediaProviders.image?'Cloudflare AI 사용 가능':'AI 바인딩 확인 중'}</span><span><i class="online"></i><b>영상 애니메틱</b> 이 기기에서 모션 렌더링</span><span class="media-hint">모델에 따라 품질·속도·사용량이 다릅니다.</span></div>
 <div class="media-grid"><section class="panel media-panel image-model-panel"><div class="media-panel-head"><span class="eyebrow">01 · IMAGE MODEL SELECTOR</span><span class="badge ${mediaProviders.image?'badge-ready':'badge-blocked'}">${mediaProviders.image?'READY':'CHECKING'}</span></div><h2>이미지 생성 모델 선택</h2><p class="muted">모델별 특징을 확인하고 작업에 맞는 엔진을 선택하세요.</p>
 <form id="media-image-form"><div class="image-model-options">${imageModels.map((model,index)=>`<label class="image-model-option ${index===0?'selected':''}"><input type="radio" name="model" value="${model.id}" ${index===0?'checked':''}><span class="image-model-info"><b>${model.name}</b><small>${model.tier}</small><em>${model.desc}</em></span><span class="image-model-cost">${model.cost}</span></label>`).join('')}</div>
 <label>대상 장면<select name="sceneId"><option value="">장면에 연결하지 않음</option>${scenes.map(scene=>`<option value="${escapeHtml(scene.id)}" ${scene.id===selected?.id?'selected':''}>${escapeHtml(scene.title)}</option>`).join('')}</select></label><label>화면 비율<select name="aspectRatio"><option>16:9</option><option>1:1</option><option>9:16</option><option>4:3</option></select></label><label>해상도<select name="resolution"><option value="1K">1K · 기본</option><option value="2K">2K · 고해상도</option></select></label><label>이미지 프롬프트<textarea name="prompt" rows="5" maxlength="1800" required placeholder="구도, 캐릭터 외형, 조명, 배경, 그림체를 입력하세요.">${escapeHtml(prompt)}</textarea></label><div class="media-hint" id="image-model-hint">FLUX.1 Schnell은 기본 빠른 생성 모델입니다. 다른 모델은 AI Gateway 및 해당 모델 사용 권한이 필요할 수 있습니다.</div><button class="button button-primary" type="submit" ${mediaProviders.image?'':'disabled'}>✦ 선택한 모델로 이미지 생성</button></form>
 <div id="media-image-result" class="media-result">${sceneImage?`<img src="${escapeHtml(sceneImage)}" alt="생성된 스틸 이미지"><a href="${escapeHtml(sceneImage)}" download="hoon-storyboard.png">이미지 저장</a>`:activeImageJob?`<p>작업 ID: ${escapeHtml(activeImageJob.requestId)}</p><button class="button button-quiet" data-action="check-image">생성 상태 확인</button>`:'<div class="media-placeholder">생성한 이미지가 여기에 표시됩니다.</div>'}</div></section>
 <section class="panel media-panel"><div class="media-panel-head"><span class="eyebrow">02 · LOCAL MOTION RENDERER</span><span class="badge badge-ready">FREE · ON DEVICE</span></div><h2>무료 모션 애니메틱</h2><p class="muted">장면 이미지에 카메라 줌·패닝을 적용하고 장면 제목과 설명을 연결해 WebM 영상으로 출력합니다.</p>
 <form id="media-video-form"><label>영상에 포함할 장면<select name="sceneId"><option value="">전체 스토리보드</option>${scenes.map(scene=>`<option value="${escapeHtml(scene.id)}" ${scene.id===selected?.id?'selected':''}>${escapeHtml(scene.title)}</option>`).join('')}</select></label><label>연출 메모<textarea name="prompt" rows="4" maxlength="1800" placeholder="카메라 움직임 및 연출 메모">${escapeHtml([selected?.description,selected?.camera,project.style].filter(Boolean).join('. '))}</textarea></label><div class="media-hint">각 장면 약 3.2초 · 24fps · WebM · 실제 생성형 비디오 모델이 아닌 무료 애니메틱 렌더러입니다.</div><button class="button button-primary" type="submit">▶ 무료 애니메틱 만들기</button></form>
 <div id="media-video-result" class="media-result"><div class="media-placeholder">완성된 애니메틱 영상이 여기에 표시됩니다.</div></div></section></div>
 <div class="media-footnote">FLUX.1 Schnell은 Workers AI 기본 경로입니다. FLUX.2 계열은 모델 접근 권한과 AI Gateway 설정 및 사용량 과금 여부를 확인해야 합니다. 무료 무제한 생성으로 표시하지 않습니다.</div>`;
}

function renderSettings() {
  return `${pageHeader('PROVIDERS & STORAGE', '연결 설정', '기본 무료 제작 기능은 별도 API 키 연결 없이 사용할 수 있습니다. 외부 Provider는 기본 경로에서 사용하지 않습니다.', '')}<div class="settings-grid"><section class="panel settings-panel"><span class="eyebrow">AI PROVIDERS</span><h2>AI 연결 상태</h2>
  <div class="provider-row"><span class="provider-dot"></span><span><b>대화형 AI · Workers AI</b><small>무료 제공량 범위 내 자동 사용 · 별도 키 불필요</small></span><span class="badge ${agentApiStatus === 'online' ? 'badge-ready' : 'badge-blocked'}">${agentApiStatus === 'online' ? '확인됨' : '확인 필요'}</span></div>
  <div class="provider-row"><span class="provider-dot"></span><span><b>이미지 생성 · FLUX Schnell</b><small>Cloudflare Workers AI</small></span><span class="badge ${mediaProviders.image ? 'badge-ready' : 'badge-blocked'}">${mediaProviders.image ? '사용 가능' : '확인 필요'}</span></div>
  <div class="provider-row"><span class="provider-dot"></span><span><b>무료 영상 제작 · 로컬 모션 렌더러</b><small>브라우저 Canvas + MediaRecorder · API 키 불필요</small></span><span class="badge ${mediaProviders.video ? 'badge-ready' : 'badge-blocked'}">${mediaProviders.video ? '사용 가능' : '브라우저 미지원'}</span></div>
  <div class="provider-row"><span class="provider-dot"></span><span><b>음성 합성</b><small>캐릭터 음성 · 내레이션</small></span><span class="badge badge-blocked">후속 구현</span></div></section>
  <section class="panel settings-panel"><span class="eyebrow">LOCAL-FIRST STORAGE</span><h2>데이터 및 오프라인</h2><div class="storage-info"><div><span>프로젝트 저장소</span><b>IndexedDB · 이 브라우저</b></div><div><span>클라우드 동기화</span><b>미구현</b></div><div><span>이미지 결과</span><b>브라우저 로컬</b></div><div><span>영상 결과</span><b>Provider 결과 URL</b></div></div><p class="helper-note">프로젝트 백업은 프로젝트 탭의 JSON 내보내기를 이용하세요. 브라우저 데이터 삭제 전 백업을 권장합니다.</p><div class="setting-actions"><button class="button button-quiet" data-action="export-all">⇩ 전체 프로젝트 백업</button><button class="button button-quiet" data-action="import">⇧ 백업 가져오기</button></div></section></div>
  <section class="panel roadmap"><span class="eyebrow">IMPLEMENTATION STATUS</span><h2>현재 구현 범위</h2><div class="roadmap-grid"><span><i class="roadmap-done">✓</i>프로젝트 · 대본 · 캐릭터 관리</span><span><i class="roadmap-done">✓</i>로컬 저장 · JSON 백업</span><span><i class="roadmap-done">✓</i>대화형 AI API 기초</span><span><i class="roadmap-done">✓</i>FLUX 이미지 생성 API</span><span><i class="roadmap-done">✓</i>기기 내 무료 모션 애니메틱 렌더링</span><span><i class="roadmap-next">6</i>타임라인 · 모션 · 음성 · 클라우드 미디어 보관</span></div></section>`;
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
  const data = new FormData(form);
  const prompt = String(data.get('prompt') || '').trim();
  const model = String(data.get('model') || 'cloudflare-flux');
  if (!prompt) return toast('이미지 프롬프트를 입력해 주세요.', 'error');
  const button = form.querySelector('button[type="submit"]');
  if (button) { button.disabled = true; button.textContent = '이미지 생성 요청 중…'; }
  try {
    const response = await fetch('/api/media/image', { method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({ prompt, model, aspectRatio:String(data.get('aspectRatio') || '16:9'), resolution:String(data.get('resolution') || '1K') }) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || result.detail || '이미지 생성 실패');
    if (result.requestId) {
      activeImageJob = { requestId:result.requestId, model:result.model || model, sceneId:String(data.get('sceneId') || ''), prompt, status:result.status || 'IN_QUEUE' };
      const target=document.querySelector('#media-image-result');
      if(target) target.innerHTML='<p>이미지 생성 작업이 접수됐어요. 상태를 확인해 주세요.</p><button class="button button-quiet" data-action="check-image">생성 상태 확인</button>';
      toast('이미지 생성 작업을 접수했어요.');
    } else if (result.imageUrl || result.image) {
      const imageUrl = result.imageUrl || ('data:'+(result.mimeType||'image/jpeg')+';base64,'+result.image);
      await saveGeneratedSceneImage(String(data.get('sceneId') || ''), imageUrl, prompt);
      const target=document.querySelector('#media-image-result');
      if(target) target.innerHTML='<img src="'+escapeHtml(imageUrl)+'" alt="생성된 스토리보드 이미지"><a href="'+escapeHtml(imageUrl)+'" download="hoon-storyboard.png">이미지 저장</a>';
      toast('이미지 생성이 완료됐어요.');
    } else throw new Error('이미지 Provider가 결과 또는 작업 ID를 반환하지 않았습니다.');
  } catch(error) { toast(error.message,'error'); }
  finally { if(button){button.disabled=false;button.textContent='✦ 이미지 생성';} }
}

async function saveGeneratedSceneImage(sceneId, imageUrl, prompt) {
  const project=activeProject();
  const scene=project?.scenes?.find((item)=>item.id===sceneId);
  if(scene){scene.generatedImage=imageUrl;scene.imagePrompt=prompt;await persist(project);}
  lastGeneratedImage=imageUrl;
}

async function checkSceneImage() {
  if(!activeImageJob?.requestId) return toast('확인할 이미지 작업이 없습니다.','error');
  const target=document.querySelector('#media-image-result');
  if(target) target.innerHTML='<div class="media-placeholder">이미지 상태를 확인하고 있어요…</div>';
  try {
    const response=await fetch('/api/media/image/'+encodeURIComponent(activeImageJob.requestId)+'?model='+encodeURIComponent(activeImageJob.model));
    const result=await response.json();
    if(!response.ok) throw new Error(result.error||'이미지 상태 확인 실패');
    activeImageJob.status=result.status;
    if(result.status==='COMPLETED'&&result.imageUrl){
      await saveGeneratedSceneImage(activeImageJob.sceneId,result.imageUrl,activeImageJob.prompt);
      if(target) target.innerHTML='<img src="'+escapeHtml(result.imageUrl)+'" alt="생성된 스토리보드 이미지"><a href="'+escapeHtml(result.imageUrl)+'" target="_blank" rel="noopener">이미지 열기 / 저장</a>';
      activeImageJob=null;toast('이미지 생성이 완료됐어요.');
    } else if(target) {target.innerHTML='<p>현재 상태: '+escapeHtml(result.status||'IN_PROGRESS')+'</p><button class="button button-quiet" data-action="check-image">다시 확인</button>';}
  } catch(error){if(target)target.innerHTML='<p class="media-error">'+escapeHtml(error.message)+'</p><button class="button button-quiet" data-action="check-image">다시 시도</button>';toast(error.message,'error');}
}

async function createLocalAnimatic(project, {sceneId = ''} = {}) {
 const scenes=(project?.scenes||[]).filter(scene=>!sceneId||scene.id===sceneId);if(!scenes.length)throw new Error('먼저 스토리보드에 장면을 추가해 주세요.');
 if(!('MediaRecorder' in window)||!HTMLCanvasElement.prototype.captureStream)throw new Error('이 브라우저는 로컬 영상 녹화를 지원하지 않습니다. 최신 브라우저에서 다시 시도해 주세요.');
 const canvas=document.createElement('canvas');canvas.width=1280;canvas.height=720;const ctx=canvas.getContext('2d');const stream=canvas.captureStream(24);
 const mime=['video/webm;codecs=vp9','video/webm;codecs=vp8','video/webm'].find(type=>MediaRecorder.isTypeSupported(type));if(!mime)throw new Error('이 브라우저에서 지원하는 WebM 녹화 형식을 찾지 못했습니다.');
 const recorder=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:3500000});const chunks=[];recorder.ondataavailable=event=>{if(event.data?.size)chunks.push(event.data);};
 const finished=new Promise((resolve,reject)=>{recorder.onstop=()=>resolve(new Blob(chunks,{type:mime}));recorder.onerror=()=>reject(new Error('브라우저 영상 녹화 중 오류가 발생했습니다.'));});
 const loadSceneImage=async scene=>{const src=scene.generatedImage;if(!src)return null;try{const image=new Image();if(/^https:\/\//i.test(src))image.crossOrigin='anonymous';image.src=src;await image.decode();return image;}catch{return null;}};
 const loaded=await Promise.all(scenes.map(loadSceneImage));recorder.start(500);const fps=24,seconds=3.2,frames=Math.ceil(fps*seconds);
 for(let index=0;index<scenes.length;index++){const scene=scenes[index],image=loaded[index];for(let frame=0;frame<frames;frame++){const t=frame/(frames-1);const gradient=ctx.createLinearGradient(0,0,1280,720);gradient.addColorStop(0,'#0a1930');gradient.addColorStop(.55,'#233e60');gradient.addColorStop(1,'#10182b');ctx.fillStyle=gradient;ctx.fillRect(0,0,1280,720);
 if(image){const scale=Math.max(1280/image.width,720/image.height)*(1+.08*t);const w=image.width*scale,h=image.height*scale,drift=(t-.5)*55;ctx.drawImage(image,(1280-w)/2-drift,(720-h)/2,w,h);}else{const glow=ctx.createRadialGradient(930,190,10,930,190,560);glow.addColorStop(0,'rgba(142,190,255,.38)');glow.addColorStop(1,'rgba(142,190,255,0)');ctx.fillStyle=glow;ctx.fillRect(0,0,1280,720);ctx.fillStyle='rgba(130,170,220,.22)';ctx.beginPath();ctx.ellipse(650,720,820,260,0,0,Math.PI*2);ctx.fill();for(let n=0;n<42;n++){const x=(n*197)%1280,y=(n*83)%450;ctx.fillStyle='rgba(235,245,255,'+(.2+(n%4)*.12)+')';ctx.beginPath();ctx.arc(x,y,1+(n%3),0,Math.PI*2);ctx.fill();}}
 const fade=Math.min(1,t*7,(1-t)*7);ctx.fillStyle='rgba(4,10,20,.62)';ctx.fillRect(0,520,1280,200);ctx.fillStyle='#9bd3ff';ctx.font='600 22px sans-serif';ctx.fillText('SCENE '+String(index+1).padStart(2,'0'),72,584);ctx.fillStyle='#ffffff';ctx.font='700 42px sans-serif';ctx.fillText(String(scene.title||'장면').slice(0,42),72,642);ctx.fillStyle='#d6e5f8';ctx.font='22px sans-serif';ctx.fillText(String(scene.description||scene.location||'').slice(0,82),72,682);ctx.fillStyle='rgba(255,255,255,'+(fade*.16)+')';ctx.fillRect(0,0,1280,720);await new Promise(resolve=>requestAnimationFrame(resolve));}}
 recorder.stop();stream.getTracks().forEach(track=>track.stop());const blob=await finished;if(blob.size<1000)throw new Error('영상 데이터가 충분히 생성되지 않았습니다.');return blob;
}

async function requestSceneVideo(form) {
  const data=new FormData(form);
  const sceneId=String(data.get('sceneId')||'');
  const project=activeProject();
  const button=form.querySelector('button[type="submit"]');
  if(button){button.disabled=true;button.textContent='기기에서 무료 렌더링 중…';}
  try{
    const blob=await createLocalAnimatic(project,{sceneId});
    const url=URL.createObjectURL(blob);
    const target=document.querySelector('#media-video-result');
    const filename=(project?.title||'hoon')+'-animatic.webm';
    if(target)target.innerHTML='<video controls playsinline src="'+url+'"></video><a href="'+url+'" download="'+escapeHtml(filename)+'">영상 파일 저장</a><p class="media-hint">기기에서 렌더링한 무료 모션 애니메틱입니다. 생성형 비디오 모델의 프레임 합성은 사용하지 않습니다.</p>';
    if(project){project.tasks||=[];project.tasks.unshift({id:id(),title:'무료 로컬 모션 애니메틱',kind:'영상 생성',status:'review',progress:100,note:'기기에서 WebM 렌더링 완료 · 영상 파일 저장 가능',updatedAt:now()});await persist(project);}
    toast('무료 애니메틱 렌더링이 완료됐어요.');
  }catch(error){toast(error.message||'애니메틱 렌더링 실패','error');}
  finally{if(button){button.disabled=false;button.textContent='▶ 무료 애니메틱 만들기';}}
}

async function checkSceneVideo() {
  if(!activeVideoJob?.requestId)return toast('확인할 영상 작업이 없습니다.','error');
  const target=document.querySelector('#media-video-result');
  if(target)target.innerHTML='<div class="media-placeholder">영상 상태를 확인하고 있어요…</div>';
  try{
    const response=await fetch('/api/media/video/'+encodeURIComponent(activeVideoJob.requestId)+'?model='+encodeURIComponent(activeVideoJob.model));
    const result=await response.json();
    if(!response.ok)throw new Error(result.error||'상태 확인 실패');
    activeVideoJob.status=result.status;
    if(result.status==='COMPLETED'&&result.videoUrl){
      if(target)target.innerHTML='<video controls playsinline src="'+escapeHtml(result.videoUrl)+'"></video><a href="'+escapeHtml(result.videoUrl)+'" target="_blank" rel="noopener">영상 열기 / 저장</a>';
      const project=activeProject();
      if(project){project.tasks||=[];project.tasks.unshift({id:id(),title:(activeVideoJob.model.includes('seedance')?'Seedance 2.0':'LTX Video')+' 생성 결과',kind:'영상 생성',status:'review',progress:100,note:'영상 Provider 결과 생성 완료 · 감독 검토 필요',resultUrl:result.videoUrl,updatedAt:now()});await persist(project);}
      activeVideoJob=null;toast('영상 생성이 완료됐어요.');
    }else if(target){target.innerHTML='<p>현재 상태: '+escapeHtml(result.status||'IN_PROGRESS')+'</p><button class="button button-quiet" data-action="check-video">다시 확인</button>';toast('아직 영상 생성 중이에요.');}
  }catch(error){if(target)target.innerHTML='<p class="media-error">'+escapeHtml(error.message)+'</p><button class="button button-quiet" data-action="check-video">다시 시도</button>';toast(error.message,'error');}
}

async function applyAgentActions(actions, project) {
  if (!Array.isArray(actions) || !project) return [];
  const applied = [];
  for (const action of actions.slice(0, 10)) {
    if (!action) continue;
    if (action.type === 'replace_scenes' && Array.isArray(action.scenes)) {
      const nextScenes = action.scenes.slice(0, 20).filter((scene) => scene && typeof scene === 'object' && String(scene.title || '').trim()).map((scene, index) => ({
        id: id(), title: String(scene.title || `장면 ${index + 1}`).slice(0, 120),
        location: String(scene.location || '').slice(0, 120), mood: String(scene.mood || '').slice(0, 80),
        description: String(scene.description || '').slice(0, 1200), dialogue: String(scene.dialogue || '').slice(0, 1200),
        camera: String(scene.camera || '').slice(0, 500), imagePrompt: String(scene.imagePrompt || '').slice(0, 1200), status: 'planning'
      }));
      if (nextScenes.length) { project.scenes = nextScenes; selectedSceneId = nextScenes[0].id; applied.push(`스토리보드 ${nextScenes.length}개 장면`); project.tasks ||= []; project.tasks.unshift({ id:id(), title:`스토리보드 ${nextScenes.length}개 장면 반영`, kind:'스토리보드', status:'ready', progress:0, note:'승인된 AI 장면 구성을 반영했습니다. 장면별 이미지 제작 전 검토가 필요합니다.', updatedAt:now() }); }
      continue;
    }
    if (action.type === 'create_workflow' && Array.isArray(action.tasks)) {
      project.tasks ||= [];
      const workflowId = id();
      const workflowTitle = String(action.title || '단편 애니메이션 제작 워크플로').slice(0, 100);
      const planned = action.tasks.slice(0, 10).filter((task) => task && typeof task.title === 'string' && task.title.trim());
      const additions = planned.map((task, index) => ({ id: id(), workflowId, workflowTitle, sequence: index + 1, totalSteps: planned.length, title: task.title.trim().slice(0, 120), kind: String(task.kind || '기획').slice(0, 40), status: 'queued', progress: 0, note: String(task.note || 'AI가 제안한 제작 단계').slice(0, 500), updatedAt: now() }));
      project.tasks.push(...additions);
      if (additions.length) {
        project.activeWorkflow = { id: workflowId, title: workflowTitle, taskIds: additions.map((task) => task.id), status: 'active', createdAt: now() };
        applied.push(`제작 워크플로 ${additions.length}단계`);
      }
      continue;
    }
    if (action.type === 'queue_media_generation') {
      const kind = action.kind === 'video' ? 'video' : action.kind === 'image' ? 'image' : '';
      if (!kind) continue;
      const model = String(action.model || (kind === 'image' ? 'cloudflare-flux' : 'local-animatic'));
      const allowed = kind === 'image' ? ['cloudflare-flux'] : ['local-animatic'];
      if (!allowed.includes(model)) continue;
      const sceneId = String(action.sceneId || '');
      const scene = project.scenes?.find((item) => item.id === sceneId);
      const prompt = String(action.prompt || scene?.imagePrompt || scene?.description || '').trim().slice(0,1800);
      if (!prompt) continue;
      project.tasks ||= [];
      project.tasks.unshift({id:id(),title:String(action.title || (kind==='image'?'장면 스틸 이미지 생성':'장면 영상 클립 생성')).slice(0,120),kind:kind==='image'?'이미지 생성':'영상 생성',status:'ready',progress:0,note:'AI가 제안하고 감독이 승인한 생성 작업입니다. 실행 버튼을 누르면 Provider에 요청합니다.',mediaAction:{kind,model,prompt,sceneId,aspectRatio:String(action.aspectRatio||'16:9'),resolution:String(action.resolution||(kind==='image'?'1K':'720p')),duration:String(action.duration||'5')},updatedAt:now()});
      applied.push(kind==='image'?'이미지 생성 작업':'영상 생성 작업');
      continue;
    }
    if (action.type !== 'upsert_character') continue;
    const source = action.character && typeof action.character === 'object' ? action.character : {};
    const name = String(source.name || '').trim().slice(0, 80);
    if (!name) continue;
    project.characters ||= [];
    const existing = project.characters.find((item) => String(item.name || '').trim().toLocaleLowerCase() === name.toLocaleLowerCase());
    const target = existing || { id: id(), name, age: '', personality: '', appearance: '', voice: '', notes: '' };
    for (const field of ['age', 'personality', 'appearance', 'voice', 'notes']) {
      if (typeof source[field] === 'string' && source[field].trim()) target[field] = source[field].trim().slice(0, field === 'appearance' ? 1200 : 800);
    }
    target.name = name;
    if (!existing) project.characters.push(target);
    project.tasks ||= []; project.tasks.unshift({ id:id(), title:`캐릭터 보드: ${name}`, kind:'캐릭터', status:'ready', progress:0, note:'승인된 캐릭터 설정을 반영했습니다. 감독 검토가 필요합니다.', updatedAt:now() });
    applied.push(name);
  }
  return [...new Set(applied)];
}

async function approveAgentPlan(planId) {
  const project = activeProject();
  const plans = project?.pendingAgentApprovals || [];
  const plan = plans.find((item) => item.id === planId);
  if (!project || !plan) return;
  try {
    const applied = await applyAgentActions(plan.actions, project);
    project.pendingAgentApprovals = plans.filter((item) => item.id !== planId);
    await persist(project);
    render();
    toast(applied.length ? `승인한 계획을 반영했어요: ${applied.join(', ')}` : '승인할 변경사항이 없어요.', applied.length ? 'success' : 'error');
  } catch (error) { toast(error.message || '승인한 계획을 반영하지 못했습니다.', 'error'); }
}

async function rejectAgentPlan(planId) {
  const project = activeProject();
  if (!project) return;
  project.pendingAgentApprovals = (project.pendingAgentApprovals || []).filter((item) => item.id !== planId);
  await persist(project);
  render();
  toast('AI 제안을 거절했어요. 기존 프로젝트 데이터는 유지됩니다.');
}

function queueAgentApproval(project, actions, title, summary) {
  if (!Array.isArray(actions) || !actions.length) return false;
  project.pendingAgentApprovals ||= [];
  if (project.pendingAgentApprovals.length >= 5) { toast('승인 대기 항목이 5개입니다. 먼저 기존 제안을 처리해 주세요.', 'error'); return false; }
  project.pendingAgentApprovals.push({ id: id(), title: String(title || 'AI 제작 계획').slice(0, 100), summary: String(summary || 'AI가 준비한 제작 변경사항입니다.').slice(0, 500), actions: actions.slice(0, 10), createdAt: now() });
  return true;
}
async function generateStoryboard() {
  const project = activeProject();
  if (!project) return toast('먼저 프로젝트를 선택해 주세요.', 'error');
  if (agentApiStatus !== 'online') return toast('AI Provider가 연결되지 않았습니다. 연결 설정을 확인해 주세요.', 'error');
  const button = document.querySelector('[data-action="generate-storyboard"]');
  if (button) { button.disabled = true; button.textContent = '생성 중…'; }
  const prompt = [
    '현재 프로젝트를 바탕으로 스토리보드 장면 구성을 실제로 생성해 주세요.',
    '반드시 replace_scenes action을 반환하세요. 기존 장면이 있으면 이야기 흐름을 유지하면서 전체 장면 목록을 구성하세요.',
    '장면은 5~8개로 구성하고 각 장면에 title, location, mood, description, dialogue, camera, imagePrompt 문자열을 포함하세요.',
    '장면 설명은 시각적으로 구체적이고 앞뒤 장면이 자연스럽게 연결되어야 합니다. imagePrompt는 이미지 생성용 묘사이며 실제 이미지 생성이라고 주장하지 마세요.',
    '응답은 {"reply":"생성한 구성의 간단한 설명","actions":[{"type":"replace_scenes","scenes":[{"title":"","location":"","mood":"","description":"","dialogue":"","camera":"","imagePrompt":""}]}]} 형식의 JSON 객체 하나입니다.'
  ].join(' ');
  try {
    const response = await fetch('/api/agent/chat', { method:'POST', headers:{'content-type':'application/json'},
      body:JSON.stringify({projectId:project.id,message:prompt,project:{title:project.title,description:project.description,genre:project.genre,style:project.style,scenes:project.scenes||[],characters:project.characters||[]}})
    });
    const result = await response.json().catch(()=>({}));
    if (!response.ok) throw new Error(result.error || result.detail || `AI API 오류(${response.status})`);
    if (result.provider === 'none') throw new Error('실제 AI 모델이 연결되지 않아 생성하지 못했습니다.');
    if (!(result.actions || []).some((item) => item?.type === 'replace_scenes' && Array.isArray(item.scenes))) throw new Error('AI가 장면 데이터 형식으로 응답하지 않았습니다. 다시 시도해 주세요.');
    if (!queueAgentApproval(project, result.actions, '스토리보드 구성안', 'AI가 제안한 장면 목록을 확인한 뒤 승인하면 기존 스토리보드에 반영됩니다.')) throw new Error('승인 대기 항목을 먼저 처리해 주세요.');
    agentApiStatus='online';
    chat=(Array.isArray(result.history)?result.history:[]).map((item)=>({role:item.role,text:item.content||'',provider:item.provider||result.provider||'none'}));
    chatProjectId=project.id;
    await persist(project);
    render();
    toast('스토리보드 구성안을 준비했어요. 승인하면 반영됩니다.');
  } catch(error) { toast(error.message || '스토리보드 생성에 실패했습니다.','error'); }
  finally { const current=document.querySelector('[data-action="generate-storyboard"]'); if(current){current.disabled=false;current.textContent='✦ AI 스토리보드 생성';} }
}

function loadImageFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('이미지 파일을 읽지 못했습니다.'));
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => reject(new Error('이미지 형식을 확인해 주세요.'));
      image.onload = () => {
        const scale = Math.min(1, 1800 / Math.max(image.width, image.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        canvas.getContext('2d', { alpha: false }).drawImage(image, 0, 0, canvas.width, canvas.height);
        let quality = 0.84;
        let dataUrl = canvas.toDataURL('image/jpeg', quality);
        while (dataUrl.length * 0.75 > MAX_REFERENCE_IMAGE_BYTES && quality > 0.58) {
          quality -= 0.07;
          dataUrl = canvas.toDataURL('image/jpeg', quality);
        }
        const size = Math.ceil(dataUrl.length * 0.75);
        if (size > MAX_REFERENCE_IMAGE_BYTES) return reject(new Error('이미지 한 장의 최적화 후 용량이 2MB를 초과합니다.'));
        resolve({ name: String(file.name || 'reference-image').slice(0, 120), type: 'image/jpeg', dataUrl, size });
      };
      image.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

async function addReferenceImages(files) {
  const chosen = Array.from(files || []).filter((file) => file.type.startsWith('image/'));
  if (!chosen.length) return;
  let remaining = Math.max(0, MAX_REFERENCE_IMAGES - pendingReferenceImages.length);
  if (chosen.length > remaining) toast('참고 이미지는 한 번에 최대 8장까지 첨부할 수 있어요.', 'error');
  for (const file of chosen.slice(0, remaining)) {
    try {
      const image = await loadImageFile(file);
      const total = pendingReferenceImages.reduce((sum, item) => sum + item.size, 0);
      if (total + image.size > MAX_REFERENCE_TOTAL_BYTES) {
        toast('첨부 이미지 전체 용량은 최적화 후 최대 12MB까지 가능합니다.', 'error');
        break;
      }
      pendingReferenceImages.push(image);
    } catch (error) { toast(error.message || '이미지를 추가하지 못했습니다.', 'error'); }
  }
  render();
}

async function sendChat(message, referenceImages = pendingReferenceImages) {
  const text = String(message || '').trim();
  chatDraft = '';
  const attachments = Array.isArray(referenceImages) ? referenceImages.slice(0, MAX_REFERENCE_IMAGES) : [];
  if (!text && !attachments.length) return;
  const project = activeProject();
  if (!project) { toast('먼저 프로젝트를 선택해 주세요.', 'error'); return; }
  if (chatProjectId !== project.id) await loadChatHistory(project.id, { renderAfter: false });
  historyLoadToken++;
  chat.push({ role: 'user', text: text || '참고 이미지를 첨부했습니다.', attachments });
  chat.push({ role: 'assistant', text: '요청을 처리하고 있어요…', provider: 'pending' });
  pendingReferenceImages = [];
  render();
  scrollChatToLatest('smooth');
  const isLocalCommand = !attachments.length && /^(프로젝트 목록|프로젝트 보여줘|프로젝트 목록 확인|작업 목록|작업 목록 확인|큐 확인|장면 추가|새 장면 추가|도움말|help)$/i.test(text);
  if (isLocalCommand) {
    chat.pop();
    chat.push({ role: 'assistant', text: localCommand(text), provider: 'none' });
    render();
    scrollChatToLatest('smooth');
    return;
  }
  try {
    const response = await fetch('/api/agent/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        projectId: project.id,
        message: text || '첨부한 참고 이미지들을 살펴보고 작품 제작에 반영할 수 있는 특징을 분석해 주세요.',
        attachments: attachments.map(({name,type,dataUrl}) => ({name,type,dataUrl})),
        project: { title: project.title, description: project.description, genre: project.genre, style: project.style, scenes: project.scenes || [], characters: project.characters || [] }
      })
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || `에이전트 API 오류(${response.status})`);
    agentApiStatus = result.provider && result.provider !== 'none' ? 'online' : 'offline';
    agentApiProvider = result.provider || 'none';
    const proposed = Array.isArray(result.actions) ? result.actions : [];
    const queued = proposed.length ? queueAgentApproval(project, proposed, 'AI 제작 실행안', result.reply || 'AI가 프로젝트 변경사항을 제안했습니다.') : false;
    const history = Array.isArray(result.history) ? result.history : [];
    chat = history.length
      ? history.map((item) => ({ role: item.role, text: item.content || '', provider: item.provider || result.provider || 'none', attachments: item.attachmentNames?.map((name) => ({name})) || [] }))
      : [...chat.slice(0, -2), { role: 'user', text: text || '참고 이미지를 첨부했습니다.', attachments: attachments.map(({name})=>({name})) }, { role: 'assistant', text: String(result.reply || '응답이 비어 있습니다.'), provider: result.provider || 'none' }];
    const last = chat[chat.length - 1];
    if (last?.role === 'assistant' && queued) last.text += '\\n\\n검토할 제작안이 준비됐어요. 아래 승인 카드를 확인해 주세요.';
    if (queued) await persist(project);
    chatProjectId = project.id;
  } catch (error) {
    chat.pop();
    chat.push({ role: 'assistant', text: `요청을 처리하지 못했습니다. ${error.message}`, provider: 'error' });
  }
  render();
  scrollChatToLatest('smooth');
}

app.addEventListener('click', async (event) => {
  const pageButton = event.target.closest('[data-page]');
  if (pageButton) { event.preventDefault(); currentPage = pageButton.dataset.page; if (currentPage === 'intro') { render(); return; } if (currentPage === 'agent') { await loadChatHistory(activeProject()?.id, { renderAfter: false }); render(); requestAnimationFrame(() => scrollChatToLatest()); } else { render(); } return; }
  const paneButton = event.target.closest('[data-pane]');
  if (paneButton) { activeStudioPane = paneButton.dataset.pane; render(); if (activeStudioPane === 'chat') scrollChatToLatest(); return; }
  const sceneButton = event.target.closest('[data-select-scene]');
  if (sceneButton) { selectedSceneId = sceneButton.dataset.selectScene; render(); return; }
  const command = event.target.closest('[data-command]');
  if (command) { if (command.dataset.page) { currentPage = command.dataset.page; render(); } sendChat(command.dataset.command); return; }
  const approveButton = event.target.closest('[data-approve-agent-plan]');
  if (approveButton) { await approveAgentPlan(approveButton.dataset.approveAgentPlan); return; }
  const rejectButton = event.target.closest('[data-reject-agent-plan]');
  if (rejectButton) { await rejectAgentPlan(rejectButton.dataset.rejectAgentPlan); return; }
  const removeReference = event.target.closest('[data-remove-reference]');
  if (removeReference) { pendingReferenceImages.splice(Number(removeReference.dataset.removeReference), 1); render(); return; }
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const action = button.dataset.action;
  if (action === 'add-reference-images') { document.querySelector('#reference-image-input')?.click(); return; }
  if (action === 'enter-studio') { localStorage.setItem('hoon-intro-seen','1'); currentPage='agent'; render(); void loadChatHistory(activeProject()?.id); return; }
  if (action === 'new-project') openModal();
  if (action === 'close-modal') document.querySelector('#project-dialog')?.close();
  if (action === 'open-project') { activeProjectId = button.dataset.id; localStorage.setItem('hoon-active-project', activeProjectId); chatProjectId = null; chat = [{ role: 'assistant', text: '프로젝트 대화 기록을 불러오고 있어요…' }]; currentPage = 'agent'; activeStudioPane = 'chat'; void loadChatHistory(activeProjectId); render(); }
  if (action === 'generate-storyboard') { await generateStoryboard(); return; }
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
  if (action === 'edit-character') {
    selectedCharacterId = button.dataset.id;
    currentPage = 'characters';
    render();
    document.querySelector(`[data-char-editor="${CSS.escape(selectedCharacterId)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }
  if (action === 'delete-character') {
    const project = activeProject();
    const character = project?.characters?.find((item) => item.id === button.dataset.id);
    if (!character) return;
    if (!confirm(`캐릭터 “${character.name}”을(를) 캐릭터 보드에서 삭제할까요?`)) return;
    project.characters = (project.characters || []).filter((item) => item.id !== button.dataset.id);
    if (selectedCharacterId === button.dataset.id) selectedCharacterId = null;
    await persist(project);
    render();
    toast('캐릭터를 삭제했어요.');
  }
  if (action === 'delete-task') {
    const project = activeProject(); project.tasks = (project.tasks || []).filter((task) => task.id !== button.dataset.id); scheduleSave(); render(); toast('작업을 삭제했어요.');
  }
  if (action === 'check-video') { checkSceneVideo(); return; }
  if (action === 'run-media-task') { await executeQueuedMediaTask(button.dataset.id); return; }
  if (action === 'check-media-task') { await checkQueuedMediaTask(button.dataset.id); return; }
  if (action === 'check-image') { checkSceneImage(); return; }
  if (action === 'retry-task') {
    const task = activeProject()?.tasks?.find((item) => item.id === button.dataset.id);
    if (task) { task.status = 'blocked'; task.progress = 0; task.note = 'Provider 미연결 상태를 확인했습니다. 작업은 실행되지 않았습니다.'; scheduleSave(); render(); toast('Provider 연결 전이라 실행할 수 없어요.', 'error'); }
  }
});
app.addEventListener('submit', (event) => {
  if (event.target.id === 'project-form') { event.preventDefault(); newProject(event.target); }
  if (event.target.id === 'chat-form') { event.preventDefault(); const input = event.target.elements.message; const message = input.value; input.value = ''; sendChat(message, pendingReferenceImages); }
  if (event.target.id === 'media-image-form') { event.preventDefault(); generateSceneImage(event.target); }
  if (event.target.id === 'media-video-form') { event.preventDefault(); requestSceneVideo(event.target); }
});
app.addEventListener('input', (event) => {
  const field = event.target;
  if (field.matches('textarea[name="message"]')) chatDraft = field.value;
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
  if (field.id === 'reference-image-input' && field.files?.length) { addReferenceImages(field.files); field.value = ''; }
  if (field.matches('[data-task-status]')) {
    const task = activeProject()?.tasks?.find((item) => item.id === field.dataset.taskStatus);
    if (task) {
      if (field.value === 'done' && task.status === 'blocked') { toast('실행되지 않은 AI 작업을 완료로 표시할 수 없습니다.', 'error'); render(); return; }
      task.status = field.value; task.progress = field.value === 'done' ? 100 : field.value === 'review' ? task.progress : 0; task.updatedAt = now(); scheduleSave(); render();
    }
  }
  if (field.matches('[data-project-field]')) scheduleSave();
  if (field.name === 'model' && field.closest('#media-image-form')) { const project=activeProject(); if(project){project.selectedImageModel=field.value;scheduleSave(project);} }
  if (field.name === 'model' && field.closest('#media-video-form')) { const project=activeProject(); if(project){project.selectedVideoModel=field.value;scheduleSave(project);} }
});
window.addEventListener('online', updateNetwork);
window.addEventListener('offline', updateNetwork);

async function start() {
  try {
    await openDatabase();
    projects = await listProjects();
    if (!projects.length) { projects = seedProjects(); await Promise.all(projects.map(saveProject)); }
    if (!projects.some((project) => project.id === activeProjectId)) activeProjectId = projects[0]?.id || null;
    if (activeProjectId) localStorage.setItem('hoon-active-project', activeProjectId);
    render();
    void loadChatHistory(activeProject()?.id);
    fetch('/api/health').then((response) => response.ok ? response.json() : Promise.reject(new Error('API unavailable'))).then((health) => { agentApiStatus = health.ok && Boolean(health.providers?.external || health.providers?.workersAI) ? 'online' : 'offline'; agentApiProvider = health.providers?.external ? 'external' : health.providers?.workersAI ? 'cloudflare-workers-ai' : 'none'; mediaProviders = { image: Boolean(health.providers?.image), video: typeof MediaRecorder !== 'undefined' && typeof HTMLCanvasElement.prototype.captureStream === 'function' }; if (currentPage === 'agent') render(); }).catch(() => { agentApiStatus = 'offline'; agentApiProvider = 'none'; });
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

(() => {
  const app = document.querySelector('#app');
  if (!app) return;

  const features = [
    ['✳','AI 기획 에이전트','아이디어를 분석하고 제작 순서와 실행안을 제안합니다.','agent'],
    ['▤','대본 · 스토리보드','이야기 구조, 장면, 대사와 카메라 연출을 정리합니다.','story'],
    ['♙','캐릭터 보드','캐릭터의 외형과 성격, 세계관 설정을 관리합니다.','characters'],
    ['▧','AI 이미지 생성','장면별 스틸 이미지와 참고 자료를 준비합니다.','media'],
    ['▶','모션 애니메틱','스틸 이미지에 줌과 패닝을 적용해 WebM으로 출력합니다.','media'],
    ['◷','프로젝트 · 작업 큐','제작 진행률과 승인 대기 작업을 한곳에서 관리합니다.','queue']
  ];

  function dashboardMarkup() {
    const cards = features.map(([icon,title,desc,page]) => `
      <button class="home-tool-card" type="button" data-page="${page}">
        <span class="home-tool-icon">${icon}</span><span class="home-tool-copy"><b>${title}</b><small>${desc}</small></span><span class="home-tool-arrow">↗</span>
      </button>`).join('');
    return `
      <section class="home-v2">
        <div class="home-v2-heading">
          <span class="eyebrow">HOON AI CREATIVE WORKSPACE</span>
          <h1>오늘은 무엇을 기획해 볼까요?</h1>
          <p>아이디어를 적어 주시면 HOON AI 에이전트가 제작 흐름을 정리하고 다음 단계를 제안합니다.</p>
        </div>
        <form class="home-messenger" id="home-chat-form">
          <span class="home-messenger-orb">✳</span>
          <textarea name="message" rows="2" maxlength="4000" aria-label="기획 아이디어 입력" placeholder="만들고 싶은 애니메이션이나 장면을 자유롭게 설명해 주세요..."></textarea>
          <button type="submit" aria-label="기획 시작">↑</button>
          <small>메시지를 보내면 AI 에이전트 작업실에서 대화가 이어집니다.</small>
        </form>
        <div class="home-tool-section">
          <div class="home-section-heading"><div><span class="eyebrow">YOUR CREATIVE TOOLS</span><h2>제작 기능</h2></div><span>필요한 도구를 선택해 바로 이동하세요</span></div>
          <div class="home-tool-grid">${cards}</div>
        </div>
        <div class="home-lower-grid">
          <section class="home-info-panel">
            <div class="home-section-heading"><div><span class="eyebrow">START WITH A PLAN</span><h2>이렇게 제작을 시작해 보세요</h2></div></div>
            <div class="home-steps"><span><i>01</i><b>아이디어 입력</b><small>원하는 작품을 자연어로 설명</small></span><span><i>02</i><b>AI 기획안 검토</b><small>대본과 제작 단계를 확인</small></span><span><i>03</i><b>승인하고 제작</b><small>승인한 작업을 순서대로 진행</small></span></div>
          </section>
          <section class="home-info-panel home-credit-panel">
            <span class="eyebrow">CREATOR FIRST</span><h2>창작자라면 누구나 환영합니다. 💟</h2>
            <p>기본 기능은 무료 중심으로 제공하고, 크레딧 제도는 사용량과 운영 비용을 투명하게 안내하는 방향으로 준비합니다.</p>
            <button type="button" class="home-text-link" data-action="credits">크레딧 요금제 미리 보기 ↗</button>
          </section>
        </div>
        <div class="home-footer-note">무료 제공량 및 브라우저 기능 지원 범위에 따라 일부 생성 기능의 사용 가능 여부가 달라질 수 있습니다.</div>
      </section>
      <div class="hoon-modal-backdrop" id="hoon-modal-root" hidden>
        <section class="hoon-modal" role="dialog" aria-modal="true" aria-labelledby="hoon-modal-title">
          <button type="button" class="hoon-modal-close" data-hoon-close aria-label="닫기">×</button>
          <div id="hoon-modal-content"></div>
        </section>
      </div>`;
  }

  function showModal(kind) {
    const root = document.querySelector('#hoon-modal-root');
    const content = document.querySelector('#hoon-modal-content');
    if (!root || !content) return;
    if (kind === 'auth') {
      content.innerHTML = `
        <span class="eyebrow">HOON ACCOUNT</span><h2 id="hoon-modal-title">로그인 · 회원가입</h2>
        <p>계정 기능은 화면 시안입니다. 실제 계정 생성, 비밀번호 처리, 서버 저장은 아직 연결되지 않았습니다.</p>
        <div class="hoon-auth-tabs"><button type="button" class="active" data-auth-tab="login">로그인</button><button type="button" data-auth-tab="signup">회원가입</button></div>
        <form id="hoon-auth-demo"><label>이메일<input type="email" autocomplete="email" placeholder="name@example.com" required></label><label>비밀번호<input type="password" autocomplete="current-password" minlength="8" placeholder="8자 이상" required></label><button class="hoon-primary" type="submit">로그인 미리 보기</button></form>
        <small class="hoon-demo-note">데모 화면이며 입력한 정보는 전송하거나 저장하지 않습니다.</small>`;
    } else {
      content.innerHTML = `
        <span class="eyebrow">CREDIT PLANS · PREVIEW</span><h2 id="hoon-modal-title">크레딧 요금제</h2>
        <p>아래 수량은 요금제 구성을 검토하기 위한 예시입니다. 실제 차감·구매·결제는 연결되지 않았습니다.</p>
        <div class="hoon-plan-list">
          <article><span>STARTER</span><b>무료</b><strong>월 300 크레딧</strong><small>기획 · 대본 · 프로젝트 관리</small><em>기본 제공안</em></article>
          <article class="featured"><span>CREATOR</span><b>가격 미정</b><strong>월 1,500 크레딧</strong><small>이미지 생성 등 확장 기능 검토안</small><em>제안 요금제</em></article>
          <article><span>STUDIO</span><b>가격 미정</b><strong>월 5,000 크레딧</strong><small>장기 프로젝트와 팀 기능 검토안</small><em>제안 요금제</em></article>
        </div>
        <small class="hoon-demo-note">실제 가격과 크레딧 차감 기준은 생성 비용과 무료 제공량을 확인한 뒤 확정해야 합니다. 현재 구매 버튼은 제공하지 않습니다.</small>`;
    }
    root.hidden = false;
    root.dataset.kind = kind;
  }

  function enhanceHome() {
    const page = document.querySelector('.page-content');
    const isHome = document.querySelector('.breadcrumbs b')?.textContent?.trim() === '대시보드';
    if (!page || !isHome) return;
    if (!page.querySelector('.home-v2')) page.innerHTML = dashboardMarkup();

    const actions = document.querySelector('.top-actions');
    if (actions && !actions.querySelector('[data-hoon-account]')) {
      const account = document.createElement('button');
      account.className = 'hoon-account-button';
      account.type = 'button';
      account.dataset.hoonAccount = '1';
      account.textContent = '로그인 / 회원가입';
      account.addEventListener('click', () => showModal('auth'));
      actions.insertBefore(account, actions.firstChild);
      const credits = document.createElement('button');
      credits.className = 'hoon-credit-pill';
      credits.type = 'button';
      credits.textContent = '✦ 크레딧 안내';
      credits.addEventListener('click', () => showModal('credits'));
      actions.insertBefore(credits, account.nextSibling);
    }
  }

  const observer = new MutationObserver(() => {
    enhanceHome();
    const title = document.querySelector('.mm-chat-pane .mm-pane-head h2');
    if (title && title.textContent !== 'HOON AI 에이전트') title.textContent = 'HOON AI 에이전트';
    document.querySelectorAll('.mm-message.assistant .mm-message-body small').forEach((node) => {
      if (!/응답 생성 중|요청 실패/.test(node.textContent) && node.textContent !== 'HOON AI 에이전트') node.textContent = 'HOON AI 에이전트';
    });
  });
  observer.observe(app, { childList: true, subtree: true });
  enhanceHome();

  app.addEventListener('submit', (event) => {
    if (event.target.id === 'home-chat-form') {
      event.preventDefault();
      const message = String(new FormData(event.target).get('message') || '').trim();
      if (!message) return;
      const agentNav = app.querySelector('[data-page="agent"]');
      if (!agentNav) return;
      agentNav.click();
      requestAnimationFrame(() => {
        const trigger = document.createElement('button');
        trigger.type = 'button';
        trigger.hidden = true;
        trigger.dataset.command = message;
        app.appendChild(trigger);
        trigger.click();
        trigger.remove();
      });
    }
    if (event.target.id === 'hoon-auth-demo') {
      event.preventDefault();
      showModal('auth');
      const note = document.querySelector('.hoon-demo-note');
      if (note) note.textContent = '계정 서버가 아직 연결되지 않아 실제 로그인은 진행되지 않았습니다.';
    }
  }, true);

  app.addEventListener('click', (event) => {
    const authTab = event.target.closest('[data-auth-tab]');
    if (authTab) {
      document.querySelectorAll('[data-auth-tab]').forEach((tab) => tab.classList.toggle('active', tab === authTab));
      const submit = document.querySelector('#hoon-auth-demo button[type="submit"]');
      if (submit) submit.textContent = authTab.dataset.authTab === 'signup' ? '회원가입 미리 보기' : '로그인 미리 보기';
      const password = document.querySelector('#hoon-auth-demo input[type="password"]');
      if (password) password.autocomplete = authTab.dataset.authTab === 'signup' ? 'new-password' : 'current-password';
    }
    if (event.target.closest('[data-action="credits"]')) showModal('credits');
    if (event.target.closest('[data-hoon-close]') || event.target.id === 'hoon-modal-root') {
      const root = document.querySelector('#hoon-modal-root');
      if (root) root.hidden = true;
    }
  });
})();
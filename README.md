# HOON AI Animation Studio

스마트폰 우선의 오프라인 제작 공간을 목표로 하는 AI 애니메이션 제작 워크플로 플랫폼입니다. 현재 저장소는 **초기 MVP**이며, 구현된 기능과 미연결 기능을 UI에서 구분합니다.

## 현재 구현
- 반응형 대시보드 및 프로젝트 생성·수정·삭제
- IndexedDB 기반 프로젝트별 로컬 저장
- 대본/스토리보드 장면 메모 및 캐릭터 설정 편집
- 작업 목록 등록, 상태 관리, Provider 미연결 작업 표시
- 프로젝트/전체 프로젝트 JSON 백업 및 가져오기
- PWA manifest, Service Worker 앱 셸 캐시, 온라인·오프라인 상태
- 제한된 로컬 명령(프로젝트 목록, 작업 목록, 빈 장면 추가)
- Cloudflare Worker 기반 에이전트 API 기초 구조

## 아직 연결되지 않은 기능
이미지·영상·음성 생성, 참조 이미지 업로드, 실시간 클라우드 동기화, 사용자 로그인/권한, 모션 편집, 타임라인 및 MP4 렌더링은 아직 완성되지 않았습니다. AI API 키는 브라우저 코드나 GitHub 저장소에 넣지 마세요.

## 빌드 및 배포
이 저장소는 Vite/React 등의 dist 번들을 만드는 프로젝트가 아닙니다. wrangler.toml에서 Worker가 루트 정적 파일을 제공하도록 구성되어 있으므로, npm run build는 파일 존재 여부와 JavaScript 문법을 검사하고 실제 배포는 Wrangler가 수행합니다.

Node.js 20 이상이 필요합니다.
```sh
npm install
npm run build
npx wrangler login
npm run deploy
```

로컬 개발 서버:
```sh
npm run dev
```

Cloudflare 대시보드에서 빌드/배포를 설정할 때:
- Root directory: 저장소 루트
- Build command: npm run build
- Deploy command: npm run deploy
- Build output directory: 별도 정적 출력 폴더를 지정하지 않습니다. Worker 배포는 Wrangler가 담당합니다.

Cloudflare Worker에 배포하려면 Cloudflare 계정 인증과 해당 계정의 Durable Objects 및 Workers AI 설정이 필요합니다. 외부 AI Provider를 쓸 경우 비밀 값은 Cloudflare Worker Secrets에만 등록하세요.

## 브라우저에서 정적 미리보기
정적 파일 서버에서 프로젝트 루트를 제공할 수 있습니다. Service Worker와 PWA 설치에는 HTTPS 또는 localhost가 필요합니다. 프로젝트 데이터는 현재 브라우저의 IndexedDB에 저장되므로, 브라우저 데이터 삭제 전 JSON 백업을 권장합니다.

## Media generation setup

- Image: Cloudflare Workers AI binding is declared in `wrangler.toml`; verify Workers AI access, model availability, and account quota.
- Video: configure the server-side secret with `npx wrangler secret put FAL_KEY`. The default queue model is `fal-ai/ltx-video`.
- Deploy the Worker with `npm run deploy` after secrets are configured.

Image generation uses Workers AI usage. Video generation calls fal.ai and can incur provider charges. The key is never stored in browser code. This MVP does not yet include login, per-user quotas, R2 media storage, audio generation, or a complete editing/rendering timeline.


## Media endpoint safety gate

Paid or quota-consuming media endpoints are disabled unless `MEDIA_GENERATION_ENABLED=true`. Before enabling this variable, protect the Worker hostname (including `workers.dev`) with Cloudflare Access and confirm only authorized users can reach it. The current application does not yet implement user accounts or per-user quotas. Do not enable public generation on an unrestricted Worker. Set the variable in the Cloudflare Worker configuration only after the access policy is verified. Store `FAL_KEY` as a Worker secret; never add it to GitHub or browser JavaScript.

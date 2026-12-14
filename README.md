# HOON AI Animation Studio

스마트폰 우선의 AI 애니메이션 제작 워크플로 플랫폼입니다. 현재 저장소는 초기 MVP이며, 실제 연결된 기능과 아직 준비 중인 기능을 구분합니다.

## 현재 구현

- 반응형 대시보드 및 프로젝트 생성·수정·삭제
- IndexedDB 기반 브라우저 로컬 저장
- 대본·스토리보드 장면 메모와 캐릭터 설정 편집
- 작업 목록과 진행 상태 관리
- 프로젝트 JSON 백업 및 가져오기
- PWA manifest와 Service Worker 앱 셸 캐시
- Cloudflare Worker 기반 프로젝트별 에이전트 API 기초 구조
- Cloudflare Workers AI 이미지 생성 및 fal.ai 영상 생성 API의 서버 측 연결 코드

## 아직 완성되지 않은 기능

사용자 로그인·권한, 프로젝트 클라우드 동기화, 완성형 AI 제작 에이전트의 도구 실행, 모션 편집, 실제 타임라인 렌더링 및 MP4 내보내기는 아직 완성되지 않았습니다. 미리보기 화면 일부는 정적 예시입니다.

## 저장소 구조

```text
public/                 브라우저에 제공되는 정적 웹 파일
  index.html
  app.js
  db.js
  styles.css
  sw.js
  manifest.webmanifest
  icon.svg
worker/src/             Cloudflare Worker API
  index.js
  session.js
scripts/
  check-build.mjs       배포 전 파일·설정·문법 검사
wrangler.toml           Worker 이름, 진입점, 바인딩, 정적 자산 설정
package.json
```

**정적 웹 파일의 기준 위치는 `public/`입니다.** Wrangler가 이 폴더만 정적 자산으로 배포합니다. 프로젝트 루트 전체를 자산 폴더로 지정하면 `node_modules`까지 포함되어 배포가 실패할 수 있습니다.

## 로컬 개발 및 배포

Node.js 20 이상이 필요합니다.

```sh
npm install
npm run build
npx wrangler login
npm run dev
```

배포:

```sh
npx wrangler deploy
```

Cloudflare Workers Builds 설정:

- Production branch: `feature/agent-orchestrator`
- Root directory: 저장소 루트 `/`
- Build command: `npm run build`
- Deploy command: `npx wrangler deploy`

`wrangler.toml`의 현재 배포 대상 Worker 이름은 `hoon-ai-animation-studio`이며, 정적 자산 경로는 `./public`입니다. 배포 전 이 설정을 확인하세요.

## AI Provider 설정과 보안

- 에이전트: Worker의 `AI` 바인딩 또는 서버 측 OpenAI 호환 Provider Secret을 사용합니다.
- 이미지: Cloudflare Workers AI 바인딩과 모델 접근 권한이 필요합니다.
- 영상: fal.ai의 `FAL_KEY`를 Worker Secret으로 등록해야 합니다.
- API 키를 브라우저 코드나 GitHub 저장소에 넣지 마세요.

이미지·영상 생성 API는 기본적으로 비활성화되어 있습니다. 로그인·사용자별 사용량 제한이 구현되기 전에는 공개 Worker에서 생성 기능을 활성화하지 마세요. 활성화 전에 Worker 주소(`workers.dev` 포함)를 Cloudflare Access 등으로 보호하고 접근 정책을 확인해야 합니다. Workers AI 및 fal.ai 사용에는 계정별 요금이나 사용량 제한이 적용될 수 있습니다.

## 데이터와 현재 한계

프로젝트 데이터는 현재 사용 중인 브라우저의 IndexedDB에 저장됩니다. 다른 기기와 자동 동기화되지 않으므로 브라우저 데이터를 삭제하기 전에 JSON 백업을 권장합니다. Worker API와 미디어 생성 기능은 Cloudflare 계정에서 실제 배포·연결 테스트를 마쳐야 사용할 수 있습니다.

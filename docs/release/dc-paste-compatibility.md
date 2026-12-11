# DC 붙여넣기 호환성

## 실제 편집기 관찰

2026-12-11에 Windows Chromium 158로 [DCInside 프로그램 코드 마이너 갤러리](https://gall.dcinside.com/mgallery/board/lists/?id=program_code) PC 글쓰기 화면에서 확인했다. [검증용 Markdown](../../tests/fixtures/dc-paste-compatibility.md)을 깨끗한 글 테마, 기본 줄 간격, 본문 system-ui 16px, 코드 14px, Catppuccin Mocha와 줄 번호 켜짐으로 변환했다. 두 입력 경로에는 같은 본문을 넣었다. [캡처](../../tests/fixtures/dc-paste-captured.json)에는 이 원본과 두 경로를 통과한 DC 편집기 본문 HTML을 담았다. 비교 파서 테스트는 이 세 값을 짝지어 서식 변화를 확인하고, 앱 화면 테스트는 현재 내보내기와 비교 화면을 검증한다. 앱의 서식 복사가 덧붙이는 출처 표기도 별도로 확인한다. 검증 범위는 게시 전 편집기 화면까지다.

| 입력 경로                                | 보존 항목                                                                                             | 확인된 차이                                                      |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| 일반 모드에서 리치 텍스트 붙여넣기       | 한글·본문 강조·링크 주소·중첩 목록 번호와 기호·표 텍스트·코드 파일명·줄 번호·강조 줄·빈 줄과 들여쓰기 | 왕복 비교가 표 머리글 두 칸의 서식 변화를 표시했다.              |
| HTML 모드에 원문을 넣고 일반 모드로 전환 | 같은 항목과 표 머리글 서식                                                                            | 앱의 비교 기준에서 텍스트·링크·목록·인라인 스타일 차이가 없었다. |

## 게시 화면 미리보기

2026-12-11에 프로그램 코드 갤러리의 같은 공개 게시물을 PC와 모바일 웹에서 읽었다. PC 본문 폭 900px, 넘침 처리와 기본 글꼴, 모바일 웹 본문 여백 12px과 기본 글꼴을 참고했다. 주·야간 전환에는 두 웹 화면의 본문 반전 처리를 적용했다. [PC 게시물](https://gall.dcinside.com/mgallery/board/view/?id=program_code&no=64) · [모바일 웹 게시물](https://m.dcinside.com/board/program_code/64) · [PC 본문 CSS](https://nstatic.dcinside.com/dc/w/css/contents.css?v=261126) · [PC 야간 CSS](https://nstatic.dcinside.com/dc/w/css/dark.css?v=261119) · [모바일 본문 CSS](https://nstatic.dcinside.com/dc/m/css/contents.css?v=261204) · [모바일 야간 CSS](https://nstatic.dcinside.com/dc/m/css/dark.css?v=261204)

앱의 **게시 화면**은 내보내기 HTML을 격리된 프레임에 배치한다. 390px은 모바일 웹 점검용 예시 폭이다. 첫 표와 첫 코드 블록에서 최대 64개의 글자 서식 표본을 비교하고, 일반 크기 글자의 대비 4.5:1 미만과 가로 넘침을 표시한다. 표 머리글 알림은 위 PC 일반 모드 표본에서 확인한 서식 차이를 안내한다. 붙여넣기 변환과 게시 서버 처리 결과는 실제 본문을 가져와 **붙여넣기 비교**에서 확인한다. [대비 기준](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)

## 반복 확인 절차

1. 앱에서 검증용 Markdown을 가져오고 코드 줄 번호를 켠다. 코드 색상, 박스 여백, 글꼴 크기도 확인해야 하면 앱의 기본 샘플 글을 함께 사용한다.
2. 일반 붙여넣기는 `디씨 복사`를 누른 뒤 DC 글쓰기 본문에 붙여넣는다. HTML 원문은 앱의 `HTML 원문 보기 → 원문 복사`를 사용하고, DC에서 HTML 모드에 붙여넣은 뒤 일반 모드로 돌아온다.
3. DC 본문을 복사해 앱의 `마지막 복사 결과 → 붙여넣은 결과와 비교`에 가져온다. 위 표를 기준으로 확인한 뒤 글자는 그대로 두고 코드 들여쓰기·강조·링크 주소·목록 번호를 바꿔 어느 구간이 표시되는지 확인한다. 일반 붙여넣기와 HTML 원문으로 구간만 다시 복사했을 때 코드 공백과 목록 번호가 유지되는지도 확인한다.
4. 편집기에서 글을 수정해 새로고침 뒤 초안이 복원되는지 확인한다. 별도 테스트 초안에서 `초기화` 후 새로고침하면 빈 글이 열리는지도 확인한다.
5. `DC 테이블` 모드의 내보내기 HTML에 `table`·`td` 요소와 `bgcolor` 속성이 있는지 확인한다.
6. 표본을 갱신할 때는 입력 원본, 두 경로의 본문 HTML과 브라우저·갤러리·날짜를 함께 기록한다. 실제 게시 결과와 모바일 DCInside는 별도의 확인 범위다.

## Pages 산출물 검사

Pages와 같은 기본 경로로 빌드한 뒤 검사한다.

```sh
BASE_PATH=/dc-code-paste bun run build
bun run test:pages
```

PowerShell에서는 먼저 `$env:BASE_PATH = "/dc-code-paste"`를 설정하고 같은 두 Bun 명령을 실행한다. 검사는 `build/` 파일을 `/dc-code-paste/`에서 직접 제공하고, Chromium·Firefox·WebKit에서 실제 캡처를 앱의 비교 화면에 넣는다. 클립보드 차단과 PNG 다운로드도 함께 검사한다. 실패 시 첫 실행의 추적 자료가 Pages 워크플로의 `pages-browser-diagnostics`에 남는다.

STARFALL ONLINE - 무료 서버 대역폭 최적화 패치
대상 원본: Selling-God-game-main(3).zip / commit 896f2ce3fce22fa2727343355474b0c91419e603

[설치 방법]
1. 현재 GitHub 저장소와 Supabase 캐릭터 데이터를 백업합니다.
2. 이 ZIP을 풀고, 기존 GitHub 저장소 최상위 폴더에 동일한 경로로 덮어씁니다.
   client/, server/, shared/, tests/ 경로를 유지하세요. 기존의 다른 파일을 삭제하지 마세요.
3. 변경 파일을 한 번의 커밋으로 업로드합니다. Render 자동 배포 또는 Manual Deploy > Deploy latest commit을 실행합니다.
4. 기존 Build Command(npm ci && npm run build), Start Command(npm start), Supabase 환경 변수, 데이터베이스 스키마는 변경할 필요 없습니다.
5. 배포 후 브라우저를 새로고침하고 두 계정으로 이동, 공격, 몬스터 체력 공유, 인벤토리 저장 및 재접속을 확인하세요.
   최초 배포 시 서버 재시작으로 잠시 접속이 끊길 수 있습니다.

[유지한 것]
서버 20Hz 연산, 10Hz 상태 전송(기존 환경 변수 유지), 최대 24인, 보스/몬스터/아이템/지역/스킬/퀘스트, 그래픽 및 사운드 원본,
캐릭터 저장 주기, 저장 실패 재시도, 인증 재확인, 게임 밸런스 및 데이터베이스 스키마.

[최적화]
- 새 클라이언트는 WebSocket 인증 시 상태 차분 프로토콜을 협상합니다. 지원하지 않는 클라이언트에는 기존 전체 상태 패킷을 보냅니다.
- 변경된 JSON 값만 무손실 전송하며, 클라이언트는 기존 형식 그대로 전체 상태를 복원합니다. 배열 추가/삭제, null, 생략 필드도 유지합니다.
- 약 5초마다 전체 상태 패킷(기존 스냅샷의 모든 필드)을 전송합니다. 지역 이동 및 재접속 시 새 기준 상태를 사용합니다.
- 전송 대기열이 찼을 때 기준 상태를 갱신하지 않습니다. 기준 상태 불일치 시 안전하게 재접속합니다.
- Supabase/로컬 저장소: 동일한 저장 내용의 대기 중인 요청은 합치고 이미 성공한 동일 저장을 생략합니다. 좌표/플레이 시간 등 같은 revision이라도 내용이 변경되면 저장합니다. 실패 후 재시도는 유지합니다.
- 정적 파일: 콘텐츠 해시 ETag 및 조건부 요청(304)을 지원합니다. MP3는 하루 캐시 및 HTTP 바이트 범위 요청을 지원합니다. 음질/이미지 자체는 수정하지 않았습니다.

[검증]
- npm run build: 성공.
- 신규 최적화 테스트 6개 및 기존 저장 테스트 3개: 모두 통과.
- WebSocket 패키지가 필요한 network.test.js, raid-network.test.js 제외 전체 테스트: 322개 중 311개 통과, 6개 건너뜀, 5개 실패.
- 실패 5개는 원본 ZIP에서도 동일하게 재현됨: 외형 가격/월드 보스 공지 관련 4개 및 personalization.test.js의 changeHonorView 미내보내기 1개. 요청 범위 외이므로 수정하지 않음.
- npm 의존성 ws 설치는 작업 환경의 DNS/네트워크 제한으로 실패했습니다. 따라서 실제 WebSocket 연결, Render/Supabase 운영 계정에서의 통합 테스트는 실행하지 못했습니다.
- 실제 게임 스냅샷의 JSON 복원 비교 및 기존 압축 설정을 모사한 30초 시뮬레이션 결과: 상태 전송량 61.8~63.4% 절감. 결과는 OPTIMIZATION_BENCHMARK.json 참조.
- 수치는 상태 데이터 패킷만의 환산량이며 TLS/TCP, FX, 채팅, 초기 접속 및 파일 다운로드는 제외합니다. 무료 운영 기간과 실제 렉 감소는 클라우드에서 별도 확인해야 합니다.

[직접 확인]
npm ci
npm run build
node --test tests/bandwidth-optimization.test.js tests/store.test.js
node tests/bandwidth-benchmark.mjs
npm test

[문제 발생 시]
Render 서비스 Environment에서 STATE_DELTA=false를 설정하고 재배포하면 전체 상태 전송 방식으로 돌아갑니다.
이 설정은 캐싱과 중복 저장 최적화는 유지합니다. 모든 변경을 되돌리려면 GitHub에서 패치 커밋을 revert하고 재배포합니다.
Supabase 테이블이나 캐릭터 데이터를 삭제하거나 재생성할 필요는 없습니다.

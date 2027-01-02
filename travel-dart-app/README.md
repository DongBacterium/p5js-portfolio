# 여행다트 앱 포장 (안드로이드 · iOS)

`../travel-dart` 웹사이트를 그대로 앱으로 감싼 [Capacitor](https://capacitorjs.com) 프로젝트예요.
앱 화면은 웹과 똑같고, 웹 파일을 고치면 `npm run sync` 한 번으로 앱에도 들어가요.

| 항목 | 값 |
| --- | --- |
| 앱 이름 | 여행다트 |
| 패키지 ID | `io.github.dongbacterium.traveldart` |
| 버전 | 1.3.0 (versionCode 3) |
| 최소 안드로이드 | 8.0 (API 26), 타깃 API 37 |
| 권한 | 인터넷, 대략·정확한 위치 (‘지금 내 위치로 정하기’를 누를 때만 물어봄) |
| 개인정보 처리방침 | `https://dongbacterium.github.io/p5js-portfolio/travel-dart/privacy.html` |

## 준비물

- Node.js 24 이상 (Capacitor 9 요구 사항)
- 안드로이드: Android Studio (JDK 21 포함)
- iOS: macOS + Xcode

## 자주 쓰는 명령

```bash
npm install          # 처음 한 번
npm run sync         # ../travel-dart → www/ 복사 후 안드로이드·iOS에 반영
npm run android      # Android Studio 열기
npm run ios          # Xcode 열기
npm run assets       # resources/icon*.png 로 앱 아이콘·스플래시 다시 만들기
```

웹 파일(`../travel-dart`)에서 글자를 바꿨다면 먼저 `../travel-dart/tools/subset-fonts.sh` 로 글꼴을 다시 줄여 주세요.
`sw.js` 의 `VERSION` 도 올려야 웹 사용자에게 새 파일이 가요.

## 빌드 확인 (GitHub Actions)

`travel-dart/**` 나 `travel-dart-app/**` 를 푸시하면 `.github/workflows/travel-dart-android.yml` 이
디버그 APK를 빌드해서 Actions 아티팩트(`travel-dart-debug-apk`)로 올려요.
내려받아 휴대폰에 설치하면 바로 시험해 볼 수 있어요. (설정에서 ‘출처를 알 수 없는 앱’ 허용 필요)

## 구글 플레이에 올리기

1. **업로드 키 만들기** (한 번만, 잃어버리면 안 돼요. 저장소에 올리지 마세요.)
   ```bash
   keytool -genkey -v -keystore travel-dart-upload.jks -alias upload -keyalg RSA -keysize 2048 -validity 10000
   ```
2. Android Studio → **Build › Generate Signed App Bundle / APK** → Android App Bundle → 위 키로 서명 → `release`.
3. [Play Console](https://play.google.com/console)에서 앱 만들기 → 아래 ‘스토어 문구’ 붙여 넣기.
4. 데이터 보안 양식: **수집하는 데이터 없음**, **공유하는 데이터 없음**
   (위치는 기기 안에서만 쓰고 밖으로 보내지 않음).
5. 콘텐츠 등급 설문 → 전체이용가 예상. 광고 없음.
6. 그래픽: 아이콘 512×512 (`../travel-dart/icons/icon-512.png`),
   그래픽 이미지 1024×500, 휴대폰 스크린샷 2장 이상 (`../travel-dart/icons/screen-phone.png` 등).
7. 새 개인 개발자 계정은 **비공개 테스트(테스터 12명 이상, 14일)** 를 거쳐야 프로덕션에 올릴 수 있어요.
8. 버전을 올릴 때는 `android/app/build.gradle` 의 `versionCode` 와 `versionName` 을 같이 올려요.

## 앱 스토어(iOS)에 올리기

1. macOS 에서 `npm install && npm run sync && npm run ios`.
2. Xcode → App 타깃 → Signing & Capabilities 에서 팀 선택, 번들 ID `io.github.dongbacterium.traveldart`.
3. Product › Archive → Distribute App → App Store Connect.
4. App Store Connect 의 ‘앱 개인정보’: **데이터를 수집하지 않음**.
5. 심사 안내 4.2(최소 기능) 때문에 ‘웹사이트를 감싼 앱’은 거절될 수 있어요.
   여행다트는 오프라인 지도·기록·찜·위치 기반 거리 조건이 기기 안에서 돌아가는 점을 심사 메모에 적어 주세요.

## 스토어 문구 (붙여 넣기용)

**짧은 설명 (80자 이내)**

> 어디 갈지 고민될 땐 지도에 다트를 던져요. 전국 어디든 랜덤 여행지를 골라 줘요.

**자세한 설명**

> 이번 여행, 어디로 갈까요? 고민될 땐 여행다트!
>
> 한반도 지도에 다트를 던지면 전국 250여 개 시·군·구 가운데 여행지 한 곳을 골라 줘요.
> ‘놀 동네’로 바꾸면 오늘 놀러 갈 동네(동·읍)를 콕 집어 줘요.
> 가 본 적 없는 곳을 만나는 재미가 있어요.
>
> ● 조건 고르기 — 지역(수도권·강원·충청·전라·경상·제주), 출발지에서의 거리(당일치기·1박 2일·멀리), 섬 빼기
> ● 한눈에 보는 지역 정보 — 어디쯤인지, 차로 얼마나 걸리는지, 분위기, 넓이, 가 볼 곳과 먹을 것
> ● 지도 누르기 — 궁금한 곳을 누르면 그곳 정보를 바로 보여 줘요
> ● 바로 길찾기 — 카카오맵·네이버 지도로 한 번에 열기
> ● 기록과 찜 — 던진 곳을 모아 보고, 마음에 드는 곳은 찜해 두기
> ● 친구에게 공유 — 링크 하나로 같은 곳을 보여 주기
>
> 회원 가입도, 광고도 없어요. 기록은 내 기기에만 저장돼요.
>
> 지도 © 통계청 SGIS·admdongkor (CC BY 4.0), Natural Earth

**카테고리**: 여행 및 지역정보 · **키워드**: 랜덤 여행, 여행지 추천, 국내 여행, 다트, 당일치기, 지도

## 저작권

- 행정구역 경계: 통계청 SGIS 자료를 가공한 [vuski/admdongkor](https://github.com/vuski/admdongkor) (CC BY 4.0) — 앱 안 ‘도움말’과 지도 하단에 출처 표시
- 바다·주변 나라: [Natural Earth](https://www.naturalearthdata.com) (퍼블릭 도메인)
- 글꼴: Jua (SIL OFL 1.1), Pretendard (SIL OFL 1.1)

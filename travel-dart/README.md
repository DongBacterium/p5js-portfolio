# 여행다트 🎯

한반도 지도에 다트를 던져 다음 국내 여행지를 랜덤으로 골라 주는 웹사이트예요.
빌드 도구 없이 정적 파일만으로 돌아가고, 홈 화면에 설치(PWA)하거나 앱(`../travel-dart-app`)으로 감쌀 수 있어요.

## 기능

- 두 가지 고르기
  - **여행지** (시·군·구): 땅 넓이에 비례해 공정하게 떨어지는 다트
  - **놀 동네** (동·읍): 조건 안의 동네를 똑같은 확률로 하나 콕
- 조건: 지역(권역·시도), 출발지에서의 거리(가까이·당일치기·1박 2일·멀리), 배 타야 하는 작은 섬 빼기,
  한 번 나온 곳 빼기
- 결과를 한눈에: 어디쯤(가까운 도시 기준 + 시도·시군구 안 위치), 가는 길(군청·시내 또는 동 가운데까지 차로 어림 시간), 분위기, 넓이·구성,
  가 볼 곳·먹을 것, 카카오맵·네이버 지도 바로 열기
- 지도 아무 곳이나 누르면 그곳 정보, 기록·찜, 공유 링크(`?at=위도,경도`, 놀 동네는 `&u=dong`)
- 오프라인에서도 열림(서비스 워커), 접근성 점검(axe) 위반 0건

## 로컬에서 열기

```bash
cd travel-dart
python3 -m http.server 8000
# http://localhost:8000 열기 (파일로 바로 열어도 되지만 서비스 워커는 http 에서만 켜져요)
```

## 파일 구성

| 경로 | 내용 |
| --- | --- |
| `index.html`, `css/style.css` | 화면 |
| `js/geo.js` | 투영, 지도 데이터 풀기, 뽑기, 지역 정보 계산 |
| `js/mapview.js` | 캔버스 지도, 다트 애니메이션, 터치·마우스 |
| `js/app.js` | 화면 흐름, 조건, 기록, 공유 |
| `assets/data/mapdata.js` | 행정구역 경계 (자동 생성) |
| `assets/data/places.js` | 시군구별 가 볼 곳·먹을 것 |
| `assets/fonts/*` | 쓰는 글자만 남긴 글꼴 (자동 생성) |
| `sw.js`, `manifest.webmanifest`, `icons/` | 설치·오프라인 |
| `tools/` | 데이터·글꼴 만드는 스크립트 |

## 고친 뒤 할 일

1. 화면 글자를 바꿨다면 글꼴 다시 줄이기 (Python `fonttools`, `brotli` 필요):
   ```bash
   tools/subset-fonts.sh Jua-Regular.ttf Pretendard-Regular.woff2 Pretendard-Bold.woff2
   ```
2. `sw.js` 의 `VERSION` 과 `index.html` 의 버전 표시 올리기.
3. 앱에도 넣으려면 `cd ../travel-dart-app && npm run sync`.

## 지도 데이터 다시 만들기

```bash
# 준비: vuski/admdongkor 의 최신 행정동 GeoJSON, Natural Earth 10m 육지·국경, mapshaper(npm)
SIMPLIFY_M=150 node tools/build-map-data.js adm.geojson ne10.geojson assets/data/mapdata.js
```

다리·방조제로 이어진 섬 목록(`BRIDGED`)은 새 연륙교가 생기면 추가해 주세요.

## 배포

- **GitHub Pages**: 저장소 Pages 가 `main` 브랜치를 쓰면, 이 폴더가 `main` 에 합쳐지는 순간
  `https://dongbacterium.github.io/p5js-portfolio/travel-dart/` 로 열려요.
- **앱**: `../travel-dart-app/README.md` 참고 (안드로이드 APK 는 GitHub Actions 가 자동으로 빌드).

## 출처

- 행정구역 경계: 통계청 SGIS 자료를 가공한 [vuski/admdongkor](https://github.com/vuski/admdongkor) (CC BY 4.0)
- 바다·주변 나라: [Natural Earth](https://www.naturalearthdata.com) (퍼블릭 도메인)
- 글꼴: [Jua](https://github.com/google/fonts/tree/main/ofl/jua), [Pretendard](https://github.com/orioncactus/pretendard) (SIL OFL 1.1)

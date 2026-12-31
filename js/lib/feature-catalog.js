// === js/lib/feature-catalog.js ===
// 권한 기능 카탈로그 — 권한을 메뉴 '이름'이 아니라 바뀌지 않는 기능 ID 로 다룬다(권한 개편, 2026-10-19).
// 저장(mainConfig perm*)·규칙(hasFeature)·화면 코드는 모두 id 만 본다. label 은 표시용이라 바꿔도 권한이 안 끊긴다.
//
// 메뉴와의 관계(설계 2.3 A안): 메뉴 표(js/menu-catalog.js MENU_TARGETS)·하위 목적지(js/app-shell-data.js SUB_DESTINATIONS)는
//   그대로 두고, 여기서 menu·page·sub 로 **참조**한다. 1:1 인지는 tests/feature-catalog.test.js 가 지킨다.
// ※ 순수 모듈(의존은 같은 lib 의 상수 파일 mibal2-mode.js 하나). 관리자 페이지·대시보드·셸·(다음 단계) 페이지 가드가 같이 쓴다.
//
// 항목 형식
//   id        바뀌지 않는 키
//   label     표시 이름
//   group     관리 화면 묶음(FEATURE_GROUPS)
//   kind      'page'(파일 입장) | 'action'(대시보드 사이드바 동작 버튼) | 'sub'(페이지 안 하위 화면) | 'func'(페이지 안 기능)
//   page      page: 이 파일 입장 / action·sub·func: 소속 파일
//   menu      page·action: 메뉴 이름(MENU_TARGETS) — 옛 권한(memberMenuAccess) 변환·action 연결용
//   menuAliases  page: 예전 기본 메뉴 이름. 저장된 dashboardMenu·memberMenuAccess 의 옛 이름도 같은 기능으로 잇고,
//             같은 링크의 메뉴는 보이는 이름만 menu 로 바꾼다(menu-catalog.js withBuiltinMenus). 저장 값은 그대로 둔다.
//   sub       sub: SUB_DESTINATIONS 의 hash 목록
//   danger    0 | 1 | 2 (2 = 되돌리기 어려움 — 덮어쓰기·삭제·마감)
//   rule      'yes' | 'partial' | 'no' — Firestore 규칙으로도 막는가(관리 화면 표시용. 규칙은 4·7단계에서 게시)
//   grantable false = 관리자 전용(역할·예외로 줘도 무시)
//   legacyAdminOnly  옛 ADMIN_ONLY_* 범위 — 옛 권한을 끌어올 때 일반 직원에게 주지 않는다(예전에도 화면이 막고 있었다)
//   needs     켤 때 같이 켜고, 그 입장을 끄면 같이 꺼지는 기능 id(다른 묶음에 있어 빠뜨리기 쉬운 것만)
//             데이터 관리 화면 기능은 전부 needs 'data.view' 다(2026-12-28)
//   editOf    func: 이 기능이 '편집'인 입장 기능 id(권한 개편 2, 2026-11-30 — 보기/편집 나누기).
//             편집이 있으면 보기도 있다(관리 화면 모델이 같이 켜고 끈다). permSchema 2 전에 저장된 권한은
//             perm.js upgradeIds 가 '입장이 있으면 편집도'로 끌어올린다(예전엔 들어가면 다 고칠 수 있었다).

import { MIBAL2_LIVE, MIBAL2_MENU_NAME, MIBAL2_TRIAL_MENU_NAME, MIBAL2_LIVE_MENU_NAME, MIBAL2_OLD_MENU_NAME, MIBAL2_OLD_PLAIN_MENU_NAME, MIBAL2_OLD_RETIRED_MENU_NAME } from './mibal2-mode.js?v=1dd1153363a5-6723d239';
import { TASK } from './task-ids.js?v=9c41e71742ef-83b1f46d';

export const FEATURE_GROUPS = [
    { id: 'dash',       label: '대시보드' },
    { id: 'data',       label: '데이터 관리' },
    { id: 'returns',    label: '교환반품 스캔' },
    { id: 'staffsale',  label: '직원출고 스캔' },
    { id: 'location',   label: '로케이션 관리' },
    { id: 'china',      label: '중국제작 부족수량 관리' },
    { id: 'scan',       label: '입고 스캐너' },
    { id: 'products',   label: '상품 관리' },
    { id: 'supplies',   label: '비품 관리' },
    { id: 'worktime',   label: '출퇴근 기록표' },
    { id: 'calculator', label: '통합 계산기' },
    { id: 'manual',     label: '업무 매뉴얼' },
    { id: 'approval',   label: '기안서' },
    { id: 'ship',       label: '플랫폼 출고' },
    { id: 'admin',      label: '관리자' }
];

const F = (id, label, group, kind, page, extra = {}) => ({
    id, label, group, kind, page,
    menu: null, sub: [], danger: 0, rule: 'no', grantable: true, legacyAdminOnly: false, editOf: null,
    ...extra
});

export const FEATURES = [
    // 대시보드 — index.html 입장 자체는 막지 않는다(로그인 화면이 여기 있다). dash.view 는 사이드바 '대시보드' 항목이다.
    F('dash.view',     '대시보드',            'dash', 'page',   'index.html', { menu: '대시보드' }),
    F('dash.quantity', '오늘 처리량 입력',    'dash', 'action', 'index.html', { menu: '오늘 처리량 입력', danger: 1 }),
    F('dash.leave',    '내 연차·근태관리',    'dash', 'action', 'index.html', { menu: '내 연차관리' }),   // 보이는 이름 2026-11-04 — menu(저장 이름)는 그대로
    F('dash.endShift', '업무 마감',           'dash', 'action', 'index.html', { menu: '업무 마감', danger: 2, legacyAdminOnly: true }),
    // 상품재작업 매니저(2026-12-03) — 대시보드·데이터 관리에서 여는 창. 보기(목록·이력)와 편집(등록·수정·상태)을 나눈다. 삭제·목록 설정은 관리자만(기능 id 없음)
    //   새 기능이라 옛 권한에서 끌어올 때 직원에게 저절로 주지 않는다(legacyAdminOnly) — 관리자가 역할·예외로 준다
    F('dash.rework',     '상품재작업 매니저(보기)',              'dash', 'func', 'index.html', { legacyAdminOnly: true }),
    F('dash.reworkEdit', '상품재작업 편집(등록·수정·진행·완료)', 'dash', 'func', 'index.html', { editOf: 'dash.rework', rule: 'yes', legacyAdminOnly: true }),
    // 직원출고(2026-12-24) — 직원이 산 자사 상품의 금액(원가 + 부가세 10%)·구매자(이름·부서)를 정리하는 화면(staff-sale.html). 보기·쓰기를 나누지 않는다.
    //   단가로 원가를 거꾸로 알 수 있어 읽기도 규칙이 막는다. 원가 자동 채움은 location.cost 도 있어야 한다(없으면 단가 직접 입력). 직원에게 저절로 주지 않는다(legacyAdminOnly)
    //   지난 기록 보기·고치기·삭제는 데이터 관리 '직원출고 이력'(data.staffSale)도 함께 있어야 한다(2026-12-28 — 입력 권한만으로는 데이터 관리에 아무 화면도 안 보인다)
    F('dash.staffSale',  '직원출고 스캔(입력·저장, 금액으로 원가를 알 수 있음 / 지난 기록 보기·고치기는 데이터 관리의 직원출고 이력도 함께)', 'staffsale', 'func', 'staff-sale.html', { danger: 2, rule: 'yes', legacyAdminOnly: true }),
    // 교환반품 불량 기록(2026-12-10) — 휴대폰 스캔 화면(퀵메뉴로 연다). 보기(목록·엑셀 받기)와 편집(스캔 기록·수량 고치기)을 나눈다.
    //   2026-12-14 입고·불량을 한 화면 return-scan.html(교환반품 스캔)로 합쳐 이름을 바꿨다 — id 는 그대로(역할에 준 권한·규칙이 그대로 이어지게).
    //   사유 목록 설정·줄 지우기는 관리자만(기능 id 없음). 새 기능이라 직원에게 저절로 주지 않는다(legacyAdminOnly) — 관리자가 역할·예외로 준다
    F('dash.defect',     '교환반품 스캔(보기)', 'returns', 'func', 'return-scan.html', { legacyAdminOnly: true }),
    F('dash.defectEdit', '교환반품 편집(입고·불량 기록 / 이력 보기와 함께면 지난 기록 고치기·수선 진행·택배사 목록 올리기)', 'returns', 'func', 'return-scan.html', { editOf: 'dash.defect', rule: 'yes', legacyAdminOnly: true }),

    // 데이터 관리(history.html) — 옛 권한에서는 관리자 전용이었다(app.js 가 버튼을 숨겼다)
    //   2026-12-28 화면마다 기능 하나(사용자 요청). 옛 id 는 한 화면만 뜻하게 남기고 나머지를 새 id 로 나눴다 — 이미 준 권한은 SPLIT_V3(아래)로 이어진다.
    //   화면 기능은 모두 needs 'data.view': 켜면 입장도 켜고 입장을 끄면 같이 끈다. 화면 ↔ 기능 표는 js/history-sections.js SECTION_FEATURES.
    //   서버 규칙으로도 막는 것은 직원출고·교환반품뿐이다(나머지 기록은 등록 직원이 읽는 자료라 화면에서만 가린다 — rule 'no').
    F('data.view',     '데이터 관리 입장',    'data', 'page', 'history.html', { menu: '데이터 관리', legacyAdminOnly: true }),
    // 운영 리포트(2026-11-05 통합): 요약·생산성·인력 탭 = data.analysis, 비용·보고서(결산)·상세 표·업무 담당 변화 = data.reports. '운영 리포트' 자체(tab=ops)는 둘 중 하나로 열린다
    F('data.analysis', '운영 리포트(요약·생산성·인력)', 'data', 'sub', 'history.html', { legacyAdminOnly: true, needs: 'data.view',
        sub: ['tab=ops', 'tab=ops&sub=summary', 'tab=ops&sub=productivity', 'tab=ops&sub=staffing'] }),
    F('data.reports',  '운영 리포트 비용·보고서·상세 표·담당 변화', 'data', 'sub', 'history.html', { legacyAdminOnly: true, danger: 1, needs: 'data.view',
        sub: ['tab=ops', 'tab=ops&sub=productivity&detail=tables', 'tab=ops&sub=productivity&owner=1', 'tab=ops&sub=cost', 'tab=ops&sub=cost&settle=1'] }),
    F('data.personal', '개인 리포트', 'data', 'sub', 'history.html', { legacyAdminOnly: true, danger: 1, needs: 'data.view', sub: ['tab=rawdata&sub=personal'] }),
    F('data.forecast', '업무 예상',  'data', 'sub',  'history.html', { legacyAdminOnly: true, needs: 'data.view',
        sub: ['tab=forecast', 'tab=forecast&fview=today', 'tab=forecast&fview=plan', 'tab=forecast&fview=accuracy'] }),
    F('data.prediction', '물량 추세 예측', 'data', 'sub', 'history.html', { legacyAdminOnly: true, needs: 'data.view', sub: ['tab=prediction'] }),
    F('data.records',  '업무 이력', 'data', 'sub', 'history.html', { legacyAdminOnly: true, needs: 'data.view', sub: ['tab=rawdata&sub=work'] }),
    F('data.attendance', '근태 이력', 'data', 'sub', 'history.html', { legacyAdminOnly: true, needs: 'data.view', sub: ['tab=rawdata&sub=attendance'] }),
    F('data.inspection', '검수 이력', 'data', 'sub', 'history.html', { legacyAdminOnly: true, needs: 'data.view', sub: ['tab=rawdata&sub=inspection'] }),
    // 교환반품 이력·입고 이력(2026-12-23 data.records 에서 나눔, 2026-12-28 둘로 나눔) — 스캔 권한 없이도 이 기능만으로 열린다.
    //   서버 규칙 returnsRead 는 둘 중 하나면 읽기를 연다(이력 화면이 입고 기록도 읽는다) — 두 화면을 서로 가리는 것은 화면만이라 partial.
    F('data.returns',  '교환반품 이력(엑셀 받기)', 'data', 'sub', 'history.html', { legacyAdminOnly: true, rule: 'partial', needs: 'data.view', sub: ['tab=rawdata&sub=returns'] }),
    F('data.intake',   '교환반품 입고 이력(엑셀 받기·바코드 출력·택배사 목록 보기)', 'data', 'sub', 'history.html', { legacyAdminOnly: true, rule: 'partial', needs: 'data.view', sub: ['tab=rawdata&sub=intake'] }),
    // 직원출고 이력(2026-12-24) — 보기·엑셀. 고치기·삭제·재고 처리 표시는 dash.staffSale 도 있어야 한다(입력만 받은 사람에게는 이 화면이 안 보인다 — 2026-12-28)
    F('data.staffSale', '직원출고 이력(엑셀 받기 — 금액으로 원가를 알 수 있음)', 'data', 'sub', 'history.html', { legacyAdminOnly: true, danger: 2, rule: 'partial', needs: 'data.view',
        sub: ['tab=rawdata&sub=staffsale'] }),
    F('data.leave',    '연차 관리', 'data', 'sub', 'history.html', { legacyAdminOnly: true, needs: 'data.view', sub: ['tab=rawdata&sub=leave'] }),
    F('data.management', '경영 지표', 'data', 'sub', 'history.html', { legacyAdminOnly: true, danger: 1, needs: 'data.view', sub: ['tab=rawdata&sub=management'] }),
    F('data.milestones', '운영 마일스톤', 'data', 'sub', 'history.html', { legacyAdminOnly: true, needs: 'data.view', sub: ['tab=milestones'] }),
    F('data.editRecords',    '이력 기록 추가·수정·삭제', 'data', 'func', 'history.html', { legacyAdminOnly: true, danger: 2 }),
    F('data.editAttendance', '출퇴근·근태 수정',         'data', 'func', 'history.html', { legacyAdminOnly: true, danger: 2 }),
    // 운영 계획(예산·목표·월별 실적 입력) 편집 — 2026-11-30 새로 나눔(예전엔 관리자면 누구나). 입장(data.view)과 짝이 아니다
    F('data.planEdit',       '운영 계획 편집(예산·목표·월 실적)', 'data', 'func', 'history.html', { legacyAdminOnly: true, danger: 1 }),

    // 로케이션 관리
    F('location.view',       '로케이션 관리 입장',  'location', 'page', 'location.html', { menu: '로케이션 관리' }),
    F('location.refill',     '채우기 지시서(보기·체크·다시 만들기)', 'location', 'func', 'location.html', { danger: 1, rule: 'yes' }),
    F('location.locrec',     '변경 추천(보기·처리 표시·데이터 리스트 반영)', 'location', 'func', 'location.html', { danger: 1, rule: 'yes' }),
    F('location.upload',     '오늘 재고·영구 데이터 업로드',         'location', 'func', 'location.html', { danger: 2, rule: 'yes' }),
    F('location.dataUpload', '직진·주간·주문 분석 업로드, 분석 초기화', 'location', 'func', 'location.html', { danger: 2, rule: 'yes' }),
    F('location.incoming',   '입고 시트 동기화·반영',               'location', 'func', 'location.html', { danger: 1, rule: 'yes' }),
    F('location.bulkEdit',   '일괄 수정·개별 추가·선택 삭제',         'location', 'func', 'location.html', { danger: 2, rule: 'yes' }),
    F('location.settings',   '환경설정(추천·채우기 설정·열·툴팁·시트 주소·2층 용량)', 'location', 'func', 'location.html', { danger: 1, rule: 'yes' }),
    F('location.preassign',  '선지정·해제(모두 해제 포함)',          'location', 'func', 'location.html', { danger: 1, rule: 'partial' }),
    // 원가·공급가(이지어드민, ProductCost — 2026-12-18 사용자 결정): 받은 사람·관리자만 목록 열과 엑셀 받기에서 본다.
    //   로케이션 담당 역할에 저절로 들어가지 않게 LOCATION_ALL 에서 빼고, 옛 권한 끌어올리기에서도 주지 않는다(legacyAdminOnly).
    F('location.cost',       '원가·공급가 보기(로케이션 목록·엑셀, 부족수량 관리 열)',   'location', 'func', 'location.html', { danger: 2, rule: 'yes', legacyAdminOnly: true }),

    // 그 밖의 페이지
    // live 면 이름 뒤에 '(미사용)' — 옛 이름·뒤표기는 menuAliases 로 잇는다(되돌려도 저장된 이름이 끊기지 않게 양쪽 다)
    F('china.mibal',     MIBAL2_OLD_MENU_NAME,   'china',      'page', 'china-stock-goods.html', { menu: MIBAL2_OLD_MENU_NAME, danger: 1,
        menuAliases: ['중국제작 미발계산기', MIBAL2_LIVE ? MIBAL2_OLD_PLAIN_MENU_NAME : MIBAL2_OLD_RETIRED_MENU_NAME] }),   // 화면 용어 변경 2026-10-20 — 기존 계산기 페이지 안 제목은 그대로
    // 신규 단독 운영(live, js/lib/mibal2-mode.js) 때는 이름에서 '시험' 을 뺀다 — 예전 이름은 menuAliases 로 그대로 잇는다
    F('china.mibal2',    MIBAL2_MENU_NAME, 'china', 'page', 'china-mibal2.html', { menu: MIBAL2_MENU_NAME,
        menuAliases: MIBAL2_LIVE ? ['미발계산기(신규·시험)', MIBAL2_TRIAL_MENU_NAME] : ['미발계산기(신규·시험)', MIBAL2_LIVE_MENU_NAME] }),
    F('china.edit',      '부족수량관리 편집(출고일·갱신·작업 마감·초기화·입고확인 수정)', 'china', 'func', 'china-mibal2.html', { editOf: 'china.mibal2', danger: 2 }),
    F('scan.view',       '입고 스캐너',           'scan',       'page', 'scan.html',              { menu: '입고 스캐너', danger: 1 }),
    F('scan.edit',       '입고 스캐너 편집(전송·보류 해제·위치 기록)', 'scan', 'func', 'scan.html', { editOf: 'scan.view', danger: 1 }),
    F('products.view',   '상품 관리',             'products',   'page', 'products.html',          { menu: '상품 관리' }),
    F('products.edit',   '상품 관리 편집(메모·기본정보·원가 저장, 올리기)', 'products', 'func', 'products.html', { editOf: 'products.view', danger: 1 }),
    F('supplies.view',   '비품 관리',             'supplies',   'page', 'supplies.html',          { menu: '비품 관리' }),
    F('supplies.edit',   '비품 관리 편집(입출고·수정·발주)', 'supplies', 'func', 'supplies.html', { editOf: 'supplies.view', danger: 1 }),
    F('worktime.view',   '출퇴근 기록표',         'worktime',   'page', 'worktime.html',          { menu: '출퇴근 기록표' }),
    F('worktime.edit',   '출퇴근 기록표 편집(기록·인원·시급·별도수당)', 'worktime', 'func', 'worktime.html', { editOf: 'worktime.view', danger: 1 }),
    F('calculator.view', '통합 계산기',           'calculator', 'page', 'calculator/index.html',  { menu: '통합 계산기' }),
    F('calculator.edit', '통합 계산기 공용 설정 저장', 'calculator', 'func', 'calculator/index.html', { editOf: 'calculator.view' }),
    F('manual.view',     '업무 매뉴얼',           'manual',     'page', 'manual.html',            { menu: '업무 매뉴얼',
        menuAliases: ['업무 매뉴얼 및 도구'] }),   // 화면 이름 변경 2026-10-21('도구' 기능 삭제) — 저장된 dashboardMenu·memberMenuAccess 의 옛 이름은 그대로
    F('manual.edit',     '업무 매뉴얼 편집(작성·수정·삭제·사진)', 'manual', 'func', 'manual.html', { editOf: 'manual.view' }),
    // 기안서(2026-11-05) — 근태사유서·사유서·시말서 작성·제출, 관리자 결재. 남의 기안서 읽기·결재는 규칙(ApprovalDocs)이 막는다(입장은 화면만)
    F('approval.view',   '기안서',                'approval',   'page', 'approval.html',          { menu: '기안서', rule: 'partial' }),
    // 편집 = 작성·제출·회수·삭제·증빙 추가(관리자는 양식·기본 결재선). 결재(승인·반려·대결)는 편집과 따로 — 결재선에 든 사람이면 그대로(사용자 결정 2026-11-30)
    F('approval.edit',   '기안서 편집(작성·제출·회수·삭제, 관리자 양식)', 'approval', 'func', 'approval.html', { editOf: 'approval.view', rule: 'partial' }),
    // 플랫폼 출고(2026-11-10 웹 이식) — 직진배송·에이블리 1·2단계 파일 만들기 + 로케이션 실적(ZikjinData)·봉 수(integrations/zabPacks) 전송.
    //   전송·공용 설정(persistent_data/shipPlatformSettings) 쓰기는 규칙이 이 기능으로 막는다. 전송 켜기(transmit)는 관리자만(규칙). 입장은 화면만
    F('ship.platform',   '플랫폼 출고',           'ship',       'page', 'ship.html',              { menu: '플랫폼 출고', danger: 1, rule: 'partial' }),
    F('ship.edit',       '플랫폼 출고 편집(파일 만들기·전송·설정·원본)', 'ship', 'func', 'ship.html', { editOf: 'ship.platform', danger: 1, rule: 'partial' }),

    // 관리자 페이지 — 역할로 나눠 주지 않는다(mainConfig·adminPrivate 규칙이 isAdmin 이다)
    F('admin.view',      '설정·관리',             'admin',      'page', 'admin.html',             { menu: '설정·관리', grantable: false,
        menuAliases: ['관리자 페이지'] })   // 화면 이름 변경 2026-10-21 — 저장된 dashboardMenu·memberMenuAccess 의 옛 이름은 그대로
];

// 대시보드 사이드바의 '동작' 메뉴 이름(menu-catalog.js MENU_TARGETS kind 'action' 과 같아야 한다 — 테스트가 지킨다).
// 이 이름의 메뉴는 링크와 상관없이 **이름으로** 기능에 잇는다(셸도 이 이름이면 링크 대신 ACTION_LINKS 로 간다).
export const ACTION_MENU_NAMES = ['대시보드', '오늘 처리량 입력', '데이터 관리', '내 연차관리', '업무 마감'];

// 메뉴·권한 화면에서 없앤 기능(2026-11-13 사용자 지시) — 기능 id 는 남겨 저장된 권한·되돌리기가 깨지지 않게 하고, 보이는 곳에서만 뺀다.
//   기존 부족수량관리(china.mibal): 단독 운영(live)이면 메뉴(js/menu-catalog.js)·권한 표(js/admin-perm.js)에서 안 보인다. 화면 파일은 되돌리기용으로 남김
export const RETIRED_FEATURE_IDS = MIBAL2_LIVE ? ['china.mibal'] : [];

export const FEATURE_BY_ID = Object.fromEntries(FEATURES.map(f => [f.id, f]));
export const ALL_FEATURE_IDS = FEATURES.map(f => f.id);
export const GRANTABLE_IDS = FEATURES.filter(f => f.grantable).map(f => f.id);
// 보기/편집 짝(권한 개편 2) — EDIT_OF[편집 id] = 입장 id, EDIT_FOR[입장 id] = 편집 id
export const EDIT_OF = Object.fromEntries(FEATURES.filter(f => f.editOf).map(f => [f.id, f.editOf]));
export const EDIT_FOR = Object.fromEntries(FEATURES.filter(f => f.editOf).map(f => [f.editOf, f.id]));

// 데이터 관리 화면별로 나누기(permSchema 3, 2026-12-28) — 나누기 전에 저장된 권한에 왼쪽 id 가 있으면 오른쪽 화면도 있었다.
//   perm.js upgradeIds 가 역할·allow·deny·관리자 제한에 똑같이 더한다(관리자가 다시 저장하면 그 결과가 저장된다).
export const SPLIT_V3 = {
    'data.records':  ['data.attendance', 'data.inspection', 'data.leave'],
    'data.returns':  ['data.intake'],
    'data.forecast': ['data.prediction'],
    'data.reports':  ['data.personal', 'data.management', 'data.milestones']
};

// 권한 화면(js/admin-perm.js)에서 '데이터 관리' 묶음을 나눠 보이는 줄 — 화면 순서는 js/history-sections.js SECTION_GROUPS 와 같다. 입장(data.view)은 맨 위에 따로.
export const DATA_ROWS = [
    { title: '분석',      ids: ['data.analysis', 'data.reports', 'data.personal'] },
    { title: '예측·계획', ids: ['data.forecast', 'data.prediction'] },
    { title: '기록',      ids: ['data.records', 'data.attendance', 'data.inspection', 'data.returns', 'data.intake', 'data.staffSale', 'data.leave'] },
    { title: '보고',      ids: ['data.management', 'data.milestones'] },
    { title: '편집',      ids: ['data.editRecords', 'data.editAttendance', 'data.planEdit'], edit: true }
];

/** 예전 기본 메뉴 이름(menuAliases)이고 같은 페이지로 가는 메뉴면 지금 이름, 아니면 null. page = 링크 경로(linkPath). */
export const renamedMenuName = (name, page) => {
    const f = FEATURES.find(x => x.kind === 'page' && x.page === page && Array.isArray(x.menuAliases) && x.menuAliases.includes(name));
    return f ? f.menu : null;
};

export const isFeatureId = (id) => Object.prototype.hasOwnProperty.call(FEATURE_BY_ID, id);
export const featureLabel = (id) => (FEATURE_BY_ID[id] ? FEATURE_BY_ID[id].label : String(id));

/** 페이지 파일 → 그 파일 입장 기능 id(없으면 null). */
export const pageFeatureOf = (file) => {
    const f = FEATURES.find(x => x.kind === 'page' && x.page === file);
    return f ? f.id : null;
};

/** 페이지 입장 기능에 딸린 sub·func 기능 id 들(옛 권한 변환 때 '들어가면 다 할 수 있었다'를 옮긴다). */
export const childFeaturesOf = (pageId) => {
    const p = FEATURE_BY_ID[pageId];
    if (!p || p.kind !== 'page') return [];
    return FEATURES.filter(f => (f.kind === 'sub' || f.kind === 'func') && f.page === p.page).map(f => f.id);
};

/** 페이지 파일 + 주소 뒤 해시('#' 없이) → 그 하위 화면을 여는 기능 id 들(하나라도 있으면 열린다). 하위 기능이 없는 주소면 빈 목록.
 *  정확히 같은 것이 없으면 뒤쪽 '&칸=값' 을 하나씩 떼며 찾는다('tab=rawdata&sub=work&gran=day' → 업무 이력). */
export const subFeaturesOf = (page, hash) => {
    let h = String(hash || '').replace(/^#/, '');
    while (h) {
        const hit = FEATURES.filter(f => f.kind === 'sub' && f.page === page && f.sub.includes(h)).map(f => f.id);
        if (hit.length) return hit;
        const i = h.lastIndexOf('&');
        if (i < 0) break;
        h = h.slice(0, i);
    }
    return [];
};

// 역할 프리셋(설계 5.1 — 0단계 점검 결과로 확정, 2026-10-19). roleId 는 영문 고정, 이름은 관리 화면에서 바꿀 수 있다.
// 0단계: 재직 일반 9명 전원이 대시보드·중국제작 미발계산기를, 8명이 내 연차관리를 가졌고 매뉴얼·계산기는 0명이었다.
//   → 기본 직원은 '지금 다 가진 것'으로 잡았다(옛 권한에서 넘어올 때 예외가 가장 적고, 아무것도 새로 열리지 않게).
// bot 은 업무예상알림 프로필이 관리자라 지금은 쓰지 않지만 목록에는 남긴다(사용자 결정 8).
const LOCATION_ALL = FEATURES.filter(f => f.group === 'location' && f.id !== 'location.cost').map(f => f.id);   // 원가 보기는 따로 준다
const BASIC = ['dash.view', 'dash.leave', 'china.mibal'];
export const PRESET_ROLES = {
    basic:    { name: '기본 직원',         order: 1, features: [...BASIC] },
    refill:   { name: '채우기 담당',       order: 2, features: [...BASIC, 'location.refill'] },
    location: { name: '로케이션 담당',     order: 3, features: [...BASIC, 'dash.quantity', ...LOCATION_ALL] },
    inbound:  { name: '입고·중국 담당',    order: 4, features: [...BASIC, 'scan.view', 'scan.edit', 'products.view', 'products.edit', 'supplies.view', 'supplies.edit'] },
    // 2026-11-10 플랫폼 출고 웹 이식 — 기본 직원 + 플랫폼 출고. ⚠️ 역할을 이미 저장한 설정(mainConfig.permRoles)에는 저절로 생기지 않는다(관리 화면에서 추가)
    ship:     { name: '플랫폼 출고 담당',   order: 5, features: [...BASIC, 'ship.platform', 'ship.edit'] },
    bot:      { name: '자동화(시스템 계정)', order: 6, features: ['data.view', 'data.forecast', 'data.prediction'] }
};
export const DEFAULT_ROLE_ID = 'basic';

// 대시보드 '채우기' 업무 카드에서 지시서 창을 열 때 쓰는 업무(6단계). 업무 id 2단계(2026-10-30)부터 이름이 아니라 고정 id —
// 비교는 isTask(이름, REFILL_TASK, 설정)(js/task-names.js isT)로 해서 업무 이름을 바꿔도 버튼이 따라간다.
export const REFILL_TASK = TASK.fill;
// 대시보드 '로케이션 동선관리' 업무 카드의 [변경추천] 버튼(js/locrec-dash.js) — 같은 방식. 업무를 시작해도 창은 저절로 열지 않는다.
export const LOCREC_TASK = TASK.locroute;
// 대시보드 '직원출고' 업무 카드의 [직원출고 정리] 버튼(2026-12-24) — 관리자가 만든 일반 업무라 id 가 t_ 로 시작한다(운영 설정 mainConfig.taskIdNames).
// 이름을 바꿔도 따라가고, 업무를 지웠다 새로 만들면 id 가 달라져 버튼만 사라진다(퀵메뉴로는 계속 열린다).
export const STAFF_SALE_TASK = 't_k4mcylcr';

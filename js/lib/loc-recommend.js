// === js/lib/loc-recommend.js ===
// 로케이션 변경 추천 계산 — 서버(업무자동화\앱\로케이션추천, node 로 실행)가 쓴다. 화면의 수동 변경 계산 창은 2026-10-27 없앴다(화면은 SERVER_DEFAULTS 만 읽는다).
// 순수 ESM: DOM·window·Firebase 를 쓰지 않는다. import 는 ./mibal2-rows.js·./mibal2-calc.js·./loc-cards.js 만.
//
// 무엇이 어디서 왔나 (옛 location.js 수동 계산 — 사본은 tests/fixtures/loc-recommend-legacy.js):
//   makeRankers         ← 옛 단독 추천의 getZoneRank·getDongRank·getPosRank
//   baseLocsForCode     ← getBaseLocsForCode
//   scoreItems          ← 옛 단독 추천 1단계(점수). 수요(zgQty·wQty·trendVal)는 밖에서 넣는다(화면·서버가 다름)
//   emptySlots          ← 2단계(빈 자리) + 4단계(정렬: 동 > 위치 > 구역)
//   recommendSingle     ← 5·6단계(점수 1위부터 빈 자리 배정)
//   buildPairMap        ← 옛 페어 추천 2단계(신뢰 페어)
//   recommendPairs      ← 3~6단계(단독 결과 안에서 페어 묶기·파트너 재배정)
//   moveQtyOf           ← 이동수량(정상 합 - 비축 대표값) · reserveOf = 그 비축 대표값(행 reserve·reserve2, 2026-10-27)
// 회귀 테스트: tests/loc-recommend.test.js 가 tests/fixtures/loc-recommend-legacy.js(원래 코드 사본)와 결과를 비교한다.
//   옵션(zoneGuard·excludeTagged)을 끄면 원래 코드와 결과가 같아야 한다.
//
// 새로 더한 것(설계 로케이션추천_설계.md 3절):
//   zoneGuard     새 자리 구역 순위가 지금 자리보다 나쁘면(숫자가 크면) 더 좋은 자리로 보지 않는다
//   excludeTagged 예약(reserved)·당일지정/선지정(codeTag) 빈 자리를 빼고 추천한다(입고 추천과 같은 기준)
//   slotCost·recommendSwaps·selectPlan·frontShare·excelRows·normalizeLocs·runRecommend(서버 진입점)
//   routeMetrics·applyRows·simulateRoute — 동선 점수(0~100)·앞쪽 출고 비율, 오늘 목록을 모두 적용하면, 줄별 기여도(2026-10-26)
//   routeHeat — 구역 × 동 출고 격자(동선 효율 카드 열지도, metrics.routeHeat)
//   lowStockCodes — 재고 적은 상품 빼기(settings.lowStockOn, 기본 꺼짐 — 꺼져 있으면 출력이 예전과 같다. 2026-10-27)
//   sizeFits      — 칸 일치: 지금 자리에 칸수가 있으면 같은 칸수 자리로만(단독·페어 sizeMatch 옵션, 맞바꾸기는 늘. runRecommend 는 늘 켬. 2026-10-29)
//   라인 거리     — settings.routeModel 'line'(+ lineWeight, 기본 0.5)일 때만: 출발점 거리 = 동순위 + lineWeight·라인순번(A=0…),
//                   비용 = 출발점거리·P + 위치순위. 단독은 출발점 거리로 비교, 페어는 lineGap <= 1. settings.lineLayout 으로 라인 순서·먼 자리 지정. 칸이 없으면 예전과 같다(2026-10-29, 꺼진 채 — tools/route-compare.mjs 로 비교)
//   카드 모드     — priorities.cards(구역-동 카드 순서, ./loc-cards.js parseCards)가 맞을 때만(2026-11-03, 화면 저장 전엔 꺼진 채):
//                   비용 = (줄·P + 위치순위) / rowsPerDong, 단독은 줄이 더 앞이어야, 구역 등급은 '순위 있는 글자 0 / 나머지 99' 하나로 합친다.
//                   routeModel 'line' 은 무시(경고). cards 칸이 없으면 모든 계산·출력이 예전과 바이트 단위로 같다. 검사에 걸리면 옛 방식 + 경고 한 줄.
//                   서버 판정(로케이션추천\판정.py Where)이 같은 비용식을 따로 갖고 있다(계약 시험 tests\test_카드.py).
//   뒤로 보내기   — recommendBack(2026-11-10, settings.backOn === true 일 때만 — 서버 설정.json recommendBack, 꺼진 채 배포):
//                   앞쪽 영역(지표와 같은 frontByZone)의 덜 나가는 상품(하루 < backMaxDaily · 29~90일 전 출고 input.backHist > 0)을
//                   같은 구역 등급의 뒤쪽 빈 자리(1동 이상 뒤, 가장 뒤)로 하루 backPerDay 건까지. 출력 최상위 back 배열(켰을 때만) —
//                   plan·weekRows·metrics·동선 점수와 무관하고 maxRows·weeklyMoves 에 안 센다. 꺼져 있으면 출력이 예전과 바이트 단위로 같다.
//   막힌 자리     — input.blockSlots(2026-11-12, 서버 판정.block_slots — 오늘 화면 [처리함]이 '자리 막힘'으로 남긴 도착 자리)를 normalizeLocs 직후
//                   예약(reserved)으로 본다. 칸이 없으면 출력이 예전과 바이트 단위로 같고, 있으면 counts.blockSlots 만 더 붙는다.
//   '안 함' 붙잡기 — input.skipHold(2026-11-12, 서버 판정.hold_slots — '코드@자리'): '안 함'을 누른 상품은 그 자리에서 30일 옮기지 않는다.
//                   단독·페어(scored 에서 뺌)·맞바꾸기 H·L·뒤로 보내기 후보에서 뺀다(skipKeys 는 지금처럼 동선 점수에서만). 칸이 없으면 출력이 예전과 같다.
//   대신 자리     — pickAltTarget·prioritiesOf(2026-11-12, 화면 js/locrec-store.js): [처리함]이 도착 자리 문제로 막힌 단독 한 건을
//                   지금 자리 목록으로 recommendSingle 에 다시 넣는다(서버 단독과 같은 규칙 — 계약 시험 tests/locrec-alt.test.js).
//   칸수 무관     — input.sizeFree(2026-11-13, 서버 저장소.load_size_allow — 화면 표의 [칸수 무관 허용]이 쓴 locRecWork/sizeAllow 상품코드):
//                   그 상품만 칸 일치(sizeFits) 대신 '칸 바꾸기'(2026-11-19 sizeAllowed — (4)칸 → (2)칸, (2)칸 → (4)칸, 다른 칸은 무관) — 단독·페어 파트너·뒤로 보내기는 그 상품이 옮겨 갈 때, 맞바꾸기는 방향마다
//                   (H 가 L 자리로 갈 때는 H, L 이 H 자리로 갈 때는 L — 두 자리 모두 칸수가 있으면 결국 둘 다 허용이어야 한다).
//                   화면 대신 자리(pickAltTarget sizeFree)도 같다. 칸이 없거나 비면 출력이 예전과 바이트 단위로 같고, 있으면 counts.sizeFree 만 더 붙는다.
//   겹친 자리     — input.multiCodes(2026-12-03, 서버 입력.multi_codes — 한 피킹 자리에 상품이 여럿(Locations more 칸)인 자리의 대표·more 코드):
//                   그 상품들은 어디로도 옮기지 않는다 — 단독·페어(scored 에서 뺌)·맞바꾸기 H·L(excludeCodes)·뒤로 보내기(usedCodes) 모두.
//                   칸이 없거나 비면 출력이 예전과 바이트 단위로 같고, 있으면 counts.multiCodes 만 더 붙는다.
//
// ⚠️ 이 파일을 고치면 서버(로케이션추천)도 바로 바뀐다 — 서버는 배포본이 아니라 v.수정본 소스를 node 로 읽는다.

import { isEtcLocObj } from './mibal2-rows.js?v=30e12dd2ac3c-4e782542';
import { capacityFor } from './mibal2-calc.js?v=2d0e36a43bd4-e8c582c0';
import { parseCards, comboOf, isExcludedSlot, slotCard } from './loc-cards.js?v=436e88b31445-bac5ec02';

export { isEtcLocObj };

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const RANK_NONE = 99;

// ─────────────────────────────────────────────────────────────
// 기본 헬퍼
// ─────────────────────────────────────────────────────────────

/** 라인 순번 — 자리 id 첫 글자가 A~Z 면 글자 순번(A=0, B=1 …, 실제로 있는 라인인지와 무관), 아니면(★ 등) 0. */
export function lineIdxOf(locId) {
    const c = (locId || '').charAt(0).toUpperCase();
    return /^[A-Z]$/.test(c) ? c.charCodeAt(0) - 65 : 0;
}
const isLineZone = (locId) => /^[A-Z]$/.test((locId || '').charAt(0).toUpperCase());

/**
 * 자리 id → 라인 정보 {line: 라인 자리인가, idx: 라인 순번, far: 먼 자리인가, key: 라인 이름}.
 *   layout 없음: A~Z 글자 순번(lineIdxOf), 그 밖(★ 등)은 라인 아님(idx 0).
 *   layout {order: [접두어…], far: [접두어…]}: order 에서 가장 긴 접두어가 맞으면 그 순번, 아니면 far 접두어가 맞으면 먼 자리,
 *   둘 다 아니면(★·K 등) 라인 아님(idx 0 — 출발점 거리 = 동순위만). 접두어 비교는 대문자로.
 */
function lineResolver(layout) {
    if (!layout) {
        return (id) => {
            const line = isLineZone(id);
            return { line, idx: line ? lineIdxOf(id) : 0, far: false, key: (id || '').charAt(0).toUpperCase() };
        };
    }
    const up = (x) => String(x == null ? '' : x).toUpperCase();
    const order = layout.order.map((p, i) => ({ p: up(p), i })).filter(x => x.p).sort((a, b) => b.p.length - a.p.length || a.i - b.i);
    const far = (Array.isArray(layout.far) ? layout.far : []).map(up).filter(Boolean);
    return (id) => {
        const s = up(id);
        const hit = order.find(x => s.startsWith(x.p));
        if (hit) return { line: true, idx: hit.i, far: false, key: hit.p };
        const f = far.find(p => s.startsWith(p));
        if (f) return { line: false, idx: 0, far: true, key: f + '(먼)' };
        return { line: false, idx: 0, far: false, key: s.charAt(0) };
    };
}

/**
 * 구역·동·위치 순위 함수. 설정에 없으면 99. P = 위치 개수(자리 비용 계산용).
 * opt.routeModel 'line'(2026-10-29, 기본 꺼짐) — 라인 거리 모델: 출발점 거리 = 동순위 + lineWeight·라인순번.
 *   나란히 놓인 라인은 옆 라인 한 칸 = 같은 라인 동 lineWeight 칸(기본 0.5). 라인이 아닌 구역(★ 등)은 라인 거리 0.
 *   opt.lineLayout {order, far}: 라인 순서를 자리 id 접두어로 정한다(예 order ['Z-1-','A',…,'I'], far ['Z-']).
 *     far 자리 = 별도 공간 = 가장 먼 자리: 출발점 거리 farDist = 동 개수 + lineWeight·(라인 수 − 1) + 1(모든 라인 자리보다 멀다).
 *     어떤 상품도 far 자리로 옮기지 않는다(단독 빈 자리·페어 빈 자리·맞바꾸기 모두 제외).
 *   lineLayout 없으면 A~Z 글자 순번. routeModel 이 없거나 'dong' 이면 line=false — 모든 계산이 예전과 같다.
 */
export function makeRankers(priorities, opt) {
    const { routeModel, lineWeight, lineLayout } = opt || {};
    const pr = priorities || {};
    const zoneRank = (locId) => {
        const prefix = (locId || '').charAt(0).toUpperCase();
        const zones = pr.zones || {};
        for (let i = 0; i <= 3; i++) {
            if (zones[i] && zones[i].includes(prefix)) return i;
        }
        return RANK_NONE;
    };
    const dongRank = (dong) => {
        const str = (dong || '').toString().trim();
        const idx = pr.dongs.indexOf(str);
        return idx !== -1 ? idx : RANK_NONE;
    };
    const posRank = (pos) => {
        const str = (pos || '').toString().trim();
        const idx = pr.poses.indexOf(str);
        return idx !== -1 ? idx : RANK_NONE;
    };
    const P = Math.max(1, (pr.poses || []).length);
    const nDongs = (pr.dongs || []).length;
    const rk = { zoneRank, dongRank, posRank, P, nDongs };
    // 카드 모드(priorities.cards 가 맞을 때만) — 구역 등급은 순위 있는 글자 0 / 나머지 99, 비용은 줄(rowOf) 기준. 라인 모델은 쓰지 않는다
    if (pr.cards != null) {
        const pc = parseCards(pr);
        if (!pc.ok) {
            rk.cardErrors = pc.errors;
        } else {
            rk.cards = true;
            rk.rowOf = pc.rowOf;
            rk.U = pc.U;
            rk.nRows = pc.nRows;
            rk.dongOrder = pc.dongOrder;
            rk.zoneOrder = pc.zoneOrder;
            const ex = Array.isArray(pr.excludeCombos) ? pr.excludeCombos : [];
            rk.isExcluded = (slot) => isExcludedSlot(slot || {}, ex, pr.cards.order);
            rk.cardOrder = pr.cards.order;   // 자릿수 카드 판정용(카드 방식일 때만)
            rk.zoneRank = (locId) => (pc.letterRow((locId || '').charAt(0).toUpperCase()) === RANK_NONE ? RANK_NONE : 0);
            return rk;
        }
    }
    if (routeModel === 'line') {
        // 숫자·숫자 글자만 읽는다 — '', false, true, [] 는 기본 0.5
        const lw = typeof lineWeight === 'number' || (typeof lineWeight === 'string' && lineWeight.trim() !== '') ? Number(lineWeight) : NaN;
        rk.line = true;
        rk.lw = Number.isFinite(lw) && lw >= 0 ? lw : 0.5;
        const layout = lineLayout && Array.isArray(lineLayout.order) && lineLayout.order.length ? lineLayout : null;
        rk.layout = layout;
        rk.lineOf = lineResolver(layout);
        rk.lineIdx = (id) => rk.lineOf(id).idx;
        rk.isFar = (slot) => !!(slot && rk.lineOf(slot.id).far);
        rk.farDist = nDongs + rk.lw * Math.max(0, layout ? layout.order.length - 1 : 25) + 1;
        // 출발점 거리(동 단위, 순위 그대로 — 설정 없는 동은 99 라 맨 뒤). 먼 자리는 farDist 고정
        rk.startDist = (slot) => {
            const li = rk.lineOf(slot && slot.id);
            return li.far ? rk.farDist : dongRank(slot && slot.dong) + rk.lw * li.idx;
        };
    }
    return rk;
}

/**
 * 라인 모델에서 두 자리 사이 거리(동 단위) = |Δ동순위| + lineWeight·|Δ라인순번|. 페어 파트너 자리 고르기용.
 *   라인이 아닌 구역(★ 등)이 끼면 둘 다 라인 아님 + 같은 구역 글자일 때만 라인 거리 0, 아니면 Infinity. 먼 자리(far)가 끼면 Infinity.
 *   동순위가 한쪽이라도 99(설정 없음)면 같은 동 문자열일 때만 Δ동 0, 아니면 Infinity.
 */
export function lineGap(a, b, rk) {
    const za = (a.id || '').charAt(0).toUpperCase(), zb = (b.id || '').charAt(0).toUpperCase();
    const lineOf = rk.lineOf || lineResolver(null);
    const la = lineOf(a.id), lb = lineOf(b.id);
    if (la.far || lb.far) return Infinity;              // 먼 자리는 페어 자리로 쓰지 않는다
    let dl;
    if (la.line && lb.line) dl = rk.lw * Math.abs(la.idx - lb.idx);
    else if (!la.line && !lb.line && za === zb) dl = 0;
    else return Infinity;
    const da = rk.dongRank(a.dong), db = rk.dongRank(b.dong);
    let dd;
    if (da === RANK_NONE || db === RANK_NONE) {
        if ((a.dong || '').toString().trim() !== (b.dong || '').toString().trim()) return Infinity;
        dd = 0;
    } else dd = Math.abs(da - db);
    return dd + dl;
}

/** 피킹용 자리가 있으면 피킹용만, 없으면 전체(기타·SAM). */
export function baseLocsForCode(locs, code) {
    const all = locs.filter(d => d.code === code);
    const picking = all.filter(d => !isEtcLocObj(d));
    return picking.length > 0 ? picking : all;
}

/** 이동수량 = 그 코드 자리들의 정상재고 합 - 비축재고 대표값(칸마다 같은 값이 반복 저장돼 있어 합이 아니라 최댓값). */
export function moveQtyOf(locs, code) {
    let ts = 0, ts2 = 0;
    locs.forEach(d => { if (d.code === code) { ts += Number(d.stock || 0); ts2 = Math.max(ts2, Number(d.stock2f || 0)); } });
    return ts - ts2;
}

/** 비축재고 대표값 = 그 코드 자리들의 stock2f 최댓값(moveQtyOf 가 빼는 값과 같다). 결과 행 reserve·reserve2 칸(0 이면 칸 없음). */
export function reserveOf(locs, code) {
    let ts2 = 0;
    locs.forEach(d => { if (d.code === code) ts2 = Math.max(ts2, Number(d.stock2f || 0) || 0); });
    return ts2;
}

const optionOf = (locs, code) => {
    const base = baseLocsForCode(locs, code);
    const locData = base.find(d => d.option) || base[0];
    return (locData && locData.option) ? locData.option : '';
};

/**
 * 자리 칸수 = 자리에 저장된 angleSize 만(빈 값·숫자 0·false 는 ''). 업로드 원본(rawData)의 '칸수' 는 쓰지 않는다.
 *   location.js 데이터 리스트 엑셀 '로케이션1'(★★-003(4))과 runRecommend 행의 fromSize/toSize 가 같이 쓴다.
 */
export function angleSizeOf(loc) {
    const v = loc && loc.angleSize;
    return v ? String(v).trim() : '';
}

/** 칸수 비교용 값 — angleSizeOf 값을 숫자 모양이면 숫자로('04' → '4'), 아니면 그대로. */
const sizeKey = (loc) => {
    const s = angleSizeOf(loc);
    return /^\d+$/.test(s) ? String(Number(s)) : s;
};

/**
 * 칸 일치(2026-10-29) — 상품이 from 자리에서 to 자리로 옮겨 갈 수 있나.
 *   from 에 칸수가 있으면 to 칸수가 정확히 같아야 한다(to 칸수가 비어 있어도 안 됨). from 에 칸수가 없으면 제약 없음.
 */
export function sizeFits(fromLoc, toLoc) {
    const a = sizeKey(fromLoc);
    return !a || a === sizeKey(toLoc);
}

/**
 * 칸수 무관 상품코드 모음(2026-11-13) — 배열·Set → 앞뒤 빈칸을 뺀 코드 Set. 비었거나 모양이 다르면 null(= 칸 일치 그대로).
 */
export function sizeFreeSetOf(v) {
    if (!v) return null;
    const src = v instanceof Set ? [...v] : Array.isArray(v) ? v : [];
    const out = new Set();
    src.forEach(c => { const t = c == null ? '' : String(c).trim(); if (t) out.add(t); });
    return out.size ? out : null;
}
const isSizeFree = (set, code) => !!(set && code != null && set.has(String(code).trim()));

/**
 * 이 상품이 from 자리에서 to 자리로 갈 수 있나(칸 기준, 2026-11-19).
 *   칸수 무관 상품(sizeFree)이 아니면 sizeFits(같은 칸수). 칸수 무관 상품은 '칸 바꾸기' — 지금 (4)칸이면 (2)칸 자리로만, (2)칸이면 (4)칸 자리로만.
 *   지금 칸이 4·2 가 아니면(1·5·빈칸) 예전처럼 칸수를 보지 않는다.
 */
export function sizeAllowed(free, code, fromLoc, toLoc) {
    if (!isSizeFree(free, code)) return sizeFits(fromLoc, toLoc);
    const a = sizeKey(fromLoc), b = sizeKey(toLoc);
    if (a === '4') return b === '2';
    if (a === '2') return b === '4';
    return true;
}

/** ms → 그날 한국시간 00:00 의 ms */
export function kstMidnight(nowMs) {
    const t = Number(nowMs);
    return Math.floor((t + KST_OFFSET_MS) / DAY_MS) * DAY_MS - KST_OFFSET_MS;
}

/**
 * 서버용 정리 — 화면이 Locations 를 받을 때 하는 일(location.js 의 codeTag 자정 초기화)을 메모리에서만 한다.
 *   · codeTagAt 이 오늘(KST) 0시 전이면 codeTag 를 비운다(화면은 DB 도 지우지만 서버는 쓰지 않는다)
 *   · 숫자로 온 id·code 는 문자열로(화면 코드가 .trim() 을 부른다)
 * 원본 배열·객체는 바꾸지 않고 얕은 사본을 돌려준다.
 */
export function normalizeLocs(locs, nowMs = Date.now()) {
    const todayStart = kstMidnight(nowMs);
    return (locs || []).filter(d => d && typeof d === 'object' && d.id != null && d.id !== '').map(d => {
        const o = { ...d };
        o.id = String(o.id);
        if (typeof o.code === 'number') o.code = String(o.code);
        if (o.codeTag && o.codeTagAt && Number(o.codeTagAt) < todayStart) { o.codeTag = ''; o.codeTagAt = 0; }
        return o;
    });
}

// ─────────────────────────────────────────────────────────────
// 단독 추천
// ─────────────────────────────────────────────────────────────

/**
 * 상품 점수.
 * @param {object} a
 * @param {Array}  a.locs                 Locations 자리 목록(화면 originalData 와 같은 모양)
 * @param {Function|Object} a.demand      (code) => {name, zgQty, wQty, trendVal}  또는 {code: {...}}.
 *                                        객체로 주면 상품명은 자리(Locations) 이름 → demand.name → '알 수 없음' 순.
 * @param {{zikjin:number, weekly:number, trend:number}} a.ratios  합 100
 * @param {Object} [a.incomingTotalByCode] {code: 입고대기 합} — 0 보다 크면 대상에서 뺀다
 * @returns {Array} 점수 내림차순 [{code, name, score, currentLocs, zContrib, wContrib, tContrib, zgQty, wQty, trendVal}]
 */
export function scoreItems({ locs, demand, ratios, incomingTotalByCode }) {
    const inc = incomingTotalByCode || {};
    const dmOf = typeof demand === 'function' ? demand : (code) => {
        const dm = (demand && demand[code]) || {};
        const locItem = baseLocsForCode(locs, code)[0];
        return {
            name: (locItem && locItem.name) || dm.name || '알 수 없음',
            zgQty: Number(dm.zgQty) || 0, wQty: Number(dm.wQty) || 0, trendVal: Number(dm.trendVal) || 0
        };
    };
    const r = ratios || { zikjin: 60, weekly: 20, trend: 20 };

    const allCodes = new Set(
        locs
            .filter(d => d.code && d.code.trim() !== '' && d.code !== d.id)
            .filter(d => !(inc[d.code.trim()] > 0))
            .map(d => d.code.trim())
    );

    let maxZQty = 0;
    let maxWQty = 0;
    let maxTrend = 0;
    const itemDataList = [];

    allCodes.forEach(code => {
        const dm = dmOf(code);
        if (dm.zgQty > maxZQty) maxZQty = dm.zgQty;
        if (dm.wQty > maxWQty) maxWQty = dm.wQty;
        if (dm.trendVal > maxTrend) maxTrend = dm.trendVal;
        itemDataList.push({ code, name: dm.name, zgQty: dm.zgQty, wQty: dm.wQty, trendVal: dm.trendVal });
    });

    const scoredItems = [];
    itemDataList.forEach(item => {
        const zScore = maxZQty > 0 ? (item.zgQty / maxZQty) * 100 : 0;
        const wScore = maxWQty > 0 ? (item.wQty / maxWQty) * 100 : 0;
        const tScore = maxTrend > 0 ? (item.trendVal / maxTrend) * 100 : 0;
        const finalScore = (zScore * (r.zikjin / 100)) + (wScore * (r.weekly / 100)) + (tScore * (r.trend / 100));

        if (finalScore > 0) {
            // 피킹용이 메인 — 피킹용에 있으면 기타(T-01 등) 로케이션은 기준에서 제외
            const currentLocs = baseLocsForCode(locs, item.code).map(d => d.id);
            scoredItems.push({
                code: item.code,
                name: item.name,
                score: finalScore,
                currentLocs: currentLocs,
                zContrib: zScore * (r.zikjin / 100),
                wContrib: wScore * (r.weekly / 100),
                tContrib: tScore * (r.trend / 100),
                zgQty: item.zgQty, wQty: item.wQty, trendVal: item.trendVal
            });
        }
    });
    scoredItems.sort((a, b) => b.score - a.score);
    return scoredItems;
}

/**
 * 하루 출고 순서(settings.orderBy 'daily' — 2026-10-29~ 운영, 서버 설정.json node.orderBy. 고치면 06:40 추천이 바로 바뀐다) — scoreItems 대신. 점수 = 하루 출고(서버 basis, 지금 ew).
 *   자리·입고대기 조건은 scoreItems 와 같고, 대상 기준만 하루 출고 > 0(scoreItems 는 zg·w·trend 점수 > 0). 같은 값은 코드 순 → 결정적.
 *   켜면 행의 score 칸은 0~100 점수가 아니라 하루 출고량이다(운영에 켤 때 화면 표시도 같이 볼 것).
 *   채널(플랫폼·국내) 구분과 점수 반영 비율을 쓰지 않는다.
 */
export function scoreByDaily({ locs, daily, demand, incomingTotalByCode }) {
    const inc = incomingTotalByCode || {};
    const dmIn = demand || {};
    const codes = new Set(
        locs
            .filter(d => d.code && d.code.trim() !== '' && d.code !== d.id)
            .filter(d => !(inc[d.code.trim()] > 0))
            .map(d => d.code.trim())
    );
    const out = [];
    codes.forEach(code => {
        const v = Number((daily || {})[code]) || 0;
        if (!(v > 0)) return;
        const locItem = baseLocsForCode(locs, code)[0];
        const dm = dmIn[code] || {};
        out.push({
            code, name: (locItem && locItem.name) || dm.name || '알 수 없음', score: v,
            currentLocs: baseLocsForCode(locs, code).map(d => d.id),
            zgQty: Number(dm.zgQty) || 0, wQty: Number(dm.wQty) || 0, trendVal: Number(dm.trendVal) || 0
        });
    });
    out.sort((a, b) => (b.score - a.score) || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
    return out;
}

const isTagged = (d) => !!d.reserved || !!(d.codeTag && String(d.codeTag).trim() !== '');
// comboOf(자리 → 'A-1' 조합 이름)는 ./loc-cards.js 에 있다(카드 이름과 같은 규칙)

/**
 * 빈 자리(상품·상품명 없음, 선지정 아님, 기타 아님, 제외 조합 아님) → 동 > 위치 > 구역 순 정렬.
 * @param {{excludeTagged?: boolean, rankers?: object}} [opt]  excludeTagged: 예약·당일지정·선지정 태그 자리도 뺀다
 */
export function emptySlots(locs, priorities, { excludeTagged = false, rankers } = {}) {
    const rk = rankers || makeRankers(priorities);
    const excludeCombos = (priorities && priorities.excludeCombos) || [];
    const emptyLocs = locs.filter(d => {
        const hasContent = (d.code && d.code !== d.id && d.code.trim() !== "") || (d.name && d.name.trim() !== "");
        if (hasContent || d.preAssigned) return false;
        if (excludeTagged && isTagged(d)) return false;
        // 기타(비축·샘플·SAM)는 실제 피킹 랙이 아니므로 이동 추천 대상에서 제외
        if (isEtcLocObj(d)) return false;
        if (isExcludedSlot(d, excludeCombos, rk.cardOrder)) return false;
        return true;
    });
    if (rk.cards) {
        // 카드 모드: 줄 → 위치 순(순위 99 는 그대로라 맨 뒤). 같으면 원래 순서(안정 정렬)
        emptyLocs.sort((a, b) => (rk.rowOf(a) - rk.rowOf(b)) || (rk.posRank(a.pos) - rk.posRank(b.pos)));
        return emptyLocs;
    }
    if (rk.line) {
        // 라인 모델: 비용(출발점 거리·P + 위치순위, 순위 99 는 그대로라 맨 뒤) → 구역 순. 같으면 원래 순서(안정 정렬)
        const costL = (d) => rk.startDist(d) * rk.P + rk.posRank(d.pos);
        emptyLocs.sort((a, b) => (costL(a) - costL(b)) || (rk.zoneRank(a.id) - rk.zoneRank(b.id)));
        return emptyLocs;
    }
    emptyLocs.sort((a, b) => {
        const dRankA = rk.dongRank(a.dong);
        const dRankB = rk.dongRank(b.dong);
        if (dRankA !== dRankB) return dRankA - dRankB;
        const pRankA = rk.posRank(a.pos);
        const pRankB = rk.posRank(b.pos);
        if (pRankA !== pRankB) return pRankA - pRankB;
        return rk.zoneRank(a.id) - rk.zoneRank(b.id);
    });
    return emptyLocs;
}

/**
 * 단독 추천 — 점수 1위부터, 정렬된 빈 자리 중 '더 좋은' 첫 자리를 배정한다.
 *   mode 'dong': 새 자리 동이 더 앞이어야 한다 / 'pos': 같은 동 안에서 위치가 더 앞이어야 한다.
 *   zoneGuard: 위 조건에 더해 새 자리 구역 순위 <= 지금 구역 순위.
 *   sizeMatch: 지금 자리에 칸수가 있으면 같은 칸수 빈 자리만(sizeFits). 맞는 자리가 없으면 그 상품은 noBetter 로 건너뛴다.
 *   sizeFree: 칸수 무관 상품코드(배열·Set, 2026-11-13) — 그 상품만 sizeMatch 를 건너뛴다. 없으면 예전 그대로.
 * @returns {{recs: Array, ctx: {emptyLocs, usedEmptyKeys: Set, rankers, locById}, skipped: {noLoc, noBetter}}}
 *   recs[i] = {code, name, option, score, currentLocs(지금 자리 id), targetLoc, currentInfo, targetInfo, target(빈 자리 객체), item(점수 행), moveQty}
 */
export function recommendSingle({ locs, scored, priorities, mode = 'dong', limit = 10, zoneGuard = false, excludeTagged = false, sizeMatch = false, rankers, sizeFree }) {
    const rk = rankers || makeRankers(priorities);
    const free = sizeFreeSetOf(sizeFree);
    const emptyLocs = emptySlots(locs, priorities, { excludeTagged, rankers: rk });
    const limitVal = Number(limit) || 0;

    const byId = new Map();
    locs.forEach(d => { if (!byId.has(d.id)) byId.set(d.id, d); });   // = originalData.find(d => d.id === locId)

    const isBetterSlot = (slotInfo, currentInfo) => {
        if (zoneGuard && slotInfo.zoneRank > currentInfo.zoneRank) return false;
        if (rk.cards) {
            // 카드 모드: 'dong' = 줄이 더 앞이어야 / 'pos' = 같은 줄 안에서 위치가 더 앞이어야.
            // 제외 카드(excludeCombos) 자리에 있는 상품은 줄이 없어 옮기지 않는다(동선 점수 계산에서도 빠지는 자리)
            if (currentInfo.excl) return false;
            if (mode === 'pos') return slotInfo.row !== RANK_NONE && slotInfo.row === currentInfo.row && slotInfo.posRank < currentInfo.posRank;   // 미지정(99)끼리는 같은 줄이 아니다
            return slotInfo.row < currentInfo.row;
        }
        if (mode === 'pos') {
            if (slotInfo.dongRank !== currentInfo.dongRank) return false;
            return slotInfo.posRank < currentInfo.posRank;
        }
        if (rk.line) return !slotInfo.far && slotInfo.dist < currentInfo.dist;   // 라인 모델: 출발점 거리가 더 가까워야 · 먼 자리로는 안 보냄
        return slotInfo.dongRank < currentInfo.dongRank;
    };
    // 라인 모델일 때만 dist(출발점 거리), 카드 모드일 때만 row(줄) 칸을 붙인다 — 둘 다 꺼져 있으면 정보 모양이 예전 그대로
    const withDist = (info, slot) => {
        if (rk.cards) { info.row = rk.rowOf(slot); if (rk.isExcluded(slot)) info.excl = true; }
        if (rk.line) { info.dist = rk.startDist(slot); if (rk.isFar(slot)) info.far = true; }
        return info;
    };
    const getLocInfo = (locId) => {
        const locData = byId.get(locId);
        if (!locData) return null;
        return withDist({
            id: locId,
            dongRank: rk.dongRank(locData.dong),
            posRank: rk.posRank(locData.pos),
            zoneRank: rk.zoneRank(locId),
            dong: (locData.dong || '').toString().trim()
        }, { id: locId, dong: locData.dong });
    };
    const getEmptyLocInfo = (eLoc) => withDist({
        id: eLoc.id,
        dongRank: rk.dongRank(eLoc.dong),
        posRank: rk.posRank(eLoc.pos),
        zoneRank: rk.zoneRank(eLoc.id),
        dong: (eLoc.dong || '').toString().trim()
    }, eLoc);
    const slotInfos = emptyLocs.map(getEmptyLocInfo);

    const recs = [];
    let skipNoCurrentLoc = 0;
    let skipNoBetterSlot = 0;
    const usedEmptyKeys = new Set();

    for (let i = 0; i < scored.length; i++) {
        if (limitVal > 0 && recs.length >= limitVal) break;
        const item = scored[i];
        const currentLocId = item.currentLocs && item.currentLocs[0];
        if (!currentLocId) { skipNoCurrentLoc++; continue; }
        const currentInfo = getLocInfo(currentLocId);
        if (!currentInfo) { skipNoCurrentLoc++; continue; }

        const curLoc = byId.get(currentLocId);
        let found = -1;
        for (let j = 0; j < emptyLocs.length; j++) {
            if (usedEmptyKeys.has(emptyLocs[j].id)) continue;
            if (sizeMatch && !sizeAllowed(free, item.code, curLoc, emptyLocs[j])) continue;   // 칸수 무관 상품은 4↔2 칸 바꾸기
            if (isBetterSlot(slotInfos[j], currentInfo)) { found = j; break; }
        }
        if (found < 0) { skipNoBetterSlot++; continue; }

        const foundSlot = emptyLocs[found];
        usedEmptyKeys.add(foundSlot.id);
        recs.push({
            code: item.code,
            name: item.name,
            option: optionOf(locs, item.code),
            score: item.score,
            currentLocs: currentInfo.id,
            targetLoc: foundSlot.id,
            currentInfo,
            targetInfo: getEmptyLocInfo(foundSlot),
            target: foundSlot,
            item,
            moveQty: moveQtyOf(locs, item.code)
        });
    }

    return {
        recs,
        ctx: { emptyLocs, usedEmptyKeys: new Set(usedEmptyKeys), rankers: rk, locById: byId },
        skipped: { noLoc: skipNoCurrentLoc, noBetter: skipNoBetterSlot }
    };
}

// ─────────────────────────────────────────────────────────────
// 페어
// ─────────────────────────────────────────────────────────────

/**
 * 신뢰 페어 → {code: [{partner, weight}] (weight 내림차순, topK 개)}.
 *   lift = count·N / (cA·cB),  weight = lift·count.  count < minCount 또는 lift < minLift 면 버린다.
 *   서버(가중 집계)용 선택 필드: pair.rawCount 가 있으면 minCount 비교에 그것을 쓰고,
 *   minRecent > 0 이면 pair.recentCount >= minRecent 인 것만 남긴다. 둘 다 없으면 화면과 같다.
 * @param {{pairs: Array<{codeA, codeB, count, rawCount?, recentCount?}>, stats: Object<string,{count}>, N: number}} a
 */
export function buildPairMap({ pairs, stats, N, minCount = 5, minLift = 2, topK = 5, minRecent = 0 }) {
    const pairMap = {};
    const st = stats || {};
    (pairs || []).forEach(p => {
        const cA = (st[p.codeA] || {}).count || 0;
        const cB = (st[p.codeB] || {}).count || 0;
        if (cA === 0 || cB === 0) return;
        const lift = (p.count * N) / (cA * cB);
        const cnt = p.rawCount != null ? p.rawCount : p.count;
        if (cnt < minCount || lift < minLift) return;
        if (minRecent > 0 && !((p.recentCount || 0) >= minRecent)) return;
        const weight = lift * p.count;
        if (!pairMap[p.codeA]) pairMap[p.codeA] = [];
        if (!pairMap[p.codeB]) pairMap[p.codeB] = [];
        pairMap[p.codeA].push({ partner: p.codeB, weight: weight });
        pairMap[p.codeB].push({ partner: p.codeA, weight: weight });
    });
    for (const code in pairMap) {
        pairMap[code].sort((a, b) => b.weight - a.weight);
        pairMap[code] = pairMap[code].slice(0, topK);
    }
    return pairMap;
}

/**
 * 페어 추천 — 단독 추천 결과 안에서 묶는다. 위 순위(base)는 단독 자리 그대로, 파트너는 base 와 같은 동
 * (같은 구역 우선, 위치가 가까운 순)의 빈 자리로 다시 배정한다. 파트너 자리가 단독 자리와 같으면 내지 않는다.
 * sizeMatch: 파트너 지금 자리(ctx.locById 에서 찾음)에 칸수가 있으면 같은 칸수 빈 자리만(sizeFits). base 는 단독 자리 그대로라
 *   단독을 sizeMatch 로 만들었으면 이미 맞다. sizeFree(칸수 무관 상품코드)에 든 파트너는 칸수를 보지 않는다.
 * 카드 모드(ctx.rankers.cards)면 미지정 카드(줄 99) 빈 자리는 파트너 자리로 쓰지 않는다. 그 밖의 페어 규칙은 같다.
 * @param {{singleRecs: Array, ctx: {emptyLocs, usedEmptyKeys, rankers?, getPosRank?, locById?}, pairMap: Object, sizeMatch?: boolean}} a
 * @returns {Array<{baseItem, partnerItem, partnerNewSlot}>}
 */
export function recommendPairs({ singleRecs, ctx, pairMap, sizeMatch = false, sizeFree }) {
    const free = sizeFreeSetOf(sizeFree);
    const posRankOf = (ctx.rankers && ctx.rankers.posRank) || ctx.getPosRank;
    const locById = ctx.locById || new Map();
    const singleByCode = {};
    singleRecs.forEach((s, idx) => {
        singleByCode[s.code] = Object.assign({}, s, { singleRank: idx });
    });

    const matchedPairs = [];
    const usedCodes = new Set();
    const usedNewSlots = new Set();

    for (let i = 0; i < singleRecs.length; i++) {
        const base = singleRecs[i];
        if (usedCodes.has(base.code)) continue;

        const partners = pairMap[base.code] || [];
        if (partners.length === 0) continue;

        let foundPartner = null;
        for (let p = 0; p < partners.length; p++) {
            const partnerCode = partners[p].partner;
            if (usedCodes.has(partnerCode)) continue;
            if (!singleByCode[partnerCode]) continue;
            foundPartner = singleByCode[partnerCode];
            break;
        }
        if (!foundPartner) continue;

        const baseTargetInfo = base.targetInfo;
        if (!baseTargetInfo) continue;

        const baseDong = baseTargetInfo.dong;
        const baseZone = (base.targetLoc || '').charAt(0).toUpperCase();
        const basePosRank = baseTargetInfo.posRank;

        const occupiedKeys = new Set(ctx.usedEmptyKeys);
        occupiedKeys.delete(foundPartner.targetLoc);
        usedNewSlots.forEach(k => occupiedKeys.add(k));
        occupiedKeys.add(base.targetLoc);

        const partnerFrom = locById.get(foundPartner.currentLocs);
        const sizeOk = (eLoc) => !sizeMatch || sizeAllowed(free, foundPartner.code, partnerFrom, eLoc);
        const lrk = ctx.rankers && ctx.rankers.line ? ctx.rankers : null;
        if (lrk) {
            // 라인 모델: base 자리와 거리(lineGap) <= 1 인 빈 자리(같은 동 옆 2라인까지 · 같은 라인 앞뒤 1동), 거리 → 위치순위 차 → id
            const baseSlot = base.target || { id: base.targetLoc, dong: baseDong };
            const near = [];
            ctx.emptyLocs.forEach(eLoc => {
                if (occupiedKeys.has(eLoc.id)) return;
                if (!sizeOk(eLoc)) return;
                const g = lineGap(baseSlot, eLoc, lrk);
                if (!(g <= 1 + 1e-9)) return;
                near.push({ eLoc, g, pd: Math.abs(posRankOf(eLoc.pos) - basePosRank) });
            });
            near.sort((a, b) => (a.g - b.g) || (a.pd - b.pd) || byKeyAsc(a.eLoc.id, b.eLoc.id));
            const pick = near[0] && near[0].eLoc;
            if (!pick) continue;
            if (pick.id === foundPartner.targetLoc) continue;   // 자리 변동 없음(케이스 A)
            matchedPairs.push({ baseItem: base, partnerItem: foundPartner, partnerNewSlot: pick });
            usedCodes.add(base.code);
            usedCodes.add(foundPartner.code);
            usedNewSlots.add(pick.id);
            continue;
        }
        const crk = ctx.rankers && ctx.rankers.cards ? ctx.rankers : null;
        const sameDongSlots = ctx.emptyLocs.filter(eLoc => {
            if (occupiedKeys.has(eLoc.id)) return false;
            if (!sizeOk(eLoc)) return false;
            if (crk && crk.rowOf(eLoc) === RANK_NONE) return false;   // 카드 모드: 미지정 카드 자리로는 안 보낸다
            const eDong = (eLoc.dong || '').toString().trim();
            return eDong === baseDong;
        });
        if (sameDongSlots.length === 0) continue;

        const sameZoneInSameDong = sameDongSlots.filter(eLoc => (eLoc.id || '').charAt(0).toUpperCase() === baseZone);
        const otherZoneInSameDong = sameDongSlots.filter(eLoc => (eLoc.id || '').charAt(0).toUpperCase() !== baseZone);

        const posDistSort = (a, b) => {
            const aDist = Math.abs(posRankOf(a.pos) - basePosRank);
            const bDist = Math.abs(posRankOf(b.pos) - basePosRank);
            return aDist - bDist;
        };
        sameZoneInSameDong.sort(posDistSort);
        otherZoneInSameDong.sort(posDistSort);

        const partnerNewSlot = sameZoneInSameDong.concat(otherZoneInSameDong)[0];
        if (!partnerNewSlot) continue;
        if (partnerNewSlot.id === foundPartner.targetLoc) continue;   // 자리 변동 없음(케이스 A)

        matchedPairs.push({ baseItem: base, partnerItem: foundPartner, partnerNewSlot });
        usedCodes.add(base.code);
        usedCodes.add(foundPartner.code);
        usedNewSlots.add(partnerNewSlot.id);
    }
    return matchedPairs;
}

/** 페어 결과 → 화면 엑셀용 행(쌍마다 A·B 2행, {currentLocs, targetLoc, name, option, code}) */
export function pairExcelItems(matchedPairs) {
    const out = [];
    matchedPairs.forEach(mp => {
        const a = mp.baseItem, b = mp.partnerItem;
        out.push({ currentLocs: a.currentLocs || '-', targetLoc: a.targetLoc, name: a.name, option: a.option, code: a.code });
        out.push({ currentLocs: b.currentLocs || '-', targetLoc: mp.partnerNewSlot.id, name: b.name, option: b.option, code: b.code });
    });
    return out;
}

// ─────────────────────────────────────────────────────────────
// 자리 비용 · 맞바꾸기(스왑) · 계획
// ─────────────────────────────────────────────────────────────

/**
 * 자리 비용 c = 동순위·P + 위치순위 (P = 위치 개수). 작을수록 앞자리. 카드 모드는 (줄·P + 위치순위) / rowsPerDong(줄 99 면 null).
 *   mode 'pos' 면 위치순위만(같은 동끼리 비교할 때).
 *   동·위치·구역 중 하나라도 설정에 없으면(99) null — 스왑 대상에서 뺀다.
 *   loose: 99 대신 '맨 뒤 다음 칸'(동 개수·위치 개수)으로 계산해 숫자를 돌려준다(단독 이득 계산용).
 */
export function slotCost(slot, rankers, mode = 'dong', { loose = false } = {}) {
    if (!slot) return null;
    if (rankers.cards) {
        // 카드 모드: (줄·P + 위치순위) / rowsPerDong — 동 1칸 = 줄 U개라 이득·문턱(P = 1동) 단위가 그대로다
        let r = rankers.rowOf(slot);
        let pc = rankers.posRank(slot.pos);
        if (!loose && (r === RANK_NONE || pc === RANK_NONE)) return null;
        if (r === RANK_NONE) r = rankers.nRows;
        if (pc === RANK_NONE) pc = rankers.P;
        if (mode === 'pos') return pc;
        return (r * rankers.P + pc) / rankers.U;
    }
    let d = rankers.dongRank(slot.dong);
    let p = rankers.posRank(slot.pos);
    const z = rankers.zoneRank(slot.id);
    if (!loose && (d === RANK_NONE || p === RANK_NONE || z === RANK_NONE)) return null;
    if (d === RANK_NONE) d = rankers.nDongs;
    if (p === RANK_NONE) p = rankers.P;
    if (mode === 'pos') return p;
    // 라인 모델: (동순위 + lineWeight·라인순번)·P + 위치순위 — 소수가 나올 수 있다
    if (rankers.line) {
        const li = rankers.lineOf(slot.id);
        return (li.far ? rankers.farDist : d + rankers.lw * li.idx) * rankers.P + p;
    }
    return d * rankers.P + p;
}

const hasCode = (d) => !!(d.code && d.code !== d.id && String(d.code).trim() !== '');
const byKeyAsc = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const round = (v, n = 3) => { const f = 10 ** n; return Math.round(v * f) / f; };

/** 피킹 가능 자리(기타 아님·비용 있음·제외 조합 아님)를 비용 → id 순으로. */
export function rankedPickSlots(locs, priorities, rankers) {
    const rk = rankers || makeRankers(priorities);
    const excludeCombos = (priorities && priorities.excludeCombos) || [];
    const seen = new Set();
    const out = [];
    locs.forEach(d => {
        if (seen.has(d.id)) return;
        seen.add(d.id);
        if (isEtcLocObj(d)) return;
        if (isExcludedSlot(d, excludeCombos, rk.cardOrder)) return;
        const c = slotCost(d, rk);
        if (c == null) return;
        out.push({ slot: d, cost: c });
    });
    out.sort((a, b) => a.cost - b.cost || byKeyAsc(a.slot.id, b.slot.id));
    return out;
}

/**
 * 앞쪽 영역 — 구역 등급(zoneRank)마다 비용 순 상위 K 칸씩. 등급을 섞어 잡으면 ★(등급 0) 같은 앞 구역이
 * 영역을 다 차지해 다른 등급 상품은 늘 '뒤'로 보이고, 같은 등급끼리만 바꾸는 맞바꾸기 후보가 사라진다.
 * K 번째 칸과 비용이 같은 칸은 모두 넣는다 — 같은 동·위치 칸이 수백 개라 id 순으로 자르면 같은 자리가 앞/뒤로 갈린다.
 * @param {Array<{slot, cost}>} ranked  rankedPickSlots 결과(비용 → id 순)
 * @param {number} K  등급마다 칸 수
 * @param {{pct?: number}} [opt]  pct(0~1) 를 주면 K 대신 등급마다 '그 등급 칸 수 × pct'(올림, 최소 1)
 * @returns {Set<string>} 자리 id
 */
export function frontByZone(ranked, rankers, K, { pct } = {}) {
    const byZone = new Map();
    ranked.forEach(x => {
        const z = rankers.zoneRank(x.slot.id);
        if (!byZone.has(z)) byZone.set(z, []);
        byZone.get(z).push(x);
    });
    const front = new Set();
    byZone.forEach(list => {
        const k = pct != null ? Math.max(1, Math.ceil(list.length * pct)) : K;
        if (!(k > 0) || !list.length) return;
        const edge = list[Math.min(k, list.length) - 1].cost;
        list.forEach(x => { if (x.cost <= edge) front.add(x.slot.id); });
    });
    return front;
}

/** 코드 → 피킹(기타 아님) 자리 목록 */
function pickSlotsByCode(locs) {
    const m = new Map();
    locs.forEach(d => {
        if (!hasCode(d) || isEtcLocObj(d)) return;
        const c = String(d.code).trim();
        if (!m.has(c)) m.set(c, []);
        m.get(c).push(d);
    });
    return m;
}

/** 출고 순위(일평균 내림차순, 같으면 코드 오름차순, 1부터). 일평균 0 이하는 순위 없음. */
export function demandRanks(daily) {
    const list = Object.keys(daily || {}).filter(c => Number(daily[c]) > 0)
        .sort((a, b) => (Number(daily[b]) - Number(daily[a])) || byKeyAsc(a, b));
    const r = {};
    list.forEach((c, i) => { r[c] = i + 1; });
    return r;
}

/**
 * 재고 적은 상품 — 추천(단독·페어·맞바꾸기 H)에서 뺄 코드(runRecommend 의 lowStockOn 이 켜졌을 때만 쓴다).
 *   재고 = 그 코드 모든 자리 stock 합(정상 전체, 기타 자리 포함). cover = 재고 / daily(며칠 버티나).
 *   빼는 조건: 입고대기 <= 0 이고 (재고 <= maxStock 또는 (daily > 0 이고 cover < minCoverDays)).
 *   reason 은 재고 조건이 먼저 — 'stock' | 'cover'. cover 는 daily 가 0 이면 null.
 * @returns {Map<string, {reason: string, stock: number, daily: number, cover: number|null}>}
 */
export function lowStockCodes({ locs, daily, incoming, maxStock = 5, minCoverDays = 7 }) {
    const stockOf = new Map();
    (locs || []).forEach(d => {
        if (!hasCode(d)) return;
        const c = String(d.code).trim();
        stockOf.set(c, (stockOf.get(c) || 0) + (Number(d.stock) || 0));
    });
    const inc = incoming || {};
    const out = new Map();
    stockOf.forEach((stock, code) => {
        if (Number(inc[code]) > 0) return;
        const dly = Number((daily || {})[code]) || 0;
        const cover = dly > 0 ? stock / dly : null;
        let reason = null;
        if (stock <= maxStock) reason = 'stock';
        else if (cover != null && cover < minCoverDays) reason = 'cover';
        if (reason) out.set(code, { reason, stock, daily: dly, cover: cover == null ? null : round(cover, 2) });
    });
    return out;
}

/**
 * 맞바꾸기 — 뒤에 있는 인기 상품(H)과 앞에 있는 비인기 상품(L)의 자리를 바꾼다.
 *   앞쪽 영역: 구역 등급마다 비용 순 상위 frontK 칸, K 번째와 비용이 같은 칸 포함(frontByZone)
 *   H: 점수 상위 topM 안 · 지금 자리가 자기 등급의 앞쪽 영역 밖 · 일평균 >= minDaily
 *   L: H 와 같은 등급의 앞쪽 영역 안 · d(L) <= d(H)/ratio
 *   둘 다: 피킹 자리 1곳뿐(다중 자리 제외) · 기타/SAM·선지정·예약·당일지정·제외 조합 자리 아님 · 입고대기 없음 ·
 *          excludeCodes/excludeLocIds(이번 계획 단독 추천이 쓴 코드·자리) 아님
 *   맞음: 구역 등급 같음 · 칸수(angleSize) 한쪽이라도 있으면 둘이 같음(sizeFits 양방향, 2026-10-29) · 비용 차 >= P(1동 이상 앞)
 *         sizeFree(칸수 무관 상품코드, 2026-11-13)에 든 상품은 자기가 가는 방향의 칸수만 안 본다(H→L 자리는 H, L→H 자리는 L).
 *   이득 = (d(H) - d(L)) · (c(H) - c(L)) / P.  적재량(capacityFor)보다 H 자리 수량이 많으면 capWarn(빼지는 않음).
 *   배정: 이득 내림차순 → H 코드 → L 코드 순으로 정렬해 앞에서부터 코드·자리가 안 겹치는 것만(탐욕).
 * @returns {{swaps: Array, inversions: number, counts: object, front: Set<string>}}
 */
export function recommendSwaps({
    locs, scored, daily, priorities, incomingTotalByCode, excludeCodes, excludeLocIds,
    topM = 200, frontK, ratio = 3, minDaily = 1, capacityConfig, editedCells, rankers, holdKeys, sizeFree
}) {
    const rk = rankers || makeRankers(priorities);
    const P = rk.P;
    const free = sizeFreeSetOf(sizeFree);
    const dOf = (c) => Number((daily || {})[c]) || 0;
    const inc = incomingTotalByCode || {};
    const exC = new Set(excludeCodes || []);
    const exL = new Set(excludeLocIds || []);
    const hold = holdKeys instanceof Set ? holdKeys : new Set(holdKeys || []);   // '안 함' 붙잡기 'code@자리'(2026-11-12) — 그 자리의 그 상품은 H·L 둘 다 안 됨
    const K = frontK == null ? topM : frontK;

    const ranked = rankedPickSlots(locs, priorities, rk);
    const front = frontByZone(ranked, rk, K);
    const costOf = new Map(ranked.map(x => [x.slot.id, x.cost]));
    const bySlotsOf = pickSlotsByCode(locs);

    const counts = { H: 0, L: 0, multiLoc: 0, candidates: 0 };
    const multiSeen = new Set();
    // 라인 모델의 먼 자리(far)는 맞바꾸기 양쪽 모두에서 뺀다 — 어떤 상품도 그리로 보내지 않는다
    const okSlot = (d) => !d.preAssigned && !isTagged(d) && !exL.has(d.id) && costOf.has(d.id) && !(rk.isFar && rk.isFar(d));
    // 코드 하나 → 그 코드의 유일한 피킹 자리(조건 안 맞으면 null)
    const soleSlot = (code) => {
        if (exC.has(code) || inc[code] > 0) return null;
        const list = bySlotsOf.get(code) || [];
        if (list.length !== 1) {
            if (list.length > 1 && !multiSeen.has(code)) { multiSeen.add(code); counts.multiLoc++; }
            return null;
        }
        if (hold.size && hold.has(`${code}@${list[0].id}`)) return null;
        return okSlot(list[0]) ? list[0] : null;
    };

    const H = [];
    (scored || []).slice(0, topM).forEach(it => {
        const s = soleSlot(it.code);
        if (!s || front.has(s.id)) return;
        if (dOf(it.code) < minDaily) return;
        H.push({ code: it.code, slot: s, d: dOf(it.code), c: costOf.get(s.id), z: rk.zoneRank(s.id) });
    });
    const L = [];
    ranked.forEach(({ slot }) => {
        if (!front.has(slot.id) || !hasCode(slot)) return;
        const code = String(slot.code).trim();
        const s = soleSlot(code);
        if (!s || s.id !== slot.id) return;
        L.push({ code, slot: s, d: dOf(code), c: costOf.get(s.id), z: rk.zoneRank(s.id) });
    });
    counts.H = H.length; counts.L = L.length;

    const cand = [];
    H.forEach(h => {
        L.forEach(l => {
            if (h.code === l.code) return;
            if (l.d > h.d / ratio) return;
            if (h.z !== l.z) return;
            // 칸 일치 — H 는 L 자리로, L 은 H 자리로 간다(양쪽 다 sizeFits = 한쪽이라도 칸수가 있으면 둘이 같아야)
            if (!sizeAllowed(free, h.code, h.slot, l.slot) || !sizeAllowed(free, l.code, l.slot, h.slot)) return;   // 칸수 무관 상품은 4↔2 칸 바꾸기
            const dc = h.c - l.c;
            if (dc < P) return;
            cand.push({ h, l, dc, gain: (h.d - l.d) * dc / P });
        });
    });
    counts.candidates = cand.length;
    cand.sort((a, b) => (b.gain - a.gain) || byKeyAsc(a.h.code, b.h.code) || byKeyAsc(a.l.code, b.l.code));

    const usedC = new Set(), usedS = new Set();
    const swaps = [];
    cand.forEach(x => {
        if (usedC.has(x.h.code) || usedC.has(x.l.code) || usedS.has(x.h.slot.id) || usedS.has(x.l.slot.id)) return;
        usedC.add(x.h.code); usedC.add(x.l.code); usedS.add(x.h.slot.id); usedS.add(x.l.slot.id);
        const qtyH = Number(x.h.slot.stock || 0), qtyL = Number(x.l.slot.stock || 0);
        const ed = editedCells || {};
        const capL = capacityFor(x.l.slot.id, capacityConfig, ed[x.h.code]);   // H 가 들어갈 자리 적재량
        const capH = capacityFor(x.h.slot.id, capacityConfig, ed[x.l.code]);
        swaps.push({
            code: x.h.code, slotH: x.h.slot, code2: x.l.code, slotL: x.l.slot,
            daily: x.h.d, daily2: x.l.d, dc: x.dc, gain: x.gain,
            qty: qtyH, qty2: qtyL,
            capWarn: (capL > 0 && qtyH > capL) || (capH > 0 && qtyL > capH)
        });
    });
    return { swaps, inversions: cand.length, counts, front };
}

/** 단독 추천 한 건의 이득 = d · (c(지금) - c(새 자리)) / P  (설정에 없는 동·위치는 '맨 뒤 다음 칸'으로) */
export function singleGain(rec, daily, rankers, locs) {
    const cur = (locs || []).find(d => d.id === rec.currentLocs) || { id: rec.currentLocs, dong: '', pos: '' };
    const c0 = slotCost(cur, rankers, 'dong', { loose: true });
    const c1 = slotCost(rec.target || { id: rec.targetLoc, dong: '', pos: '' }, rankers, 'dong', { loose: true });
    const dc = c0 - c1;
    const d = Number((daily || {})[rec.code]) || 0;
    return { dc, gain: d * dc / rankers.P };
}

/**
 * 계획 — 단독(이동 1)·맞바꾸기(이동 2) 를 이득/이동수 내림차순으로 늘어놓는다.
 *   minGain 미만은 버린다. rows = 앞에서 maxRows 개(하루 목록). week = 앞에서부터 이동수 합이 weeklyMoves 를
 *   넘지 않게 담은 것(안 들어가는 큰 건은 건너뛰고 다음 것을 본다).
 * @param {{singles: Array<{recKey, gain}>, swaps: Array<{recKey, gain}>}} a
 */
export function selectPlan({ singles = [], swaps = [], maxRows = 15, weeklyMoves = 20, minGain = 0.5 }) {
    const items = [];
    let lowGain = 0;
    const add = (r, moves) => {
        if (!(Number(r.gain) >= minGain)) { lowGain++; return; }
        items.push({ row: r, moves, eff: r.gain / moves });
    };
    singles.forEach(r => add(r, 1));
    swaps.forEach(r => add(r, 2));
    items.sort((a, b) => (b.eff - a.eff) || (b.row.gain - a.row.gain) || byKeyAsc(a.row.recKey, b.row.recKey));
    const rows = items.slice(0, Math.max(0, maxRows)).map(x => x.row);
    const week = [];
    let weekMoves = 0;
    items.forEach(x => {
        if (weekMoves + x.moves > weeklyMoves) return;
        weekMoves += x.moves;
        week.push(x.row.recKey);
    });
    return { rows, week, weekMoves, dropped: { lowGain } };
}

/**
 * 좋은 자리 점유율 — 출고 상위 topN 코드 중 대표 피킹 자리가 자기 구역 등급의 앞쪽 영역에 있는 비율.
 *   앞쪽 영역(지표용): 등급마다 비용 순 상위 frontPct(기본 20%) 칸, K 번째와 비용이 같은 칸 포함(frontByZone).
 *   frontPct 를 null 로 주고 frontK 를 주면 옛 방식(등급마다 상위 K 칸) — 하위 호환용.
 *   맞바꾸기의 앞쪽 영역(swapFrontK 칸)과는 따로 잡는다.
 * @returns {{share: number|null, topN: number, counted: number, inFront: number}}
 */
export function frontShare({ locs, daily, priorities, topN = 100, frontPct = 0.2, frontK = 100, rankers }) {
    const rk = rankers || makeRankers(priorities);
    const front = frontByZone(rankedPickSlots(locs, priorities, rk), rk, frontK, { pct: frontPct == null ? undefined : frontPct });
    const ranks = demandRanks(daily);
    const top = Object.keys(ranks).filter(c => ranks[c] <= topN);
    let counted = 0, inFront = 0;
    top.forEach(code => {
        const base = baseLocsForCode(locs, code);
        if (!base.length) return;
        counted++;
        if (base.some(d => !isEtcLocObj(d) && front.has(d.id))) inFront++;
    });
    return { share: counted ? round(inFront / counted, 4) : null, topN, counted, inFront, frontSlots: front.size };
}

// ─────────────────────────────────────────────────────────────
// 동선 점수 · 모두 적용 시뮬레이션
// ─────────────────────────────────────────────────────────────

/**
 * 동선 점수 계산 준비 — 자리 묶음·대상 상품·Ideal·Worst·앞쪽 영역을 한 번만 구한다(after 와 줄별 기여도도 같은 기준).
 *   자리 묶음: 피킹 자리 전부(기타·excludeCombos 제외, 같은 id 는 첫 것), 비용 slotCost(loose).
 *   대상: 일평균 > 0 이고 자리 묶음에 자리가 있는 코드(지금 기준으로 고정 — 적용 뒤 새로 생긴 코드는 세지 않는다).
 *   수요 내림차순 d · 비용 오름차순 C:  Ideal = Σ d_i·C[i],  Worst = Σ d_i·C[M−i+1].
 *   앞쪽 영역 = frontByZone(rankedPickSlots, frontK, {pct: frontPct}) — 좋은 자리 점유율(frontShare)과 같은 영역.
 */
function routeBase(locs, daily, priorities, rk, { frontPct = 0.2, frontK = 100 } = {}) {
    const excludeCombos = (priorities && priorities.excludeCombos) || [];
    const slotIds = new Set();
    const costOf = new Map();
    const seen = new Set();
    locs.forEach(d => {
        if (seen.has(d.id)) return;
        seen.add(d.id);
        if (isEtcLocObj(d)) return;
        if (isExcludedSlot(d, excludeCombos, rk.cardOrder)) return;
        slotIds.add(d.id);
        costOf.set(d.id, slotCost(d, rk, 'dong', { loose: true }));
    });
    const C = [...costOf.values()].sort((a, b) => a - b);
    const dOf = (c) => Number((daily || {})[c]) || 0;
    const total = Object.keys(daily || {}).reduce((s, c) => s + Math.max(0, dOf(c)), 0);
    const now = codeMinCost(locs, slotIds, costOf);
    const items = [...now.keys()].filter(c => dOf(c) > 0)
        .sort((a, b) => (dOf(b) - dOf(a)) || byKeyAsc(a, b)).map(c => ({ code: c, d: dOf(c) }));
    const M = C.length;
    let ideal = 0, worst = 0, sumD = 0;
    items.forEach((it, i) => { ideal += it.d * C[i]; worst += it.d * C[M - 1 - i]; sumD += it.d; });
    const usePct = frontPct != null;
    const front = frontByZone(rankedPickSlots(locs, priorities, rk), rk, frontK, usePct ? { pct: Number(frontPct) } : {});
    return { slotIds, costOf, items, ideal, worst, sumD, total, front, pickCodes: new Set(now.keys()),
        dongs: rk.cards ? rk.dongOrder.slice() : ((priorities && priorities.dongs) || []).slice() };
}

/** 코드 → {cost: 자리 묶음 안 최소 비용, front: 앞쪽 영역 자리가 있나, id: 최소 비용 자리(같으면 먼저 본 것)} (같은 id 는 첫 것) */
function codeMinCost(locs, slotIds, costOf, front) {
    const m = new Map();
    const seen = new Set();
    locs.forEach(d => {
        if (seen.has(d.id)) return;
        seen.add(d.id);
        if (!slotIds.has(d.id) || !hasCode(d)) return;
        const c = String(d.code).trim();
        const cost = costOf.get(d.id);
        const e = m.get(c);
        const f = !!(front && front.has(d.id));
        if (!e) m.set(c, { cost, front: f, id: d.id });
        else { if (cost < e.cost) { e.cost = cost; e.id = d.id; } if (f) e.front = true; }
    });
    return m;
}

/**
 * 구역 × 동 출고 격자(동선 효율 카드 열지도) — routeEval 과 같은 기준: 대상 상품마다 최소 비용 자리 1곳에 일평균 d 를 더한다.
 *   zones = 자리 묶음에 있는 구역 글자(구역 순위 → 글자 순). 순위 밖(99) 구역·설정에 있는 동 자리가 하나도 없는 구역은 뺀다
 *           (기타·SAM·제외 조합은 자리 묶음에 없다).
 *   카드 모드: zones = 순위 있는 카드 글자(가장 앞 줄 → 글자순), dongs = 카드 순서에서 처음 나온 동 순서(rk.dongOrder).
 *   dongs = priorities.dongs 순서. q = 줄 우선 1차원(길이 zones×dongs, 소수 1자리) — 그 구역에 없는 동은 null, 있는데 출고 0 이면 0.
 *           0 보다 크지만 반올림하면 0 인 값은 0.1.
 *   ⚠️ 배열 안 배열을 쓰지 않는다 — Firestore 가 받지 않는다(400).
 *   sum = 격자에 들어간 일평균 합(소수 1자리). 설정에 없는 동 자리 상품은 격자 밖이라 sumD 보다 작을 수 있다.
 * @returns {{v: 1, zones: string[], dongs: string[], q: Array<number|null>, sum: number}}
 */
export function routeHeat(base, locs, rk) {
    const dongs = (base.dongs || []).map(x => String(x).trim());
    const dIdx = new Map(dongs.map((x, i) => [x, i]));
    const slotOf = new Map();
    locs.forEach(d => { if (base.slotIds.has(d.id) && !slotOf.has(d.id)) slotOf.set(d.id, d); });
    const zoneOf = (id) => String(id || '').charAt(0).toUpperCase();
    const zr = new Map();                       // 구역 글자 → 순위
    const has = new Set();                      // '글자|동 칸' — 자리가 있는 칸
    slotOf.forEach(d => {
        const r = rk.zoneRank(d.id);
        if (r === RANK_NONE) return;
        const z = zoneOf(d.id);
        const di = dIdx.get(String(d.dong || '').trim());
        if (di == null) return;                 // 설정에 없는 동 자리뿐인 구역은 칸이 전부 null 이라 줄에서 뺀다
        zr.set(z, r);
        has.add(z + '|' + di);
    });
    // 카드 모드: 구역 등급이 하나(0)라 순서는 그 글자 카드의 가장 앞 줄 → 글자순(rk.zoneOrder)
    const zones = rk.cards
        ? [...zr.keys()].sort((a, b) => (rk.zoneOrder.indexOf(a) - rk.zoneOrder.indexOf(b)) || byKeyAsc(a, b))
        : [...zr.keys()].sort((a, b) => (zr.get(a) - zr.get(b)) || byKeyAsc(a, b));
    const zIdx = new Map(zones.map((z, i) => [z, i]));
    const nD = dongs.length;
    const raw = new Array(zones.length * nD).fill(0);
    const m = codeMinCost(locs, base.slotIds, base.costOf);
    let sum = 0;
    base.items.forEach(it => {
        const e = m.get(it.code);
        const d = e && slotOf.get(e.id);
        if (!d) return;
        const zi = zIdx.get(zoneOf(d.id)), di = dIdx.get(String(d.dong || '').trim());
        if (zi == null || di == null) return;
        raw[zi * nD + di] += it.d;
        sum += it.d;
    });
    // 아주 작은 출고(0 < v < 0.05)가 반올림으로 0(= 출고 없음)이 되지 않게 0.1 로 둔다
    const cell = (v) => { const r = round(v, 1); return v > 0 && r === 0 ? 0.1 : r; };
    const q = raw.map((v, i) => (has.has(zones[Math.floor(i / nD)] + '|' + (i % nD)) ? cell(v) : null));
    return { v: 1, zones, dongs, q, sum: round(sum, 1) };
}

/** routeBase 기준으로 지금 locs 의 점수 → {score(0~100, 소수 1자리|null), cur, frontQty(0~1|null)} (반올림 전 값 raw 도) */
function routeEval(base, locs) {
    const m = codeMinCost(locs, base.slotIds, base.costOf, base.front);
    let cur = 0, fq = 0;
    base.items.forEach(it => {
        const e = m.get(it.code);
        if (!e) return;                       // 적용 뒤 대상 상품이 자리 묶음에서 빠지는 일은 없다(빈 피킹 자리·맞교환만)
        cur += it.d * e.cost;
        if (e.front) fq += it.d;
    });
    const den = base.worst - base.ideal;
    const scoreRaw = den > 0 ? 100 * (base.worst - cur) / den : null;
    const frontRaw = base.sumD > 0 ? fq / base.sumD : null;
    return { cur, scoreRaw, frontRaw, score: scoreRaw == null ? null : round(scoreRaw, 1), frontQty: frontRaw == null ? null : round(frontRaw, 4) };
}

/**
 * 동선 점수(지금) — 100 = 이론상 완벽(인기 순으로 앞자리), 0 = 정반대. 분모(Worst−Ideal)가 0 이면 null.
 * @returns {{score, frontQty, coverage, items, cur, ideal, worst}}
 *   frontQty = 앞쪽 영역 자리를 가진 대상 상품의 일평균 합 / 대상 일평균 합(0~1)
 *   coverage = 대상 일평균 합 / 전체 일평균 합(0~1) — 기타·SAM 에만 있는 코드 등은 빠진다
 */
export function routeMetrics({ locs, daily, priorities, frontPct = 0.2, frontK = 100, rankers }) {
    const rk = rankers || makeRankers(priorities);
    const base = routeBase(locs, daily, priorities, rk, { frontPct, frontK });
    const ev = routeEval(base, locs);
    return {
        score: ev.score, frontQty: ev.frontQty,
        coverage: base.total > 0 ? round(base.sumD / base.total, 4) : null,
        items: base.items.length, cur: round(ev.cur, 3), ideal: round(base.ideal, 3), worst: round(base.worst, 3)
    };
}

/**
 * 추천 행을 locs 에 적용한 사본 → {locs, applied, conflicts}. 원본은 바꾸지 않는다(바뀐 자리만 얕은 복사, code 만 바꿈).
 *   single: from 을 비우고 to 에 code.  pair: (from→to, from2→to2) 두 단독.  swap: from·from2 의 code 를 맞바꾼다.
 *   충돌(from 에 그 코드가 없음 · 단독 목표 자리에 이미 코드가 있음)이면 그 행은 건너뛰고 conflicts 를 센다.
 */
export function applyRows(locs, rows) {
    const out = locs.slice();
    const idx = new Map();
    out.forEach((d, i) => { if (!idx.has(d.id)) idx.set(d.id, []); idx.get(d.id).push(i); });
    const first = (id) => { const l = idx.get(id); return l ? out[l[0]] : null; };
    const codeAt = (id) => { const d = first(id); return d && hasCode(d) ? String(d.code).trim() : ''; };
    const setCode = (id, code) => (idx.get(id) || []).forEach(i => { out[i] = { ...out[i], code }; });
    let applied = 0, conflicts = 0;
    (rows || []).forEach(r => {
        if (!r) return;
        if (r.type === 'swap') {
            if (!first(r.from) || !first(r.from2) || r.from === r.from2 || codeAt(r.from) !== r.code || codeAt(r.from2) !== r.code2) { conflicts++; return; }
            setCode(r.from, r.code2); setCode(r.from2, r.code);
            applied++;
            return;
        }
        const moves = [[r.code, r.from, r.to]];
        if (r.type === 'pair' && r.code2) moves.push([r.code2, r.from2, r.to2]);
        const tos = new Set();
        const ok = moves.every(([c, f, t]) => {
            if (!first(f) || !first(t) || f === t || tos.has(t)) return false;
            tos.add(t);
            return codeAt(f) === c && codeAt(t) === '';
        });
        if (!ok) { conflicts++; return; }
        moves.forEach(([c, f, t]) => { setCode(f, ''); setCode(t, c); });
        applied++;
    });
    return { locs: out, applied, conflicts };
}

/**
 * 오늘 목록을 모두 적용하면 — 지금/적용 후 동선 점수·앞쪽 출고 비율 + 줄별 기여도.
 *   after: rows(단독·맞바꾸기, 순위 순) 중 skipKeys 아닌 것을 차례로 적용(충돌은 건너뛰고 conflicts). 페어는 넣지 않는다.
 *   기여도(gainRows 각 행): 그 줄만 적용했을 때의 차이 — scoreGain(점수, 소수 2자리) · frontGain(앞쪽 출고 비율, %p 소수 2자리).
 *   단독·페어로 옮기는 코드가 지금 피킹 자리에 없으면(기타·SAM 에만) 계산 대상 밖 → {scoreGain: null, frontGain: null, routeOut: true}.
 * @returns {{now, after, coverage, items, conflicts, gains: Map<recKey, {scoreGain, frontGain}>, base}}  base = 계산 준비(routeHeat 에 넘긴다)
 */
export function simulateRoute({ locs, daily, priorities, rows = [], gainRows, skipKeys = [], frontPct = 0.2, frontK = 100, rankers }) {
    const rk = rankers || makeRankers(priorities);
    const base = routeBase(locs, daily, priorities, rk, { frontPct, frontK });
    const now = routeEval(base, locs);
    const skip = new Set(skipKeys || []);
    const ap = applyRows(locs, (rows || []).filter(r => r && !skip.has(r.recKey)));
    const after = routeEval(base, ap.locs);
    const gains = new Map();
    (gainRows || rows || []).forEach(r => {
        if (!r || !r.recKey || gains.has(r.recKey)) return;
        // 지금 피킹 자리가 없는(기타·SAM 에만 있던) 코드를 옮기는 줄 — 계산 대상 밖이라 기여도 대신 routeOut 표시(옮기면 다음 날부터 점수에 들어간다)
        const moved = r.type === 'swap' ? [] : [r.code].concat(r.type === 'pair' && r.code2 ? [r.code2] : []);
        if (moved.some(c => !base.pickCodes.has(String(c || '').trim()))) { gains.set(r.recKey, { scoreGain: null, frontGain: null, routeOut: true }); return; }
        const one = applyRows(locs, [r]);
        if (one.applied !== 1) { gains.set(r.recKey, { scoreGain: null, frontGain: null }); return; }
        const ev = routeEval(base, one.locs);
        gains.set(r.recKey, {
            scoreGain: now.scoreRaw == null ? null : round(ev.scoreRaw - now.scoreRaw, 2),
            frontGain: now.frontRaw == null ? null : round((ev.frontRaw - now.frontRaw) * 100, 2)
        });
    });
    return {
        now: { score: now.score, frontQty: now.frontQty },
        after: { score: after.score, frontQty: after.frontQty },
        coverage: base.total > 0 ? round(base.sumD / base.total, 4) : null,
        items: base.items.length, conflicts: ap.conflicts, gains,
        base                                              // routeHeat(base, locs, rk) 용 — 격자는 runRecommend 가 따로 try 로 부른다
    };
}

// ─────────────────────────────────────────────────────────────
// 행 · 엑셀
// ─────────────────────────────────────────────────────────────

export const EXCEL_COLS = ['현재로케이션', '변경로케이션', '상품명', '옵션', '상품코드', '로케이션'];   // 로케이션 = '변경로케이션/ 상품코드'(2026-11-20 사용자 요청 — 자리 표 붙이기용). 서버 rowsJson.cols(앱기록.py)는 5열 그대로

/** 추천 키 — 단독 S:{code}:{from}>{to} · 맞바꾸기 W:{A}@{자리}~{B}@{자리}(코드 사전순) · 페어 P:{A}:{B}(사전순)
 *  · 뒤로 보내기 B:{code}:{from}(보낼 자리는 날마다 바뀔 수 있어 키에 넣지 않는다 — '안 함'·만료가 그 상품·자리에 붙게) */
export function recKeyOf(row) {
    if (row.type === 'back') return `B:${row.code}:${row.from}`;
    if (row.type === 'swap') {
        const a = [row.code, row.from], b = [row.code2, row.from2];
        const [x, y] = byKeyAsc(a[0], b[0]) <= 0 ? [a, b] : [b, a];
        return `W:${x[0]}@${x[1]}~${y[0]}@${y[1]}`;
    }
    if (row.type === 'pair') {
        const [x, y] = [row.code, row.code2].sort(byKeyAsc);
        return `P:${x}:${y}`;
    }
    return `S:${row.code}:${row.from}>${row.to}`;
}

/**
 * 결과 행 → 엑셀 6열 행 [{현재로케이션, 변경로케이션, 상품명, 옵션, 상품코드, 로케이션}].
 *   로케이션 = '변경로케이션/ 상품코드' — 예 'Z-4-0807(4)/ S555112'(2026-11-20 사용자 요청). 변경로케이션이나 코드가 비면 빈 칸.
 *   단독 1행 · 맞바꾸기 2행(A: from→to, B: from2→to2) · 페어 2행(A, B).
 *   행 모양: {type, code, name, option, from, to, code2?, name2?, option2?, from2?, to2?, fromSize?, toSize?, fromSize2?, toSize2?}
 *   로케이션 칸은 화면 표와 같이 칸수를 괄호로 붙인다 — '★★-003(4)'(칸수 없으면 자리만, 2026-11-03 사용자 요청).
 *   칸수는 행의 fromSize·toSize(2번째 상품은 …2)가 우선, 없으면 opts.sizeOf(자리 id) 로 보충(옛 문서 행).
 */
export function excelRows(rows, opts = {}) {
    const out = [];
    const sizeOf = typeof opts.sizeOf === 'function' ? opts.sizeOf : null;
    const loc = (id, size) => {
        const s0 = id == null ? '' : String(id);
        if (!s0) return '';
        let s = size == null ? '' : String(size).trim();
        if (!s && sizeOf) { try { s = String(sizeOf(s0) || '').trim(); } catch (e) { s = ''; } }
        return s ? `${s0}(${s})` : s0;
    };
    const one = (from, to, name, option, code) => {
        const c = code == null ? '' : String(code);
        return {
            '현재로케이션': from, '변경로케이션': to,
            '상품명': name == null ? '' : name, '옵션': option == null ? '' : option, '상품코드': code == null ? '' : code,
            '로케이션': to && c ? `${to}/ ${c}` : ''
        };
    };
    (rows || []).forEach(r => {
        if (!r) return;
        out.push(one(loc(r.from, r.fromSize), loc(r.to, r.toSize), r.name, r.option, r.code));
        if ((r.type === 'swap' || r.type === 'pair') && r.code2) {
            out.push(one(loc(r.from2, r.fromSize2), loc(r.to2, r.toSize2), r.name2, r.option2, r.code2));
        }
    });
    return out;
}

// ─────────────────────────────────────────────────────────────
// 뒤로 보내기 (2026-11-10, 꺼진 채 — runRecommend 가 settings.backOn === true 일 때만 부른다)
// ─────────────────────────────────────────────────────────────

/**
 * 뒤로 보내기 — 앞쪽 자리를 차지하고 거의 안 나가는 상품을 같은 구역 등급의 뒤쪽 빈 자리로(단독 이동 1회).
 *   대상 L: 피킹 자리 딱 1곳(여러 자리면 multiLoc) · 그 자리가 앞쪽 영역(front — 지표와 같은 frontByZone) · d < maxDaily ·
 *           hist(29~90일 전 출고 합) > 0(없으면 newItem — 새로 들어온 상품일 수 있어 건드리지 않음) · 입고대기 없음 ·
 *           선지정·예약·당일지정·라인 먼 자리 아님(기타·SAM·제외 카드는 rankedPickSlots 에 없어 front 밖) ·
 *           usedCodes(오늘 단독·맞바꾸기·페어·주간 행 코드) 아님 · recKey 가 blockKeys(안 함 ∪ 만료) 아님 · moveQtyOf > 0(아니면 noStock).
 *   순서: d 작은 순 → c(L) 작은 순(더 앞자리) → 코드 순.
 *   도착 E: 빈 자리(예약·태그 자리는 늘 뺌) · 비용 있음(줄 99·미지정 카드 제외) · front 밖 · 먼 자리 아님 · usedSlots(오늘 행 자리)·
 *           다른 뒤로 보내기가 쓴 자리 아님 · zoneRank 같음 · sizeFits(L, E)(sizeFree 상품은 안 봄) · c(E) − c(L) >= P(1동 이상 뒤) ·
 *           이득 조건 d === 0 || d·(c(E) − cMin)/P < minGain (cMin = 같은 구역 등급 피킹 자리 최소 비용 — 다음 날 단독이 다시 당기는 왕복을 막는다).
 *   고르기: 비용 가장 큰(가장 뒤) 자리, 같으면 id 순. perDay 건 채우면 멈춘다. 도착이 없으면 noSlot.
 * @returns {{picks: Array<{code, slot, target, d, hist, c, cE, qty}>, counts: {cand, multiLoc, noStock, noSlot, newItem, picked}}}
 */
export function recommendBack({
    locs, daily, priorities, incomingTotalByCode, hist, blockKeys, usedCodes, usedSlots,
    perDay = 5, maxDaily = 0.2, minGain = 0.5, frontPct = 0.2, frontK = 100, rankers, holdKeys, sizeFree
}) {
    const free = sizeFreeSetOf(sizeFree);
    const hold = holdKeys instanceof Set ? holdKeys : new Set(holdKeys || []);   // '안 함' 붙잡기 'code@자리'(2026-11-12)
    const rk = rankers || makeRankers(priorities);
    const P = rk.P;
    const dOf = (c) => Number((daily || {})[c]) || 0;
    const hOf = (c) => Number((hist || {})[c]) || 0;
    const inc = incomingTotalByCode || {};
    const block = new Set(blockKeys || []);
    const exC = new Set(usedCodes || []);
    const exS = new Set(usedSlots || []);
    const N = Math.max(0, Math.floor(Number(perDay) || 0));
    const counts = { cand: 0, multiLoc: 0, noStock: 0, noSlot: 0, newItem: 0, picked: 0 };
    if (!N) return { picks: [], counts };

    const ranked = rankedPickSlots(locs, priorities, rk);
    const front = frontByZone(ranked, rk, frontK, frontPct != null ? { pct: frontPct } : {});
    const costOf = new Map(ranked.map(x => [x.slot.id, x.cost]));
    const cMinByZone = new Map();
    ranked.forEach(x => { const z = rk.zoneRank(x.slot.id); if (!cMinByZone.has(z)) cMinByZone.set(z, x.cost); });   // ranked 는 비용 순
    const isFar = (s) => !!(rk.isFar && rk.isFar(s));
    const bySlotsOf = pickSlotsByCode(locs);

    const cands = [];
    bySlotsOf.forEach((list, code) => {
        if (!list.some(s => front.has(s.id))) return;               // 앞쪽 영역에 자리가 없는 상품은 대상이 아니다
        const d = dOf(code);
        if (!(d < maxDaily)) return;
        if (!(hOf(code) > 0)) { counts.newItem++; return; }
        if (list.length !== 1) { counts.multiLoc++; return; }
        const s = list[0];
        if (Number(inc[code]) > 0 || s.preAssigned || isTagged(s) || isFar(s)) return;
        if (exC.has(code) || exS.has(s.id)) return;
        if (block.has(recKeyOf({ type: 'back', code, from: s.id }))) return;
        if (hold.size && hold.has(`${code}@${s.id}`)) return;
        const qty = moveQtyOf(locs, code);
        if (!(qty > 0)) { counts.noStock++; return; }
        counts.cand++;
        cands.push({ code, slot: s, d, hist: hOf(code), c: costOf.get(s.id), z: rk.zoneRank(s.id), qty });
    });
    cands.sort((a, b) => (a.d - b.d) || (a.c - b.c) || byKeyAsc(a.code, b.code));

    const empties = emptySlots(locs, priorities, { excludeTagged: true, rankers: rk })
        .filter(e => costOf.has(e.id) && !front.has(e.id) && !isFar(e) && !exS.has(e.id))
        .map(e => ({ e, c: costOf.get(e.id), z: rk.zoneRank(e.id) }))
        .sort((a, b) => (b.c - a.c) || byKeyAsc(a.e.id, b.e.id));     // 가장 뒤 → id 순
    const taken = new Set();
    const picks = [];
    for (const L of cands) {
        if (picks.length >= N) break;
        const cMin = cMinByZone.get(L.z);
        const hit = empties.find(x => !taken.has(x.e.id) && x.z === L.z && sizeAllowed(free, L.code, L.slot, x.e) && x.c - L.c >= P
            && (L.d === 0 || L.d * (x.c - cMin) / P < minGain));
        if (!hit) { counts.noSlot++; continue; }
        taken.add(hit.e.id);
        picks.push({ code: L.code, slot: L.slot, target: hit.e, d: L.d, hist: L.hist, c: L.c, cE: hit.c, qty: L.qty });
    }
    counts.picked = picks.length;
    return { picks, counts };
}

// ─────────────────────────────────────────────────────────────
// 서버 진입점 (업무자동화\앱\로케이션추천\추천실행.mjs 가 stdin JSON 으로 부른다 — moduleSha·node 버전은 러너가 붙인다)
// ─────────────────────────────────────────────────────────────

export const SERVER_DEFAULTS = Object.freeze({
    mode: 'dong', singleLimit: 100, zoneGuard: true, excludeTagged: true,
    swapTopM: 200, swapFrontK: 200, swapRatio: 3, swapMinDaily: 1,
    maxRows: 15, weeklyMoves: 20, minGain: 0.5,
    metricTopN: 100, metricFrontPct: 0.2,          // 지표용 앞쪽 영역 = 등급마다 상위 20% 칸 (하위 호환: metricFrontPct 를 null 로 주면 metricFrontK 칸, 없으면 100)
    pairMinCount: 5, pairMinLift: 2, pairTopK: 5, pairMinRecent: 2,
    lowStockOn: false, lowStockMax: 5, lowCoverDays: 7   // 재고 적은 상품 빼기(lowStockCodes). 꺼져 있으면 출력 settings 에도 안 붙인다
});
const LOW_STOCK_KEYS = ['lowStockOn', 'lowStockMax', 'lowCoverDays'];
const LOW_STOCK_LIST_MAX = 300;
// 뒤로 보내기(recommendBack) — SERVER_DEFAULTS 와 따로 둔다(꺼져 있으면 출력 settings 에도 안 붙인다 = 예전 모양 그대로).
//   서버 입력.node_settings 가 켤 때만 backOn·backPerDay·backMaxDaily 를 넣고, input.backHist·backBlock 도 그때만 온다
export const BACK_DEFAULTS = Object.freeze({ backOn: false, backPerDay: 5, backMaxDaily: 0.2 });
const BACK_KEYS = Object.keys(BACK_DEFAULTS);

const DEFAULT_PRIORITIES = {
    zones: { 0: ['★'], 1: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'], 2: ['Z'], 3: ['L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T'] },
    dongs: ['★', '1', '2', '3', '4', '5', '6'],
    poses: ['★', '2', '3', '4', '1', '5'],
    excludeCombos: []
};

const slotLabel = (d) => d ? { dong: (d.dong || '').toString().trim(), pos: (d.pos || '').toString().trim() } : { dong: '', pos: '' };

/**
 * 서버 계산 한 번. 입력·출력 모양은 tests/fixtures/locrec-input.example.json · locrec-output.example.json.
 * 순수 함수 — 같은 입력이면 같은 출력(nowMs 도 입력으로 받는다).
 */
export function runRecommend(input) {
    if (!input || typeof input !== 'object') throw new Error('입력이 비었습니다');
    if (!Array.isArray(input.locs)) throw new Error('locs 가 배열이 아닙니다');
    const S = { ...SERVER_DEFAULTS, ...(input.settings || {}) };
    const nowMs = Number(input.nowMs) || Date.now();
    const priorities = { ...DEFAULT_PRIORITIES, ...(input.priorities || {}) };
    // 라인 거리 모델(settings.routeModel 'line' · lineWeight, 2026-10-29) — 칸이 없으면 예전과 같다. 서버 입력에는 넣지 않는다(비교 도구용)
    const rk = makeRankers(priorities, { routeModel: S.routeModel, lineWeight: S.lineWeight, lineLayout: S.lineLayout });
    // 막힌 자리(input.blockSlots, 2026-11-12) — 오늘 직원이 [처리함]에서 '자리 막힘'으로 남긴 도착 자리. 지금 빈 자리일 때만 예약(reserved)으로 봐
    //   빈 자리 후보(단독·페어·뒤로 보내기 도착)에서 뺀다. 상품이 든 자리는 그대로 — 그 상품은 맞바꾸기·뒤로 보내기 대상으로 남는다.
    //   칸이 없거나 비었으면 locs 를 그대로 쓴다(출력이 예전과 바이트 단위로 같다). 서버 판정.block_slots 가 넘긴다
    const blockSet = Array.isArray(input.blockSlots) && input.blockSlots.length ? new Set(input.blockSlots.map(s => String(s))) : null;
    const locs0 = normalizeLocs(input.locs, nowMs);
    const isBlockedEmpty = (d) => blockSet.has(d.id) && !hasCode(d) && !(d.name && String(d.name).trim() !== '');
    const locs = blockSet ? locs0.map(d => (isBlockedEmpty(d) ? { ...d, reserved: true } : d)) : locs0;
    const demandIn = input.demand || {};
    const daily = {};
    Object.keys(demandIn).forEach(c => { daily[c] = Number(demandIn[c] && demandIn[c].daily) || 0; });
    const ranks = demandRanks(daily);
    const incoming = input.incoming || {};
    const warn = [];
    // 카드 순서(priorities.cards) — 칸이 없으면 경고도 출력 칸도 없다(예전 그대로)
    if (rk.cardErrors) warn.push('카드 순서 무시(' + rk.cardErrors.join(', ') + ') — 옛 방식으로 계산');
    if (rk.cards) {
        if (S.routeModel === 'line') warn.push('카드 순서가 있어 라인 모델(routeModel) 무시');
        // 순서 없는(미지정) 자리 묶음 — 그 자리로는 안 보내고 거기 상품은 밖으로. 조합·칸 수만
        const ex = priorities.excludeCombos || [];
        const cnt = new Map();
        const seenId = new Set();
        locs.forEach(d => {
            if (seenId.has(d.id)) return;
            seenId.add(d.id);
            if (isEtcLocObj(d)) return;
            const cb = slotCard(d, ex, rk.cardOrder);
            if (isExcludedSlot(d, ex, rk.cardOrder) || rk.rowOf(d) !== RANK_NONE) return;
            cnt.set(cb, (cnt.get(cb) || 0) + 1);
        });
        if (cnt.size) {
            const list = [...cnt.entries()].sort((a, b) => (b[1] - a[1]) || byKeyAsc(a[0], b[0]));
            warn.push('순서 없는 자리 묶음 ' + list.slice(0, 10).map(([k, v]) => `${k} ${v}칸`).join(', ') + (list.length > 10 ? ` 외 ${list.length - 10}개` : ''));
        }
    }
    // 행의 자리 칸수(fromSize·toSize, 2번째 상품은 fromSize2·toSize2) — 칸수가 있는 자리만 칸을 붙인다(옛 행 모양은 그대로)
    const sizeById = new Map();
    locs.forEach(d => { if (!sizeById.has(d.id)) sizeById.set(d.id, angleSizeOf(d)); });
    const withSizes = (row) => {
        [['from', 'fromSize'], ['to', 'toSize'], ['from2', 'fromSize2'], ['to2', 'toSize2']].forEach(([k, sk]) => {
            const s = row[k] != null ? sizeById.get(String(row[k])) : '';
            if (s) row[sk] = s;
        });
        return row;
    };
    // 행의 비축 수량(reserve, 2번째 상품은 reserve2) — 비축이 있는 상품만 칸을 붙인다(0·없음은 옛 행 모양 그대로)
    const withReserve = (row) => {
        [['code', 'reserve'], ['code2', 'reserve2']].forEach(([k, rk]) => {
            const v = row[k] != null ? reserveOf(locs, row[k]) : 0;
            if (v > 0) row[rk] = v;
        });
        return row;
    };

    // 자리 고르는 순서 — 기본은 점수 반영 비율(scoreItems). settings.orderBy 'daily' 면 하루 출고 순서(2026-10-29~ 운영 설정 설정.json node.orderBy)
    const scoredAll = S.orderBy === 'daily'
        ? scoreByDaily({ locs, daily, demand: demandIn, incomingTotalByCode: incoming })
        : scoreItems({ locs, demand: demandIn, ratios: input.ratios, incomingTotalByCode: incoming });
    // 0) 재고 적은 상품 빼기(lowStockOn 일 때만) — 단독·페어·맞바꾸기 H 는 scored 에서 오므로 같이 빠진다.
    //    맞바꾸기 L(앞 자리에서 뒤로 가는 상품)은 자리 목록에서 고르므로 빼지 않는다
    const lowOn = S.lowStockOn === true;
    let scored = scoredAll;
    let low = null;
    if (lowOn) {
        const lsArgs = { locs, daily, maxStock: Number(S.lowStockMax), minCoverDays: Number(S.lowCoverDays) };
        const lowMap = lowStockCodes({ ...lsArgs, incoming });
        scored = scoredAll.filter(it => !lowMap.has(it.code));
        const removed = scoredAll.filter(it => lowMap.has(it.code)).map(it => ({ code: it.code, ...lowMap.get(it.code) }));
        // 입고대기 때문에 빠지지 않은 수 — 입고대기를 빼고 판정하면 걸리는, 출고 수요가 있는 입고대기 상품
        const hasDemand = S.orderBy === 'daily'
            ? (c) => daily[c] > 0
            : (c) => { const v = demandIn[c] || {}; return Number(v.zgQty) > 0 || Number(v.wQty) > 0 || Number(v.trendVal) > 0; };
        let incSpared = 0;
        lowStockCodes({ ...lsArgs, incoming: {} }).forEach((v, c) => { if (Number(incoming[c]) > 0 && hasDemand(c)) incSpared++; });
        low = {
            counts: { stock: removed.filter(x => x.reason === 'stock').length, cover: removed.filter(x => x.reason === 'cover').length, incoming: incSpared },
            list: removed.slice(0, LOW_STOCK_LIST_MAX)
        };
    }

    // 0-1) '안 함' 붙잡기(input.skipHold ['코드@자리'], 2026-11-12 — 서버 판정.hold_slots): 직원이 '안 함'을 누른 상품은 그 자리에서 30일 옮기지 않는다.
    //      단독·페어(scored 에서 뺌)·맞바꾸기 H·L·뒤로 보내기 모두. 칸이 없거나 비면 아무것도 안 바뀐다(출력이 예전과 바이트 단위로 같다)
    const holdSet = Array.isArray(input.skipHold) && input.skipHold.length ? new Set(input.skipHold.map(s => String(s))) : null;
    let holdN = 0;
    if (holdSet) {
        const before = scored.length;
        scored = scored.filter(it => !holdSet.has(`${it.code}@${(it.currentLocs && it.currentLocs[0]) || ''}`));
        holdN = before - scored.length;
    }
    // 0-2) 칸수 무관(input.sizeFree [상품코드], 2026-11-13 — 서버 저장소.load_size_allow): 그 상품만 칸 일치를 건너뛴다.
    //      칸이 없거나 비면 null — 아래 호출에 undefined 가 가서 출력이 예전과 바이트 단위로 같다
    const freeSet = sizeFreeSetOf(input.sizeFree);
    const freeArg = freeSet || undefined;
    // 0-3) 겹친 자리(input.multiCodes [상품코드], 2026-12-03 — 서버 입력.multi_codes): 한 피킹 자리에 상품이 여럿인 자리의 상품은 옮기지 않는다.
    //      단독·페어는 scored 에서, 맞바꾸기는 excludeCodes 로, 뒤로 보내기는 usedCodes 로 뺀다. 칸이 없거나 비면 null — 출력이 예전과 바이트 단위로 같다
    const multiSet = sizeFreeSetOf(input.multiCodes);
    let multiN = 0;
    if (multiSet) {
        const before = scored.length;
        scored = scored.filter(it => !isSizeFree(multiSet, it.code));
        multiN = before - scored.length;
    }

    // 1) 단독
    //    칸 일치(sizeMatch)는 설정이 아니라 늘 켠다 — 지금 자리에 칸수가 있으면 같은 칸수 자리로만(2026-10-29 사용자 요청)
    const single = recommendSingle({ locs, scored, priorities, mode: S.mode, limit: S.singleLimit, zoneGuard: S.zoneGuard, excludeTagged: S.excludeTagged, sizeMatch: true, rankers: rk, sizeFree: freeArg });
    const singleRows = single.recs.map(r => {
        const g = singleGain(r, daily, rk, locs);
        const row = {
            type: 'single', code: r.code, name: r.name, option: r.option,
            from: r.currentLocs, to: r.targetLoc,
            fromDong: r.currentInfo.dong, toDong: slotLabel(r.target).dong, toPos: slotLabel(r.target).pos,
            qty: r.moveQty, daily: round(daily[r.code] || 0, 2), score: round(r.score, 2),
            gain: round(g.gain), dc: g.dc, demandRank: ranks[r.code] || null
        };
        row.recKey = recKeyOf(row);
        return withSizes(withReserve(row));
    });

    // 2) 맞바꾸기 — 계획에 들 수 있는 단독(이득 >= minGain)이 쓴 코드·자리는 뺀다
    const usable = singleRows.filter(r => r.gain >= S.minGain);
    const sw = recommendSwaps({
        locs, scored, daily, priorities, incomingTotalByCode: incoming,
        excludeCodes: usable.map(r => r.code).concat(multiSet ? [...multiSet] : []), excludeLocIds: usable.flatMap(r => [r.from, r.to]),
        topM: S.swapTopM, frontK: S.swapFrontK, ratio: S.swapRatio, minDaily: S.swapMinDaily,
        capacityConfig: input.capacity || undefined, editedCells: input.editedCells || undefined, rankers: rk,
        holdKeys: holdSet || undefined, sizeFree: freeArg
    });
    const nameOf = (code) => { const b = baseLocsForCode(locs, code)[0]; return (b && b.name) || (demandIn[code] && demandIn[code].name) || ''; };

    // 3) 페어 지도(자동 집계) — 자료가 없거나 '쌓는 중'이면 페어를 내지 않는다
    let pairMap = null;
    const pin = input.pairs;
    if (pin && pin.ready !== false && Array.isArray(pin.list)) {
        pairMap = buildPairMap({
            pairs: pin.list, stats: pin.stats || {}, N: Number(pin.N) || 1,
            minCount: S.pairMinCount, minLift: S.pairMinLift, topK: S.pairTopK, minRecent: S.pairMinRecent
        });
    } else if (pin && pin.ready === false) {
        warn.push('페어 자료 쌓는 중');
    }
    const partnerDongs = (code) => {
        if (!pairMap || !pairMap[code]) return [];
        return pairMap[code].map(p => {
            const b = baseLocsForCode(locs, p.partner)[0];
            return b && !isEtcLocObj(b) ? { code: p.partner, dong: slotLabel(b).dong } : null;
        }).filter(Boolean);
    };

    const swapRows = sw.swaps.map(s => {
        const row = {
            type: 'swap',
            code: s.code, name: nameOf(s.code), option: optionOf(locs, s.code), from: s.slotH.id, to: s.slotL.id,
            code2: s.code2, name2: nameOf(s.code2), option2: optionOf(locs, s.code2), from2: s.slotL.id, to2: s.slotH.id,
            fromDong: slotLabel(s.slotH).dong, toDong: slotLabel(s.slotL).dong,
            qty: s.qty, qty2: s.qty2, daily: round(s.daily, 2), daily2: round(s.daily2, 2),
            gain: round(s.gain), dc: s.dc, demandRank: ranks[s.code] || null, demandRank2: ranks[s.code2] || null,
            capWarn: s.capWarn
        };
        const near = partnerDongs(s.code).find(p => p.dong === row.toDong);
        if (near) row.pairNear = near.code;
        row.recKey = recKeyOf(row);
        // 맞바꾸기 qty 는 자리 한 곳의 재고(비축을 빼지 않음)라 코드 전체 비축을 붙이면 뜻이 엇갈린다 — 비축 칸 없음
        return withSizes(row);
    });

    // 4) 계획
    const plan = selectPlan({ singles: singleRows, swaps: swapRows, maxRows: S.maxRows, weeklyMoves: S.weeklyMoves, minGain: S.minGain });
    const picked = new Set(plan.rows.map(r => r.recKey));
    const order = new Map(plan.rows.map((r, i) => [r.recKey, i + 1]));
    const withRank = (r) => ({ ...r, rank: order.get(r.recKey) });
    const byRank = (a, b) => a.rank - b.rank;
    const outSingle = singleRows.filter(r => picked.has(r.recKey)).map(withRank).sort(byRank);
    const outSwap = swapRows.filter(r => picked.has(r.recKey)).map(withRank).sort(byRank);

    // 5) 페어 — 계획에 든 단독끼리만 묶는다(파트너는 같은 동 근처 빈 자리로 목표만 바뀐다)
    let outPair = [];
    if (pairMap) {
        const pickedRecs = single.recs.filter(r => picked.has(recKeyOf({ type: 'single', code: r.code, from: r.currentLocs, to: r.targetLoc })));
        const matched = recommendPairs({ singleRecs: pickedRecs, ctx: single.ctx, pairMap, sizeMatch: true, sizeFree: freeArg });
        outPair = matched.map((mp, i) => {
            const a = mp.baseItem, b = mp.partnerItem, ns = mp.partnerNewSlot;
            const gA = singleGain(a, daily, rk, locs);
            const gB = singleGain({ ...b, target: ns, targetLoc: ns.id }, daily, rk, locs);
            const row = {
                type: 'pair', rank: i + 1,
                code: a.code, name: a.name, option: a.option, from: a.currentLocs, to: a.targetLoc,
                code2: b.code, name2: b.name, option2: b.option, from2: b.currentLocs, to2: ns.id,
                toDong: (a.targetInfo && a.targetInfo.dong) || '', toDong2: slotLabel(ns).dong,
                qty: a.moveQty, qty2: b.moveQty, daily: round(daily[a.code] || 0, 2), daily2: round(daily[b.code] || 0, 2),
                gain: round(gA.gain + gB.gain), dc: gA.dc, dc2: gB.dc
            };
            row.recKey = recKeyOf(row);
            return withSizes(withReserve(row));
        });
    }

    const weekRowOf = new Map(singleRows.concat(swapRows).map(r => [r.recKey, order.has(r.recKey) ? withRank(r) : r]));
    const allGains = singleRows.map(r => r.gain).concat(swapRows.map(r => r.gain)).filter(g => g > 0).sort((a, b) => a - b);
    const p95 = allGains.length ? allGains[Math.min(allGains.length - 1, Math.floor(allGains.length * 0.95))] : 0;
    const usePct = S.metricFrontPct != null;   // 기본 0.2 — 옛 K 칸 방식은 metricFrontPct: null 로 끄고 metricFrontK 를 줄 때만
    const fs = frontShare({ locs, daily, priorities, rankers: rk, topN: S.metricTopN,
        frontPct: usePct ? Number(S.metricFrontPct) : null, frontK: Number(S.metricFrontK) || 100 });

    // 6) 동선 점수 — 오늘 목록(단독·맞바꾸기, 순위 순)을 모두 적용하면. 실패해도 추천은 그대로 낸다(null 칸 + 경고 한 줄)
    const route = { routeScore: null, routeScoreAfter: null, frontQty: null, frontQtyAfter: null, routeCoverage: null, routeItems: null, routeConflicts: null, routeHeat: null };
    let sim = null;
    try {
        const applyList = outSingle.concat(outSwap).sort(byRank);
        sim = simulateRoute({
            locs, daily, priorities, rankers: rk, rows: applyList, gainRows: applyList.concat(outPair),
            skipKeys: Array.isArray(input.skipKeys) ? input.skipKeys : [],
            frontPct: usePct ? Number(S.metricFrontPct) : null, frontK: Number(S.metricFrontK) || 100
        });
        Object.assign(route, {
            routeScore: sim.now.score, routeScoreAfter: sim.after.score, frontQty: sim.now.frontQty, frontQtyAfter: sim.after.frontQty,
            routeCoverage: sim.coverage, routeItems: sim.items, routeConflicts: sim.conflicts
        });
        outSingle.concat(outSwap, outPair).forEach(r => {
            const g = sim.gains.get(r.recKey);
            if (g) { r.scoreGain = g.scoreGain; r.frontGain = g.frontGain; if (g.routeOut) r.routeOut = true; }
        });
    } catch (e) {
        warn.push('동선 점수 계산 실패(' + String((e && e.message) || e).slice(0, 80) + ')');
    }
    // 6-1) 구역 × 동 격자 — 따로 감싼다(격자가 실패해도 점수·기여도는 남는다). 서버는 색인 locRecLatest 에만 싣는다
    if (sim && sim.base) {
        try {
            route.routeHeat = routeHeat(sim.base, locs, rk);
        } catch (e) {
            warn.push('동선 격자 실패: ' + String((e && e.message) || e).slice(0, 80));
        }
    }

    // 6-2) 뒤로 보내기(backOn 일 때만) — 위 계산(계획·지표·동선 점수)에는 넣지 않는다. 실패해도 추천은 그대로(빈 목록 + 경고 한 줄)
    const backOn = S.backOn === true;
    let outBack = null, backCounts = null;
    if (backOn) {
        outBack = [];
        try {
            const today = outSingle.concat(outSwap, outPair, plan.week.map(k => weekRowOf.get(k)).filter(Boolean));
            const usedCodes = new Set(multiSet || []), usedSlots = new Set();
            today.forEach(r => {
                [r.code, r.code2].forEach(c => { if (c) usedCodes.add(String(c).trim()); });
                [r.from, r.to, r.from2, r.to2].forEach(s => { if (s) usedSlots.add(String(s)); });
            });
            const skip = (Array.isArray(input.skipKeys) ? input.skipKeys : []).concat(Array.isArray(input.backBlock) ? input.backBlock : []);
            const B = { ...BACK_DEFAULTS, ...S };
            const bk = recommendBack({
                locs, daily, priorities, rankers: rk, incomingTotalByCode: incoming, hist: input.backHist || {}, blockKeys: skip,
                usedCodes, usedSlots, perDay: Number(B.backPerDay), maxDaily: Number(B.backMaxDaily), minGain: Number(S.minGain),
                frontPct: usePct ? Number(S.metricFrontPct) : null, frontK: Number(S.metricFrontK) || 100, holdKeys: holdSet || undefined, sizeFree: freeArg
            });
            backCounts = bk.counts;
            outBack = bk.picks.map((p, i) => {
                const row = {
                    type: 'back', rank: i + 1, code: p.code, name: nameOf(p.code), option: optionOf(locs, p.code),
                    from: p.slot.id, to: p.target.id,
                    fromDong: slotLabel(p.slot).dong, toDong: slotLabel(p.target).dong, toPos: slotLabel(p.target).pos,
                    qty: p.qty, daily: round(p.d, 2), hist: round(p.hist, 2), dc: round(p.cE - p.c), gain: 0
                };
                row.recKey = recKeyOf(row);
                return withSizes(withReserve(row));
            });
        } catch (e) {
            outBack = [];
            backCounts = null;
            warn.push('뒤로 보내기 계산 실패(' + String((e && e.message) || e).slice(0, 80) + ')');
        }
    }

    // 꺼져 있으면 출력 모양을 예전 그대로 — settings 에 lowStock·back 칸 없음, counts.lowStock·lowStock 목록·back 없음
    const outSettings = Object.fromEntries(Object.entries(S).filter(([k]) =>
        (lowOn || !LOW_STOCK_KEYS.includes(k)) && (backOn || !BACK_KEYS.includes(k))));
    if (backOn) BACK_KEYS.forEach(k => { if (!(k in outSettings)) outSettings[k] = BACK_DEFAULTS[k]; });
    // 카드 칸이 있을 때만 — 어느 방식으로 계산했나(검사에 걸리면 legacy). 칸이 없으면 출력 모양 그대로
    if (priorities.cards != null) {
        outSettings.priorityMode = rk.cards ? 'cards' : 'legacy';
        if (rk.cards) outSettings.cardRowsPerDong = rk.U;
    }
    const out = {
        schema: 1,
        single: outSingle,
        swap: outSwap,
        pair: outPair,
        plan: { order: plan.rows.map(r => r.recKey), week: plan.week, weekMoves: plan.weekMoves },
        // 주간 요약용 — plan.week 순서 그대로의 단독·맞바꾸기 행 전체(하루 표시 maxRows 에 잘리지 않는다). 표시 순위 rank 는 하루 목록에 든 행만
        weekRows: plan.week.map(k => weekRowOf.get(k)).filter(Boolean),
        metrics: {
            top100Front: fs.share, topN: fs.topN, counted: fs.counted, inFront: fs.inFront, frontSlots: fs.frontSlots,
            inversions: sw.inversions,
            gainSum: round(plan.rows.reduce((s, r) => s + r.gain, 0)),
            gainP95: round(p95),
            ...route
        },
        counts: {
            locs: locs.length, scored: scoredAll.length, emptySlots: single.ctx.emptyLocs.length,
            singleAll: singleRows.length, singleSkipped: single.skipped,
            swapAll: swapRows.length, swap: sw.counts, lowGain: plan.dropped.lowGain,
            pairMapCodes: pairMap ? Object.keys(pairMap).length : 0
        },
        settings: outSettings,
        warn
    };
    if (low) {
        out.counts.lowStock = low.counts;     // {stock, cover, incoming}
        out.lowStock = low.list;              // [{code, reason, stock, daily, cover}] — 코드·숫자만, 300개까지
    }
    if (backOn) {
        out.back = outBack;                   // [{type:'back', recKey 'B:코드:자리', rank, …, hist, dc, gain: 0}]
        if (backCounts) out.counts.back = backCounts;   // {cand, multiLoc, noStock, noSlot, newItem, picked}
    }
    if (blockSet) out.counts.blockSlots = locs0.filter(isBlockedEmpty).length;            // 막힌 자리 중 예약으로 본 빈 칸 수(칸이 있을 때만)
    if (holdSet) out.counts.skipHold = holdN;                                            // '안 함' 붙잡기로 단독 후보에서 뺀 상품 수(칸이 있을 때만)
    if (multiSet) out.counts.multiCodes = { codes: multiSet.size, scored: multiN };      // 겹친 자리 상품 수·단독 후보에서 뺀 수(칸이 있을 때만)
    if (freeSet) {
        // 칸수 무관(칸이 있을 때만) — codes = 받은 상품 수, moves = 오늘 목록(단독·맞바꾸기·페어·뒤로 보내기) 중 칸수가 다른 자리로 가는 상품 줄 수
        const byId0 = new Map();
        locs.forEach(d => { if (!byId0.has(d.id)) byId0.set(d.id, d); });
        let moves = 0;
        const off = (code, from, to) => !!code && isSizeFree(freeSet, code) && !sizeFits(byId0.get(String(from)), byId0.get(String(to)));
        outSingle.concat(outSwap, outPair, outBack || []).forEach(r => {
            if (off(r.code, r.from, r.to)) moves++;
            if (off(r.code2, r.from2, r.to2)) moves++;
        });
        out.counts.sizeFree = { codes: freeSet.size, moves };
    }
    return out;
}

// ─────────────────────────────────────────────────────────────
// 화면 [처리함] 대신 자리 (2026-11-12) — js/locrec-store.js 가 부른다. 서버 단독과 같은 규칙
// ─────────────────────────────────────────────────────────────

const PRIORITY_CARD_KEYS = ['v', 'order', 'level', 'rowsPerDong'];

/**
 * 동선 기준 정리 — 서버 로케이션추천\입력.priorities_of 와 같은 규칙(계약 시험: tests/fixtures/locrec-priorities-case.json 을 양쪽이 읽는다).
 *   zones(배열 칸만, 키는 글자) · dongs·poses(글자, ★ 없으면 맨 앞) · excludeCombos(글자) · cards(order·level 이 배열일 때만 v·order·level·rowsPerDong).
 *   그 밖의 칸은 버린다. 객체가 아니면 기본값. 원본은 바꾸지 않는다(화면 window.recommendPriorities 는 환경설정 창이 그대로 쓴다).
 */
export function prioritiesOf(p) {
    const src = p && typeof p === 'object' && !Array.isArray(p) ? p : DEFAULT_PRIORITIES;
    const zones = {};
    const zin = src.zones && typeof src.zones === 'object' ? src.zones : {};
    Object.keys(zin).forEach(k => { if (Array.isArray(zin[k])) zones[String(k)] = zin[k].slice(); });
    const strs = (v) => (Array.isArray(v) ? v.map(x => String(x)) : []);
    const out = { zones, dongs: strs(src.dongs), poses: strs(src.poses), excludeCombos: strs(src.excludeCombos) };
    ['dongs', 'poses'].forEach(k => { if (!out[k].includes('★')) out[k] = ['★', ...out[k]]; });
    const c = src.cards;
    if (c && typeof c === 'object' && Array.isArray(c.order) && Array.isArray(c.level)) {
        out.cards = {};
        PRIORITY_CARD_KEYS.forEach(k => { if (k in c) out.cards[k] = Array.isArray(c[k]) ? c[k].slice() : c[k]; });
    }
    return out;
}

/**
 * 대신 자리 — [처리함]이 도착 자리 문제(사용 중·오늘 다른 상품·선지정·예약·당일지정)로 막힌 단독 한 건의 새 도착 자리.
 *   서버 runRecommend 단독과 같은 규칙: normalizeLocs → 예정 자리(plannedSlots — 오늘 판의 아직 처리 안 된 다른 추천 도착 자리)·
 *   막힌 원래 자리(row.to)를 예약(reserved)으로 → recommendSingle(그 상품 하나, 칸 일치) → 이득(singleGain) >= minGain.
 *   priorities 는 prioritiesOf 로 정리한 값(서버 입력.priorities_of 와 같다), settings 는 SERVER_DEFAULTS 위에 덮는다(화면은 minGain 만 안다).
 *   지금 자리(row.from)에 그 상품이 없으면 null. 단독(type 'single')만 — 페어·맞바꾸기·뒤로 보내기는 null.
 *   sizeFree: 칸수 무관 상품코드(locRecWork/sizeAllow, 2026-11-13) — 서버 input.sizeFree 와 같은 목록을 주면 같은 자리를 고른다.
 * @param {{row: object, locs: Array, priorities?: object, settings?: object, plannedSlots?: Iterable<string>, nowMs?: number, daily?: number, sizeFree?: Iterable<string>}} a
 *   daily 를 안 주면 row.daily(서버가 소수 2자리로 반올림한 값).
 * @returns {null | {to, toDong, toPos, toSize, gain, dc}}
 */
export function pickAltTarget({ row, locs, priorities, settings, plannedSlots, nowMs, daily, sizeFree }) {
    if (!row || typeof row !== 'object' || (row.type && row.type !== 'single')) return null;
    const code = String(row.code == null ? '' : row.code).trim();
    const from = String(row.from == null ? '' : row.from).trim();
    if (!code || !from || !Array.isArray(locs)) return null;
    const S = { ...SERVER_DEFAULTS, ...(settings || {}) };
    const pr = { ...DEFAULT_PRIORITIES, ...(priorities || {}) };
    const rk = makeRankers(pr, { routeModel: S.routeModel, lineWeight: S.lineWeight, lineLayout: S.lineLayout });
    const block = new Set();
    for (const s of (plannedSlots || [])) if (s != null && String(s).trim()) block.add(String(s).trim());
    if (row.to != null && String(row.to).trim()) block.add(String(row.to).trim());
    const L = normalizeLocs(locs, nowMs == null ? Date.now() : nowMs).map(d => (block.has(d.id) ? { ...d, reserved: true } : d));
    const cur = L.find(d => d.id === from);
    if (!cur || !hasCode(cur) || String(cur.code).trim() !== code) return null;
    const scored = [{ code, name: row.name || '', score: Number(row.score) || 0, currentLocs: [from] }];
    const one = recommendSingle({ locs: L, scored, priorities: pr, mode: S.mode, limit: 1, zoneGuard: S.zoneGuard,
                                  excludeTagged: S.excludeTagged, sizeMatch: true, rankers: rk, sizeFree });
    const rec = one.recs[0];
    if (!rec) return null;
    const dv = daily == null ? row.daily : daily;
    const g = singleGain(rec, { [code]: Number(dv) || 0 }, rk, L);
    if (!(g.gain >= Number(S.minGain))) return null;
    const lab = slotLabel(rec.target);
    return { to: rec.targetLoc, toDong: lab.dong, toPos: lab.pos, toSize: angleSizeOf(rec.target), gain: round(g.gain), dc: g.dc };
}

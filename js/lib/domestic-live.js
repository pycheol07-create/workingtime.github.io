// === js/lib/domestic-live.js ===
// 국내배송 '실제 연동 추정' — 순수 모듈(DOM/Firebase 없음). 2026-12-01 사용자 요청.
//
// 오늘 국내배송 계획(장 수, 예상값)보다 이지어드민 배송이 이미 많으면 화면 계획을 그만큼 올린다.
//   이지어드민 연동(integrations/ezadmin.delivery)은 '배송 건' 수라 장/건 비율을 곱해 장 수로 바꾼다.
//   비율: 설정(mainConfig.domesticLiveRatio)이 있으면 그 값 > 배운 비율 > 1.17(2026-10-22 대조: 낱개 330 / 화면 배송 282).
//   배운 비율 = 처리량자동입력(앱\처리량자동입력\국내비율.py)이 저녁에 실제 장 수(낱개 qty 합)를 구할 때 그 시각 배송 건 수를 같이
//   남긴 기록(integrations/shipTransmit.domesticRatio.{YYYY-MM-DD} = {qty, delivery, at})의 최근 쌍으로 Σqty/Σdelivery.
//   칸 이름(qty·delivery)을 한쪽만 바꾸면 비율이 조용히 기본값으로 돌아간다(시험 tests/domestic-live.test.js · 처리량자동입력/tests/test_국내비율.py).
//   ⚠️ 처리량 칸은 덮어쓰지 않는다 — 계획(분모)만 올리고 '실제 연동 추정' 이라고 알린다.
//   ⚠️ 이지어드민 배송 숫자는 배송처리 때 묶음으로 오른다(송장 → 배송). 배송처리 전에는 0 이라 올릴 일이 없다.
//
//   ratioOf(v)                 설정값 → 쓸 비율(1.0~1.6, 숫자가 아니면 기본)
//   learnRatio(pairs, today)   {날짜: {qty, delivery}} → { ratio, n, learned } — 3쌍 미만이면 기본
//   pickRatio(cfgVal, pairs, today)  설정 > 배운 비율 > 기본 → { ratio, src: 'config'|'learned'|'default', n }
//   liveEstimate(delivery, ratio)  배송 건 × 비율 → 장 수(반올림), 못 구하면 0
//   liveRaise({ planQty, delivery, ratio })  → { qty, raised, est } — 추정이 계획보다 클 때만 raised

export const DEFAULT_RATIO = 1.17;
export const RATIO_LO = 1.0;         // 한 건에 한 장보다 적을 수는 없다
export const RATIO_HI = 1.6;         // 잘못 넣은 설정이 계획을 크게 부풀리지 않게

export const MIN_PAIRS = 3;          // 이만큼 쌓이기 전에는 기본 비율
export const MAX_PAIRS = 10;         // 최근 쌍만(물량 구성이 바뀔 수 있다)
export const MAX_AGE_DAYS = 21;
export const MIN_DELIVERY = 50;      // 배송이 너무 적은 날(토요일 등)은 비율이 흔들려 뺀다

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : NaN; };
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const dayMs = (s) => Date.parse(s + 'T00:00:00Z');
const clamp = (r) => Math.round(Math.min(RATIO_HI, Math.max(RATIO_LO, r)) * 100) / 100;

export function ratioOf(v) {
    const r = num(v);
    if (v == null || v === '' || !(r > 0)) return DEFAULT_RATIO;
    return clamp(r);
}

/** 저장된 쌍 → 장/건 비율. today('YYYY-MM-DD') 이전 MAX_AGE_DAYS 안의 쌍만, 최신 MAX_PAIRS 개 */
export function learnRatio(pairs, today) {
    const fallback = { ratio: DEFAULT_RATIO, n: 0, learned: false };
    if (!pairs || typeof pairs !== 'object' || !DAY_RE.test(String(today || ''))) return fallback;
    const t = dayMs(today);
    const rows = Object.entries(pairs)
        .filter(([d, e]) => DAY_RE.test(d) && d < today && (t - dayMs(d)) / 86400000 <= MAX_AGE_DAYS
            && e && typeof e === 'object' && num(e.qty) > 0 && num(e.delivery) >= MIN_DELIVERY)
        .sort((a, b) => (a[0] < b[0] ? 1 : -1))
        .slice(0, MAX_PAIRS);
    if (rows.length < MIN_PAIRS) return { ...fallback, n: rows.length };
    const q = rows.reduce((a, [, e]) => a + num(e.qty), 0);
    const d = rows.reduce((a, [, e]) => a + num(e.delivery), 0);
    return { ratio: clamp(q / d), n: rows.length, learned: true };
}

/** 설정 > 배운 비율 > 기본 */
export function pickRatio(cfgVal, pairs, today) {
    const c = num(cfgVal);
    if (cfgVal != null && cfgVal !== '' && c > 0) return { ratio: clamp(c), src: 'config', n: 0 };
    const l = learnRatio(pairs, today);
    return { ratio: l.ratio, src: l.learned ? 'learned' : 'default', n: l.n };
}

/** 배송 건 × 비율 → 장 수 */
export function liveEstimate(delivery, ratio) {
    const d = num(delivery), r = num(ratio);
    if (!(d > 0) || !(r > 0)) return 0;
    return Math.round(d * r);
}

/** 계획 장 수와 추정을 견준다 — 추정이 더 크면 그 값으로 */
export function liveRaise({ planQty, delivery, ratio }) {
    const plan = Math.max(0, Math.round(num(planQty) || 0));
    const est = liveEstimate(delivery, ratio);
    return est > plan ? { qty: est, raised: true, est } : { qty: plan, raised: false, est };
}

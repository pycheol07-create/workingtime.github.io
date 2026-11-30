// === js/lib/domestic-live.js ===
// 국내배송 '실제 연동 추정' — 순수 모듈(DOM/Firebase 없음). 2026-12-01 사용자 요청.
//
// 오늘 국내배송 계획(장 수, 예상값)보다 이지어드민 배송이 이미 많으면 화면 계획을 그만큼 올린다.
//   이지어드민 연동(integrations/ezadmin.delivery)은 '배송 건' 수라 장/건 비율을 곱해 장 수로 바꾼다.
//   비율은 설정(mainConfig.domesticLiveRatio)이 있으면 그 값, 없으면 1.17(2026-10-22 대조: 낱개 330 / 화면 배송 282).
//   ⚠️ 처리량 칸은 덮어쓰지 않는다 — 계획(분모)만 올리고 '실제 연동 추정' 이라고 알린다.
//   ⚠️ 이지어드민 배송 숫자는 배송처리 때 묶음으로 오른다(송장 → 배송). 배송처리 전에는 0 이라 올릴 일이 없다.
//
//   ratioOf(v)                 설정값 → 쓸 비율(1.0~1.6, 숫자가 아니면 기본)
//   liveEstimate(delivery, ratio)  배송 건 × 비율 → 장 수(반올림), 못 구하면 0
//   liveRaise({ planQty, delivery, ratio })  → { qty, raised, est } — 추정이 계획보다 클 때만 raised

export const DEFAULT_RATIO = 1.17;
export const RATIO_LO = 1.0;         // 한 건에 한 장보다 적을 수는 없다
export const RATIO_HI = 1.6;         // 잘못 넣은 설정이 계획을 크게 부풀리지 않게

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : NaN; };

export function ratioOf(v) {
    const r = num(v);
    if (v == null || v === '' || !(r > 0)) return DEFAULT_RATIO;
    return Math.round(Math.min(RATIO_HI, Math.max(RATIO_LO, r)) * 100) / 100;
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

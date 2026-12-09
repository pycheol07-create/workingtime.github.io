// === js/lib/level-shift.js ===
// 물량 예측 — 급변 감지 (순수 함수 · DOM·Firebase 미의존). 2026-12-10.
//
// 지금 예측(요일 평균 × 최근 14일 맞춤 배율 × 7/30일 추세)은 이벤트가 끝나 물량이 하루 만에
// 내려가도 14일 동안 옛 수준을 기억해 높게 나온다(12/08~ 이벤트 종료 뒤 실제 379·435 에 예측 1,302·952).
// 그래서 최근 K 근무일이 모두 그날 예측과 같은 쪽으로 빗나가고, 그 (실제 ÷ 예측) 평균이
// threshold 넘게 벗어나면 '수준이 바뀌었다' 고 보고, 맞춤 배율 × 추세 대신 그 K일의
// (실제 ÷ 요일 평균) 평균을 쓴다. 연휴(쉰 날 3일 초과) 바로 뒤 근무일이 끼면 판정하지 않는다 —
// 밀린 물량을 급증으로 잘못 본다(리뷰 지적).
// 과거 78근무일(08/15~12/09) 비교: 평균 오차 352 → 335, 12/09 952 → 507(실제 435).
// 올라갈 때(이벤트 시작)도 같은 규칙. 평균 판정은 '둘 다 25% 넘게' 보다 하루 만에 꺼지는 일이 적지 않지만
// (모두 같은 쪽이어야 해서 크게 흔들리지는 않는다) 오차가 가장 작았다.

export const LEVEL_SHIFT_DEFAULTS = Object.freeze({ K: 2, threshold: 0.25, lo: 0.5, hi: 1.6 });

/**
 * @param {Array<{actual:number, predicted:number, dowAvg:number, afterBreak?:boolean}>} recent 최근 근무일(가까운 날 먼저)
 *   actual 그날 실제 · predicted 그날 이전 기록으로 낸 예측(급변 감지 전) · dowAvg 지금 기준 그 요일 평균
 *   afterBreak 앞 근무일과 3일 넘게 떨어진 날(연휴 뒤) — 하나라도 있으면 판정 안 함
 * @param {object} [opt] K·threshold·lo·hi
 * @returns {null | {dir:'down'|'up', factor:number}} 감지 안 되면 null
 */
export function detectLevelShift(recent, opt = {}) {
    const { K, threshold, lo, hi } = { ...LEVEL_SHIFT_DEFAULTS, ...opt };
    const rows = (Array.isArray(recent) ? recent : []).slice(0, K);
    if (rows.length < K) return null;
    if (rows.some(r => !(Number(r?.actual) > 0) || !(Number(r?.predicted) > 0) || !(Number(r?.dowAvg) > 0))) return null;
    if (rows.some(r => r.afterBreak)) return null;
    const errs = rows.map(r => r.actual / r.predicted);
    const mean = errs.reduce((a, e) => a + e, 0) / errs.length;
    const down = mean < 1 - threshold && errs.every(e => e < 1);
    const up = mean > 1 + threshold && errs.every(e => e > 1);
    if (!down && !up) return null;
    const avg = rows.reduce((s, r) => s + r.actual / r.dowAvg, 0) / rows.length;
    return { dir: down ? 'down' : 'up', factor: Math.max(lo, Math.min(hi, avg)) };
}

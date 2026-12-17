// === js/lib/weekday-qty.js ===
// 설명: 매일 하는 업무(교환반품)의 하루 예상 물량 — 요일 차이를 반영한다(순수 함수, 2026-12-17 사용자 결정).
//   요일 비율 = 최근 WINDOW 근무일 중 그 요일에 한 날 평균 ÷ 전체 한 날 평균(표본이 적은 만큼 1 쪽으로 당김)
//   평소 수준 = 최근 RECENT 회를 각 날의 요일 비율로 나눈 평균 → 예상 = 평소 수준 × 그 요일 비율
//   측정(2026-09-01~12-16, 한 날 55일): 하루 평균 오차 45.7개(최근 5회 평균) → 33.4개. 창 40·60, 당김 1·2·4, 평균·가운데값 비교로 고름.
//   DOM·State·Firebase 를 쓰지 않는다(node 테스트: tests/weekday-qty.test.js).

export const WEEKDAY_WINDOW = 60;      // 요일 비율을 배우는 최근 근무일 수
export const WEEKDAY_RECENT = 5;       // 평소 수준을 내는 최근 진행 횟수
export const WEEKDAY_MIN = 3;          // 이보다 표본이 적은 요일은 비율 1(요일 차이 없음)
export const WEEKDAY_PULL = 1;         // 비율을 1 쪽으로 당기는 표본 수

const 요일 = (id) => new Date(id + 'T00:00:00Z').getUTCDay();

/** 평균 — 한 번 크게 튄 날은 가운데값의 2배로 눌러서 넣는다 */
export function cappedMean(list) {
    const v = (list || []).filter(x => x > 0).sort((a, b) => a - b);
    if (v.length === 0) return 0;
    const cap = v[Math.floor(v.length / 2)] * 2;
    return v.reduce((a, x) => a + Math.min(x, cap), 0) / v.length;
}

/**
 * @param {Array<{id:string, qty:number}>} days  근무일별 물량(순서 무관, 0 = 안 한 날)
 * @param {string} dateStr  예상할 날 'YYYY-MM-DD'
 * @param {(id:string)=>number} [opts.kindOf]  그 날을 어느 요일로 볼지(0~6). 기본은 달력 요일 — 화면은 연휴 뒤 첫 근무일을 월요일(1)로 준다
 * @returns {{ value:number, level:number, factor:number, n:number } | null}
 *   value 예상 물량 · level 요일 차이를 뺀 하루 평균 · factor 그 요일 비율 · n 그 요일 표본 수(WEEKDAY_MIN 미만이면 factor 1). 한 날이 없으면 null
 */
export function weekdayQty(days, dateStr, { kindOf = 요일 } = {}) {
    const hits = (days || [])
        .filter(d => d && /^\d{4}-\d{2}-\d{2}$/.test(d.id))
        .sort((a, b) => a.id.localeCompare(b.id))
        .slice(-WEEKDAY_WINDOW)
        .filter(d => Number(d.qty) > 0)
        .map(d => ({ wd: kindOf(d.id), qty: Number(d.qty) }));
    if (hits.length === 0) return null;
    const all = cappedMean(hits.map(h => h.qty));
    const of = (wd) => hits.filter(h => h.wd === wd).map(h => h.qty);
    const factorOf = (wd) => {
        const q = of(wd);
        return q.length < WEEKDAY_MIN ? 1 : (q.length * cappedMean(q) / all + WEEKDAY_PULL) / (q.length + WEEKDAY_PULL);
    };
    const level = cappedMean(hits.slice(-WEEKDAY_RECENT).map(h => h.qty / factorOf(h.wd)));
    const wd = kindOf(dateStr);
    const factor = factorOf(wd);
    return { value: Math.round(level * factor), level: Math.round(level), factor, n: of(wd).length };
}

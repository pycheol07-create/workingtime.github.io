// === js/lib/weekend-order-adj.js ===
// 설명: 주말 주문 배율 보정(비교 기록용, 2026-12-07) — 휴일(토·일·앱 공휴일) 다음 첫 근무일 T 의 국내배송 아침 예상(AI 몫)에
//       '직전 휴일 하루 평균 카페24 주문건수 ÷ 평소 주말 평균'(0.7~1.3 로 자름)을 곱한 보정값을 계산한다.
//       화면 숫자·슬랙·처리량자동입력은 이 값을 쓰지 않는다 — 서버(앱\주말보정기록)가 node 로 불러 기록만 한다.
//
//  규칙
//    · 직전 휴일 = T 바로 앞에 이어진 off 날 전부(공휴일 판정은 호출하는 쪽이 해서 days[날짜].off 로 넘긴다).
//    · 주문건수가 없거나 0 이하인 휴일은 offMissing 에 넣고 incomplete = true. 평균은 있는 날로만, 하나도 없으면 ratio = null.
//    · 기준 = [T−window, T) 안의 토·일 중 주문건수 > 0 인 날(직전 휴일은 뺀다). baseN < minBase 면 ratio = null('base-short').
//    · ratio = clip(ratioRaw, lo, hi). 둘 다 소수 4자리로 반올림한 뒤 보정값을 계산한다(기록된 값으로 다시 계산할 수 있게).
//      — 분석(주말 평균 ÷ 토·일 섞은 기준 평균)과 같은 식이다.
//    · 요일 맞춘 배율(dowRatio, 리뷰 2026-12-07): 휴일 하루마다 '같은 요일 기준 평균'으로 나눈 비율의 평균을 clip.
//      토요일 → 기준 토요일 평균(baseSatAvg), 일요일 → 기준 일요일 평균(baseSunAvg), 평일 공휴일 → 토·일 섞은 평균(baseAvg).
//      그 요일 기준이 MIN_DOW_BASE 일보다 적으면 섞은 평균을 쓴다. early(토요일만)·일요일 누락 때 분자·분모 요일이 어긋나지 않게.
//    · adjQty = round(baseAi × ratio) + baseMibal — 미발은 배율을 곱하지 않는다. 미발 몫을 모르면(parts 없음 또는
//      baseAi + baseMibal ≠ base) round(base × ratio) 와 'mibal-unknown'. ratio 가 null 이면 adjQty = null. dowAdjQty 도 같은 식.
//    · early = 직전 휴일 마지막 날을 뺀 같은 계산(일요일 주문이 늦게 들어오기 전에 알 수 있는 값과 비교하려고).
//    · 날짜는 'YYYY-MM-DD' 글자, 요일은 UTC 로 센다(PC 시간대와 무관).
//
//  순수 모듈(DOM·State·Firebase 없음). 테스트: tests/weekend-order-adj.test.js (사례 tests/fixtures/weekend-order-adj-case.json —
//  앱\주말보정기록\tests\test_JS러너.py 도 같은 사례를 본다)

export const DEFAULT_CFG = Object.freeze({ window: 28, lo: 0.7, hi: 1.3, minBase: 4 });
/** 요일별 기준 평균을 쓰는 최소 일수 — 28일 창이면 토·일 각 3일 안팎이라 minBase(4)를 그대로 쓸 수 없다 */
export const MIN_DOW_BASE = 2;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 'YYYY-MM-DD' 에 n 일 더한 날짜 글자. 형식이 아니면 null. */
export function shiftDay(day, n) {
    if (typeof day !== 'string' || !DAY_RE.test(day)) return null;
    const d = new Date(`${day}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) return null;
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
}

/** 0=일 … 6=토 (UTC) */
const dowOf = (day) => new Date(`${day}T00:00:00Z`).getUTCDay();

const 숫자 = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const r2 = (v) => Math.round(v * 100) / 100;
const r4 = (v) => Math.round(v * 10000) / 10000;
const 평균 = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null);

const 주문 = (days, day) => {
    const o = days && days[day];
    const v = o ? 숫자(o.orders) : null;
    return v != null && v > 0 ? v : null;
};
const 쉼 = (days, day) => !!(days && days[day] && days[day].off === true);

/** T 가 '휴일 다음 첫 근무일' 인가 — 전날이 off 이고 T 자신은 off 가 아니다(T 가 days 에 없으면 근무일로 본다). */
export function isTargetDay(target, days) {
    const prev = shiftDay(target, -1);
    if (!prev) return false;
    return 쉼(days, prev) && !쉼(days, target);
}

/** T 바로 앞 연속 off 날(오래된 날부터). days 에 없는 날에서 멈춘다. */
export function precedingOffDays(target, days) {
    const out = [];
    let d = shiftDay(target, -1);
    while (d && 쉼(days, d)) {
        out.unshift(d);
        d = shiftDay(d, -1);
    }
    return out;
}

const clipOf = (raw, lo, hi) => Math.min(hi, Math.max(lo, raw));
const clipped4 = (raw, cfg) => {
    const ratioRaw = r4(raw);
    const ratio = r4(clipOf(ratioRaw, cfg.lo, cfg.hi));
    return { ratioRaw, ratio, clipped: ratio !== ratioRaw };
};

/** 배율 한 벌 — offDays(직전 휴일 중 쓸 날) 와 기준 평균으로. base = { avg, ok, denomOf(날짜) } */
function ratioOf(offDays, days, base, cfg) {
    const got = offDays.map(d => [d, 주문(days, d)]).filter(([, v]) => v != null);
    const offAvg = 평균(got.map(([, v]) => v));
    const none = { offAvg, ratioRaw: null, ratio: null, clipped: false, dowRatioRaw: null, dowRatio: null };
    if (!base.ok || offAvg == null || !(base.avg > 0)) return none;
    const main = clipped4(offAvg / base.avg, cfg);
    const dow = clipped4(평균(got.map(([d, v]) => v / base.denomOf(d))), cfg);
    return { offAvg, ...main, dowRatioRaw: dow.ratioRaw, dowRatio: dow.ratio };
}

/** 보정값 — 미발 몫을 알면 AI 몫에만 곱한다. */
function adjOf(ratio, base, baseAi, baseMibal, partsOk) {
    if (ratio == null || base == null) return null;
    if (partsOk) return Math.round(baseAi * ratio) + baseMibal;
    return Math.round(base * ratio);
}

/**
 * input: { target:'YYYY-MM-DD', days:{날짜:{off, orders}} (T−35~T−1), cfg:{window, lo, hi, minBase}, base, baseAi, baseMibal }
 * → { target, isTarget, offDays, offN, offOrdersAvg, offMissing, incomplete, baseFrom, baseTo, baseN, baseAvg,
 *     baseSatAvg, baseSatN, baseSunAvg, baseSunN, ratioRaw, ratio, clipped, dowRatioRaw, dowRatio,
 *     base, baseAi, baseMibal, adjQty, dowAdjQty, early:{days, ratio, adjQty, dowRatio, dowAdjQty}, note:[] }
 * note: 'not-target' · 'off-missing'(휴일 주문건수 일부 없음) · 'off-orders-none'(하나도 없음) · 'base-short' · 'no-base'(아침 예상 없음)
 *       · 'parts-mismatch'(AI+미발 ≠ 예상) · 'mibal-unknown'
 */
export function weekendAdjPlan(input) {
    const i = input && typeof input === 'object' ? input : {};
    const target = i.target;
    if (typeof target !== 'string' || !DAY_RE.test(target) || shiftDay(target, 0) !== target) {
        throw new Error('target 이 YYYY-MM-DD 가 아닙니다');
    }
    const days = i.days && typeof i.days === 'object' ? i.days : {};
    const c = { ...DEFAULT_CFG, ...(i.cfg && typeof i.cfg === 'object' ? i.cfg : {}) };
    const cfg = {
        window: Math.max(1, Math.floor(숫자(c.window) ?? DEFAULT_CFG.window)),
        lo: 숫자(c.lo) ?? DEFAULT_CFG.lo,
        hi: 숫자(c.hi) ?? DEFAULT_CFG.hi,
        minBase: Math.max(1, Math.floor(숫자(c.minBase) ?? DEFAULT_CFG.minBase))
    };
    const note = [];
    const isTarget = isTargetDay(target, days);
    if (!isTarget) note.push('not-target');

    // 직전 휴일
    const offDays = isTarget ? precedingOffDays(target, days) : [];
    const offMissing = offDays.filter(d => 주문(days, d) == null);
    const incomplete = offMissing.length > 0;
    if (incomplete) note.push(offMissing.length === offDays.length ? 'off-orders-none' : 'off-missing');

    // 기준 — [T−window, T) 안 토·일, 주문 > 0, 직전 휴일 제외
    const baseFrom = shiftDay(target, -cfg.window);
    const baseTo = shiftDay(target, -1);
    const offSet = new Set(offDays);
    const sat = [], sun = [];
    for (let d = baseFrom; d && d <= baseTo; d = shiftDay(d, 1)) {
        const w = dowOf(d);
        if ((w === 0 || w === 6) && !offSet.has(d)) {
            const v = 주문(days, d);
            if (v != null) (w === 6 ? sat : sun).push(v);
        }
    }
    const baseN = sat.length + sun.length;
    const baseAvgRaw = 평균([...sat, ...sun]);
    const satAvg = 평균(sat), sunAvg = 평균(sun);
    const baseOk = baseN >= cfg.minBase;
    if (isTarget && !baseOk) note.push('base-short');
    const denomOf = (d) => {
        const w = dowOf(d);
        if (w === 6 && sat.length >= MIN_DOW_BASE) return satAvg;
        if (w === 0 && sun.length >= MIN_DOW_BASE) return sunAvg;
        return baseAvgRaw;
    };
    const baseInfo = { avg: baseAvgRaw, ok: baseOk, denomOf };

    // 아침 예상(AI 몫·미발 몫)
    const base = 숫자(i.base);
    const baseAi = 숫자(i.baseAi);
    const baseMibal = 숫자(i.baseMibal);
    const partsGiven = baseAi != null && baseMibal != null;
    const partsOk = partsGiven && base != null && baseAi + baseMibal === base;
    if (base == null) note.push('no-base');
    else if (!partsOk) {
        if (partsGiven) note.push('parts-mismatch');
        note.push('mibal-unknown');
    }

    const main = ratioOf(offDays, days, baseInfo, cfg);
    const earlyDays = offDays.slice(0, -1);
    const early = ratioOf(earlyDays, days, baseInfo, cfg);
    const adj = (r) => adjOf(r, base, baseAi, baseMibal, partsOk);

    return {
        target, isTarget,
        offDays, offN: offDays.length,
        offOrdersAvg: main.offAvg == null ? null : r2(main.offAvg),
        offMissing, incomplete,
        baseFrom, baseTo, baseN,
        baseAvg: baseAvgRaw == null ? null : r2(baseAvgRaw),
        baseSatAvg: satAvg == null ? null : r2(satAvg), baseSatN: sat.length,
        baseSunAvg: sunAvg == null ? null : r2(sunAvg), baseSunN: sun.length,
        ratioRaw: main.ratioRaw, ratio: main.ratio, clipped: main.clipped,
        dowRatioRaw: main.dowRatioRaw, dowRatio: main.dowRatio,
        base, baseAi: partsGiven ? baseAi : null, baseMibal: partsGiven ? baseMibal : null,
        adjQty: adj(main.ratio), dowAdjQty: adj(main.dowRatio),
        early: { days: earlyDays, ratio: early.ratio, adjQty: adj(early.ratio), dowRatio: early.dowRatio, dowAdjQty: adj(early.dowRatio) },
        note
    };
}

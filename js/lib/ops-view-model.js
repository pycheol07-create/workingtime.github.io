// === js/lib/ops-view-model.js ===
// 운영 리포트 화면 모델 — 탭 4개(요약·생산성·인력·비용)가 그릴 숫자를 한 번에 만든다(운영 리포트 내용 통합, 2026-11-05).
// 계산은 js/lib/ops-metrics.js(opsSummary·periodMetrics·partSummary)와 js/lib/task-owner.js 를 그대로 쓰고,
// 여기서는 '화면에 무엇을 어떤 모양으로 넘기나' 만 정한다. 화면은 js/ui-ops-view.js(그리기만).
//
// 금액 가리기: canCost(data.reports) 가 false 면 금액 칸(인건비·원가·손실 금액·매출)은 **모델 단계에서 null** 이다.
//   시급표·인건비 합계 같은 원재료도 모델에 담지 않는다 — 모델 통째로 분석 권한 화면에 넘겨도 금액이 새지 않게.
// 직원 이름도 모델에 담지 않는다(업무 담당 변화는 업무 이름·날짜·건수만). 이름이 필요한 화면은 task-owner.js 를 직접 부른다.
// 입력 days·prevDays·baselineDays·allDays 는 지금 이름으로 합친 사본(aliasHistoryView)을 넘길 것. 모델 모양은
// scratchpad ops_model_contract.md 와 tests/ops-view-model.test.js 가 기준이다.
// ※ 순수 모듈(DOM·Firebase 없음). 읽기만 한다. 테스트: tests/ops-view-model.test.js

import {
    opsSummary, periodMetrics, partSummary, baselineSpeeds, lastDayIdOf, previousPeriodOf, rollingBaselineOf,
    periodDaysOf, PARTS, OEE_LEVELS, OVERLOAD_UTIL, overloadUtilOf, periodSpeeds, speedWindowOf
} from './ops-metrics.js?v=b095729461f4-2394b131';
import { taskNameOf, TASK } from './task-ids.js?v=9c41e71742ef-83b1f46d';
import { aliasTaskName } from './task-alias-view.js?v=2e131477eb8e-af660ceb';
import { taskListOf, ownerByPeriod, detectOwnerChanges, CAP_MINUTES } from './task-owner.js?v=82e303e4c972-e73c99c8';
import { dailyTaskStats } from '../task-throughput.js?v=6c5add29d96b-0d55f842';
import { AUTO_END_TIME } from './record-close.js?v=c8683e426085-11b6fe97';

/** 판정 기준 — 진단 문장·부족/여유 일자가 같이 쓴다. */
export const OPS_VIEW_LEVELS = Object.freeze({
    shortGap: 0.5,        // 출근 − 필요 가 이보다 작으면(−0.5명 미만) '부족한 날'
    spareGap: 1.0,        // 출근 − 필요 가 이보다 크면(+1명 초과) '여유 있는 날'
    effGood: 95,          // 효율(%) 이 이 이상이면 평상시 수준
    effBad: 90,           // 이 이하면 느림
    utilLow: 80,          // 가동률(%) 이 이 미만이면 '기록 없는 시간 많음'
    lossMinMinutes: 30,   // 손실 상위 업무로 꼽는 최소 손실 분
    topN: 3,              // 손실 상위 업무·부족/여유 일자를 몇 개까지
    // 부족·여유 일자의 '실제 결과' 판정(2026-11-23 사용자 결정 — 마감시각 + 그날 속도)
    dayEnd: AUTO_END_TIME, // 업무일 종료(자동마감 시각과 같은 값)
    lateGraceMin: 10,     // 마감·퇴근이 종료 + 이 분을 넘으면 '늦게 마감'
    fastEff: 105,         // 그날 효율이 이 이상이면 '평소보다 빨리 처리'
    idleHours: 1          // 1인 기록 없는 시간(시간)이 이 이상이면 여유 확인
});

const num = (v) => Number(v) || 0;
const arr = (v) => (Array.isArray(v) ? v : (v && typeof v === 'object' ? Object.values(v) : []));
const pct = (a, b) => (a != null && b != null && b > 0 ? ((a - b) / b) * 100 : null);
const pp = (a, b) => (a != null && b != null ? a - b : null);
const uphOf = (qty, minutes) => (minutes > 0 && qty > 0 ? qty / (minutes / 60) : null);
const r1 = (v) => (Math.round(v * 10) / 10).toFixed(1);

const hhmmOk = (v) => (typeof v === 'string' && /^\d{2}:\d{2}$/.test(v) ? v : null);
const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/**
 * 그날 실제 결과 — 실제로 일이 끝난 시각 = 출근자 퇴근(outTime)·업무 기록 종료(endTime) 중 가장 늦은 것
 *   (둘 다 없을 때만 마감 버튼 시각 closeEndTime — 마감은 '누른 시각' 이라 늦게 눌러도 늦게 일한 게 아니다).
 * 늦게 퇴근한 사람 수 · 그날 효율 · 1인 기록 없는 시간. 이름은 담지 않는다(사람 수만).
 */
export function dayResultOf(day, s, speeds) {
    const L = OPS_VIEW_LEVELS;
    const limit = toMin(L.dayEnd) + L.lateGraceMin;
    const later = (a, b) => (!a ? b : !b ? a : (b > a ? b : a));
    let lastWork = null, lateOut = 0;
    arr(day && day.workRecords).forEach(r => { lastWork = later(lastWork, hhmmOk(r && r.endTime)); });
    // 출근자로 센 사람만(시스템 계정·명부 밖 제외 — s.attended 와 같은 집합)
    const counted = s && s.attended instanceof Set ? s.attended : new Set();
    const att = (day && day.dailyAttendance && typeof day.dailyAttendance === 'object') ? day.dailyAttendance : {};
    Object.entries(att).forEach(([name, a]) => {
        if (!counted.has(String(name).trim())) return;
        const o = hhmmOk(a && typeof a.outTime === 'string' ? a.outTime.trim().slice(0, 5) : null);
        if (!o) return;
        lastWork = later(lastWork, o);
        if (toMin(o) > limit) lateOut++;
    });
    const closeAt = hhmmOk(day && day.closeEndTime);
    const endAt = lastWork || closeAt;
    // 그날 효율 — 처리량·평상시 속도가 다 있는 업무만(표준 분 ÷ 실제 분)
    let stdMin = 0, actMin = 0;
    Object.entries(dailyTaskStats(day)).forEach(([task, t]) => {
        const spd = num(speeds && speeds[task]);
        if (spd > 0 && t.qty > 0 && t.minutes > 0) { stdMin += t.qty / spd; actMin += t.minutes; }
    });
    // 기록 없는 시간(lossMinutes)은 potentialMembers 기준으로 셌다 — 같은 사람 수로 나눈다
    const n = s && s.potentialMembers ? s.potentialMembers.size : 0;
    return {
        endAt, endFrom: lastWork ? 'work' : (closeAt ? 'close' : null),
        late: !!(endAt && toMin(endAt) > limit),
        lateOut,
        efficiency: actMin > 0 ? (stdMin / actMin) * 100 : null,
        idleHoursPerPerson: n > 0 ? s.lossMinutes / n / 60 : null
    };
}

/**
 * 부족·여유 날의 실제 판정. kind = 'short' | 'spare'.
 * @returns {{code, tone, text}} code: shortLate(실제 부족) · shortFast(빨리 처리해 메움) · shortCalc(계산만 부족)
 *   · spareLate(늦게 끝남 — 여유 아님) · spareOk(여유 확인) · spareCalc(계산만 여유) · open(진행 중) · noEnd(종료 기록 없음)
 */
export function dayVerdictOf(kind, res, { isToday = false } = {}) {
    const L = OPS_VIEW_LEVELS;
    if (isToday) return { code: 'open', tone: 'info', text: '진행 중' };
    const eff = res.efficiency != null ? `효율 ${Math.round(res.efficiency)}%` : null;
    const endTxt = res.endAt ? `${res.endAt} 종료` : '';
    const lateTxt = [endTxt, res.lateOut > 0 ? `늦게 퇴근 ${res.lateOut}명` : ''].filter(Boolean).join(' · ');
    const idle = res.idleHoursPerPerson != null && res.idleHoursPerPerson >= L.idleHours ? `기록 없는 시간 1인 ${r1(res.idleHoursPerPerson)}시간` : null;
    const join = (...xs) => xs.filter(Boolean).join(' · ');
    if (kind === 'short') {
        if (res.late) return { code: 'shortLate', tone: 'bad', text: join('실제 부족', lateTxt) };
        if (!res.endAt) return { code: 'noEnd', tone: 'info', text: join('종료 기록 없음', eff) };
        if (res.efficiency != null && res.efficiency >= L.fastEff) return { code: 'shortFast', tone: 'warn', text: join(`제시간 종료(${res.endAt})`, `평소보다 빨리 처리해 메움(${eff})`) };
        return { code: 'shortCalc', tone: 'info', text: join(`제시간 종료(${res.endAt})`, '계산상만 부족', eff) };
    }
    if (res.late) return { code: 'spareLate', tone: 'bad', text: join('여유 아님', lateTxt) };
    if (!res.endAt) return { code: 'noEnd', tone: 'info', text: join('종료 기록 없음', eff, idle) };
    if ((res.efficiency != null && res.efficiency <= L.effBad) || idle) return { code: 'spareOk', tone: 'good', text: join('여유 확인', endTxt, eff, idle) };
    return { code: 'spareCalc', tone: 'info', text: join(endTxt, '계산상만 여유', eff) };
}

/**
 * 하루 필요 인원의 업무별 내역 — people 합 = 그날 필요 인원(필요 시간 비율로 나눈다). 필요 시간 많은 순.
 * qtyMissing = 처리량 입력 업무인데 처리량이 없음(기록 시간을 그대로 셌다).
 */
function dayTaskNeeds(s, qtySet) {
    const total = num(s.demandMinutes);
    return (s.demandParts || []).map(p => ({
        task: p.task, qty: p.qty, minutes: p.minutes, needMinutes: p.needMinutes,
        stdUph: p.speed > 0 ? p.speed * 60 : null, basis: p.basis,
        qtyMissing: p.basis === 'record' && qtySet.has(p.task),
        people: total > 0 ? s.requiredFTE * p.needMinutes / total : 0
    })).sort((a, b) => b.needMinutes - a.needMinutes || (a.task < b.task ? -1 : 1));
}

/** 12시간 넘는 기록 가운데 필요 인원에 그대로 들어간 것(물량 ÷ 속도로 센 업무의 기록은 필요 인원과 무관). */
function cappedInNeed(s) {
    const byRecord = new Set((s.demandParts || []).filter(p => p.basis !== 'speed').map(p => p.task));
    return arr(s.records).filter(r => r && byRecord.has(r.task) && num(r.duration) > CAP_MINUTES).length;
}

/** 기간의 업무별 필요 인원(하루 평균) — people 합 = 일평균 필요 인원. recordPeople = 그중 기록 시간을 그대로 센 몫. */
function taskNeedsOf(staffDays) {
    const map = new Map();
    staffDays.forEach(d => d.tasks.forEach(t => {
        const o = map.get(t.task) || { task: t.task, people: 0, recordPeople: 0, needMinutes: 0, minutes: 0, qty: 0 };
        o.people += t.people;
        if (t.basis !== 'speed') o.recordPeople += t.people;
        o.needMinutes += t.needMinutes; o.minutes += t.minutes; o.qty += t.qty;
        map.set(t.task, o);
    }));
    const n = staffDays.length;
    return [...map.values()].map(o => ({ ...o, people: o.people / n, recordPeople: o.recordPeople / n }))
        .sort((a, b) => b.people - a.people || (a.task < b.task ? -1 : 1));
}

/** 달별 묶음(연간 보기) — 평균은 그 달 운영일 평균, 날 수는 부족·여유·처리량 없는 날. 달 이른 순. */
export function staffMonthsOf(staffDays) {
    const map = new Map();
    (staffDays || []).forEach(d => {
        const k = String(d.date).slice(0, 7);
        if (!map.has(k)) map.set(k, []);
        map.get(k).push(d);
    });
    const avg = (list, f) => list.reduce((t, d) => t + f(d), 0) / list.length;
    return [...map.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([month, list]) => ({
        month, days: list.length,
        attended: avg(list, d => d.attended), worked: avg(list, d => d.worked),
        demandMinutes: avg(list, d => num(d.demandMinutes)), availHours: avg(list, d => d.availHours),
        required: avg(list, d => d.required), gap: avg(list, d => d.gap),
        shortDays: list.filter(d => d.status === 'short').length,
        spareDays: list.filter(d => d.status === 'spare').length,
        noQtyDays: list.filter(d => d.status === 'noQty').length
    }));
}

/** 기간 하루 문서들의 첫날·마지막 날 id. */
function rangeOf(days) {
    let from = null, to = null;
    (days || []).forEach(d => {
        if (!d || typeof d.id !== 'string') return;
        if (!from || d.id < from) from = d.id;
        if (!to || d.id > to) to = d.id;
    });
    return { from, to };
}

/** 처리량 입력 업무인가(설정 quantityTaskTypes, 옛 이름 포함). */
function qtyTaskSetOf(cfg) {
    return new Set(arr(cfg && cfg.quantityTaskTypes).map(n => aliasTaskName(n, cfg)).filter(Boolean));
}

/**
 * 화면에 넘길 입력 한 벌 — 기간(단위·키)으로 days·prevDays·baselineDays 를 고른다. allDays 는 지금 이름으로 합친 사본.
 * @returns {{days, prevDays, prevKey, baselineDays, baselineLabel}}
 */
export function opsModelInputs(gran, key, allDays) {
    const days = periodDaysOf(gran, key, allDays);
    const prev = previousPeriodOf(gran, key, allDays);
    const base = rollingBaselineOf(gran, key, allDays);
    return { days, prevDays: prev.days, prevKey: prev.key, baselineDays: base.data, baselineLabel: base.description };
}

/**
 * 업무 담당 변화 요약 — 업무별 주 인원이 바뀐 지점(task-owner.js, 주 단위·2주 연속 1위). 이름은 담지 않는다.
 * ownerDays = 보통 메모리의 최근 13개월 전체(+ 이번 달). from·to 를 주면 그 기간 안의 변경을 inPeriod 로 표시.
 * 진행 중 주도 센다(liveOk) — 이번 주 기록으로 정해진 변경은 tentative(잠정).
 * @returns {{windowLabel, gran, hold, changedTasks, inPeriodTasks, items:[{task, date, inPeriod, tentative}]}}  items 는 날짜 늦은 순
 */
export function ownerChangeSummary(ownerDays, cfg, { today = null, from = null, to = null, gran = 'week', hold = 2 } = {}) {
    const days = Array.isArray(ownerDays) ? ownerDays : [];
    const tasks = taskListOf(days, { exclude: [taskNameOf(TASK.admin, cfg || {})] });
    const items = [];
    const changed = new Set(), inPeriod = new Set();
    tasks.forEach(task => {
        const rows = ownerByPeriod(days, task, { gran });
        const det = detectOwnerChanges(rows, { hold, today, liveOk: true });   // 진행 중 주도 셈(2026-11-10)
        det.changes.forEach(c => {
            const inP = !!(from && to && c.date >= from && c.date <= to);
            items.push({ task, date: c.date, inPeriod: inP, tentative: !!c.tentative });
            changed.add(task);
            if (inP) inPeriod.add(task);
        });
    });
    items.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (a.task < b.task ? -1 : 1)));
    return {
        windowLabel: '최근 13개월', gran, hold,
        changedTasks: changed.size, inPeriodTasks: inPeriod.size, items
    };
}

/** 헤드라인 칸 하나. 비교값이 없으면 null. */
function headItem(key, label, unit, value, prev, base, { deltaKind = 'pct', better = 'up', locked = false, ...extra } = {}) {
    const d = deltaKind === 'pp' ? pp : pct;
    return {
        key, label, unit, value, prev, base,
        vsPrev: value == null ? null : d(value, prev),
        vsBase: value == null ? null : d(value, base),
        deltaKind, better, locked, ...extra
    };
}

/** 업무별 표 행(시간·UPH·평상시 속도·손실분·전기 대비). cost 류는 canCost 일 때만. */
function taskRows(cur, prev, speeds, qtySet, canCost) {
    const totalMin = Object.values(cur.tasks).reduce((s, t) => s + t.minutes, 0);
    return Object.entries(cur.tasks)
        .filter(([, t]) => t.minutes > 0 || t.qty > 0)
        .map(([task, t]) => {
            const spd = num(speeds && speeds[task]);           // 개/분
            const p = prev.tasks[task] || { minutes: 0, qty: 0, cost: 0 };
            const hasStd = spd > 0 && t.qty > 0;
            const stdMinutes = hasStd ? t.qty / spd : null;
            const lossMinutes = hasStd ? Math.max(0, t.minutes - stdMinutes) : 0;
            const uph = uphOf(t.qty, t.minutes);
            const prevUph = uphOf(p.qty, p.minutes);
            const perMin = t.minutes > 0 ? t.cost / t.minutes : 0;
            return {
                task,
                isQty: qtySet.has(task) || t.qty > 0,
                minutes: t.minutes,
                qty: t.qty,
                share: totalMin > 0 ? (t.minutes / totalMin) * 100 : 0,
                uph,
                stdUph: spd > 0 ? spd * 60 : null,
                efficiency: hasStd && t.minutes > 0 ? (stdMinutes / t.minutes) * 100 : null,
                lossMinutes,
                prevMinutes: p.minutes,
                prevUph,
                vsPrevMinutes: pct(t.minutes, p.minutes),
                vsPrevUph: pct(uph, prevUph),
                cost: canCost ? t.cost : null,
                lossCost: canCost ? lossMinutes * perMin : null
            };
        })
        .sort((a, b) => b.minutes - a.minutes || (a.task < b.task ? -1 : 1));
}

/** 진단 3줄 — 속도·인력·손실(기록이 없는 기간은 1줄). 문장에 금액·직원 이름을 넣지 않는다. */
function diagnosesOf(cur, prev, hasPrev, hasBaseline, lossTasks, shortDays, spareDays, empty) {
    const L = OPS_VIEW_LEVELS;
    if (empty) {
        return [{ key: 'empty', tone: 'info', text: '이 기간에 업무 기록이 없습니다.' }];
    }
    // 처리량이 하나도 없는 기간(오늘 입력 전 등) — 효율 0%·필요 0명은 '느림·여유' 가 아니라 '아직 모름'
    const noQty = !(num(cur.totalQuantity) > 0);
    // 1) 속도(효율 = 평상시 속도 대비)
    let speed;
    if (noQty) speed = { key: 'speed', tone: 'info', text: '처리량 입력 전이라 처리 속도를 비교할 수 없습니다.' };
    else if (!hasBaseline) speed = { key: 'speed', tone: 'info', text: '평상시 속도 기준이 없어 처리 속도를 비교할 수 없습니다.' };
    else {
        const eff = cur.efficiencyRatio;
        const tail = hasPrev && prev.efficiencyRatio > 0 ? ` 전기 ${Math.round(prev.efficiencyRatio)}% → 지금 ${Math.round(eff)}%.` : '';
        if (eff <= L.effBad) speed = { key: 'speed', tone: 'bad', text: `처리 속도가 평상시보다 느립니다(효율 ${Math.round(eff)}%).${tail}` };
        else if (eff < L.effGood) speed = { key: 'speed', tone: 'warn', text: `처리 속도가 평상시보다 조금 느립니다(효율 ${Math.round(eff)}%).${tail}` };
        else if (eff >= 105) speed = { key: 'speed', tone: 'good', text: `처리 속도가 평상시보다 빠릅니다(효율 ${Math.round(eff)}%).${tail}` };
        else speed = { key: 'speed', tone: 'good', text: `처리 속도가 평상시 수준입니다(효율 ${Math.round(eff)}%).${tail}` };
    }
    // 2) 인력(출근 vs 필요)
    let staff;
    const gap = cur.availableFTE - cur.requiredFTE;
    const nums = `출근 ${r1(cur.availableFTE)}명 / 필요 ${r1(cur.requiredFTE)}명`;
    if (noQty) staff = { key: 'staff', tone: 'info', text: `처리량 입력 전이라 필요 인원을 계산할 수 없습니다. 출근 ${r1(cur.availableFTE)}명.` };
    else if (!hasBaseline) staff = { key: 'staff', tone: 'info', text: `필요 인원을 계산할 수 없습니다(평상시 속도 기준 없음). 출근 ${r1(cur.availableFTE)}명.` };
    else if (!(cur.requiredFTE > 0)) staff = { key: 'staff', tone: 'info', text: `필요 인원을 계산할 수 없습니다(처리량이 있는 업무에 평상시 속도가 없음). 출근 ${r1(cur.availableFTE)}명.` };
    else if (overloadUtilOf(cur) >= OVERLOAD_UTIL) staff = { key: 'staff', tone: 'bad', text: `출근해 있던 시간이 거의 모두 업무로 채워졌습니다(여유 시간 거의 없음). ${nums}.` };
    else if (gap < -L.shortGap) staff = { key: 'staff', tone: 'bad', text: `하루 평균 ${r1(-gap)}명 부족합니다(${nums}). 부족한 날 ${shortDays}일.` };
    else if (gap > L.spareGap) staff = { key: 'staff', tone: 'warn', text: `하루 평균 ${r1(gap)}명 여유가 있습니다(${nums}). 여유 있는 날 ${spareDays}일.` };
    else staff = { key: 'staff', tone: 'good', text: `출근 인원이 필요 인원과 맞습니다(${nums}).` };
    // 3) 손실(가장 많이 늦어진 업무 → 없으면 기록 없는 시간)
    let loss;
    const top = lossTasks[0];
    if (top) loss = { key: 'loss', tone: 'warn', text: `가장 많이 늦어진 업무는 ${top.task}입니다 — 평상시 속도보다 ${r1(top.lossMinutes / 60)}시간 더 걸렸습니다.` };
    else if (cur.utilizationRate > 0 && cur.utilizationRate < L.utilLow) loss = { key: 'loss', tone: 'warn', text: `출근 후 업무 기록이 없는 시간이 ${r1(cur.availabilityLossMinutes / 60)}시간입니다(가동률 ${Math.round(cur.utilizationRate)}%).` };
    else loss = { key: 'loss', tone: 'good', text: '평상시보다 크게 늦어진 업무가 없습니다.' };
    return [speed, staff, loss];
}

/** 데이터 주의 줄 — 숫자를 믿기 전에 알아야 할 것. [{code, text, n?}] — n = 날·건 수(기록 누락 4종, 운영 계획 리스크가 씀) */
function notesOf({ cur, hasPrev, hasBase, hasBaseline, days, today, qtySet, canCost, wages }) {
    const st = cur.staffing;
    const out = [];
    if (!hasBaseline) out.push({ code: 'noBaseline', text: '평상시 속도 기준이 없어 효율·필요 인원·OEE 를 낼 수 없습니다.' });
    if (!hasPrev) out.push({ code: 'noPrev', text: '전기 기록이 없어 전기 대비를 비울 수밖에 없습니다.' });
    if (!hasBase) out.push({ code: 'noBase', text: '평소 비교 기준 기간에 기록이 없어 평소 대비를 비웠습니다.' });
    if (today && (days || []).some(d => d && d.id === today)) out.push({ code: 'today', text: '오늘은 진행 중이라 물량이 덜 찼을 수 있습니다.' });
    if (st.estimatedDays > 0) out.push({ code: 'estimated', n: st.estimatedDays, text: `출근 기록을 추정한 날 ${st.estimatedDays}일.` });
    if (st.stdHourDays > 0) out.push({ code: 'stdHours', n: st.stdHourDays, text: `퇴근 기록이 없어 표준 근무시간으로 센 날 ${st.stdHourDays}일.` });
    if (st.offRosterMinutes > 0) out.push({ code: 'offRoster', text: `명부 밖(시스템 계정 등) 업무 기록 ${r1(st.offRosterMinutes / 60)}시간 — 가동률에서 가용 = 기록으로 셉니다.` });
    let missingQtyDays = 0, capped = 0, noWageMinutes = 0;
    (days || []).forEach(d => {
        const recs = arr(d && d.workRecords);
        const q = (d && d.taskQuantities) || {};
        const missing = new Set();
        recs.forEach(r => {
            if (!r) return;
            const m = num(r.duration);
            if (m > CAP_MINUTES) capped++;
            if (r.task && qtySet.has(r.task) && m > 0 && !(num(q[r.task]) > 0)) missing.add(r.task);
            if (canCost && m > 0) {
                const name = r.member == null ? '' : String(r.member).trim();
                if (name && !(num(wages[name] != null ? wages[name] : wages[r.member]) > 0)) noWageMinutes += m;
            }
        });
        if (missing.size > 0) missingQtyDays++;
    });
    if (missingQtyDays > 0) out.push({ code: 'missingQty', n: missingQtyDays, text: `처리량 입력 업무에 시간만 있고 처리량이 없는 날 ${missingQtyDays}일 — 그 업무 속도가 낮게 나옵니다.` });
    if (capped > 0) out.push({ code: 'capped', n: capped, text: `12시간 넘는 업무 기록 ${capped}건('종료'를 안 누른 기록일 수 있음).` });
    if (canCost && noWageMinutes > 0) out.push({ code: 'noWage', text: `시급이 없는 사람의 기록 ${r1(noWageMinutes / 60)}시간 — 인건비 0 으로 셉니다.` });
    return out;
}

/**
 * 운영 리포트 화면 모델.
 * @param {object} p
 * @param {Array}  p.days          그 기간 하루 문서(지금 이름 사본)
 * @param {Array}  [p.prevDays]    전기(previousPeriodOf)
 * @param {Array}  [p.baselineDays] 평소 비교 기준(rollingBaselineOf .data)
 * @param {string} [p.baselineLabel] 평소 기준 설명(rollingBaselineOf .description)
 * @param {Array}  [p.allDays]     메모리 이력 전체 — 평상시 속도(오늘 제외·기간 끝까지)
 * @param {Array}  [p.ownerDays]   업무 담당 변화를 볼 이력(기본 allDays). false 면 계산하지 않음(owner = null)
 * @param {object} [p.cfg]         appConfig
 * @param {string} [p.today]       'YYYY-MM-DD' — 평상시 속도·담당 변화에서 뺀다
 * @param {boolean}[p.canCost]     금액을 볼 권한(data.reports). false 면 금액 칸 전부 null
 * @returns {OpsModel} 모양은 ops_model_contract.md
 */
export function buildOpsModel({
    days = [], prevDays = [], baselineDays = [], baselineLabel = '', allDays = [], ownerDays = null,
    cfg = {}, today = null, canCost = false
} = {}) {
    const list = Array.isArray(days) ? days : [];
    const L = OPS_VIEW_LEVELS;
    // 평상시 속도 = 각 기간 직전 최근 4주(2026-11-23 사용자 결정 — 전체 기간 평균은 요즘보다 느려 필요 인원이 많게 나왔다).
    //   이번 기간·전기·평소 비교가 각자 자기 직전 4주로 잰다(periodSpeeds) — 한쪽만 자기 기간이 섞이지 않게
    const speeds = periodSpeeds(allDays, list, { skipDate: today });
    const sum = opsSummary(list, prevDays, allDays, cfg, { speeds, prevSpeeds: periodSpeeds(allDays, prevDays, { skipDate: today }), skipDate: today });
    const { cur, prev, wageMap } = sum;
    const base = periodMetrics(baselineDays || [], cfg, { speeds: periodSpeeds(allDays, baselineDays, { skipDate: today }), wageMap });
    const hasPrev = prev.staffing.dayCount > 0;
    const hasBase = base.staffing.dayCount > 0;
    const hasBaseline = cur.staffing.hasBaseline;
    const empty = cur.staffing.dayCount === 0;
    const qtySet = qtyTaskSetOf(cfg);
    const { from, to } = rangeOf(list);

    const perDayQty = (m) => (m.staffing.dayCount > 0 ? m.totalQuantity / m.staffing.dayCount : null);
    const uph = (m) => uphOf(m.totalQuantity, m.totalActualWorkedMinutes);
    const unitCostOf = (m) => (m.unitCost && m.unitCost.isValid ? m.unitCost.costs.total : null);
    const oeeLevel = (v) => (v >= OEE_LEVELS.good ? 'good' : v >= OEE_LEVELS.warn ? 'warn' : 'bad');
    const P = (m, ok) => (ok ? m : null);

    // ── 인력 일자 ──
    const staffDays = cur.staffing.perDay.map(({ day, s }) => ({
        date: day.id,
        attended: s.attended.size,
        worked: s.workers.size,
        required: s.requiredFTE,
        gap: s.attended.size - s.requiredFTE,
        recordMinutes: s.recordMinutes,
        qty: Object.values(day.taskQuantities || {}).reduce((t, v) => t + num(v), 0),
        lossMinutes: s.lossMinutes,
        estimated: !!s.estimated,
        usedPresence: !!s.usedPresence,
        result: dayResultOf(day, s, speeds),
        // 필요 인원의 근거(2026-12-16) — 필요 시간 ÷ (1인 재실 × 가동률 설정). 이름은 없이 사람 수만
        isToday: day.id === today,
        demandMinutes: num(s.demandMinutes),
        availHours: s.availHours,
        stdHours: s.stdHours,
        presenceCounted: s.presence.counted,
        presenceAvgHours: s.presence.counted > 0 ? s.presence.avgMinutesPerPerson / 60 : null,
        stdCount: Math.max(0, s.attended.size - s.presence.counted),
        capped: cappedInNeed(s),
        tasks: dayTaskNeeds(s, qtySet)
    })).sort((a, b) => (a.date < b.date ? -1 : 1));
    // 날 상태 — 부족·여유 집계와 화면 표가 같이 쓴다
    staffDays.forEach(d => {
        d.status = !hasBaseline ? 'noBase' : !(d.qty > 0) ? 'noQty' : !(d.required > 0) ? 'noReq'
            : d.gap < -L.shortGap ? 'short' : d.gap > L.spareGap ? 'spare' : 'even';
    });
    // 부족·여유는 처리량이 있고 필요 인원을 계산한 날만 — 처리량 입력 전인 날은 필요 인원이 '기록 시간' 으로만 잡혀 여유로 보인다
    const shortAll = staffDays.filter(d => d.status === 'short').sort((a, b) => a.gap - b.gap);
    const spareAll = staffDays.filter(d => d.status === 'spare').sort((a, b) => b.gap - a.gap);
    // 실제 결과 판정(마감시각 + 그날 속도) — 부족·여유 날에만 붙인다
    shortAll.forEach(d => { d.verdict = dayVerdictOf('short', d.result, { isToday: d.date === today }); });
    spareAll.forEach(d => { d.verdict = dayVerdictOf('spare', d.result, { isToday: d.date === today }); });
    const countCode = (list) => list.reduce((o, d) => { o[d.verdict.code] = (o[d.verdict.code] || 0) + 1; return o; }, {});

    // ── 업무 표 · 손실 상위 ──
    const tasks = taskRows(cur, prev, speeds, qtySet, canCost);
    const lossTasks = tasks.filter(t => t.lossMinutes >= L.lossMinMinutes)
        .slice().sort((a, b) => b.lossMinutes - a.lossMinutes).slice(0, L.topN)
        .map(t => ({ task: t.task, lossMinutes: t.lossMinutes, uph: t.uph, stdUph: t.stdUph, efficiency: t.efficiency, lossCost: t.lossCost }));

    // ── 파트 표 ──
    const curParts = partSummary(list, cfg, PARTS);
    const prevParts = partSummary(prevDays || [], cfg, PARTS);
    const baseParts = partSummary(baselineDays || [], cfg, PARTS);
    const partRow = (id, name) => {
        const c = curParts[id], p = prevParts[id], b = baseParts[id];
        const u = uphOf(c.qty, c.duration), pu = uphOf(p.qty, p.duration), bu = uphOf(b.qty, b.duration);
        return {
            id, name, minutes: c.duration, qty: c.qty, members: c.members.size,
            uph: u, prevUph: pu, baseUph: bu, vsPrevUph: pct(u, pu), vsBaseUph: pct(u, bu)
        };
    };
    const parts = PARTS.map(id => partRow(id, taskNameOf(id, cfg))).concat([partRow('total', '전체')]);

    // ── 추세(운영일별) ──
    const trend = { ids: [], labels: [], qty: [], hours: [], uph: [], attended: [], required: [] };
    cur.staffing.perDay.slice().sort((a, b) => (a.day.id < b.day.id ? -1 : 1)).forEach(({ day, s }) => {
        const q = Object.values(day.taskQuantities || {}).reduce((t, v) => t + num(v), 0);
        trend.ids.push(day.id);
        trend.labels.push(String(day.id).slice(5));
        trend.qty.push(q);
        trend.hours.push(s.recordMinutes / 60);
        trend.uph.push(uphOf(q, s.recordMinutes));
        trend.attended.push(s.attended.size);
        trend.required.push(hasBaseline ? s.requiredFTE : null);
    });

    // ── 헤드라인 5 ──
    const headline = [
        headItem('qty', '처리량', '개', cur.totalQuantity, P(perDayQty(prev), hasPrev), P(perDayQty(base), hasBase), {
            perDay: perDayQty(cur), cmpBasis: 'perDay'
        }),
        headItem('uph', 'UPH', '개/시', uph(cur), P(uph(prev), hasPrev), P(uph(base), hasBase)),
        headItem('staff', '출근/필요', '명', cur.availableFTE, P(prev.availableFTE, hasPrev), P(base.availableFTE, hasBase), {
            better: null,
            required: hasBaseline ? cur.requiredFTE : null,
            gap: hasBaseline ? cur.availableFTE - cur.requiredFTE : null,
            prevRequired: hasPrev && hasBaseline ? prev.requiredFTE : null,
            baseRequired: hasBase && hasBaseline ? base.requiredFTE : null
        }),
        headItem('oee', 'OEE', '%', hasBaseline ? cur.oee : null, P(prev.oee, hasPrev && hasBaseline), P(base.oee, hasBase && hasBaseline), {
            deltaKind: 'pp', level: hasBaseline ? oeeLevel(cur.oee) : null
        }),
        canCost
            ? headItem('unitCost', '건당 원가', '원', unitCostOf(cur), P(unitCostOf(prev), hasPrev), P(unitCostOf(base), hasBase), { better: 'down' })
            : headItem('unitCost', '건당 원가', '원', null, null, null, { better: 'down', locked: true })
    ];
    // 처리량 비교는 하루 평균끼리(기간 길이가 달라도 맞게) — value 는 합계, perDay 가 비교 대상
    {
        const h = headline[0];
        h.vsPrev = pct(h.perDay, h.prev);
        h.vsBase = pct(h.perDay, h.base);
    }

    // ── 문제 있는 곳 ──
    let owner = null;
    if (ownerDays !== false) {
        owner = ownerChangeSummary(ownerDays || allDays, cfg, { today, from, to });
    }
    const problems = {
        lossTasks,
        shortDays: shortAll.slice(0, L.topN).map(d => ({ date: d.date, attended: d.attended, required: d.required, gap: d.gap, verdict: d.verdict })),
        spareDays: spareAll.slice(0, L.topN).map(d => ({ date: d.date, attended: d.attended, required: d.required, gap: d.gap, verdict: d.verdict })),
        shortDayCount: shortAll.length,
        spareDayCount: spareAll.length,
        shortVerdicts: countCode(shortAll),   // {shortLate, shortFast, shortCalc, noEnd, open: 날 수}
        spareVerdicts: countCode(spareAll),
        ownerChangedTasks: owner ? owner.changedTasks : null,
        ownerInPeriodTasks: owner ? owner.inPeriodTasks : null
    };

    // ── 비용 ──
    const money = (v) => (canCost ? v : null);
    const uc = cur.unitCost;
    const costs = {
        locked: !canCost,
        unitCost: canCost && uc && uc.isValid ? {
            total: uc.costs.total, labor: uc.costs.labor, material: uc.costs.material,
            shipping: uc.costs.shipping, directDelivery: uc.costs.directDelivery, directDeliveryDays: uc.costs.directDeliveryCount
        } : null,
        unitCostPrev: money(hasPrev ? unitCostOf(prev) : null),
        laborPerItem: money(cur.laborCostPerItem),
        laborPerItemPrev: money(hasPrev ? prev.laborCostPerItem : null),
        totalLaborCost: money(cur.totalCost),
        revenue: money(cur.revenue),
        orders: cur.orders,
        loss: {
            availability: { minutes: cur.availabilityLossMinutes, cost: money(cur.availabilityLossCost) },
            performance: { minutes: cur.performanceLossMinutes, cost: money(cur.performanceLossCost) },
            quality: { minutes: cur.qualityLossMinutes, cost: money(cur.qualityLossCost) },
            total: {
                minutes: cur.availabilityLossMinutes + cur.performanceLossMinutes + cur.qualityLossMinutes,
                cost: money(cur.totalLossCost)
            },
            totalCostPrev: money(hasPrev ? prev.totalLossCost : null)
        }
    };
    costs.vsPrevUnitCost = canCost ? pct(costs.unitCost ? costs.unitCost.total : null, costs.unitCostPrev) : null;
    costs.vsPrevLaborPerItem = canCost ? pct(costs.laborPerItem, costs.laborPerItemPrev) : null;
    costs.loss.vsPrevTotalCost = canCost ? pct(costs.loss.total.cost, costs.loss.totalCostPrev) : null;

    // ── 생산성·인력 핵심 숫자(각 탭 머리) ──
    const productivity = {
        utilization: cur.utilizationRate, efficiency: hasBaseline ? cur.efficiencyRatio : null,
        quality: cur.qualityRatio, oee: hasBaseline ? cur.oee : null,
        prev: hasPrev ? { utilization: prev.utilizationRate, efficiency: hasBaseline ? prev.efficiencyRatio : null, quality: prev.qualityRatio, oee: hasBaseline ? prev.oee : null } : null,
        base: hasBase ? { utilization: base.utilizationRate, efficiency: hasBaseline ? base.efficiencyRatio : null, quality: base.qualityRatio, oee: hasBaseline ? base.oee : null } : null
    };
    const staffing = {
        attended: cur.availableFTE,
        worked: cur.workedFTE,
        workers: cur.staffing.avgWorked,
        required: hasBaseline ? cur.requiredFTE : null,
        requiredWork: hasBaseline ? cur.requiredWorkFTE : null,
        effective: hasBaseline ? cur.qualityFTE : null,
        gap: hasBaseline ? cur.availableFTE - cur.requiredFTE : null,
        utilizationSetting: cur.utilizationSetting,
        avgPresenceHours: cur.staffing.avgPresenceHours,
        rosterAvg: cur.rosterAvg,
        avgDemandMinutes: cur.staffing.dayCount > 0 ? cur.staffing.sumDemandMinutes / cur.staffing.dayCount : null,
        taskNeeds: hasBaseline ? taskNeedsOf(staffDays) : null   // 업무별 필요 인원(하루 평균) — 합 = required
    };
    // 평상시 속도를 잰 구간(기간 첫날 직전 4주). 그 구간에 기록이 없으면 null(전체 이력 평균을 쓴 것)
    const win = speedWindowOf(list, { skipDate: today });
    const speedWindow = win && (allDays || []).some(d => d && d.id >= win.from && d.id <= win.to && arr(d.workRecords).length > 0) ? win : null;

    return {
        meta: {
            from, to, today,
            operatingDays: cur.staffing.dayCount, calendarDays: list.length,
            prevOperatingDays: prev.staffing.dayCount, baseOperatingDays: base.staffing.dayCount,
            baselineLabel: baselineLabel || '', hasPrev, hasBase, hasBaseline, canCost: !!canCost, empty, speedWindow
        },
        headline,
        diagnoses: diagnosesOf(cur, prev, hasPrev, hasBaseline, lossTasks, shortAll.length, spareAll.length, empty),
        problems,
        owner,
        trend,
        productivity,
        parts,
        tasks,
        staffing,
        staffDays,
        costs,
        extras: { avgWorkDays: avgWorkDaysOf(cur) },
        notes: notesOf({ cur, hasPrev, hasBase, hasBaseline, days: list, today, qtySet, canCost, wages: wageMap })
    };
}

/** 평균 근무일수 = 출근 연인원 ÷ 기간 안 출근한 고유 인원(그날 등록 알바는 뺀다 — 요약 화면 옛 정의와 같음). */
function avgWorkDaysOf(cur) {
    const seen = new Set();
    let personDays = 0;
    cur.staffing.perDay.forEach(({ day, s }) => {
        const pts = new Set(arr(day.partTimers).map(p => p && p.name).filter(Boolean));
        s.attended.forEach(n => { if (!pts.has(n)) { personDays++; seen.add(n); } });
    });
    return seen.size > 0 ? personDays / seen.size : 0;
}

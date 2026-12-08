// === js/lib/leave-entitle.js ===
// 연차 자동 계산(근로기준법 60조) + 사용 집계 — 순수 함수(DOM·Firebase 없음). 날짜는 'YYYY-MM-DD' 문자열, 계산은 Date.UTC.
//
// 저장 칸 mainConfig.memberLeaveSettings[이름]
//   옛 칸(지우지 않음 — 되돌리기용): joinDate · totalLeave · leaveResetDate · expirationDate
//   새 칸: leaveAuto:1 · leaveBasis('anniv' 입사일 | 'fiscal' 회계연도) · extraLeave(회사 추가, 0.5 단위) · leavePeriods([{s,e,total}] 직접값)
//   leaveAuto 가 없는 사람은 옛 방식(legacy): totalLeave ?? 15, 기간 leaveResetDate~expirationDate.
//
// 결과는 '묶음(bucket)' 목록이다. 입사일 기준은 묶음 1개, 회계연도는 첫해 월차 묶음과 이듬해 묶음이 겹쳐 2개일 수 있다.
//   사용 기록은 먼저 끝나는 묶음부터 뺀다. 끝난 묶음의 남은 일수는 소멸(lapsed).
// 사용 집계: '연차' = 평일 하루 1, type 에 '반차'가 들어가면 0.5. 같은 날 기록이 겹치면 하루(최대 1). 주말 제외.

const DAY = 86400000;

const parse = (s) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ''));
    return m ? { y: +m[1], m: +m[2], d: +m[3] } : null;
};
const fmt = (t) => new Date(t).toISOString().slice(0, 10);
const toT = (s) => { const p = parse(s); return p ? Date.UTC(p.y, p.m - 1, p.d) : NaN; };
const daysInMonth = (y, m0) => new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();

/** 날짜 형식('YYYY-MM-DD')인지. */
export const isYmd = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(toT(s));

/** n 일 뒤(음수면 앞). */
export function addDays(ymd, n) {
    const t = toT(ymd);
    return isNaN(t) ? '' : fmt(t + n * DAY);
}

/** k 개월 뒤 같은 날 — 그 달에 없는 날이면 말일(1/31 + 1개월 = 2/28, 윤년 2/29). */
export function addMonthsClamped(ymd, k) {
    const p = parse(ymd);
    if (!p) return '';
    const total = (p.m - 1) + k;
    const y = p.y + Math.floor(total / 12);
    const m0 = ((total % 12) + 12) % 12;
    return fmt(Date.UTC(y, m0, Math.min(p.d, daysInMonth(y, m0))));
}

/** k 년 뒤 같은 날(2/29 → 평년은 2/28). */
export const addYearsClamped = (ymd, k) => addMonthsClamped(ymd, 12 * k);

/** 두 날짜 사이 날 수(양끝 포함). */
export const daysInclusive = (a, b) => Math.round((toT(b) - toT(a)) / DAY) + 1;

/** 평일(월~금)인지. */
export const isWeekdayYmd = (ymd) => { const w = new Date(toT(ymd)).getUTCDay(); return w >= 1 && w <= 5; };

/** 1년 이상 근속 k 년차 정기 연차 — 15 + (k−1)/2 내림, 최대 25. */
export const annualDays = (k) => (k >= 1 ? Math.min(25, 15 + Math.floor((k - 1) / 2)) : 0);

/** 1년 미만 월차 — asOf 까지 입사일+k개월(k=1..11, 1주년 전)이 지난 수. */
export function monthlyAccrued(joinDate, asOf) {
    if (!isYmd(joinDate) || !isYmd(asOf)) return 0;
    const anniv1 = addYearsClamped(joinDate, 1);
    let n = 0;
    for (let k = 1; k <= 11; k++) {
        const d = addMonthsClamped(joinDate, k);
        if (d <= asOf && d < anniv1) n++;
    }
    return n;
}

/** 0.5 단위로 내림한 0 이상 숫자. */
export const roundHalf = (v) => { const n = Number(v); return isFinite(n) && n > 0 ? Math.floor(n * 2) / 2 : 0; };

export const isAutoLeave = (s) => !!s && (s.leaveAuto === 1 || s.leaveAuto === true || s.leaveAuto === '1');
export const leaveBasisOf = (s) => (s && s.leaveBasis === 'fiscal' ? 'fiscal' : 'anniv');
export const BASIS_LABEL = { anniv: '입사일', fiscal: '회계연도' };
/** 옮길 때 기준 — 지금 직급이 사원이 아니면 회계연도(사용자 결정 2026-12-02). 직급이 바뀌어도 저절로 바뀌지 않는다. */
export const basisForRank = (rank) => ((rank || '사원') === '사원' ? 'anniv' : 'fiscal');

/** 저장된 직접값 목록 — 형식이 맞는 것만. */
export function cleanPeriods(list) {
    return (Array.isArray(list) ? list : [])
        .filter(p => p && isYmd(p.s) && isYmd(p.e) && p.s <= p.e && isFinite(Number(p.total)) && Number(p.total) >= 0)
        .map(p => ({ s: p.s, e: p.e, total: Number(p.total) }));
}

/** 기준일이 든 직접값(여럿이면 나중에 넣은 것). */
export function manualPeriodAt(list, asOf) {
    const hits = cleanPeriods(list).filter(p => p.s <= asOf && asOf <= p.e);
    return hits.length ? hits[hits.length - 1] : null;
}

/** 직접값 넣기/빼기 — 기준일이 든 직접값을 빼고, total 이 숫자면 {s,e,total} 을 붙인다(입력은 바꾸지 않는다). */
export function setManualPeriod(list, asOf, s, e, total) {
    const keep = cleanPeriods(list).filter(p => !(p.s <= asOf && asOf <= p.e));
    if (total === null || total === undefined || total === '' || !isFinite(Number(total))) return keep;
    if (!isYmd(s) || !isYmd(e) || s > e) return keep;
    return [...keep, { s, e, total: Math.max(0, Number(total)) }];
}

// 자동 묶음(직접값 무시) — 기준일 asOf 에서 쓰는 묶음들.
function autoBuckets(joinDate, basis, extra, asOf) {
    const anniv1 = addYearsClamped(joinDate, 1);
    const monthly = {
        kind: 'monthly', start: joinDate, end: addDays(anniv1, -1),
        legal: monthlyAccrued(joinDate, asOf), expectedLegal: 11, extra: 0
    };
    monthly.total = monthly.legal;
    if (asOf < joinDate) return [{ ...monthly, legal: 0, total: 0 }];

    if (basis === 'anniv') {
        let k = 0;
        while (addYearsClamped(joinDate, k + 1) <= asOf) k++;
        if (k === 0) return [monthly];
        const legal = annualDays(k);
        return [{ kind: 'annual', start: addYearsClamped(joinDate, k), end: addDays(addYearsClamped(joinDate, k + 1), -1),
            legal, extra, total: legal + extra, year: k }];
    }

    // 회계연도: 월차 묶음(입사일~1주년 전날) + 해마다 1/1~12/31 묶음
    const J = parse(joinDate).y;
    const Y = parse(asOf).y;
    const out = [];
    if (Y > J) {
        let legal;
        if (Y === J + 1) {
            const worked = daysInclusive(joinDate, `${J}-12-31`);
            legal = Math.min(15, Math.ceil((15 * worked) / 365));
        } else {
            legal = annualDays(Y - J);
        }
        // 회사 추가는 1년 이상 정기 묶음에만 — 이듬해 비례 묶음(year 1)에는 안 더한다
        const ex = Y === J + 1 ? 0 : extra;
        const yb = { kind: 'annual', start: `${Y}-01-01`, end: `${Y}-12-31`, legal, extra: ex, total: legal + ex, year: Y - J };
        // 첫해 월차 묶음이 이 해와 겹치면 같이 둔다(먼저 끝나는 월차부터 뺀다 · 끝났으면 남은 것은 소멸)
        if (monthly.end >= yb.start) out.push(monthly);
        out.push(yb);
    } else {
        out.push(monthly);
    }
    return out;
}

/**
 * 끝난 직접값이 자동 묶음 안으로 겹치면(옛 기간 경계가 자동 기간과 다를 때) 묶음 시작을 '직접값 끝 다음 날'로 자른다.
 *  잘린 정기 묶음의 법정일 = ceil(전체 법정 × 남은 날 / 묶음 전체 날)(1일 단위 올림), 회사 추가는 비례 없이 전부.
 *  잘린 월차 묶음은 자른 날 이후에 생긴 월차만. 직접값이 묶음 전체를 덮으면 그 묶음은 뺀다.
 *  사용 집계도 잘린 시작부터 — 직접값 기간에 쓴 연차가 다시 빠지지 않는다.
 */
function clipBuckets(buckets, periods, asOf, joinDate) {
    const past = cleanPeriods(periods).filter(p => p.e < asOf);
    if (!past.length) return buckets;
    const out = [];
    for (const b of buckets) {
        let cut = '';
        for (const p of past) {
            if (p.e >= b.start && p.s <= b.end) { const c = addDays(p.e, 1); if (c > cut) cut = c; }
        }
        if (!cut || cut <= b.start) { out.push(b); continue; }
        if (cut > b.end) continue;
        let legal;
        if (b.kind === 'monthly') legal = Math.max(0, b.legal - monthlyAccrued(joinDate, addDays(cut, -1)));
        else {
            const all = daysInclusive(b.start, b.end), rest = daysInclusive(cut, b.end);
            legal = Math.floor((b.legal * rest + all - 1) / all);
        }
        out.push({ ...b, start: cut, legal, total: legal + (b.extra || 0), clipped: true, fullStart: b.start, fullLegal: b.legal });
    }
    return out.length ? out : buckets;
}

/** 예전 방식(legacy) 옵션 — 내 연차·대장·대시보드가 같은 규칙: 빈 기간은 기준일이 든 해, 적용 시작일 없고 1년 미만이면 근무 개월 수. */
export const legacyOptsFor = (asOf) => {
    const y = String(asOf || '').slice(0, 4);
    return { legacyFirstYearMonths: true, legacyRange: { start: `${y}-01-01`, end: `${y}-12-31` } };
};

/**
 * 기준일 asOf 의 연차 — { source:'auto'|'manual'|'legacy', basis, asOf, start, end, legal, extra, total, buckets, joinDate, auto?, warn? }
 *  start/end = 묶음 기간 합집합(legacy 에서 비어 있으면 '' = 끝없음).
 *  opts.legacyRange {start,end}: legacy 에서 leaveResetDate/expirationDate 가 빈 쪽을 채울 값
 *    (만료일이 없으면 시작 = max(적용 시작일, range.start)).
 *  opts.legacyFirstYearMonths: legacy 이고 적용 시작일이 없고 입사 12개월 미만이면 근무 개월 수(옛 내 연차 화면 규칙).
 */
export function leaveEntitlement(settings, asOf, opts = {}) {
    const s = settings || {};
    const joinDate = isYmd(s.joinDate) ? s.joinDate : '';
    const legacy = (warn) => {
        const r = opts.legacyRange || {};
        let start = s.leaveResetDate || r.start || '';
        if (s.leaveResetDate && !s.expirationDate && r.start && r.start > start) start = r.start;
        const end = s.expirationDate || r.end || '';
        let total = s.totalLeave !== undefined && s.totalLeave !== null && s.totalLeave !== '' && isFinite(Number(s.totalLeave)) ? Number(s.totalLeave) : 15;
        let firstYear = false;
        if (opts.legacyFirstYearMonths && !s.leaveResetDate && joinDate && joinDate <= asOf) {
            // 옛 규칙: 입사일(일자)이 안 지났으면 1개월 덜
            const j = parse(joinDate), a = parse(asOf);
            let months = (a.y - j.y) * 12 + (a.m - j.m);
            if (a.d < j.d) months--;
            months = Math.max(0, months);
            if (months < 12) { total = months; firstYear = true; }
        }
        const b = { kind: 'legacy', start, end, legal: total, extra: 0, total };
        return { source: 'legacy', basis: '', asOf, start, end, legal: total, extra: 0, total, buckets: [b], joinDate, firstYear, ...(warn ? { warn } : {}) };
    };
    if (!isAutoLeave(s)) return legacy();
    if (!joinDate) return legacy('입사일 없음 — 예전 방식으로 계산');

    const basis = leaveBasisOf(s);
    const extra = roundHalf(s.extraLeave);
    const buckets = clipBuckets(autoBuckets(joinDate, basis, extra, asOf), s.leavePeriods, asOf, joinDate);
    const sum = (k) => buckets.reduce((a, b) => a + (b[k] || 0), 0);
    const auto = {
        source: 'auto', basis, asOf, joinDate,
        start: buckets.reduce((m, b) => (b.start < m ? b.start : m), buckets[0].start),
        end: buckets.reduce((m, b) => (b.end > m ? b.end : m), buckets[0].end),
        legal: sum('legal'), extra: sum('extra'), total: sum('total'), buckets
    };
    const man = manualPeriodAt(s.leavePeriods, asOf);
    if (!man) return auto;
    return {
        source: 'manual', basis, asOf, joinDate, start: man.s, end: man.e,
        legal: auto.legal, extra: auto.extra, total: man.total,
        buckets: [{ kind: 'manual', start: man.s, end: man.e, legal: auto.legal, extra: auto.extra, total: man.total }],
        auto
    };
}

/** 새 직접값을 넣을 기간 — 지금 보이는 기간. 회계연도 첫해(월차 묶음만)는 끝 = min(1주년 전날, 입사한 해 12/31). */
export function manualRangeFor(ent) {
    if (!ent) return { s: '', e: '' };
    let s = ent.start || '', e = ent.end || '';
    if (ent.source === 'auto' && ent.basis === 'fiscal' && ent.buckets.every(b => b.kind === 'monthly') && isYmd(ent.joinDate)) {
        const yEnd = `${parse(ent.joinDate).y}-12-31`;
        if (yEnd < e) e = yEnd;
    }
    return { s, e };
}

const inRange = (d, start, end) => (!start || d >= start) && (!end || d <= end);
const recStart = (r) => r.startDate || r.date || (r.startTime ? String(r.startTime).slice(0, 10) : '');
const weightOf = (type) => {
    const t = String(type || '');
    if (t.includes('반차')) return 0.5;
    if (t.includes('연차')) return 1;
    return 0;
};

/** 기록 → 날짜별 일수 Map(같은 날 겹치면 하루: 종일이 있으면 1, 반차만이면 종류 수 × 0.5, 최대 1). 범위 밖·주말 제외. */
function dayValues(recs, start, end) {
    const per = new Map();   // date → { full, halves:Set }
    for (const r of recs) {
        const w = weightOf(r.type);
        const s0 = recStart(r);
        if (!w || !isYmd(s0)) continue;
        const e0 = w === 0.5 ? s0 : (isYmd(r.endDate) && r.endDate >= s0 ? r.endDate : s0);
        const from = start && start > s0 ? start : s0;   // 범위 안만 돈다(잘못 넣은 긴 기간에도 느려지지 않게)
        const to = end && end < e0 ? end : e0;
        for (let d = from; d <= to; d = addDays(d, 1)) {
            if (!isWeekdayYmd(d)) continue;
            const cur = per.get(d) || { full: false, halves: new Set() };
            if (w === 1) cur.full = true; else cur.halves.add(String(r.type));
            per.set(d, cur);
        }
    }
    const out = new Map();
    [...per.keys()].sort().forEach(d => {
        const c = per.get(d);
        out.set(d, c.full ? 1 : Math.min(1, 0.5 * c.halves.size));
    });
    return out;
}

const nthText = (cum, days) => {
    if (!days) return '';
    if (days <= 1) return `${cum + days}`;
    return `${cum + 1}~${cum + days}`;
};

/**
 * 사용 집계 — records: leaveSchedule.onLeaveMembers 모양 {member,type,startDate,endDate,id}.
 * → { used, remaining, lapsed, total, byBucket:[{...묶음, used, remaining, lapsed}], days:[{date,value}],
 *     history:[{...첫 기록, startDate, endDate, ids, days, nth, isMerged}] (날짜 오름차순) }
 *  history 는 붙은(다음 날 이어지는) 기록을 한 줄로 합친다 — 옛 내 연차 화면(calculateLeaveUsage)과 같은 모양.
 */
export function leaveUsage(records, member, ent) {
    const e = ent || { buckets: [], total: 0, start: '', end: '' };
    const recs = (Array.isArray(records) ? records : [])
        .filter(r => r && r.member === member && weightOf(r.type) > 0 && isYmd(recStart(r)));
    const vals = dayValues(recs, e.start, e.end);

    // 묶음 배정 — 그 날이 든 묶음 중 먼저 끝나는 것부터(빈 끝 = 끝없음)
    const buckets = (e.buckets || []).map(b => ({ ...b, used: 0 }));
    const order = buckets.map((b, i) => i).sort((a, b) => {
        const ea = buckets[a].end || '9999-12-31', eb = buckets[b].end || '9999-12-31';
        return ea < eb ? -1 : ea > eb ? 1 : a - b;
    });
    for (const [d, v] of vals) {
        const cands = order.filter(i => inRange(d, buckets[i].start, buckets[i].end));
        if (!cands.length) continue;
        let left = v;
        for (const i of cands) {
            const room = Math.max(0, buckets[i].total - buckets[i].used);
            const take = Math.min(room, left);
            buckets[i].used += take;
            left -= take;
            if (left <= 0) break;
        }
        if (left > 0) buckets[cands[cands.length - 1]].used += left;   // 모자라면 마지막 묶음이 마이너스
    }
    const asOf = e.asOf || '';
    buckets.forEach(b => {
        const expired = !!(asOf && b.end && b.end < asOf && b.kind !== 'legacy');   // legacy 는 예전처럼 만료돼도 잔여를 그대로 보인다
        b.lapsed = expired ? Math.max(0, b.total - b.used) : 0;
        b.remaining = expired ? 0 : b.total - b.used;
    });
    const used = [...vals.values()].reduce((a, v) => a + v, 0);
    const lapsed = buckets.reduce((a, b) => a + b.lapsed, 0);
    const total = Number(e.total) || 0;

    // 붙은 기록 합치기(옛 mergedHistory 규칙: 다음 기록 시작 ≤ 지금 끝 + 1일)
    const inside = recs.filter(r => {
        const s0 = recStart(r);
        const e0 = weightOf(r.type) === 0.5 ? s0 : (isYmd(r.endDate) && r.endDate >= s0 ? r.endDate : s0);
        return (!e.end || s0 <= e.end) && (!e.start || e0 >= e.start);
    }).sort((a, b) => recStart(a).localeCompare(recStart(b)));
    const runs = [];
    for (const r of inside) {
        const s0 = recStart(r);
        const e0 = weightOf(r.type) === 0.5 ? s0 : (isYmd(r.endDate) && r.endDate >= s0 ? r.endDate : s0);
        const cur = runs[runs.length - 1];
        if (cur && s0 <= addDays(cur.endDate, 1)) {
            if (e0 > cur.endDate) cur.endDate = e0;
            cur.ids.push(r.id);
        } else {
            runs.push({ ...r, startDate: s0, endDate: e0, ids: [r.id] });
        }
    }
    let cum = 0;
    const history = runs.map(run => {
        let days = 0;
        for (const [d, v] of vals) if (d >= run.startDate && d <= run.endDate) days += v;
        const nth = nthText(cum, days);
        cum += days;
        return { ...run, days, nth, isMerged: run.ids.length > 1 };
    });

    return {
        used, total, lapsed, remaining: total - used - lapsed,
        byBucket: buckets,
        days: [...vals].map(([date, value]) => ({ date, value })),
        history
    };
}

/** start~end 연차가 몇 번째인지 — '3' · '3~5' · '2.5'. 기간 밖·주말뿐이면 ''. */
export function leaveNthOf(usage, start, end) {
    const days = (usage && usage.days) || [];
    const e = end || start;
    let before = 0, inside = 0;
    for (const { date, value } of days) {
        if (date < start) before += value;
        else if (date <= e) inside += value;
    }
    return nthText(before, inside);
}

/** 한 사람 연차 한 번에 — { ent, usage }. */
export function leaveSummary(settings, records, member, asOf, opts) {
    const ent = leaveEntitlement(settings, asOf, opts);
    return { ent, usage: leaveUsage(records, member, ent) };
}

/**
 * 연차 자동 계산으로 옮기기(미리보기용 계산) — 입력은 바꾸지 않는다.
 *  rank: 지금 직급(없으면 '사원') → 기준. 지금 기간(leaveResetDate~expirationDate)이 기준일을 포함하면 그 기간 총연차를 직접값으로 남긴다.
 *  extraLeave = 저장 총연차 − 정기 법정일(첫해·회계연도 이듬해처럼 정기 묶음이 아직 없거나 비례면 15 기준). 음수면 0.
 *  만료일이 비었으면 적용 시작일 + 1년 − 1일로 본다. 지금 기간이 이미 끝났거나 없으면 attention(미리보기에서 따로 강조).
 * → { ok, attention, note, before, basis, extra, legal, total, source, settings(저장할 칸 전체) }
 */
export function planLeaveMigration(settings, rank, asOf) {
    const s = settings || {};
    const before = s.totalLeave !== undefined && s.totalLeave !== null && s.totalLeave !== '' && isFinite(Number(s.totalLeave)) ? Number(s.totalLeave) : 15;
    if (!isYmd(s.joinDate)) return { ok: false, note: '입사일 없음 — 입사일을 넣은 뒤 다시', before };
    const basis = basisForRank(rank);
    const notes = [];
    const probe = autoBuckets(s.joinDate, basis, 0, asOf);
    const reg = probe.filter(b => b.kind === 'annual').pop();
    let base;
    if (!reg) { base = 15; notes.push('첫해 — 정기 15일 기준으로 추가 계산'); }
    else if (basis === 'fiscal' && reg.year === 1) { base = 15; notes.push('입사 이듬해(비례) — 정기 15일 기준으로 추가 계산'); }
    else base = reg.legal;
    let extra = before - base;
    if (extra < 0) { extra = 0; notes.push('저장값이 법정보다 적음 — 입사일 확인'); }
    extra = roundHalf(extra);

    let periods = cleanPeriods(s.leavePeriods);
    const r0 = s.leaveResetDate;
    // 만료일이 비었으면 적용 시작일 + 1년 − 1일까지로 본다
    const r1 = isYmd(s.expirationDate) ? s.expirationDate : (isYmd(r0) ? addDays(addYearsClamped(r0, 1), -1) : '');
    let attention = false;
    let keptEnd = '';
    if (isYmd(r0) && isYmd(r1) && r0 <= asOf && asOf <= r1) {
        periods = setManualPeriod(periods, asOf, r0, r1, before);
        keptEnd = r1;
        notes.push(`이번 기간(~${r1}${isYmd(s.expirationDate) ? '' : ', 만료일 없어 1년으로 봄'}) 숫자 유지, 다음 기간부터 자동`);
    } else {
        attention = true;
        notes.push(isYmd(r0) ? `지금 기간(${r0}~${r1})이 이미 끝남 — 저장 총연차는 안 남기고 바로 자동` : '적용 시작일 없음 — 저장 총연차는 안 남기고 바로 자동');
    }
    const next = { ...s, leaveAuto: 1, leaveBasis: basis, extraLeave: extra, leavePeriods: periods };
    if (keptEnd) {
        const after = addDays(keptEnd, 1);
        if (leaveEntitlement(next, after).buckets.some(b => b.clipped)) notes.push(`경계 다름 — 다음 기간은 ${after}부터 비례`);
    }
    const ent = leaveEntitlement(next, asOf);
    return { ok: true, attention, note: notes.join(' · '), before, basis, extra, legal: ent.legal, total: ent.total, source: ent.source, settings: next };
}

// 기간 시작일 start 의 연차(월차 묶음은 숫자에서 빼고 start 이후 1주년 전까지 새로 생길 월차 수만).
function periodFrom(settings, start, joinDate) {
    const nx = leaveEntitlement(settings, start);
    if (nx.source === 'legacy') return null;
    const monthly = nx.source === 'auto' ? nx.buckets.find(b => b.kind === 'monthly') : null;
    const monthlyMore = monthly && monthly.end >= start
        ? Math.max(0, monthlyAccrued(joinDate, monthly.end) - monthlyAccrued(joinDate, addDays(start, -1)))
        : 0;
    const main = nx.buckets.filter(b => b.kind !== 'monthly');
    if (!main.length) {
        // 월차만 남은 구간(직접값이 1주년 전에 끝난 경우 등) — 정기 연차는 1주년부터
        return { start, end: monthly ? monthly.end : start, legal: 0, extra: 0, total: 0, source: nx.source,
            clipped: false, monthlyOnly: true, monthlyMore, monthlyEnd: monthlyMore ? monthly.end : '' };
    }
    const sum = (k) => main.reduce((a, b) => a + (b[k] || 0), 0);
    return {
        start: main.reduce((m, b) => (b.start < m ? b.start : m), main[0].start),
        end: main.reduce((m, b) => (b.end > m ? b.end : m), main[0].end),
        legal: sum('legal'), extra: sum('extra'), total: sum('total'),
        source: nx.source, clipped: main.some(b => b.clipped), monthlyOnly: false,
        monthlyMore, monthlyEnd: monthlyMore ? monthly.end : ''
    };
}

/**
 * 다음 기간 예상 연차 — 지금 기간이 끝난 다음 날(회계연도 자동은 내년 1/1)의 연차.
 *  legacy(예전 방식)·입사일 없음·아직 입사 전이면 null.
 *  월차 묶음(1년 미만)은 숫자에 넣지 않고, 1주년 전까지 새로 생길 월차 수를 monthlyMore 로 따로 준다.
 *  다음 기간이 짧은 구간(월차만 · 직접값 경계가 달라 비례로 잘림)이면 그다음 1년 기간을 after 로 같이 준다.
 * → { start, end, legal, extra, total, source:'auto'|'manual', clipped, monthlyOnly, monthlyMore, monthlyEnd, after? }
 */
export function nextLeaveEntitlement(settings, asOf) {
    const ent = leaveEntitlement(settings, asOf);
    if (ent.source === 'legacy' || !isYmd(ent.joinDate) || !isYmd(ent.end) || ent.joinDate > asOf) return null;
    const nextStart = ent.source === 'auto' && ent.basis === 'fiscal'
        ? `${parse(asOf).y + 1}-01-01`
        : addDays(ent.end, 1);
    const n = periodFrom(settings, nextStart, ent.joinDate);
    if (!n) return null;
    if ((n.monthlyOnly || n.clipped) && isYmd(n.end)) {
        const after = periodFrom(settings, addDays(n.end, 1), ent.joinDate);
        if (after && !after.monthlyOnly) n.after = after;
    }
    return n;
}

const periodText = (n) => n.source === 'manual'
    ? `${n.start}~${n.end} 총 ${n.total} [직접]`
    : `${n.start}~${n.end} 법정 ${n.legal} + 추가 ${n.extra} = 총 ${n.total}`;

/** 다음 기간 예상 문구. 없으면 ''. */
export function nextLeaveText(settings, asOf) {
    const n = nextLeaveEntitlement(settings, asOf);
    if (!n) return '';
    let t;
    if (n.monthlyOnly) t = `다음 기간 예상 · ${n.start}~${n.end} 1년 미만 월차 ${n.monthlyMore}개`;
    else {
        t = `다음 기간 예상 · ${periodText(n)}`;
        if (n.clipped) t += ' (기간 경계가 달라 남은 날만큼 비례)';
        if (n.monthlyMore) t += ` · 1주년(${addDays(n.monthlyEnd, 1)}) 전까지 월차 ${n.monthlyMore}개 더`;
    }
    if (n.after) t += ` · 이어서 ${periodText(n.after)}`;
    return t;
}

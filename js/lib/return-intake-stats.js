// === js/lib/return-intake-stats.js — 데이터 관리 '교환반품 입고 이력'(js/ui-history-intake.js, 2026-12-22) 순수 함수 ===
// 입고 건(ReturnParcels — js/lib/return-intake.js parcelRowOf)을 기간으로 모아 상품 줄로 펴고, 세고, 엑셀 표를 만든다.
//   결과(정상·불량 사유)·수선은 입고·불량을 한 화면에서 적은 건(v 2, 2026-12-21 오후 ~ 12-22)에만 있다. 그 밖의 건(v 1 — 불량은 [불량] 칸에 따로)은 '미기록' — 정상으로 세지 않는다.
//     기간에 v 2 건이 없으면(isGraded) 결과·수선 열과 카드를 아예 내지 않는다(화면 colsFor · 엑셀 periodSheet).
//   엑셀: 스캔 화면에 있던 하루치 엑셀(2026-12-16, 12-21 뺌)의 8열을 그대로 두고 앞에 날짜, 뒤에 결과·수선·사진 열.
//     합계 3칸(박스·건수·상품 수)은 날짜마다 그날 첫 줄에. 박스번호는 날마다 다시 쓰이므로 날짜를 섞어 묶지 않는다.
// 기록한 사람(email·by)은 화면·엑셀에 내지 않는다.
import { detailText, optionCell, repairLabel } from './return-defect.js?v=b6379ebcbc5a-461a8392';
import { groupByBox, dayTotals, itemText, fmtWaybill, photosOf, PHOTO_KINDS, PIC_COL_WIDTH } from './return-intake.js?v=2c043b1bbca2-6e8da6ac';
import { makeColTable, textCmp } from './col-table.js?v=9c0887492aed-b281858d';

const str = (v) => (v == null ? '' : String(v));
const list = (rows) => (Array.isArray(rows) ? rows : []).filter(Boolean);

export const RANGES = Object.freeze([1, 7, 30, 90]);   // 날짜 수(1 = 오늘)
export const DEFAULT_RANGE = 7;
export const PARCEL_LIMIT = 3000;    // 한 번에 읽는 최대 건수
export const PIC_LIMIT = 300;        // 엑셀 한 파일에 넣는 사진 수 — 넘으면 파일·메모리가 너무 커진다(하루치는 나눌 수 없어 그대로 받는다)
export const RESULT_NONE = '미기록';

/** 날짜 내림차순 → 그날 박스 자연순 → 저장 순. → [{ date, groups(groupByBox), rows }] */
export function byDay(rows) {
    const m = new Map();
    for (const r of list(rows)) { if (!m.has(r.date)) m.set(r.date, []); m.get(r.date).push(r); }
    return [...m.keys()].sort((a, b) => b.localeCompare(a)).map(date => ({ date, rows: m.get(date), groups: groupByBox(m.get(date)) }));
}

/** 줄의 결과 글자 — 수선 여부는 따로(repairLabel) */
export function resultText(parcel, it) {
    if (!it) return '';
    if (it.g === 'd') return detailText({ reasonId: it.r, reasonLabel: it.rl || it.r, memo: it.m });
    return Number(parcel && parcel.v) >= 2 ? '정상' : RESULT_NONE;
}
/** 사진 칸 글자 — '송장 1 · 반품서 2'(없으면 '없음') */
export function photoText(photos) {
    const names = photosOf(photos);
    const s = Object.keys(PHOTO_KINDS).map(k => [PHOTO_KINDS[k], names.filter(n => n[0] === k).length]).filter(x => x[1]).map(([l, n]) => `${l} ${n}`).join(' · ');
    return s || '없음';
}
/** 건 → 상품 줄(보일 차례). 상품 줄이 없는 건도 빈 줄 하나 — 건수·사진이 빠지지 않게 */
export function lineRows(rows) {
    const out = [];
    for (const d of byDay(rows)) for (const g of d.groups) for (const r of g.parcels) {
        (r.items.length ? r.items : [null]).forEach(it => out.push({
            pid: r.id, date: r.date, box: r.box, wb: r.wb, sender: r.sender, photos: photosOf(r.photos),
            code: it ? it.c : '', name: it ? it.n : '', option: it ? it.o : '', qty: it ? it.q : 0,
            bad: !!it && it.g === 'd', result: resultText(r, it), repair: it && it.g === 'd' ? repairLabel(it.rp) : '',
        }));
    }
    return out;
}
/** 요약 { parcels, qty, ok, bad, none(미기록), boxes(날짜+박스), noPhoto(사진 없는 건), photos, days } */
export function totalsOf(rows) {
    const t = { parcels: 0, qty: 0, ok: 0, bad: 0, none: 0, boxes: 0, noPhoto: 0, photos: 0, days: 0 };
    const box = new Set(), day = new Set();
    for (const r of list(rows)) {
        t.parcels++; box.add(`${r.date}|${r.box}`); day.add(r.date);
        const n = photosOf(r.photos).length;
        t.photos += n; if (!n) t.noPhoto++;
        for (const it of r.items) {
            t.qty += it.q;
            if (it.g === 'd') t.bad += it.q; else if (Number(r.v) >= 2) t.ok += it.q; else t.none += it.q;
        }
    }
    t.boxes = box.size; t.days = day.size;
    return t;
}
/** 이 기간에 정상·불량을 같이 적은 건이 있나 — 없으면 결과·수선은 전부 빈말이라 내지 않는다 */
export const isGraded = (rows) => { const t = totalsOf(rows); return t.ok + t.bad > 0; };

// ───────── 목록 ─────────
export const LIST_COLS = Object.freeze([
    { k: 'date', label: '날짜' }, { k: 'box', label: '박스번호' }, { k: 'wb', label: '송장번호' }, { k: 'sender', label: '보내는분' },
    { k: 'name', label: '상품명' }, { k: 'option', label: '옵션' }, { k: 'code', label: '상품코드' }, { k: 'qty', label: '수량', num: true },
    { k: 'result', label: '결과' }, { k: 'repair', label: '수선' }, { k: 'photo', label: '사진' },
].map(Object.freeze));
export const GRADE_COLS = Object.freeze(['result', 'repair']);
/** 보일 열 — 정상·불량이 없는 기간이면 결과·수선을 뺀다 */
export const colsFor = (graded) => (graded ? LIST_COLS : LIST_COLS.filter(c => !GRADE_COLS.includes(c.k)));
export function cellOf(x, k) {
    switch (k) {
        case 'wb': return fmtWaybill(x.wb);
        case 'option': return optionCell(x.option);
        case 'qty': return Number(x.qty) || 0;
        case 'photo': return photoText(x.photos);
        default: return str(x[k]);
    }
}
/** 줄(lineRows) → 필터 값 목록·보일 줄 */
export const { pickValues, tableRows } = makeColTable({ cols: LIST_COLS, cellOf, cmpOf: (k) => (k === 'qty' ? (a, b) => a - b : textCmp) });
/** 검색 — 송장(하이픈 있게 치면 네 자리 묶음부터 그 모양 그대로 — 박스 10-4 를 찾을 때 숫자 104 가 든 송장이 섞이지 않게, 숫자만이면 이어진 숫자로)·보내는분·상품·박스·결과·수선. 빈 검색어는 전부 */
export function matchSearch(x, q) {
    const flat = (v) => str(v).toLowerCase().replace(/\s+/g, '');
    const t = flat(q);
    if (!t) return true;
    if ([x.box, x.sender, x.name, x.option, x.code, x.result, x.repair].some(v => flat(v).includes(t))) return true;
    if (t.includes('-')) return /^\d{4}-[\d-]*$/.test(t) && fmtWaybill(x.wb).includes(t);
    return /^\d{3,}$/.test(t) && str(x.wb).includes(t);
}

// ───────── 읽기 한도 ─────────
/**
 * 날짜 내림차순으로 limit + 1 건까지 읽은 문서들의 날짜 → 쓸 건수와 덜 읽힌 날.
 *   넘쳤으면 마지막 날은 일부만 읽혔을 수 있다 — 그날을 통째로 뺀다(합계가 틀리지 않게). 그 하루뿐이면 남기고 partial.
 */
export function cutPartialDay(dates, limit = PARCEL_LIMIT) {
    if (dates.length <= limit) return { keep: dates.length, cutDay: '', partial: false };
    const day = dates[limit];
    const keep = dates.indexOf(day);
    return keep > 0 ? { keep, cutDay: day, partial: false } : { keep: limit, cutDay: day, partial: true };
}

// ───────── 엑셀 ─────────
export const SHEET_HEAD = Object.freeze(['날짜', '박스번호', '구분', '송장번호', '상품정보', '상품코드', '총 박스수량', '총 건수', '총 상품수']);
export const SHEET_GRADE_HEAD = Object.freeze(['결과', '수선']);   // 정상·불량을 같이 적은 건이 있는 기간에만
const WIDTHS = [11, 10, 12, 18, 40, 14, 10, 8, 10], GRADE_WIDTHS = [22, 9];   // 열 폭(글자 수)
/**
 * 엑셀 표와 사진 자리 → { aoa, widths, textCols(글자 칸 — 0부터), pics: [{ id, name, row, col }] }. row·col 은 aoa 기준 0부터.
 *   사진은 건마다 첫 줄에만, 열은 종류마다 기간에서 가장 많은 건만큼(적어도 1개). photos = false 면 사진 열 없음.
 */
export function periodSheet(rows, { photos = true } = {}) {
    const days = byDay(rows);
    const graded = isGraded(rows);
    const head = [...SHEET_HEAD, ...(graded ? SHEET_GRADE_HEAD : [])], widths = [...WIDTHS, ...(graded ? GRADE_WIDTHS : [])], start = {}, pics = [];
    if (photos) {
        for (const k of Object.keys(PHOTO_KINDS)) {
            start[k] = head.length;
            const n = Math.max(1, ...list(rows).map(r => photosOf(r.photos).filter(x => x[0] === k).length));
            for (let i = 1; i <= n; i++) { head.push(`${PHOTO_KINDS[k]} 사진${i > 1 ? ` ${i}` : ''}`); widths.push(PIC_COL_WIDTH); }
        }
    }
    const aoa = [head];
    for (const d of days) {
        const t = dayTotals(d.rows);
        let first = true;
        for (const g of d.groups) for (const r of g.parcels) {
            if (photos) {
                const seen = {};
                for (const name of photosOf(r.photos)) {
                    const k = name[0];
                    pics.push({ id: r.id, name, row: aoa.length, col: start[k] + (seen[k] = (seen[k] || 0) + 1) - 1 });
                }
            }
            for (const it of (r.items.length ? r.items : [null])) {
                aoa.push([r.date, r.box, r.sender, fmtWaybill(r.wb), it ? itemText(it) : '', it ? it.c : '',
                    first ? t.boxes : '', first ? t.parcels : '', first ? t.qty : '',
                    ...(graded ? [resultText(r, it), it && it.g === 'd' ? repairLabel(it.rp) : ''] : [])]);
                first = false;
            }
        }
    }
    return { aoa, widths, textCols: [3], pics };
}
/**
 * 사진이 한도를 넘나 → null(그대로 받음) | { photos, from(이 날부터면 한도 안) }.
 *   사진 있는 날이 하루뿐이면 더 나눌 수 없어 그대로 받는다. 가장 최근 날 하루가 이미 넘으면 from = 그날.
 */
export function overPicLimit(rows, max = PIC_LIMIT) {
    const days = byDay(rows).map(d => [d.date, d.rows.reduce((n, r) => n + photosOf(r.photos).length, 0)]).filter(d => d[1]);
    const total = days.reduce((n, d) => n + d[1], 0);
    if (total <= max || days.length <= 1) return null;
    let sum = 0, from = days[0][0];
    for (const [date, n] of days) { sum += n; if (sum > max) break; from = date; }
    return { photos: total, from };
}
export const periodFileName = (from, to, partial = false) => `교환반품입고_${from === to ? str(from) : `${str(from)}_${str(to)}`}${partial ? '_일부' : ''}.xlsx`;

// === js/lib/return-intake-stats.js — 데이터 관리 '교환반품 입고 이력'(js/ui-history-intake.js, 2026-12-22) 순수 함수 ===
// 입고 건(ReturnParcels — js/lib/return-intake.js parcelRowOf)을 기간으로 모아 상품 줄로 펴고, 세고, 엑셀 표를 만든다.
//   결과(정상·불량 사유)·수선은 입고·불량을 한 화면에서 적은 건(v 2, 2026-12-21 오후 ~ 12-22)에만 있다. 그 밖의 건(v 1 — 불량은 [불량] 칸에 따로)은 '미기록' — 정상으로 세지 않는다.
//     기간에 v 2 건이 없으면(isGraded) 결과·수선 열과 카드를 아예 내지 않는다(화면 colsFor · 엑셀 periodSheet).
//   엑셀: 스캔 화면에 있던 하루치 엑셀(2026-12-16, 12-21 뺌)의 8열에서 송장번호를 두 열(반품 송장번호·원운송장번호, 2026-12-23)로 나누고 앞에 날짜를 붙였다. 상품코드 뒤에 있을 때만 내는 열, 한 칸 띄고 합계(2026-12-30 — periodSheet).
//     [박스별로 받기](2026-12-23): 날짜·박스마다 같은 표 하나씩(boxSheets) — 합계는 그 박스만. NAS 업로드 프로그램(앱\반품입고저장)도 boxSheets·bookOf 를 node 로 부른다(내용·파일 이름이 화면과 같게).
//     합계 3칸(박스·건수·상품 수)은 날짜마다 그날 첫 줄에. 박스번호는 날마다 다시 쓰이므로 날짜를 섞어 묶지 않는다.
// 기록한 사람(email·by)은 화면·엑셀에 내지 않는다.
import { detailText, optionCell, repairLabel } from './return-defect.js?v=5aabb4b09e8f-12214634';
import { groupByBox, dayTotals, itemText, fmtWaybill, feeText, feeTotals } from './return-intake.js?v=64bec2ec4560-8f0b5baf';
import { makeColTable, textCmp } from './col-table.js?v=9c0887492aed-b281858d';

const str = (v) => (v == null ? '' : String(v));
const list = (rows) => (Array.isArray(rows) ? rows : []).filter(Boolean);

export const RANGES = Object.freeze([1, 7, 30, 90]);   // 날짜 수(1 = 오늘)
export const DEFAULT_RANGE = 1;   // 처음 열면 오늘(2026-12-31 사용자 요청) — [NAS 업로드]·엑셀도 이 기간
export const PARCEL_LIMIT = 3000;    // 한 번에 읽는 최대 건수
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
/** 건 → 상품 줄(보일 차례). 상품 줄이 없는 건도 빈 줄 하나 — 건수가 빠지지 않게 */
export function lineRows(rows) {
    const out = [];
    for (const d of byDay(rows)) for (const g of d.groups) for (const r of g.parcels) {
        (r.items.length ? r.items : [null]).forEach(it => out.push({
            pid: r.id, date: r.date, box: r.box, ret: r.ret, orig: r.orig, sender: r.sender, fee: r.fee ?? null, kd: r.kd === true, slip: r.slip === true, ono: str(r.ono),
            code: it ? it.c : '', name: it ? it.n : '', option: it ? it.o : '', qty: it ? it.q : 0,
            bad: !!it && it.g === 'd', result: resultText(r, it), repair: it && it.g === 'd' ? repairLabel(it.rp) : '',
        }));
    }
    return out;
}
/** 요약 { parcels, qty, ok, bad, none(미기록), boxes(날짜+박스), days } */
export function totalsOf(rows) {
    const t = { parcels: 0, qty: 0, ok: 0, bad: 0, none: 0, boxes: 0, days: 0 };
    const box = new Set(), day = new Set();
    for (const r of list(rows)) {
        t.parcels++; box.add(`${r.date}|${r.box}`); day.add(r.date);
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
export const KD_LABEL = '까대기불량', KD_MARK = '불량', SLIP_LABEL = '반품서', SLIP_MARK = '동봉', ORDER_LABEL = '주문번호';
export const LIST_COLS = Object.freeze([
    { k: 'date', label: '날짜' }, { k: 'box', label: '박스번호' }, { k: 'ret', label: '반품 송장번호' }, { k: 'orig', label: '원운송장번호' }, { k: 'ono', label: ORDER_LABEL }, { k: 'sender', label: '보내는분' },
    { k: 'name', label: '상품명' }, { k: 'option', label: '옵션' }, { k: 'code', label: '상품코드' }, { k: 'qty', label: '수량', num: true },
    { k: 'result', label: '결과' }, { k: 'repair', label: '수선' }, { k: 'slip', label: SLIP_LABEL }, { k: 'fee', label: '동봉', num: true }, { k: 'kd', label: KD_LABEL },
].map(Object.freeze));
export const GRADE_COLS = Object.freeze(['result', 'repair']);
/** 보일 열 — 정상·불량이 없는 기간이면 결과·수선을 뺀다. 반품서·동봉·까대기불량은 적은 건이 없어도 늘 보인다(2026-12-29 사용자 요청 — 여부를 이력에서 봐야 한다). 주문번호(타택배)는 적은 건이 있는 기간에만 */
export const colsFor = (graded, order = false) => LIST_COLS.filter(c => (graded || !GRADE_COLS.includes(c.k)) && (order || c.k !== 'ono'));
/** 이 기간에 동봉(교환반품비)을 적은 건이 있나 */
export const hasFee = (rows) => feeTotals(rows).n > 0;
/** 까대기불량으로 체크한 건수 */
export const kdCount = (rows) => list(rows).filter(r => r.kd === true).length;
/** 반품서가 들어 있는 건수 */
export const slipCount = (rows) => list(rows).filter(r => r.slip === true).length;
/** 주문번호를 적은 건이 있나(타택배, 2026-12-30) */
export const hasOrder = (rows) => list(rows).some(r => !!r.ono);
export function cellOf(x, k) {
    switch (k) {
        case 'ret': case 'orig': return fmtWaybill(x[k]);
        case 'option': return optionCell(x.option);
        case 'qty': return Number(x.qty) || 0;
        case 'fee': return feeText(x.fee);
        case 'kd': return x.kd ? KD_MARK : '';
        case 'slip': return x.slip ? SLIP_MARK : '';
        default: return str(x[k]);
    }
}
const won = (s) => Number(str(s).replace(/\D/g, '')) || 0;   // '5,000원' → 5000 · '금액 모름' → 0
/** 줄(lineRows) → 필터 값 목록·보일 줄 */
export const { pickValues, tableRows } = makeColTable({ cols: LIST_COLS, cellOf, cmpOf: (k) => (k === 'qty' ? (a, b) => a - b : k === 'fee' ? (a, b) => won(a) - won(b) : textCmp) });
/** 검색 — 송장(하이픈 있게 치면 네 자리 묶음부터 그 모양 그대로 — 박스 10-4 를 찾을 때 숫자 104 가 든 송장이 섞이지 않게, 숫자만이면 이어진 숫자로)·보내는분·상품·박스·결과·수선. 빈 검색어는 전부 */
export function matchSearch(x, q) {
    const flat = (v) => str(v).toLowerCase().replace(/\s+/g, '');
    const t = flat(q);
    if (!t) return true;
    if ([x.box, x.sender, x.name, x.option, x.code, x.result, x.repair].some(v => flat(v).includes(t))) return true;
    if (t.length >= 6 && flat(x.ono).includes(t)) return true;   // 짧은 글자는 주문번호에서 찾지 않는다 — 박스 10-4 가 주문번호 속 '10-4' 와 섞인다
    if (!/^(\d{12})?$/.test(str(x.ret)) && t.replace(/-/g, '').length >= 6 && flat(x.ret).includes(t.replace(/-/g, ''))) return true;   // 타택배 송장번호 — 글자가 섞였거나 하이픈을 넣어 찾아도
    if (t.includes('-')) return /^\d{4}-[\d-]*$/.test(t) && [x.ret, x.orig].some(v => fmtWaybill(v).includes(t));
    return /^\d{3,}$/.test(t) && [x.ret, x.orig].some(v => str(v).includes(t));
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
// 열 차례(2026-12-30 사용자 요청): 날짜 … 상품코드 · [동봉금액 · 까대기불량 · 결과 · 수선 · 주문번호] · 빈 열 하나 · 합계 3칸. [] 은 적은 건이 있는 표에만
export const SHEET_HEAD = Object.freeze(['날짜', '박스번호', '구분', '반품 송장번호', '원운송장번호', '상품정보', '상품코드']);
export const SHEET_SUM_HEAD = Object.freeze(['', '총 박스수량', '총 건수', '총 상품수']);   // 앞의 빈칸 = 띄운 열
export const SHEET_GRADE_HEAD = Object.freeze(['결과', '수선']);   // 정상·불량을 같이 적은 건이 있는 기간에만
export const SHEET_FEE_HEAD = '동봉금액';   // 건의 첫 줄에만(열을 더하면 합계), 모르면 글자 '금액 모름'. 까대기불량(KD_LABEL)도 첫 줄에만, 주문번호(ORDER_LABEL)는 모든 줄에
const WIDTHS = [11, 10, 12, 18, 18, 40, 14], SUM_WIDTHS = [3, 11, 8, 10];   // 열 폭(글자 수)
/**
 * 엑셀 표 → { aoa, widths(열 폭 — 글자 수), textCols(글자 칸 — 0부터) }. all = 열을 정할 때 볼 건들(시트를 나눠도 두 시트의 열이 같게)
 */
export function periodSheet(rows, all = rows) {
    const days = byDay(rows);
    // 있을 때만 내는 열 — { head, w, of(건, 상품 줄, 줄 번호) }
    const opt = [
        ...(hasFee(all) ? [{ head: SHEET_FEE_HEAD, w: 11, of: (r, it, i) => (i ? '' : r.fee || feeText(r.fee)) }] : []),
        ...(kdCount(all) ? [{ head: KD_LABEL, w: 11, of: (r, it, i) => (!i && r.kd ? KD_MARK : '') }] : []),
        ...(isGraded(all) ? [{ head: SHEET_GRADE_HEAD[0], w: 22, of: (r, it) => resultText(r, it) },
            { head: SHEET_GRADE_HEAD[1], w: 9, of: (r, it) => (it && it.g === 'd' ? repairLabel(it.rp) : '') }] : []),
        ...(hasOrder(all) ? [{ head: ORDER_LABEL, w: 22, text: true, of: (r) => str(r.ono) }] : []),
    ];
    const aoa = [[...SHEET_HEAD, ...opt.map(c => c.head), ...SHEET_SUM_HEAD]];
    for (const d of days) {
        const t = dayTotals(d.rows);
        let first = true;
        for (const g of d.groups) for (const r of g.parcels) {
            for (const [i, it] of (r.items.length ? r.items : [null]).entries()) {
                aoa.push([r.date, r.box, r.sender, fmtWaybill(r.ret), fmtWaybill(r.orig), it ? itemText(it) : '', it ? it.c : '',
                    ...opt.map(c => c.of(r, it, i)),
                    '', first ? t.boxes : '', first ? t.parcels : '', first ? t.qty : '']);
                first = false;
            }
        }
    }
    return { aoa, widths: [...WIDTHS, ...opt.map(c => c.w), ...SUM_WIDTHS], textCols: [3, 4, ...opt.flatMap((c, i) => (c.text ? [WIDTHS.length + i] : []))] };
}
export const SHEET_ONE = 'Sheet1', SHEET_SLIP = '반품서 동봉', SHEET_NOSLIP = '반품서 없음';
/**
 * 엑셀 파일 하나의 시트들 → [{ name, ...periodSheet }] (2026-12-30 사용자 요청: 반품서가 든 건과 아닌 건을 나눈다).
 *   반품서를 표시한 건이 있으면 늘 두 시트(한쪽이 비면 머리글만), 합계 3칸은 그 시트의 건만. 하나도 없으면 한 시트.
 */
export function sheetsOf(rows) {
    const all = list(rows);
    if (!slipCount(all)) return [{ name: SHEET_ONE, ...periodSheet(all) }];
    return [[SHEET_SLIP, true], [SHEET_NOSLIP, false]].map(([name, on]) => ({ name, ...periodSheet(all.filter(r => (r.slip === true) === on), all) }));
}
/** 박스마다 파일 하나 → [{ date, box, name(파일 이름), n(건수), sheets(sheetsOf) }] — 날짜가 다르면 같은 박스번호도 따로 */
export function boxSheets(rows) {
    return byDay(rows).flatMap(d => d.groups.map(g => ({ date: d.date, box: g.box, name: boxFileName(d.date, g.box), n: g.parcels.length, sheets: sheetsOf(g.parcels) })));
}
/** 시트들(sheetsOf) → 엑셀 통합문서(XLSX = SheetJS). 송장번호는 글자 칸 — 엑셀이 숫자·날짜로 바꾸지 않게 */
export function bookOf(XLSX, sheets) {
    const wb = XLSX.utils.book_new();
    for (const sheet of sheets) {
        const ws = XLSX.utils.aoa_to_sheet(sheet.aoa.map(r => r.map(v => (v === '' ? null : v))));
        ws['!cols'] = sheet.widths.map(w => ({ wch: w }));
        for (const c of sheet.textCols) for (let r = 1; r < sheet.aoa.length; r++) {
            const cell = ws[XLSX.utils.encode_cell({ r, c })];
            if (cell) cell.z = '@';
        }
        XLSX.utils.book_append_sheet(wb, ws, sheet.name);
    }
    return wb;
}
export const boxFileName = (date, box) => `교환반품입고_${str(date)}_${str(box)}.xlsx`;   // 박스번호는 영문·숫자·줄표뿐(BOX_RE) — 파일 이름에 못 쓰는 글자가 없다
export const boxZipName = (from, to, partial = false) => periodFileName(from, to, partial).replace(/\.xlsx$/, '_박스별.zip');
export const periodFileName = (from, to, partial = false) => `교환반품입고_${from === to ? str(from) : `${str(from)}_${str(to)}`}${partial ? '_일부' : ''}.xlsx`;

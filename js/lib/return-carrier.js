// === js/lib/return-carrier.js — 택배사 반품 목록(2026-12-23) 순수 함수 ===
// 데이터 관리에서 택배사 반품 엑셀을 올리면(js/ui-return-carrier.js) 네 칸만 남겨 저장하고, 교환반품 [입고]가 반품 송장번호로 원운송장번호와 보내는분을 찾는다.
//   남기는 칸: 원운송장번호 · 반품 송장번호 · 가린 이름 · 배송 상태. 전화·주소·주문번호·품명·금액은 읽지도 않는다(readRows 는 찾은 4열만 본다).
// 저장: ReturnCarrierList/{올린 날 YYYY-MM-DD} = { v, n, data, at, email, by, expireAt } — data = '원번호|반품번호|가린 이름|상태' 를 ';' 로 이은 글자.
//   하루 한 문서(그날 또 올리면 합침, mergeDay). 10일(KEEP_DAYS)은 건마다 '마지막으로 파일에 있던 날'부터 — 같은 건은 최신 날짜가 이긴다(union).
//   모양·한도는 firestore.rules 'ReturnCarrierList' 의 rcShapeOk 와 같은 글자다(tests/return-carrier.test.js 가 맞춰 본다) — 한쪽만 바꾸면 올리기가 거부된다.
// ⚠️ 이 파일의 함수는 원래 이름을 돌려주거나 오류 글에 넣지 않는다.
import { normWaybill, maskName } from './return-intake.js?v=d879450a1ffa-15cf9e53';

export const COL_CARRIER = 'ReturnCarrierList';
export const KEEP_DAYS = 10;
export const MAX_ROWS = 8000;
export const MAX_DATA = 400000;       // data 글자 수(1,900줄 ≒ 9만)
export const MAX_FILE = 10 * 1024 * 1024;
export const DONE = '배송완료';
export const NO_STATE = '모름';        // 상태 칸이 비었을 때

const X = '[가-힣A-Za-z]';
export const ROW_SRC = `([0-9]{12})?[|]([0-9]{12})?[|](${X}|${X}[*]|${X}[*]{1,18}${X})?[|][가-힣A-Za-z ]{1,12}`;
export const DATA_SRC = `${ROW_SRC}(;${ROW_SRC})*`;
const ROW_RE = new RegExp(`^${ROW_SRC}$`);
const STATE_RE = /^[가-힣A-Za-z ]{1,12}$/;

const str = (v) => (v == null ? '' : String(v));
const flat = (v) => str(v).normalize('NFC').replace(/\s+/g, '');

/** 이름 칸 → 가린 이름. 괄호 묶음('(주)')·숫자·기호를 빼고 maskName(홍길동 → 홍*동 · 홍동 → 홍*). 남는 글자가 없으면 '' */
export function listSender(v) {
    const s = str(v).normalize('NFC').replace(/＊/g, '*').replace(/[(（[［][^)）\]］]*[)）\]］]/g, '').replace(/[^가-힣A-Za-z*]/g, '');
    return maskName(s);
}

// ───────── 엑셀 읽기 ─────────
const WANT = [
    { k: 'r', top: /^운송장/, sub: /^번호$/, label: '운송장 번호' },
    { k: 'o', top: /^운송장/, sub: /^원번호$/, label: '운송장 원번호' },
    { k: 't', top: /^운송장/, sub: /^상태$/, label: '운송장 상태' },
    { k: 's', top: /^송화인/, sub: /^이름$/, label: '송화인 이름' },   // '이름' 은 받는분 밑에도 있다 — 윗줄까지 맞춰야 한다
];
const HEAD_ROWS = 10;
/**
 * 두 줄 머리글에서 네 열을 찾는다.
 * @param {(r:number,c:number)=>any} cell  칸 값 · range { r0, r1, c0, c1 } · merges [{s:{r,c}, e:{r,c}}](SheetJS !merges)
 * @returns {{ok:true, row:number, r:number, o:number, t:number, s:number} | {ok:false, missing:string[]}}  row = 자료 첫 줄
 */
export function findCols(cell, range, merges = []) {
    let best = null;
    for (let r = range.r0; r < Math.min(range.r1, range.r0 + HEAD_ROWS); r++) {
        const top = (c) => {   // 합친 칸은 왼쪽 위 칸에만 글자가 있다
            const m = merges.find(x => x.s.r <= r && r <= x.e.r && x.s.c <= c && c <= x.e.c);
            return flat(m ? cell(m.s.r, m.s.c) : cell(r, c));
        };
        const got = {};
        for (let c = range.c0; c <= range.c1; c++) {
            const a = top(c), b = flat(cell(r + 1, c));
            for (const w of WANT) if (got[w.k] === undefined && w.top.test(a) && w.sub.test(b)) got[w.k] = c;
        }
        const missing = WANT.filter(w => got[w.k] === undefined).map(w => w.label);
        if (!missing.length) return { ok: true, row: r + 2, ...got };
        if (!best || missing.length < best.length) best = missing;
    }
    return { ok: false, missing: best || WANT.map(w => w.label) };
}

/**
 * 자료 줄 읽기 — 찾은 네 열만 본다. 두 번호가 다 없는 줄(합계 포함)은 뺀다.
 * @returns {{ok:true, rows:Array<{o,r,s,t}>, skipped:number, noName:number} | {ok:false, why:'empty'|'number'|'state'|'many'}}
 */
export function readRows(cell, range, cols) {
    const rows = [];
    let seen = 0, skipped = 0, badState = 0, noName = 0;
    for (let r = cols.row; r <= range.r1; r++) {
        const rawO = str(cell(r, cols.o)).trim(), rawR = str(cell(r, cols.r)).trim(), rawT = str(cell(r, cols.t)).trim();
        if (!rawO && !rawR && !rawT) continue;   // 빈 줄·합계 줄
        seen++;
        const o = normWaybill(rawO), w = normWaybill(rawR);
        if (!o && !w) { skipped++; continue; }
        let t = rawT.normalize('NFC').replace(/\s+/g, ' ');
        if (!t) t = NO_STATE;
        else if (!STATE_RE.test(t)) { badState++; t = NO_STATE; }
        const s = listSender(cell(r, cols.s));
        if (!s) noName++;
        rows.push({ o, r: w, s, t });
    }
    if (!seen) return { ok: false, why: 'empty' };
    if (rows.length * 2 < seen) return { ok: false, why: 'number' };
    if (badState > rows.length * 0.05) return { ok: false, why: 'state' };   // 상태 열이 아닌 것을 읽고 있다
    if (rows.length > MAX_ROWS) return { ok: false, why: 'many' };
    return { ok: true, rows, skipped, noName };
}

/**
 * 통합문서 → 네 칸. 머리글이 맞는 첫 시트만 읽는다. 쓰는 곳: 올리기 카드(js/ui-return-carrier.js)·매일 자동 받기(앱\택배사반품자동화\목록실행.mjs — 배포 전이라도 이 파일을 바로 쓴다).
 * @param {object} XLSX  SheetJS · wb XLSX.read 결과
 * @returns readRows 결과 | {ok:false, why:'head', missing:string[]}(열을 못 찾음 — 가장 가까운 시트 기준) | {ok:false, why:'empty'}(내용 있는 시트가 없음)
 */
export function readBook(XLSX, wb) {
    let miss = null;
    for (const name of wb.SheetNames) {
        const ws = wb.Sheets[name];
        if (!ws || !ws['!ref']) continue;
        const g = XLSX.utils.decode_range(ws['!ref']);
        const range = { r0: g.s.r, r1: g.e.r, c0: g.s.c, c1: g.e.c };
        const cell = (r, c) => { const x = ws[XLSX.utils.encode_cell({ r, c })]; return x ? (x.t === 'n' ? String(x.v) : x.v) : ''; };
        const cols = findCols(cell, range, ws['!merges'] || []);
        if (cols.ok) return readRows(cell, range, cols);
        if (!miss || cols.missing.length < miss.length) miss = cols.missing;
    }
    return miss ? { ok: false, why: 'head', missing: miss } : { ok: false, why: 'empty' };
}

// ───────── 저장 모양 ─────────
const keyOf = (x) => (x.r ? x.r : 'o:' + x.o);
export const encode = (rows) => rows.map(x => `${x.o}|${x.r}|${x.s}|${x.t}`).join(';');
/** 저장 글자 → 줄. 모양이 틀린 줄은 버린다 */
export function decode(data) {
    return str(data).split(';').filter(l => ROW_RE.test(l)).map(l => { const [o, r, s, t] = l.split('|'); return { o, r, s, t }; }).filter(x => x.o || x.r);
}
/** 저장해도 되는 모양인가 — 저장 직전 확인(규칙과 같은 검사) */
export const dataOk = (rows, data) => rows.length > 0 && rows.length <= MAX_ROWS && data.length <= MAX_DATA && rows.every(x => ROW_RE.test(encode([x])) && (x.o || x.r));

/** map(키 → 줄)에 새 줄을 넣는다. 반품번호가 아직 없던 건(o:)은 번호가 나온 줄이 오면 그 줄로 바뀐다 */
function put(map, rows, make) {
    const bare = new Set(rows.filter(x => !x.r).map(x => x.o));
    for (const x of rows) {
        const k = keyOf(x);
        let old = map.get(k);
        if (x.r && x.o && !bare.has(x.o) && map.has('o:' + x.o)) { old = old || map.get('o:' + x.o); map.delete('o:' + x.o); }
        map.set(k, make(x, old));
    }
}
/** 그날 문서에 새 파일을 합친다 → { rows, added, changed(상태 바뀜) } */
export function mergeDay(old, rows) {
    const map = new Map();
    put(map, old, x => x);
    let added = 0, changed = 0;
    put(map, rows, (x, o) => {
        if (!o) added++; else if (o.t !== x.t) changed++;
        return { o: x.o || (o ? o.o : ''), r: x.r, s: x.s || (o ? o.s : ''), t: x.t };
    });
    return { rows: [...map.values()], added, changed };
}

/**
 * 날짜별 문서 → 건 목록. docs [{ day, exp(ms), rows }], 지난 문서(exp ≤ now)는 쓰지 않는다. 같은 건은 최신 날짜 값.
 *   first = 배송완료로 처음 본 날('' = 아직 아님) · last = 마지막으로 파일에 있던 날
 */
export function union(docs, now) {
    const map = new Map();
    for (const d of docs.filter(x => x.exp > now).sort((a, b) => (a.day < b.day ? -1 : 1))) {
        put(map, d.rows, (x, o) => ({ o: x.o || (o ? o.o : ''), r: x.r, s: x.s || (o ? o.s : ''), t: x.t,
            first: x.t === DONE ? (o && o.first) || d.day : '', last: d.day }));
    }
    return [...map.values()];
}

// ───────── 찾기 ─────────
export function indexOf(rows) {
    const byO = new Map(), byR = new Map();
    for (const x of rows) {
        if (x.r) byR.set(x.r, x);
        if (x.o) { if (!byO.has(x.o)) byO.set(x.o, []); byO.get(x.o).push(x); }
    }
    return { byO, byR, size: rows.length };
}
/**
 * 송장번호로 찾기 — 반품 송장번호(라벨 바코드) 먼저, 없으면 원운송장번호. 없으면 null.
 * @returns {{by:'r'|'o', name:string, ret:string, orig:string, many:boolean}|null}
 *   name '' = 이름을 모르거나 같은 원번호의 이름이 서로 다름 · by 'o' 의 ret = 그 원번호의 반품이 한 건일 때 그 반품번호 · many = 반품이 2건 이상이라 어느 건인지 모름
 */
export function lookup(idx, wb) {
    const n = normWaybill(wb);
    if (!idx || !n) return null;
    const x = idx.byR.get(n);
    if (x) return { by: 'r', name: x.s, ret: n, orig: x.o, many: false };
    const list = idx.byO.get(n);
    if (!list) return null;
    const names = new Set(list.map(y => y.s).filter(Boolean)), many = list.length > 1;
    return { by: 'o', name: names.size === 1 ? [...names][0] : '', ret: many ? '' : list[0].r, orig: n, many };
}
/** 저장된 건의 빈칸에 넣을 값 — 반품 송장번호로 찾은 것만. 넣을 것이 없으면 null. row = parcelRowOf */
export function fillOf(row, hit) {
    if (!row || row.old || !hit || hit.by !== 'r') return null;
    const p = {};
    if (!row.orig && hit.orig) p.owb = hit.orig;
    if (!row.sender && hit.name) p.sender = hit.name;
    return Object.keys(p).length ? p : null;
}

/** 두 가린 이름의 첫 글자와 끝 글자가 모두 다른가 — 번호를 잘못 읽었을 수 있다는 신호. 어느 쪽이 비었으면 아님 */
export function namesDiffer(a, b) {
    const x = Array.from(str(a)), y = Array.from(str(b));
    return !!x.length && !!y.length && x[0] !== y[0] && x[x.length - 1] !== y[y.length - 1];
}
/**
 * 보내는분 칸을 바꿀까 — 사람(hand) > 목록(list). 바꿀 것이 없으면 null.
 * @param {{src:''|'hand'|'list', value:string, wb:string, handWb:string, hit:object|null}} s
 *   wb = 지금 정해진 송장(없으면 '') · handWb = 사람이 이름을 고쳤을 때의 송장
 * @returns {{value:string, src:string}|null}
 */
export function senderFill(s) {
    if (s.src === 'hand' && (s.value || s.handWb === s.wb)) return null;   // 넣은 값·일부러 비운 칸은 그대로
    const name = s.hit ? s.hit.name : '';
    if (name) return s.src === 'list' && s.value === name ? null : { value: name, src: 'list' };
    if (s.src === 'list') return { value: '', src: '' };   // 앞 번호의 이름을 남기지 않는다
    return null;
}

// ───────── 미입고 ─────────
/**
 * 배송완료인데 입고 기록이 없는 건. got = 입고된 번호 Map(문서의 송장번호 → { loose }) — js/return-carrier-store.js receivedOf.
 *   loose = 원운송장번호를 따로 모르는 건(옛 건이거나 owb 빈칸) — 적힌 번호가 원운송장번호일 수 있다. 원번호로는 loose 만 인정한다.
 *   원번호 하나에 반품이 2건 이상인데 원번호로만 입고됐으면 어느 건인지 알 수 없다 → check = true(확인 필요)
 */
export function missing(rows, got) {
    const cnt = new Map();
    for (const x of rows) if (x.o) cnt.set(x.o, (cnt.get(x.o) || 0) + 1);
    const byO = (x) => !!(x.o && got.has(x.o) && got.get(x.o).loose);
    return rows.filter(x => x.t === DONE && !(x.r && got.has(x.r)) && !(byO(x) && cnt.get(x.o) < 2))
        .map(x => ({ ...x, check: byO(x) }))
        .sort((a, b) => (a.first === b.first ? 0 : a.first < b.first ? -1 : 1));
}

// === js/ui-history-returns.js ===
// 데이터 관리 '교환반품 이력'(2026-12-11) — 교환반품 불량 기록(return-defect.html)이 쌓은 ReturnDefects 를 기간으로 모아 본다.
//   지우기(2026-12-11 사용자 요청): 관리자만(규칙 ReturnDefects delete = isAdmin) — 상세 목록에서 골라 [선택 삭제]. 되돌릴 수 없음(확인 창).
//   고치기(2026-12-31): 줄의 [수정] — 교환반품 편집 권한(js/return-edit.js). 입고 건과 이어진 줄(p, 12/21~22)은 못 고친다.
//   읽기: where date 범위 + orderBy date(단일 칸 — 복합 색인 없음), 최대 PERIOD_LIMIT 줄. 같은 기간은 [새로고침] 전까지 다시 읽지 않는다
//         (묶기·검색·엑셀은 받아 둔 줄로). 계산은 js/lib/return-defect-stats.js, 줄 모양은 js/lib/return-defect.js rowOf.
//   화면: 요약 카드 · 묶기(일자·상품·사유·박스·분류·수선) 표 · 상세 목록(최대 500줄). 기록한 사람(email·by)은 내지 않는다.
//     수선 여부(2026-12-11 2단계): 상세 목록 끝 '수선' 열 · 묶음표 수선가능·수선불가 수 · 요약 카드 '수선불가' · 묶기 '수선별'. 옛 기록은 빈칸('미기록').
//   엑셀: '기록'(날짜 + 하루치 엑셀과 같은 9열 — 끝 '수선') + 묶음 시트 6개. 거래처 = 관리자가 PC 에서 받을 때만 공급처 코드(js/return-defect-sup.js).
//   권한: 화면은 data.returns(js/history-sections.js) — 여기서도 한 번 더 본다.
//   송장번호·보내는분(2026-12-21 입고·불량 합치기): 입고 건 연결 줄(p)만 — 기록을 읽은 뒤 그 건 문서(ReturnParcels)를 30개씩 읽어 붙인다(attachParcels).
//     옛 줄은 빈칸, 건 문서가 없으면(90일 만료·지움) '-'. 건 문서를 못 읽어도 기록은 그대로 보인다(두 칸만 빈칸). 엑셀 끝 두 열·상세 목록 끝 두 열.
// ⚠️ 대화상자 역할 속성·act 데이터 속성 금지(업무마감봇·업무예상알림 선택자 — tests/history-sections.test.js 가 본다).
import * as State from './state.js?v=c7f5fc984ef9-a2ce38c0';
import { escapeHtml as esc, showToast, showConfirm } from './utils.js?v=a4954994ca3e-a6b412f1';
import { collection, getDocs, query, where, orderBy, limit as fsLimit, writeBatch, doc, updateDoc, serverTimestamp, documentId } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { rowOf, kstDate, clsLabel, detailText, optionCell, repairLabel, DATE_RE, FIX, BOX_NONE } from './lib/return-defect.js?v=5aabb4b09e8f-12214634';
import { RANGES, DEFAULT_RANGE, BYS, PERIOD_LIMIT, periodRows, totalsOf, groupRows, matchSearch, periodAoa, groupAoa, periodFileName, fromOfRange,
    LIST_COLS, pickValues, tableRows, nextSort, sortGroups, fixLabel, filterOnCol, wbCell } from './lib/return-defect-stats.js?v=6e05a6fe6179-c9639bc6';
import { normWaybill } from './lib/return-intake.js?v=64bec2ec4560-8f0b5baf';
import { filterCount, openFloatingFilter, closeFloatingFilter } from './table-filter.js?v=fd197c3531ef-b92b1b78';
import { histCan, histIsAdmin, histEditOk } from './history-perm.js?v=e195fd1729f1-de6b3da0';
import { supplierLookup, isTouchDevice } from './return-defect-sup.js?v=3978aabce892-6f0d3e5f';
import { ensureCatalog } from './return-catalog.js?v=9d3791d6be69-191a38c9';
import { lockedDefect } from './lib/return-edit.js?v=7ce6ac7de14c-7394531c';

const LIST_MAX = 500;
const ensureCatalogOnce = () => ensureCatalog(State.db);   // 상품 DB 는 고치기 창과 같이 한 번만 받는다(엑셀 거래처용)
let editor = null;     // 고치기 창 모듈(처음 누를 때 불러온다)
const canView = () => histCan('data.returns');

let range = DEFAULT_RANGE;     // 날짜 수 또는 0(직접 입력)
let from = '';
let to = '';
let by = 'day';
let search = '';
let cache = null;              // { key, rows, truncated }
let seq = 0;
let wired = null;              // 이벤트를 붙인 컨테이너
let exporting = false;
let deleting = false;
const picked = new Set();     // 지울 줄 id(관리자) — 기간·검색이 바뀌어도 보이는 줄만 지운다
// 머리글 필터·정렬(2026-12-14 사용자 요청) — 상세 목록은 열마다 필터(고르기·글자)와 정렬, 묶음표는 정렬. 기간을 바꿔도 남긴다(그 기간에 없는 값이면 0줄)
let filters = {};              // 열 k → 없음(전체) | 보이는 글자 배열(빈칸 '') — 머리글 ▼ 체크 목록(js/table-filter.js, 결산 보고서 표와 같은 방식)
let lsort = null;              // 상세 목록 {k, dir}
let gsort = null;              // 묶음표 {k, dir}
const fixBusy = new Map();     // 수선 진행 바꾸는 중인 줄 id → 회차(늦게 끝난 앞 회차가 뒤 회차 잠금을 풀지 않게)
const FIX_WAIT_MS = 4000;      // 연결이 끊기면 updateDoc 이 연결될 때까지 안 끝난다 — 이만큼 지나면 잠금을 풀고 '연결되면 저장' 안내(스캔 화면과 같은 방식)
let fixSeq = 0;

const n = (x) => Number(x || 0).toLocaleString();

function period() {
    const today = kstDate();
    if (range) return { from: fromOfRange(today, range), to: today };
    const f = DATE_RE.test(from) ? from : fromOfRange(today, DEFAULT_RANGE);
    const t = DATE_RE.test(to) ? to : today;
    const p = f <= t ? { from: f, to: t } : { from: t, to: f };
    from = p.from; to = p.to;   // 뒤집어 그린 값과 기억하는 값을 같게(다음 수정이 엉뚱한 기간이 되지 않게)
    return p;
}
const keyOf = (p) => `${p.from}|${p.to}`;

// 결과만 돌려준다 — cache 는 부른 쪽이 '지금 회차'일 때만 넣는다(늦게 끝난 앞 회차가 받아 둔 기록을 덮지 않게)
async function fetchRows(p, force) {
    const key = keyOf(p);
    if (!force && cache && cache.key === key) return cache;
    const q = query(collection(State.db, 'ReturnDefects'), where('date', '>=', p.from), where('date', '<=', p.to),
        orderBy('date', 'desc'), fsLimit(PERIOD_LIMIT + 1));   // 하나 더 읽어 정말 넘쳤을 때만 '잘림'
    const snap = await getDocs(q);
    const docs = snap.docs.slice(0, PERIOD_LIMIT);
    const rows = docs.map(d => rowOf(d.id, d.data())).filter(Boolean);
    await attachParcels(rows);
    return { key, rows, truncated: snap.size > PERIOD_LIMIT };
}
const PARCEL_IN_MAX = 30;   // where(documentId(), 'in') 한 번에 30개까지
const PARCEL_LANES = 5;     // 30개 묶음을 동시에 이만큼까지(2026-12-21 리뷰 — 차례로 읽으면 긴 기간에서 느림)
/** 입고 건 연결 줄(p)에 송장번호·보내는분 붙이기 — 화면에 나오는 줄(수량 > 0)만 읽는다. 건 문서 없음 '-', 못 읽으면 빈칸 그대로 */
async function attachParcels(rows) {
    const want = rows.filter(r => r.p && Number(r.qty) > 0);
    const ids = [...new Set(want.map(r => r.p))];
    if (!ids.length) return;
    const parts = [];
    for (let i = 0; i < ids.length; i += PARCEL_IN_MAX) parts.push(ids.slice(i, i + PARCEL_IN_MAX));
    const found = new Map();
    try {
        let next = 0;
        const lane = async () => {
            while (next < parts.length) {
                const part = parts[next++];
                const snap = await getDocs(query(collection(State.db, 'ReturnParcels'), where(documentId(), 'in', part)));
                snap.docs.forEach(d => { const x = d.data() || {}; found.set(d.id, { wb: normWaybill(x.wb), sender: String(x.sender || '') }); });
            }
        };
        await Promise.all(Array.from({ length: Math.min(PARCEL_LANES, parts.length) }, lane));
    } catch (e) {
        console.warn('[교환반품 이력] 송장 건 읽기 실패:', e && e.code ? e.code : e);
        return;   // 송장번호·보내는분만 빈칸
    }
    for (const r of want) {
        const f = found.get(r.p);
        r.wb = f ? (f.wb || '-') : '-';
        r.sender = f ? (f.sender || '-') : '-';
    }
}
let loading = false;

const card = (label, value, cls = 'text-gray-800') => `
    <div class="bg-white border border-gray-200 rounded-lg p-3 shadow-sm">
        <div class="text-xs text-gray-500">${label}</div>
        <div class="text-lg font-bold ${cls}">${value}</div>
    </div>`;
const th = (s, cls = '') => `<th class="px-3 py-2 text-xs font-bold text-gray-600 whitespace-nowrap ${cls}">${s}</th>`;
const td = (s, cls = '') => `<td class="px-3 py-2 text-sm whitespace-nowrap ${cls}">${s}</td>`;
const table = (head, body, empty) => `<div class="overflow-x-auto border border-gray-200 rounded-lg bg-white"><table class="min-w-full">
    <thead class="bg-gray-50"><tr>${head.join('')}</tr></thead>
    <tbody>${body || `<tr><td colspan="${head.length}" class="text-center text-gray-400 py-6 text-sm">${empty}</td></tr>`}</tbody></table></div>`;

// 머리글 — 글자를 누르면 정렬(오름 ▲ → 내림 ▼ → 처음 ↕), filterKey 가 있으면 옆 ▼ 로 값 체크 목록(결산 보고서 표와 같은 모양)
const sortTh = (label, k, cur, attr, cls = '', filterKey = '') => {
    const on = cur && cur.k === k;
    const ic = on ? (cur.dir === 1 ? '▲' : '▼') : '↕';
    const aria = on ? (cur.dir === 1 ? 'ascending' : 'descending') : 'none';
    const fOn = filterKey && filterOnCol(filters, filterKey);
    const fn = fOn ? filterCount(filters[filterKey]) : 0;
    const fBtn = filterKey ? `<button type="button" data-tf-filter="${esc(filterKey)}" data-rdh-filter="${esc(filterKey)}"
            class="px-1 rounded text-[11px] ${fOn ? 'text-blue-600 bg-blue-50' : 'text-gray-300 hover:text-gray-500 hover:bg-gray-200'}"
            title="${esc(label)} 필터" aria-label="${esc(label)} 필터">▼${fOn ? `<span class="ml-0.5 font-bold">${fn}</span>` : ''}</button>` : '';
    return `<th class="px-3 py-2 text-xs font-bold text-gray-600 whitespace-nowrap ${cls}" aria-sort="${aria}">
        <span class="inline-flex items-center gap-0.5 ${cls.includes('text-right') ? 'flex-row-reverse' : ''}">
            <button type="button" ${attr}="${esc(k)}" class="inline-flex items-center gap-1 font-bold hover:text-blue-600 ${on ? 'text-blue-600' : ''}" title="눌러서 정렬 (오름차순 → 내림차순 → 해제)">${esc(label)} <span class="text-[11px] ${on ? '' : 'text-gray-300'}">${ic}</span></button>${fBtn}
        </span></th>`;
};
function groupHtml(rows) {
    const gs = sortGroups(groupRows(rows, by), gsort, by);
    const name = BYS.find(b => b[0] === by)[1].replace('별', '');
    const G = (label, k, cls) => sortTh(label, k, gsort, 'data-rdh-gsort', cls);
    const head = [G(by === 'box' ? '날짜 · 박스' : name, 'label', 'text-left'), G('줄 수', 'lines', 'text-right'), G('수량', 'qty', 'text-right'),
        G('동대문', 'ddm', 'text-right'), G('제작(폐기)', 'make', 'text-right'), G('수선가능', 'rok', 'text-right'), G('수선불가', 'rno', 'text-right'),
        G(FIX[0].label, 'ftodo', 'text-right'), G(FIX[1].label, 'fdoing', 'text-right'), G(FIX[2].label, 'fdone', 'text-right'), G('상품 수', 'codes', 'text-right')];
    const body = gs.map(g => `<tr class="border-t border-gray-100">
        ${td(`<span class="font-medium text-gray-800">${esc(by === 'box' ? `${g.sub} · ${g.label}` : g.label)}</span>${by === 'product' && g.sub ? ` <span class="text-xs text-gray-400">${esc(g.sub)}</span>` : ''}`, 'text-left')}
        ${td(n(g.lines), 'text-right')}${td(n(g.qty), 'text-right font-bold')}${td(n(g.ddm), 'text-right')}${td(n(g.make), 'text-right')}
        ${td(n(g.rok), 'text-right')}${td(n(g.rno), `text-right${g.rno ? ' text-red-600 font-bold' : ''}`)}
        ${td(n(g.ftodo), `text-right${g.ftodo ? ' text-amber-700 font-bold' : ''}`)}${td(n(g.fdoing), 'text-right')}${td(n(g.fdone), 'text-right')}${td(n(g.codes), 'text-right')}
    </tr>`).join('');
    return table(head, body, '이 기간에 교환반품 기록이 없습니다.');
}

const filterOn = () => LIST_COLS.some(c => filterOnCol(filters, c.k));
// 수선 진행 칸 — 수선가능 줄만. 기록 권한이면 고르기(수선 전·수선중·수선완료), 아니면 글자
const FIX_CLS = { todo: 'text-amber-700', doing: 'text-indigo-700', done: 'text-green-700' };
function fixCell(r) {
    if (r.repair !== 'ok') return td('<span class="text-gray-300">-</span>');
    const f = r.fix || 'todo';
    if (!histCan('dash.defectEdit')) return td(esc(fixLabel(r)), `font-bold ${FIX_CLS[f] || ''}`);
    return td(`<select class="rdh-fix text-sm border border-gray-300 rounded px-1 min-h-[36px] bg-white font-bold ${FIX_CLS[f] || ''}" data-rdh-fix="${esc(r.id)}" aria-label="수선 진행" ${fixBusy.has(r.id) ? 'disabled' : ''}>
        ${FIX.map(x => `<option value="${x.id}" ${x.id === f ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select>`);
}
function listHtml(rows) {
    const list = tableRows(rows, { filters, sort: lsort }).filter(r => matchSearch(r, search));
    const adm = histIsAdmin(), edit = histCan('dash.defectEdit');
    const shown = list.slice(0, LIST_MAX);
    const allOn = adm && shown.length > 0 && shown.every(r => picked.has(r.id));
    const head = LIST_COLS.map(c => sortTh(c.label, c.k, lsort, 'data-rdh-sort', c.k === 'qty' ? 'text-right' : 'text-left', c.k));
    if (edit) head.unshift(th('수정', 'text-left'));
    if (adm) head.unshift(th(`<input type="checkbox" id="rdh-pick-all" class="w-4 h-4 align-middle" aria-label="보이는 기록 모두 고르기" ${allOn ? 'checked' : ''}>`));
    const body = shown.map(r => `<tr class="border-t border-gray-100${adm && picked.has(r.id) ? ' bg-red-50' : ''}">
        ${adm ? td(`<input type="checkbox" class="rdh-pick w-4 h-4 align-middle" data-rdh-id="${esc(r.id)}" aria-label="이 기록 고르기" ${picked.has(r.id) ? 'checked' : ''}>`) : ''}${edit ? td(`<button type="button" data-rdh-edit="${esc(r.id)}" class="text-xs bg-white border border-gray-300 hover:bg-gray-50 text-gray-700 font-bold px-2 rounded min-h-[32px] disabled:opacity-40" ${lockedDefect(r) ? 'disabled title="12월 21~22일에 입고와 같이 적은 기록이라 여기서 고칠 수 없습니다"' : deleting || fixBusy.has(r.id) ? 'disabled' : ''}>수정</button>`) : ''}
        ${td(esc(r.date))}${td(esc(clsLabel(r.cls)))}${td(esc(r.name || '-'), 'max-w-[18rem] truncate')}${td(esc(optionCell(r.option)))}
        ${td(esc(r.code))}${td(n(r.qty), 'text-right font-bold')}${td(esc(r.box || BOX_NONE))}${td(esc(detailText(r)))}
        ${td(esc(repairLabel(r.repair)), r.repair === 'no' ? 'text-red-600 font-bold' : '')}
        ${fixCell(r)}
        ${td(esc(wbCell(r)), 'tabular-nums')}${td(esc(r.sender || ''))}
    </tr>`).join('');
    const more = list.length > LIST_MAX ? `<div class="text-xs text-gray-500 mt-1">앞 ${n(LIST_MAX)}줄만 보입니다(전체 ${n(list.length)}줄은 엑셀로 받으세요).</div>` : '';
    const empty = (search || filterOn()) ? '찾는 기록이 없습니다.' : '이 기간에 교환반품 기록이 없습니다.';
    const tbody = body || `<tr><td colspan="${head.length}" class="text-center text-gray-400 py-6 text-sm">${empty}</td></tr>`;
    const html = `<div class="overflow-x-auto border border-gray-200 rounded-lg bg-white"><table class="min-w-full">
        <thead class="bg-gray-50"><tr>${head.join('')}</tr></thead>
        <tbody>${tbody}</tbody></table></div>`;
    return { html: html + more, count: list.length, shownIds: shown.map(r => r.id) };
}

function toolbar(p) {
    const today = kstDate();
    return `<div class="flex flex-wrap items-center gap-2">
        <select id="rdh-range" class="text-sm border border-gray-300 rounded px-2 min-h-[44px] bg-white" aria-label="기간">
            ${RANGES.map(d => `<option value="${d}" ${d === range ? 'selected' : ''}>최근 ${d}일</option>`).join('')}
            <option value="0" ${range === 0 ? 'selected' : ''}>직접 고르기</option>
        </select>
        <span id="rdh-custom" class="flex items-center gap-1 ${range ? 'hidden' : ''}">
            <input id="rdh-from" type="date" value="${esc(p.from)}" min="2026-01-01" max="${esc(today)}" class="text-sm border border-gray-300 rounded px-2 min-h-[44px] bg-white" aria-label="시작일">
            <span class="text-gray-400">~</span>
            <input id="rdh-to" type="date" value="${esc(p.to)}" min="2026-01-01" max="${esc(today)}" class="text-sm border border-gray-300 rounded px-2 min-h-[44px] bg-white" aria-label="끝일">
        </span>
        <select id="rdh-by" class="text-sm border border-gray-300 rounded px-2 min-h-[44px] bg-white" aria-label="묶기">
            ${BYS.map(([k, l]) => `<option value="${k}" ${k === by ? 'selected' : ''}>${l}</option>`).join('')}
        </select>
        <button id="rdh-refresh" type="button" class="text-sm bg-white border border-gray-300 hover:bg-gray-50 text-gray-700 font-bold px-3 rounded shadow-sm min-h-[44px]">새로고침</button>
        <button id="rdh-excel" type="button" ${loading ? 'disabled' : ''} class="disabled:opacity-50 text-sm bg-white border border-gray-300 hover:bg-gray-50 text-gray-700 font-bold px-3 rounded shadow-sm min-h-[44px]">엑셀 받기</button>
        <span class="text-xs text-gray-500">기준: 기록한 날 ${esc(p.from)} ~ ${esc(p.to)} · 되돌린(수량 0) 줄은 빼고 셉니다</span>
    </div>`;
}

/** 화면 그리기 — container = #returns-history-view-container */
export async function renderReturnsHistory(container, { force = false } = {}) {
    if (!container) return;
    wire(container);
    if (!canView()) { container.innerHTML = '<div class="text-center text-gray-500 py-10">「교환반품 이력」 권한이 필요합니다.</div>'; return; }
    const my = ++seq;
    const p = period();
    loading = true;
    container.innerHTML = `<div class="flex flex-col gap-4">${toolbar(p)}<div class="text-center text-gray-500 py-10">교환반품 기록을 불러오는 중입니다...</div></div>`;
    let data;
    try { data = await fetchRows(p, force); } catch (e) {
        if (my !== seq) return;
        loading = false;
        console.error('[교환반품 이력] 읽기 실패:', e && e.code ? e.code : e);
        const msg = e && e.code === 'permission-denied' ? '교환반품 기록을 볼 권한이 없습니다.' : '교환반품 기록을 불러오지 못했습니다. 잠시 뒤 [새로고침] 해 주세요.';
        container.innerHTML = `<div class="flex flex-col gap-4">${toolbar(p)}<div class="text-center text-red-500 py-10">${msg}</div></div>`;
        return;
    }
    if (my !== seq) return;   // 기다리는 사이 다시 불렸으면 늦게 끝난 앞 회차는 그리지도, 받아 두지도 않는다
    cache = data;
    loading = false;
    const t = totalsOf(data.rows);
    const list = listHtml(data.rows);
    container.innerHTML = `
    <div class="flex flex-col gap-4 pb-6" id="returns-history">
        ${toolbar(p)}
        ${data.truncated ? `<div class="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded p-2">기록이 많아 최근 ${n(PERIOD_LIMIT)}줄만 셌습니다. 기간을 줄여 보세요.</div>` : ''}
        <div id="rdh-cards" class="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">${cardsHtml(t)}</div>
        <div><h4 class="text-sm font-bold text-gray-700 mb-2">${esc(BYS.find(b => b[0] === by)[1])} 묶음 <span class="text-xs font-normal text-gray-400">(머리글을 누르면 정렬)</span></h4><div id="rdh-group">${groupHtml(data.rows)}</div></div>
        <div>
            <div class="flex flex-wrap items-center gap-2 mb-2">
                <h4 class="text-sm font-bold text-gray-700">기록 <span id="rdh-count" class="text-xs font-normal text-gray-500">${n(list.count)}줄</span></h4>
                <button id="rdh-fclear" type="button" ${filterOn() || lsort ? '' : 'hidden'} class="text-xs bg-white border border-gray-300 hover:bg-gray-50 text-gray-700 font-bold px-2 rounded min-h-[36px]">필터·정렬 지우기</button>
                <input id="rdh-search" type="search" value="${esc(search)}" placeholder="상품코드·상품명·옵션·박스·사유·메모·수선·송장번호" autocomplete="off"
                       class="text-sm border border-gray-300 rounded px-2 min-h-[40px] bg-white flex-1 min-w-[12rem] md:max-w-sm" aria-label="기록 찾기">
                ${histIsAdmin() ? delBtnHtml(list.shownIds) : ''}
            </div>
            <div id="rdh-list">${list.html}</div>
        </div>
    </div>`;
}

function cardsHtml(t) {
    return `${card('총 수량', `${n(t.qty)}개`)}
            ${card('동대문', `${n(t.ddm)}개`, 'text-indigo-700')}
            ${card('제작(폐기)', `${n(t.make)}개`, 'text-red-600')}
            ${card('수선불가', `${n(t.rno)}개`, 'text-red-600')}
            ${card('수선 전', `${n(t.ftodo)}개`, 'text-amber-700')}
            ${card('줄 수', `${n(t.lines)}줄`)}
            ${card('상품 수', `${n(t.codes)}개`)}
            ${card('기록한 날', `${n(t.days)}일`)}`;
}
// 수선 진행을 바꾼 뒤 — 요약 카드·묶음표도 같은 캐시로 다시 그린다(Firestore 다시 읽지 않음)
function rerenderSums() {
    if (!cache) return;
    const c = document.getElementById('rdh-cards');
    if (c) c.innerHTML = cardsHtml(totalsOf(cache.rows));
    const g = document.getElementById('rdh-group');
    if (g) g.innerHTML = groupHtml(cache.rows);
}

// [선택 삭제] — 지금 보이는 줄 중 고른 것만 센다(검색으로 가려진 줄은 지우지 않음)
function delBtnHtml(shownIds) {
    const k = shownIds.filter(id => picked.has(id)).length;
    return `<button id="rdh-del" type="button" ${k && !deleting ? '' : 'disabled'} class="disabled:opacity-40 text-sm bg-white border border-red-300 hover:bg-red-50 text-red-600 font-bold px-3 rounded shadow-sm min-h-[40px]">${deleting ? '지우는 중...' : `선택 삭제${k ? ` (${n(k)})` : ''}`}</button>`;
}

function rerenderList() {
    if (!cache) return;
    const list = listHtml(cache.rows);
    const box = document.getElementById('rdh-list');
    if (box) box.innerHTML = list.html;
    const fc = document.getElementById('rdh-fclear');
    if (fc) fc.hidden = !(filterOn() || lsort);
    const c = document.getElementById('rdh-count');
    if (c) c.textContent = `${n(list.count)}줄`;
    const b = document.getElementById('rdh-del');
    if (b) b.outerHTML = delBtnHtml(list.shownIds);
}

function shownIds() {
    return cache ? listHtml(cache.rows).shownIds : [];
}

/** 고른 기록 지우기 — 관리자만, 확인 창 뒤 한 묶음(최대 450줄씩)으로. 끝나면 다시 읽는다 */
async function deletePicked(container) {
    if (deleting || !histIsAdmin() || !cache) return;
    const vis = new Set(shownIds());
    const ids = [...picked].filter(id => vis.has(id));
    if (!ids.length) return;
    const byId = new Map(cache.rows.map(r => [r.id, r]));
    const qty = ids.reduce((a, id) => a + Number((byId.get(id) || {}).qty || 0), 0);
    const ok = await showConfirm(`고른 ${n(ids.length)}줄(수량 ${n(qty)}개)을 교환반품 기록에서 지웁니다. 지운 기록은 되돌릴 수 없습니다.`,
        { title: '교환반품 기록을 삭제할까요?', okText: '삭제하기', danger: true });
    if (!ok) return;
    deleting = true; rerenderList();
    let done = 0;
    try {
        for (let i = 0; i < ids.length; i += 450) {
            const b = writeBatch(State.db);
            ids.slice(i, i + 450).forEach(id => b.delete(doc(State.db, 'ReturnDefects', id)));
            await b.commit();
            done = Math.min(ids.length, i + 450);
        }
        showToast(`교환반품 기록 ${n(done)}줄을 지웠습니다.`);
    } catch (e) {
        console.error('[교환반품 이력] 삭제 실패:', e && e.code ? e.code : e);
        showToast(e && e.code === 'permission-denied' ? '삭제 권한이 없습니다(관리자만 지울 수 있습니다).'
            : `삭제하지 못했습니다${done ? `(앞 ${n(done)}줄은 지웠습니다)` : ''}. 다시 눌러 주세요.`, true);
    } finally {
        deleting = false;
        picked.clear();
        renderReturnsHistory(container, { force: true });
    }
}

/** 수선 진행 바꾸기 — 기록 권한(dash.defectEdit). 규칙: 수선가능 줄의 fix·at·email·by 만 바뀌는 update. 먼저 화면을 바꾸고 실패하면 되돌린다 */
async function setFix(id, val, container) {
    if (!histEditOk('dash.defectEdit') || !cache || fixBusy.has(id)) { rerenderList(); return; }
    const r = cache.rows.find(x => x.id === id);
    if (!r || r.repair !== 'ok' || !FIX.some(f => f.id === val) || (r.fix || 'todo') === val) { rerenderList(); return; }
    const before = r.fix || 'todo';
    const email = String((State.auth && State.auth.currentUser && State.auth.currentUser.email) || '').toLowerCase();
    const who = String((State.appState && State.appState.currentUser) || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    r.fix = val;
    const mySeq = ++fixSeq;
    fixBusy.set(id, mySeq);
    rerenderList();
    rerenderSums();
    const slow = setTimeout(() => {
        if (fixBusy.get(id) !== mySeq) return;
        fixBusy.delete(id);
        showToast('연결이 느립니다 — 연결되면 수선 진행이 저장됩니다.');
        rerenderList();
    }, FIX_WAIT_MS);
    try {
        await updateDoc(doc(State.db, 'ReturnDefects', id), { fix: val, at: serverTimestamp(), email, by: who });
        showToast(`수선 진행: ${FIX.find(f => f.id === val).label}`);
    } catch (e) {
        r.fix = before;
        console.error('[교환반품 이력] 수선 진행 저장 실패:', e && e.code ? e.code : e);
        showToast(e && e.code === 'permission-denied' ? '수선 진행을 바꿀 권한이 없습니다(교환반품 기록 권한 필요).' : '수선 진행을 저장하지 못했습니다. 다시 골라 주세요.', true);
    } finally {
        clearTimeout(slow);
        if (fixBusy.get(id) === mySeq) fixBusy.delete(id);
        rerenderList();
        rerenderSums();
    }
}

/** 한 줄 고치기 — 저장하면 받아 둔 기록에서 그 줄만 바꿔 다시 그린다 */
async function editRow(id) {
    if (deleting || !cache || fixBusy.has(id) || !histEditOk('dash.defectEdit')) return;
    const row = cache.rows.find(r => r.id === id), user = State.auth && State.auth.currentUser;
    if (!row || lockedDefect(row) || !user) return;
    const alive = () => State.auth.currentUser === user && !!wired.getClientRects().length;
    let done = null;
    try {
        editor = editor || await import('./return-edit.js?v=e7f4d26ae11f-9d78cae8');
        if (!alive()) return;
        done = await editor.openDefectEdit({ db: State.db, row, alive, who: { email: String(user.email || '').toLowerCase(), by: String((State.appState && State.appState.currentUser) || '').slice(0, 40) } });
    } catch (e) {
        console.error('[교환반품 이력] 수정 창 실패:', e && (e.code || e.message));
        showToast('수정 창을 열지 못했습니다. 연결을 확인한 뒤 다시 눌러 주세요.', true);
    }
    if (!done || State.auth.currentUser !== user) return;
    if (done.fail) { showToast(done.fail, true); return; }   // 저장하는 사이 다른 화면으로 간 경우
    if (done.same) { showToast('바뀐 내용이 없습니다.'); return; }
    if (cache) {
        const [f, t] = cache.key.split('|'), r = done.row;
        cache.rows = cache.rows.filter(x => x.id !== done.oldId && x.id !== r.id).concat(r.date >= f && r.date <= t ? [r] : []);
        if (r.id !== done.oldId) picked.delete(done.oldId);
        if (!loading) { rerenderList(); rerenderSums(); }
    }
    if (loading) renderReturnsHistory(wired, { force: true });   // 창이 떠 있는 사이 시작된 읽기는 고치기 전 값일 수 있다
    showToast('기록을 고쳤습니다.');
}

function wire(container) {
    if (wired === container) return;
    wired = container;
    const shut = () => { if (editor) editor.closeEdit(); };
    window.addEventListener('hashchange', shut);   // 다른 화면으로 옮김(뒤로 가기)·계정이 바뀜 — 수정 창을 닫는다
    try { State.auth.onAuthStateChanged(shut); } catch (_) { /* 로그인 전이면 화면도 없다 */ }
    window.addEventListener('return-parcels-deleted', () => { cache = null; });   // 입고 이력에서 건을 지움(불량 줄도 같이 없어짐) — 다음에 열 때 다시 읽는다
    container.addEventListener('change', (e) => {
        const t = e.target;
        if (t.id === 'rdh-range') {
            const v = Number(t.value) || 0;
            if (!v) { const p = period(); from = p.from; to = p.to; }
            range = v;
            renderReturnsHistory(container);
        } else if (t.id === 'rdh-from' || t.id === 'rdh-to') {
            // 키보드로 고치는 중에도 change 가 난다 — 값만 기억하고, 칸을 벗어날 때(focusout) 읽는다
            if (t.id === 'rdh-from') from = t.value; else to = t.value;
        } else if (t.id === 'rdh-by') { by = t.value; gsort = null; renderReturnsHistory(container); }
        else if (t.dataset && t.dataset.rdhFix) setFix(t.dataset.rdhFix, t.value, container);
    });
    container.addEventListener('focusout', (e) => {
        const t = e.target;
        if ((t.id !== 'rdh-from' && t.id !== 'rdh-to') || range) return;
        const nxt = e.relatedTarget && e.relatedTarget.id;
        if (nxt === 'rdh-from' || nxt === 'rdh-to') return;   // 시작일 → 끝일로 옮겨 가는 중
        if (!cache || cache.key !== keyOf(period())) renderReturnsHistory(container);
    });
    container.addEventListener('input', (e) => {
        const t = e.target;
        if (t.id === 'rdh-search') { search = t.value; rerenderList(); }
    });
    container.addEventListener('click', (e) => {
        const t = e.target;
        const ed = t.closest('[data-rdh-edit]');
        if (ed) { editRow(ed.dataset.rdhEdit); return; }
        const ls = t.closest('[data-rdh-sort]'), gs = t.closest('[data-rdh-gsort]');
        if (ls) { lsort = nextSort(lsort, ls.dataset.rdhSort); closeFloatingFilter(); rerenderList(); return; }
        const fb = t.closest('[data-rdh-filter]');
        if (fb && cache) {
            const k = fb.dataset.rdhFilter;
            const col = LIST_COLS.find(c => c.k === k);
            if (!col) return;
            // 값 목록 = 위 검색·다른 열 필터를 통과한 줄의 값(엑셀 방식) + 지금 걸린 값(목록에 없어도 — 전부 체크 = 필터 없음으로 바뀌어 빼 둔 값이 조용히 돌아오지 않게, 12/14 리뷰)
            const cur = Array.isArray(filters[k]) ? filters[k].map(String) : [];
            const options = [...new Set([...pickValues(cache.rows.filter(r => matchSearch(r, search)), k, filters), ...cur])];
            if (!options.length) { closeFloatingFilter(); showToast('이 열에 고를 값이 없습니다 — [필터·정렬 지우기]로 풀어 주세요.'); return; }
            openFloatingFilter(fb, {
                key: 'rdh|' + k,
                label: col.label,
                options,
                current: filters[k],
                onChange: (v) => { if (v == null) delete filters[k]; else filters[k] = v; rerenderList(); },
            });
            return;
        }
        if (gs) { gsort = nextSort(gsort, gs.dataset.rdhGsort); const b = document.getElementById('rdh-group'); if (b && cache) b.innerHTML = groupHtml(cache.rows); return; }
        if (t.closest('#rdh-fclear')) { filters = {}; lsort = null; closeFloatingFilter(); rerenderList(); return; }
        if (t.closest('#rdh-refresh')) renderReturnsHistory(container, { force: true });
        else if (t.closest('#rdh-excel')) downloadReturnsExcel();
        else if (t.closest('#rdh-del')) deletePicked(container);
        else if (t.id === 'rdh-pick-all') {
            const ids = shownIds();
            if (t.checked) ids.forEach(id => picked.add(id)); else ids.forEach(id => picked.delete(id));
            rerenderList();
        } else if (t.classList && t.classList.contains('rdh-pick')) {
            const id = t.dataset.rdhId;
            if (t.checked) picked.add(id); else picked.delete(id);
            rerenderList();
        }
    });
}

/** 엑셀 — '기록'(날짜 + 9열) + 묶음 시트 6개. 거래처는 관리자 PC 에서만 공급처 코드 */
export async function downloadReturnsExcel() {
    if (exporting) return;
    if (!cache || loading) { showToast('기록을 불러오는 중입니다. 다 불러온 뒤 다시 눌러 주세요.', true); return; }
    if (typeof XLSX === 'undefined') { showToast('엑셀 도구를 아직 불러오지 못했습니다. 잠시 뒤 다시 눌러 주세요.', true); return; }
    const rows = cache.rows;
    if (!periodRows(rows).length) { showToast('이 기간에 받을 기록이 없습니다.', true); return; }
    exporting = true;
    try {
        let supOf = null;
        let note = '';
        if (histIsAdmin() && !isTouchDevice()) {
            try { supOf = await supplierLookup(State.db, [...new Set(periodRows(rows).map(r => r.code))], ensureCatalogOnce); }
            catch (e) { console.warn('[교환반품 이력] 공급처 읽기 실패:', e && e.code); note = ' — 공급처를 읽지 못해 거래처는 비어 있습니다'; }
        } else if (histIsAdmin()) note = ' — 거래처(공급처 코드)는 PC 에서 받을 때만 채웁니다';
        const wb = XLSX.utils.book_new();
        const ws = XLSX.utils.aoa_to_sheet(periodAoa(rows, supOf));
        ws['!cols'] = [11, 10, 10, 34, 24, 12, 6, 10, 24, 9, 9, 16, 10].map(w => ({ wch: w }));
        XLSX.utils.book_append_sheet(wb, ws, '기록');
        BYS.forEach(([k, l]) => XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(groupAoa(groupRows(rows, k), k)), l));
        const [f, t] = cache.key.split('|');
        XLSX.writeFile(wb, periodFileName(f, t));
        const hasWb = periodRows(rows).some(r => r.wb && r.wb !== '-');
        showToast(`교환반품 이력 엑셀을 받았습니다${note}.${hasWb ? ' 송장번호·보내는분이 들어 있습니다 — 회사 밖으로 보내지 마세요.' : ''}`);
    } catch (e) {
        console.error('[교환반품 이력] 엑셀 실패:', e && (e.code || e.message));
        showToast('엑셀을 만들지 못했습니다. 다시 눌러 주세요.', true);
    } finally { exporting = false; }
}

// === js/ui-history-staff-sale.js ===
// 데이터 관리 '직원출고 이력'(2026-12-24) — 직원출고 화면(staff-sale.html)이 저장한 기록(StaffSales)을 기간으로 모아 본다. 보기·엑셀.
//   담당자(dash.staffSale)는 여기서 삭제를 하고, [고치기]는 직원출고 화면(staff-sale.html?edit=<문서 id>)을 연다.
//   읽기: date 범위 한 번(서버에서만 — 끊기면 '기록 없음'이 아니라 실패). 같은 기간은 [새로고침] 전까지 다시 읽지 않는다.
//   화면: 카드 · 부서별/구매자별/월별 합계 · 상품 줄 목록(머리글 정렬·필터·찾기). 카드·합계·엑셀은 모두 필터·찾기를 거친 줄로 센다(보이는 것 = 받는 것).
//   권한: 이 화면은 data.staffSale(+ 입장 data.view)이 있어야 보인다. 고치기·삭제는 dash.staffSale 도(2026-12-28 — 입력 권한만으로는 안 열린다. 규칙 staffSaleRead 는 입력 화면 때문에 dash.staffSale 로도 읽힌다).
//   ⚠️ 단가로 원가를 거꾸로 알 수 있다 — 이름·금액을 콘솔·기기 저장에 남기지 않는다. 계정이 바뀌면 비운다.
//   ⚠️ 대화상자 역할 속성·act 데이터 속성 금지(업무마감봇·업무예상알림 선택자 — tests/history-sections.test.js 가 본다).
import * as State from './state.js?v=c7f5fc984ef9-a2ce38c0';
import { escapeHtml as esc, showToast, showConfirm } from './utils.js?v=a4954994ca3e-a6b412f1';
import { collection, doc, getDocsFromServer, query, runTransaction, serverTimestamp, where } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { kstDate } from './lib/return-defect.js?v=5aabb4b09e8f-12214634';
import { filterOnCol, nextSort } from './lib/col-table.js?v=9c0887492aed-b281858d';
import { filterCount, openFloatingFilter, closeFloatingFilter } from './table-filter.js?v=fd197c3531ef-b92b1b78';
import { histCan, histEditOk } from './history-perm.js?v=94e85e337437-de6b3da0';
import { withTimeout } from './lib/with-timeout.js?v=bafa3d517bec-c5f70181';
import { watchLocUpload, paintLocUpload } from './loc-upload-stamp.js?v=7ec85bff74e4-4bcaec2c';
import { watchSheet, paintSheet, sendSheet } from './staff-sale-sheet.js?v=59cc585f873c-2b88115e';
import { writeXls } from './lib/xls-limits.js?v=64b8f5a113a9-e512cb8a';
import { COL, FEATURE, VIEW_FEATURE, HIST_COLS, PERIODS, DEFAULT_PERIOD, periodOf, isDate, won, rowOf, saleLines, saleCell, matchLine, pickValues, tableRows,
    rowsFromLines, byDept, byBuyer, byMonth, sheetsOf, fileName, ezUploadOf, ezFileName } from './lib/staff-sale.js?v=49d12bbdc0f4-333f40b6';

const LIST_MAX = 500;
const canEdit = () => histCan(FEATURE);
const canView = () => histCan(VIEW_FEATURE);
const cols = () => (histCan('location.cost') ? HIST_COLS : HIST_COLS.filter(c => c.k !== 'cost'));   // 원가 열은 원가·공급가 보기 권한이 있을 때만
const uidNow = () => (State.auth && State.auth.currentUser && State.auth.currentUser.uid) || '';
const code = (e) => (e && (e.code || e.name)) || 'unknown';

let preset = DEFAULT_PERIOD, from = '', to = '';
// 고치기로 나갔다 돌아오면 보던 기간 그대로(기본 '오늘' 이면 지난 날짜 기록이 안 보여 저장이 안 된 줄 안다). 한 번만, 30분 안에
const BACK_KEY = 'rssBack';
try {
    const b = JSON.parse(sessionStorage.getItem(BACK_KEY) || 'null');
    sessionStorage.removeItem(BACK_KEY);
    if (b && Date.now() - b.at < 30 * 60000 && PERIODS.some(p => p.k === b.preset)) ({ preset, from, to } = b);
} catch (_) { /* 저장소를 못 쓰면 오늘부터 */ }
let search = '', filters = {}, sort = null;
let cache = null;              // { key, uid, rows, lines }
let owner = '', seq = 0, loading = false, wired = null;

function period() {
    const p = periodOf(preset, kstDate());
    if (p) return p;
    const d = periodOf(DEFAULT_PERIOD, kstDate());
    const f = isDate(from) ? from : d.from, t = isDate(to) ? to : d.to;
    return f <= t ? { from: f, to: t } : { from: t, to: f };
}
const keyOf = (p) => `${p.from}|${p.to}`;

const card = (label, value, cls = 'text-gray-800') => `<div class="bg-white border border-gray-200 rounded-lg p-3 shadow-sm"><div class="text-xs text-gray-500">${label}</div><div class="text-lg font-bold ${cls}">${value}</div></div>`;
const BTN = 'text-sm bg-white border border-gray-300 hover:bg-gray-50 text-gray-700 font-bold px-3 rounded shadow-sm min-h-[44px] disabled:opacity-50 inline-flex items-center';
const FIELD = 'text-sm border border-gray-300 rounded px-2 min-h-[44px] bg-white';
const TH = 'px-3 py-2 text-xs font-bold text-gray-600 whitespace-nowrap';
const td = (s, cls = '') => `<td class="px-3 py-2 text-sm whitespace-nowrap ${cls}">${s}</td>`;
const NUM = 'text-right tabular-nums';

// 내보내기 묶음(2026-12-29) — 파일 받기·시트 보내기를 [내보내기 ▾] 하나로. 받을 것이 엑셀뿐인 사람(보기만)은 단추 그대로
const ITEM = 'w-full text-left text-sm text-gray-700 hover:bg-gray-50 font-bold px-3 rounded min-h-[44px] whitespace-nowrap disabled:opacity-50';
function exportMenu() {
    const no = loading || !cache ? 'disabled' : '', excelBtn = (cls) => `<button id="rss-excel" type="button" ${no} class="${cls}">엑셀 받기</button>`;
    if (!canEdit()) return excelBtn(BTN);
    const was = document.getElementById('rss-menu');   // 열어 둔 채 다 읽히면 그대로 열어 둔다
    return `<details id="rss-menu" class="relative" ${was && was.open ? 'open' : ''}><summary class="${BTN} list-none [&::-webkit-details-marker]:hidden cursor-pointer select-none" style="border-radius:var(--r-pill)">내보내기 ▾</summary>
        <div class="absolute left-0 top-full z-30 mt-1 min-w-[13rem] bg-white border border-gray-200 rounded-lg shadow-lg p-1">
            ${excelBtn(ITEM)}
            ${[['', '출고용', '판매한 상품과 교환으로 새로 가져간 상품'], ['1', '입고용', '반품·교환으로 돌려받은 상품']].map(([b, w, t]) => `<button type="button" data-rss-ezfile="${b}" ${no} class="${ITEM}" title="${t} — 상품코드 · 수량 · 재고메모(부서 이름)">이지어드민 ${w} 받기</button>`).join('')}
            <div class="border-t border-gray-200 my-1"></div>
            <button id="rss-sheet" type="button" class="${ITEM}" title="화면의 기간·필터와 상관없이 전체 기록을 종합·구매자-월별·내역 시트에 넣습니다">구글 시트로 보내기</button>
        </div></details>`;
}
const closeMenu = () => { const m = document.getElementById('rss-menu'); if (m && m.open) { m.open = false; return m; } return null; };
function toolbar(p) {
    const off = loading ? 'disabled' : '', today = kstDate();
    return `<div class="flex flex-wrap items-center gap-2">
        <select id="rss-range" class="${FIELD}" aria-label="기간">${PERIODS.map(x => `<option value="${x.k}" ${x.k === preset ? 'selected' : ''}>${x.label}</option>`).join('')}</select>
        <span class="flex items-center gap-1 ${preset === 'custom' ? '' : 'hidden'}">
            <input id="rss-from" type="date" value="${esc(p.from)}" max="${esc(today)}" class="${FIELD}" aria-label="시작일"><span class="text-gray-400">~</span>
            <input id="rss-to" type="date" value="${esc(p.to)}" max="${esc(today)}" class="${FIELD}" aria-label="끝일"></span>
        <button id="rss-refresh" type="button" ${off} class="${BTN}">새로고침</button>
        ${exportMenu()}
        ${canEdit() ? `<button id="rss-input" type="button" class="${BTN}">스캐너 열기</button>` : ''}
        <span class="text-xs text-gray-500">기준: ${esc(p.from)} ~ ${esc(p.to)}</span>
        <span id="rss-loc-up" class="text-xs text-gray-500"></span></div>
        ${canEdit() ? '<div class="flex flex-wrap items-center gap-2"><span id="rss-sheet-msg" class="text-xs text-gray-500" role="status"></span><a id="rss-sheet-link" hidden target="_blank" rel="noopener noreferrer" class="text-xs text-blue-600 underline">시트 열기</a></div>' : ''}
        <div class="text-xs text-gray-500">부가세 포함가는 원가에 부가세 10%를 더한 금액입니다.${canEdit() ? ' 이지어드민 파일에는 지금 보이는 기록이 모두 들어갑니다. 이미 올린 날짜는 빼고 받아 주세요.' : ''} 엑셀에 직원 이름과 금액이 있으니 회사 밖으로 보내지 마세요.</div>`;
}
const sumTable = (title, head, rows) => `<div class="bg-white border border-gray-200 rounded-lg overflow-hidden"><h4 class="text-sm font-bold text-gray-700 px-3 py-2">${title}</h4>
    <div class="overflow-auto max-h-72"><table class="min-w-full"><thead class="bg-gray-50"><tr>${head.map(h => `<th class="${TH} text-left">${h}</th>`).join('')}${['건수', '수량', '금액'].map(h => `<th class="${TH} text-right">${h}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(([names, g]) => `<tr class="border-t border-gray-100">${names.map(x => td(esc(x))).join('')}${td(won(g.n), NUM)}${td(won(g.qty), NUM)}${td(won(g.total), NUM + ' font-bold')}</tr>`).join('')
        || `<tr><td colspan="${head.length + 3}" class="text-center text-gray-400 py-4 text-sm">기록이 없습니다</td></tr>`}</tbody></table></div></div>`;
// 머리글 — 글자를 누르면 정렬, 옆 ▼ 로 값 체크 목록(교환반품 입고 이력과 같은 모양)
function headTh(c) {
    const on = sort && sort.k === c.k, fOn = filterOnCol(filters, c.k);
    return `<th class="${TH} ${c.num ? 'text-right' : 'text-left'}" aria-sort="${on ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}"><span class="inline-flex items-center gap-0.5 ${c.num ? 'flex-row-reverse' : ''}">
        <button type="button" data-rss-sort="${c.k}" class="inline-flex items-center gap-1 font-bold hover:text-blue-600 ${on ? 'text-blue-600' : ''}" title="눌러서 정렬 (오름차순 → 내림차순 → 해제)">${esc(c.label)} <span class="text-[11px] ${on ? '' : 'text-gray-300'}">${on ? (sort.dir === 1 ? '▲' : '▼') : '↕'}</span></button>
        <button type="button" data-tf-filter="${c.k}" data-rss-filter="${c.k}" class="px-1 rounded text-[11px] ${fOn ? 'text-blue-600 bg-blue-50' : 'text-gray-300 hover:text-gray-500 hover:bg-gray-200'}" title="${esc(c.label)} 필터" aria-label="${esc(c.label)} 필터">▼${fOn ? `<span class="ml-0.5 font-bold">${filterCount(filters[c.k])}</span>` : ''}</button></span></th>`;
}
const filterOn = () => cols().some(c => filterOnCol(filters, c.k));
const narrowed = () => !!search.trim() || filterOn();
function shownLines() {
    if (!histCan('location.cost')) { delete filters.cost; if (sort && sort.k === 'cost') sort = null; }   // 원가 권한이 없어지면 안 보이는 원가 필터·정렬도 푼다
    return cache ? tableRows(cache.lines, { filters, sort }).filter(x => matchLine(x, search)) : [];
}

const SMALL = 'text-xs bg-white border font-bold px-2 rounded min-h-[36px] disabled:opacity-40';
const busy = new Set();        // 바꾸는 중인 기록 id
const picks = new Set();       // 체크한 기록 id — 화면에 보이는 것만 남긴다(renderBody)
const off = (r) => (busy.has(r.id) ? 'disabled' : '');
const shownRecs = (list) => new Map(list.slice(0, LIST_MAX).map(x => [x.r.id, x.r]));
const BOX = 'class="w-5 h-5 align-middle"';
const manage = (r) => `<button type="button" data-rss-edit="${esc(r.id)}" ${off(r)} class="${SMALL} border-gray-300 text-gray-700">고치기</button>
    <button type="button" data-rss-del="${esc(r.id)}" ${off(r)} class="${SMALL} border-red-300 text-red-600">삭제</button>`;
function renderBody() {
    const el = (id) => document.getElementById(id);
    if (!cache || !el('rss-list')) return;
    const show = cols(), edit = canEdit(), list = shownLines(), rows = rowsFromLines(list);
    const sum = (k) => rows.reduce((s, r) => s + r[k], 0), backs = rows.filter(r => r.kind !== 'sale').length;
    el('rss-cards').innerHTML = card('건수', `${won(rows.length)}건`) + card('수량', `${won(sum('qty'))}개`) + card('금액', `${won(sum('total'))}원`)
        + card('반품·교환', `${won(backs)}건`, backs ? 'text-amber-700' : 'text-gray-800');
    el('rss-sums').innerHTML = sumTable('부서별', ['부서'], byDept(rows).map(g => [[g.dept], g])) + sumTable('구매자별', ['이름', '부서'], byBuyer(rows).map(g => [[g.name, g.dept], g]))
        + sumTable('월별', ['월'], byMonth(rows).map(g => [[g.month], g]));
    el('rss-count').textContent = `${won(rows.length)}건 · ${won(list.length)}줄`;
    const recs = shownRecs(list);   // 거르거나 다시 읽어 안 보이게 된 기록은 체크를 푼다 — 안 보이는 것이 같이 지워지지 않게
    [...picks].forEach(id => { if (!edit || !recs.has(id)) picks.delete(id); });
    el('rss-pickdel').hidden = !picks.size;
    el('rss-pickdel').disabled = busy.size > 0;
    el('rss-pickdel').textContent = `선택한 ${won(picks.size)}건 삭제`;
    const all = recs.size > 0 && picks.size === recs.size;
    el('rss-fclear').hidden = !(filterOn() || sort);
    el('rss-fnote').hidden = !narrowed();
    el('rss-list').innerHTML = `<div class="overflow-x-auto border border-gray-200 rounded-lg bg-white"><table class="min-w-full"><thead class="bg-gray-50"><tr>${edit ? `<th class="${TH} text-left"><input type="checkbox" id="rss-pickall" ${BOX} ${all ? 'checked' : ''} ${recs.size && !busy.size ? '' : 'disabled'} aria-label="보이는 기록 모두 고르기"></th>` : ''}${show.map(headTh).join('')}${edit ? `<th class="${TH} text-left">관리</th>` : ''}</tr></thead>
        <tbody>${list.slice(0, LIST_MAX).map(x => `<tr class="border-t border-gray-100 ${picks.has(x.r.id) ? 'bg-blue-50' : ''}">${edit ? td(`<input type="checkbox" data-rss-pick="${esc(x.r.id)}" ${BOX} ${picks.has(x.r.id) ? 'checked' : ''} ${off(x.r)} aria-label="${esc(`${x.r.date} ${x.r.dept} ${x.r.name}`)} 고르기">`) : ''}${show.map(c => (c.num ? td(won(saleCell(x, c.k)) || '-', NUM + (c.k === 'amt' ? ' font-bold' : ''))
            : td(esc(saleCell(x, c.k)), c.k === 'n' ? 'max-w-[18rem] truncate' : c.k === 'kind' && x.r.kind !== 'sale' ? 'text-amber-700 font-bold' : ''))).join('')}${edit ? td(manage(x.r)) : ''}</tr>`).join('')
        || `<tr><td colspan="${show.length + (edit ? 2 : 0)}" class="text-center text-gray-400 py-6 text-sm">${narrowed() ? '찾는 기록이 없습니다.' : '이 기간에 직원출고 기록이 없습니다.'}</td></tr>`}</tbody></table></div>`
        + (list.length > LIST_MAX ? `<div class="text-xs text-gray-500 mt-1">앞 ${won(LIST_MAX)}줄만 보입니다(전체 ${won(list.length)}줄은 엑셀로 받으세요).</div>` : '');
}
function draw(container) {
    container.innerHTML = `<div class="flex flex-col gap-4 pb-6" id="staff-sale-history"><div class="flex flex-col gap-2">${toolbar(period())}</div>
        <div class="grid grid-cols-2 lg:grid-cols-4 gap-2" id="rss-cards"></div>
        <div class="grid grid-cols-1 lg:grid-cols-3 gap-3 items-start" id="rss-sums"></div>
        <div><div class="flex flex-wrap items-center gap-2 mb-2"><h4 class="text-sm font-bold text-gray-700">내역 <span id="rss-count" class="text-xs font-normal text-gray-500"></span></h4>
            <button id="rss-fclear" type="button" hidden class="text-xs bg-white border border-gray-300 hover:bg-gray-50 text-gray-700 font-bold px-2 rounded min-h-[36px]">필터·정렬 지우기</button>
            <button id="rss-pickdel" type="button" hidden class="text-xs bg-white border border-red-300 hover:bg-red-50 text-red-600 font-bold px-3 rounded min-h-[40px] disabled:opacity-50"></button>
            <input id="rss-search" type="search" value="${esc(search)}" placeholder="이름·부서·상품" autocomplete="off" class="text-sm border border-gray-300 rounded px-2 min-h-[40px] bg-white flex-1 min-w-[12rem] md:max-w-sm" aria-label="직원출고 기록 찾기">
            <span id="rss-fnote" hidden class="text-xs text-amber-700">위 합계와 엑셀도 거른 기록만 셉니다.</span></div>
        <div id="rss-list"></div></div></div>`;
    paintLocUpload();
    paintSheet();
    renderBody();
}

/** 화면 그리기 — container = #staff-sale-history-view-container */
export async function renderStaffSaleHistory(container, { force = false } = {}) {
    if (!container) return;
    wire(container);
    if (!canView()) { container.innerHTML = '<div class="text-center text-gray-500 py-10">「직원출고 이력」 권한이 필요합니다.</div>'; return; }
    closeFloatingFilter();
    if (owner !== uidNow()) picks.clear();   // 다른 계정이 체크한 것을 이어받지 않는다
    const my = ++seq, uid = owner = uidNow(), p = period(), key = keyOf(p);
    watchLocUpload(State.db, 'rss-loc-up', uid);
    if (canEdit()) watchSheet(State.db, uid);
    if (!force && cache && cache.key === key && cache.uid === uid) { loading = false; draw(container); return; }
    loading = true;
    cache = null;
    const wait = (html) => { container.innerHTML = `<div class="flex flex-col gap-4">${toolbar(p)}${html}</div>`; paintLocUpload(); paintSheet(); };
    wait('<div class="text-center text-gray-500 py-10">직원출고 기록을 불러오는 중입니다...</div>');
    try {
        const snap = await withTimeout(getDocsFromServer(query(collection(State.db, COL), where('date', '>=', p.from), where('date', '<=', p.to))), 30000, '직원출고 기록 읽기');
        if (my !== seq || uidNow() !== uid) return;
        const rows = snap.docs.map(d => rowOf(d.id, d.data())).filter(r => r && !r.deleted);
        cache = { key, uid, rows, lines: saleLines(rows) };
        loading = false;
        draw(container);
    } catch (e) {
        if (my !== seq || uidNow() !== uid) return;
        loading = false;
        console.error('[직원출고 이력] 읽기 실패:', code(e));
        wait(`<div class="text-center text-red-500 py-10">${code(e) === 'permission-denied' ? '직원출고 기록을 볼 권한이 없습니다.' : '직원출고 기록을 불러오지 못했습니다. 연결을 확인하고 [새로고침] 해 주세요.'}</div>`);
    }
}
// ───────── 담당자: 삭제(표시만) ─────────
/** 기록 한 칸만 바꾼다 — 지금 서버 내용 위에. 이미 삭제됐으면 null */
function patchRow(id, patch) {
    const stamp = { at: serverTimestamp(), email: String(State.auth.currentUser.email || '').toLowerCase(), by: String((State.appState && State.appState.currentUser) || '').slice(0, 40) };
    return withTimeout(runTransaction(State.db, async (tx) => {
        const ref = doc(State.db, COL, id), s = await tx.get(ref), old = s.exists() ? s.data() : null;
        if (!old || old.deleted) return null;
        const next = { ...old, ...patch, rev: old.rev + 1, ...stamp };
        tx.set(ref, next);
        return next;
    }), 15000, '직원출고 기록 바꾸기');
}
async function change(id, patch, done) {
    const uid = uidNow(), base = cache;
    if (busy.has(id) || !histEditOk(FEATURE)) return;
    busy.add(id);
    renderBody();
    try {
        const d = await patchRow(id, patch);
        if (uidNow() !== uid) return;
        if (cache && cache === base) {   // 자리(차례)는 그대로 — 누른 자리에 다른 기록이 올라오지 않게
            cache.rows = !d || d.deleted ? cache.rows.filter(r => r.id !== id) : cache.rows.map(r => (r.id === id ? { ...rowOf(id, d), at: r.at } : r));
            cache.lines = saleLines(cache.rows);
        }
        showToast(d ? done : '이미 삭제된 기록입니다.');
    } catch (e) {
        if (uidNow() !== uid) return;
        console.error('[직원출고 이력] 바꾸기 실패:', code(e));
        showToast(code(e) === 'permission-denied' ? '바꿀 권한이 없습니다.' : '바뀌었는지 확인하지 못했습니다. [새로고침]을 눌러 지금 상태를 확인해 주세요.', true);
    } finally {
        busy.delete(id);
        if (uidNow() !== uid) { /* 계정이 바뀜 — 새 계정의 화면을 건드리지 않는다 */ }
        else if (cache === base) renderBody();
        else if (wired && wired.getClientRects().length) renderStaffSaleHistory(wired, { force: true });   // 그 사이 다시 읽었다 — 바꾸기 전 내용일 수 있다
        else cache = null;
    }
}
async function remove(r) {
    if (!histEditOk(FEATURE)) return;
    const uid = uidNow();
    const yes = await showConfirm(`${r.date} ${r.dept} ${r.name} 기록(상품 ${r.items.length}가지, ${won(r.total)}원)을 통째로 삭제할까요?\n합계와 엑셀에서도 빠지고, 화면에서 되살릴 수 없습니다.`,
        { title: '직원출고 기록 삭제', okText: '삭제', danger: true, enterOk: false });
    if (yes && uidNow() === uid) change(r.id, { deleted: true }, '삭제했습니다.');
}
/** 체크 뒤 다시 그리고 커서를 같은 칸에 둔다 — 스페이스로 이어서 체크할 수 있게 */
function redrawPick(sel, t) {
    const list = document.getElementById('rss-list'), i = [...list.querySelectorAll(sel)].indexOf(t);
    renderBody();
    const el = list.querySelectorAll(sel)[Math.max(0, i)];
    if (el) el.focus({ preventScroll: true });
}
/** 체크한 기록 한꺼번에 삭제(표시만) — 하나씩 따로 쓴다: 중간에 끊겨도 된 것과 안 된 것을 알 수 있다 */
async function removePicked() {
    if (!cache || busy.size || !histEditOk(FEATURE)) return;
    const uid = uidNow(), base = cache, recs = shownRecs(shownLines()), list = [...picks].map(id => recs.get(id)).filter(Boolean);
    if (!list.length) return;
    const names = [...new Set(list.map(r => `${r.dept} ${r.name}`))];
    const yes = await showConfirm(`체크한 기록 ${won(list.length)}건(${names.slice(0, 5).join(', ')}${names.length > 5 ? ` 등 ${won(names.length)}명` : ''})을 삭제할까요?\n한 번에 산 상품은 모두 같이 삭제됩니다. 합계와 엑셀에서도 빠지고, 화면에서 되살릴 수 없습니다.`,
        { title: '직원출고 기록 삭제', okText: `${won(list.length)}건 삭제`, danger: true, enterOk: false });
    if (!yes || uidNow() !== uid || busy.size) return;
    list.forEach(r => busy.add(r.id));
    if (cache === base) renderBody();
    const gone = new Set(), queue = [...list];
    let bad = '', tried = 0;
    await Promise.all([1, 2, 3, 4].map(async () => {
        while (queue.length && !bad && uidNow() === uid) {   // 하나라도 안 되면 새로 시작하지 않는다(끊긴 채 오래 잠기지 않게)
            const r = queue.shift();
            tried++;
            try { await patchRow(r.id, { deleted: true }); gone.add(r.id); } catch (e) { bad = code(e); console.error('[직원출고 이력] 여러 건 삭제 실패:', code(e)); }
        }
    }));
    list.forEach(r => busy.delete(r.id));
    if (uidNow() !== uid) return;   // 계정이 바뀜 — 새 계정의 화면을 건드리지 않는다
    gone.forEach(id => picks.delete(id));
    if (cache && cache === base) {
        cache.rows = cache.rows.filter(r => !gone.has(r.id));
        cache.lines = saleLines(cache.rows);
        renderBody();
    } else if (wired && wired.getClientRects().length) renderStaffSaleHistory(wired, { force: true });
    else cache = null;
    const unsure = tried - gone.size, rest = list.length - tried;
    showToast(!bad ? `${won(gone.size)}건을 삭제했습니다.` : bad === 'permission-denied' && !gone.size ? '삭제하지 못했습니다. 권한이 없거나 다른 사람이 같이 고치는 중입니다.'
        : `${won(gone.size)}건을 삭제했고, ${won(unsure)}건은 확인하지 못했습니다.${rest ? ` 나머지 ${won(rest)}건은 삭제하지 않았습니다.` : ''} [새로고침]을 눌러 확인해 주세요.`, !!bad);
}
function excel() {
    const rows = rowsFromLines(shownLines()), p = period();
    if (!cache || cache.key !== keyOf(p)) return;
    if (!rows.length) { showToast('받을 기록이 없습니다.', true); return; }
    if (typeof XLSX === 'undefined') { showToast('엑셀 도구를 아직 불러오지 못했습니다. 잠시 뒤 다시 눌러 주세요.', true); return; }
    try {
        const wb = XLSX.utils.book_new();
        sheetsOf(rows).forEach(s => { const ws = XLSX.utils.aoa_to_sheet(s.aoa); ws['!cols'] = s.cols.map(w => ({ wch: w })); XLSX.utils.book_append_sheet(wb, ws, s.name); });
        XLSX.writeFile(wb, fileName(p.from, p.to));
        showToast(`${narrowed() ? '거른 기록 ' : ''}${won(rows.length)}건을 엑셀로 받았습니다.`);
    } catch (e) { console.error('[직원출고 이력] 엑셀 실패:', code(e)); showToast('엑셀을 만들지 못했습니다. 다시 눌러 주세요.', true); }
}
/** 이지어드민 재고 업로드용(.xls) — 화면에 보이는 줄 그대로(담당자만). back = 입고용(돌려받은 상품). 받기 전에 다시 읽는다(그 사이 고치거나 삭제한 기록) */
async function ezFile(container, back) {
    if (!canEdit() || loading) return;
    await renderStaffSaleHistory(container, { force: true });
    const p = period();
    if (!cache || cache.key !== keyOf(p)) return;   // 못 읽음 — 화면에 안내가 나와 있다
    const f = ezUploadOf(rowsFromLines(shownLines()), back);
    if (!f.lines) { showToast(`이 기간에 ${back ? '돌려받은' : '나간'} 상품이 없습니다.`, true); return; }
    if (typeof XLSX === 'undefined') { showToast('엑셀 도구를 아직 불러오지 못했습니다. 잠시 뒤 다시 눌러 주세요.', true); return; }
    try {
        const bad = writeXls(XLSX, [{ name: 'Sheet1', aoa: f.aoa }], ezFileName(p.from, p.to, back));
        showToast(bad || `${p.from === p.to ? p.from : `${p.from} ~ ${p.to}`} ${back ? '입고용' : '출고용'} ${won(f.lines)}줄을 받았습니다${narrowed() ? '(거른 기록만)' : ''}.`, !!bad);
    } catch (e) { console.error('[직원출고 이력] 업로드용 파일 실패:', code(e)); showToast('파일을 만들지 못했습니다. 다시 눌러 주세요.', true); }
}
function wire(container) {
    if (wired === container) return;
    wired = container;
    window.addEventListener('hashchange', () => closeFloatingFilter());
    try {
        State.auth.onAuthStateChanged((u) => {
            if (!owner || (u && u.uid === owner)) return;
            seq++; owner = ''; cache = null; loading = false; search = ''; filters = {}; sort = null;
            closeFloatingFilter();
            container.innerHTML = '<div class="text-center text-gray-500 py-10">계정이 바뀌어 화면을 비웠습니다. 메뉴에서 다시 열어 주세요.</div>';
        });
    } catch (_) { /* 로그인 전이면 화면도 없다 */ }
    // 내보내기 메뉴 — 고르거나 바깥을 누르거나 Esc 면 닫고, 오른쪽이 잘리면 왼쪽으로 편다
    document.addEventListener('click', (e) => { if (!e.target.closest('#rss-menu > summary')) closeMenu(); });
    container.addEventListener('keydown', (e) => { const m = e.key === 'Escape' && closeMenu(); if (m) { e.stopPropagation(); m.querySelector('summary').focus(); } });
    container.addEventListener('toggle', (e) => {
        if (e.target.id !== 'rss-menu' || !e.target.open) return;
        const box = e.target.querySelector('div');
        box.style.left = '0px';
        const over = box.getBoundingClientRect().right - (document.documentElement.clientWidth - 8);
        if (over > 0) box.style.left = `${-over}px`;
    }, true);
    container.addEventListener('change', (e) => {
        const t = e.target;
        if (t.dataset.rssPick) { if (t.checked) picks.add(t.dataset.rssPick); else picks.delete(t.dataset.rssPick); redrawPick(`[data-rss-pick="${CSS.escape(t.dataset.rssPick)}"]`, t); return; }
        if (t.id === 'rss-pickall') { picks.clear(); if (t.checked) shownRecs(shownLines()).forEach((r, id) => picks.add(id)); redrawPick('#rss-pickall', t); return; }
        if (t.id === 'rss-range') { if (t.value === 'custom') ({ from, to } = period()); preset = t.value; renderStaffSaleHistory(container); }
        else if (t.id === 'rss-from') from = t.value;   // 키보드로 고치는 중에도 change 가 난다 — 칸을 벗어날 때 읽는다
        else if (t.id === 'rss-to') to = t.value;
    });
    container.addEventListener('focusout', (e) => {
        const ids = ['rss-from', 'rss-to'];
        if (!ids.includes(e.target.id) || preset !== 'custom' || ids.includes(e.relatedTarget && e.relatedTarget.id)) return;
        if (!cache || cache.key !== keyOf(period())) renderStaffSaleHistory(container);
    });
    container.addEventListener('input', (e) => { if (e.target.id === 'rss-search') { search = e.target.value; renderBody(); } });
    container.addEventListener('click', (e) => {
        const at = (s) => e.target.closest(s), s = at('[data-rss-sort]'), f = at('[data-rss-filter]');
        if (s) { sort = nextSort(sort, s.dataset.rssSort); closeFloatingFilter(); renderBody(); }
        else if (f && cache) {
            const k = f.dataset.rssFilter, col = HIST_COLS.find(c => c.k === k), cur = Array.isArray(filters[k]) ? filters[k].map(String) : [];
            const options = [...new Set([...pickValues(cache.lines.filter(x => matchLine(x, search)), k, filters), ...cur])];
            if (!options.length) { closeFloatingFilter(); showToast('이 열에 고를 값이 없습니다 — [필터·정렬 지우기]로 풀어 주세요.'); return; }
            openFloatingFilter(f, { key: 'rss|' + k, label: col.label, options, current: filters[k], onChange: (v) => { if (v == null) delete filters[k]; else filters[k] = v; renderBody(); } });
        }
        else if (at('#rss-input')) location.href = 'staff-sale.html';
        else if (at('[data-rss-edit]')) {
            try { sessionStorage.setItem(BACK_KEY, JSON.stringify({ preset, from, to, at: Date.now() })); } catch (_) { /* 무시 */ }
            location.href = `staff-sale.html?edit=${encodeURIComponent(at('[data-rss-edit]').dataset.rssEdit)}`;
        }
        else if (at('[data-rss-del]') && cache) { const r = cache.rows.find(x => x.id === at('[data-rss-del]').dataset.rssDel); if (r) remove(r); }
        else if (at('#rss-pickdel')) removePicked();
        else if (at('#rss-fclear')) { filters = {}; sort = null; closeFloatingFilter(); renderBody(); }
        else if (at('#rss-refresh')) renderStaffSaleHistory(container, { force: true });
        else if (at('#rss-excel')) excel();
        else if (at('#rss-sheet') && histEditOk(FEATURE)) sendSheet(State.db, String(State.auth.currentUser.email || '').toLowerCase()).then(m => { if (m) showToast(m, true); });
        else if (at('[data-rss-ezfile]')) ezFile(container, !!at('[data-rss-ezfile]').dataset.rssEzfile);
    });
}

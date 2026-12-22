// === js/ui-history-intake.js ===
// 데이터 관리 '교환반품 입고 이력'(2026-12-22) — 교환반품 스캔이 저장한 입고 건(ReturnParcels)을 기간으로 모아 본다. 고치기는 스캔 화면(당일), 관리자는 여기서 건을 골라 지운다([선택 삭제] — 사진·불량 줄까지, js/return-parcel-delete.js).
//   읽기: where date 범위 + orderBy date(단일 칸 — 복합 색인 없음), 최대 PARCEL_LIMIT 건(넘치면 덜 읽힌 날은 통째로 뺌). 같은 기간은 [새로고침] 전까지 다시 읽지 않는다.
//     그제까지가 든 기간의 엑셀은 누를 때 다시 읽는다(사진은 저장 뒤 36시간까지 더해진다 — 그 사이 올라온 사진이 빠지지 않게). 서버 답이 없으면(이 기기 사본) 실패로 본다 — '기록 없음'으로 오해하지 않게.
//   화면: 요약 카드 · 상품 줄 목록(최대 500줄, 머리글 정렬·필터·찾기) · 사진 크게 보기(누를 때만 원본 한 장). 기록한 사람은 내지 않는다.
//   엑셀: 사진 포함(한 파일 PIC_LIMIT 장까지, 하루치는 한도 없음) / 사진 없이. 만들기는 js/return-intake-xlsx.js, 계산은 js/lib/return-intake-stats.js.
//   사진은 js/return-photos.js(getBlob — 규칙 적용)로만 받고 화면을 닫을 때·계정이 바뀔 때 비운다. 콘솔에는 오류 코드만.
//   권한: data.records 그리고 dash.defect|dash.defectEdit(js/history-sections.js SECTION_NEEDS) — 여기서도 한 번 더 본다.
// ⚠️ 대화상자 역할 속성·act 데이터 속성 금지(업무마감봇·업무예상알림 선택자 — tests/history-sections.test.js 가 본다).
import * as State from './state.js?v=c7f5fc984ef9-a2ce38c0';
import { escapeHtml as esc, showToast, showConfirm } from './utils.js?v=a4954994ca3e-a6b412f1';
import { collection, getDocs, query, where, orderBy, limit as fsLimit } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { kstDate, DATE_RE } from './lib/return-defect.js?v=b6379ebcbc5a-461a8392';
import { fromOfRange } from './lib/return-defect-stats.js?v=40cf809a5b1f-de759749';
import { parcelRowOf, fmtWaybill, PHOTO_KINDS, EXPIRE_DAYS } from './lib/return-intake.js?v=2c043b1bbca2-6e8da6ac';
import { filterOnCol, nextSort } from './lib/col-table.js?v=9c0887492aed-b281858d';
import { RANGES, DEFAULT_RANGE, PARCEL_LIMIT, PIC_LIMIT, RESULT_NONE, GRADE_COLS, colsFor, isGraded, lineRows, totalsOf, cellOf, pickValues, tableRows, matchSearch, photoText,
    cutPartialDay, periodSheet, overPicLimit, periodFileName } from './lib/return-intake-stats.js?v=fd33851ae829-82a96b67';
import { filterCount, openFloatingFilter, closeFloatingFilter } from './table-filter.js?v=fd197c3531ef-b92b1b78';
import { histCan, histIsAdmin, histAdminOk } from './history-perm.js?v=6dc39103cbde-de6b3da0';
import { withTimeout } from './ocr-engine.js?v=2b0a6caba7e6-83a247db';
import { fullUrl } from './return-photos.js?v=015fe03de627-4550aa86';
import { downloadIntakeXlsx } from './return-intake-xlsx.js?v=786f5c0f099a-9acb4c94';
import { deleteParcel } from './return-parcel-delete.js?v=c48e0a2ab6fc-4b0d3fa5';

const LIST_MAX = 500;
const READ_MS = 30000;
const canView = () => histCan('dash.defect') || histCan('dash.defectEdit');
const uidNow = () => (State.auth && State.auth.currentUser && State.auth.currentUser.uid) || '';
const n = (x) => Number(x || 0).toLocaleString();

let range = DEFAULT_RANGE;     // 날짜 수 또는 0(직접 입력)
let from = '', to = '';
let search = '';
let cache = null;              // { key, uid, parcels, lines, from, to, cutDay, partial }
let seq = 0;
let loading = false;
let exporting = 0;             // 엑셀 만드는 회차(0 = 안 만듦)
let expSeq = 0;
let owner = '';                // 이 화면을 연 계정 — 바뀌면 전부 비운다(resetAll)
let expMsg = '';
let deleting = 0;              // 지우는 회차(0 = 안 지움)
let delSeq = 0;
const picked = new Set();      // 지울 건 id(관리자) — 보이는 줄의 건만 지운다
let wired = null;
let filters = {};              // 열 k → 없음(전체) | 보이는 글자 배열
let sort = null;               // {k, dir}

function period() {
    const today = kstDate();
    if (range) return { from: fromOfRange(today, range), to: today };
    const f = DATE_RE.test(from) ? from : fromOfRange(today, DEFAULT_RANGE);
    const t = DATE_RE.test(to) ? to : today;
    const p = f <= t ? { from: f, to: t } : { from: t, to: f };
    from = p.from; to = p.to;   // 뒤집어 그린 값과 기억하는 값을 같게
    return p;
}
const keyOf = (p) => `${p.from}|${p.to}`;
const nextDay = (d) => fromOfRange(d, 0);   // 그날에서 하루 뒤

async function fetchParcels(p, force) {
    const key = keyOf(p), uid = uidNow();
    if (!force && cache && cache.key === key && cache.uid === uid) return cache;
    const q = query(collection(State.db, 'ReturnParcels'), where('date', '>=', p.from), where('date', '<=', p.to),
        orderBy('date', 'desc'), fsLimit(PARCEL_LIMIT + 1));   // 하나 더 읽어 정말 넘쳤을 때만 '잘림'
    const snap = await withTimeout(getDocs(q), READ_MS, '입고 기록 읽기');
    if (uidNow() !== uid) throw new Error('계정 바뀜');   // 앞 계정의 기록을 다음 계정 화면에 두지 않는다
    if (snap.metadata.fromCache) throw new Error('서버 답 없음');
    const cut = cutPartialDay(snap.docs.map(d => String((d.data() || {}).date || '')));
    const parcels = snap.docs.slice(0, cut.keep).map(d => parcelRowOf(d.id, d.data())).filter(Boolean);
    return { key, uid, parcels, graded: isGraded(parcels), lines: lineRows(parcels), to: p.to, cutDay: cut.cutDay, partial: cut.partial,
        from: !cut.cutDay ? p.from : cut.partial ? cut.cutDay : nextDay(cut.cutDay) };   // 실제로 다 읽은 시작일
}

// ───────── 그리기 ─────────
const card = (label, value, cls = 'text-gray-800', sub = '') => `
    <div class="bg-white border border-gray-200 rounded-lg p-3 shadow-sm">
        <div class="text-xs text-gray-500">${label}</div>
        <div class="text-lg font-bold ${cls}">${value}</div>${sub ? `<div class="text-[11px] text-gray-400">${sub}</div>` : ''}
    </div>`;
const td = (s, cls = '') => `<td class="px-3 py-2 text-sm whitespace-nowrap ${cls}">${s}</td>`;
const BTN = 'text-sm bg-white border border-gray-300 hover:bg-gray-50 text-gray-700 font-bold px-3 rounded shadow-sm min-h-[44px] disabled:opacity-50';
const FIELD = 'text-sm border border-gray-300 rounded px-2 min-h-[44px] bg-white';

// 머리글 — 글자를 누르면 정렬(오름 ▲ → 내림 ▼ → 처음 ↕), 옆 ▼ 로 값 체크 목록(교환반품 이력과 같은 모양)
function headTh(c) {
    const on = sort && sort.k === c.k, fOn = filterOnCol(filters, c.k), right = !!c.num;
    return `<th class="px-3 py-2 text-xs font-bold text-gray-600 whitespace-nowrap ${right ? 'text-right' : 'text-left'}" aria-sort="${on ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}">
        <span class="inline-flex items-center gap-0.5 ${right ? 'flex-row-reverse' : ''}">
            <button type="button" data-rih-sort="${c.k}" class="inline-flex items-center gap-1 font-bold hover:text-blue-600 ${on ? 'text-blue-600' : ''}" title="눌러서 정렬 (오름차순 → 내림차순 → 해제)">${esc(c.label)} <span class="text-[11px] ${on ? '' : 'text-gray-300'}">${on ? (sort.dir === 1 ? '▲' : '▼') : '↕'}</span></button>
            <button type="button" data-tf-filter="${c.k}" data-rih-filter="${c.k}" class="px-1 rounded text-[11px] ${fOn ? 'text-blue-600 bg-blue-50' : 'text-gray-300 hover:text-gray-500 hover:bg-gray-200'}"
                title="${esc(c.label)} 필터" aria-label="${esc(c.label)} 필터">▼${fOn ? `<span class="ml-0.5 font-bold">${filterCount(filters[c.k])}</span>` : ''}</button>
        </span></th>`;
}
const cols = () => colsFor(!!(cache && cache.graded));   // 정상·불량을 같이 적은 건(12/21~22)이 없는 기간이면 결과·수선 열이 없다
/** 결과·수선 열이 없는 기간 — 그 열에 걸린 필터·정렬을 푼다(안 보이는 필터로 목록이 비지 않게) */
function setCols() {
    cache.graded = isGraded(cache.parcels);   // 그릴 때마다 — 지우고 나면 달라질 수 있다
    if (cache.graded) return;
    if (GRADE_COLS.some(k => filters[k])) filters = Object.fromEntries(Object.entries(filters).filter(([k]) => !GRADE_COLS.includes(k)));
    if (sort && GRADE_COLS.includes(sort.k)) sort = null;
}
const filterOn = () => cols().some(c => filterOnCol(filters, c.k));
const narrowed = () => !!search.trim() || filterOn();
const shownLines = () => (cache ? tableRows(cache.lines, { filters, sort }).filter(x => matchSearch(x, search)) : []);
function listHtml(list) {
    const adm = histIsAdmin(), shown = list.slice(0, LIST_MAX), off = deleting ? 'disabled' : '';
    const pickTh = adm ? `<th class="px-3 py-2"><input type="checkbox" id="rih-pick-all" class="w-4 h-4 align-middle" aria-label="보이는 건 모두 고르기" ${off} ${shown.length && shown.every(x => picked.has(x.pid)) ? 'checked' : ''}></th>` : '';
    const body = shown.map(x => `<tr class="border-t border-gray-100${adm && picked.has(x.pid) ? ' bg-red-50' : ''}">
        ${adm ? td(`<input type="checkbox" class="rih-pick w-4 h-4 align-middle" data-rih-pid="${esc(x.pid)}" aria-label="이 건 고르기" ${off} ${picked.has(x.pid) ? 'checked' : ''}>`) : ''}
        ${td(esc(x.date))}${td(esc(x.box))}${td(esc(cellOf(x, 'wb')), 'tabular-nums')}${td(esc(x.sender))}
        ${td(esc(x.name || '-'), 'max-w-[18rem] truncate')}${td(esc(cellOf(x, 'option')))}${td(esc(x.code))}${td(n(x.qty), 'text-right font-bold')}
        ${!cache.graded ? '' : td(esc(x.result), x.bad ? 'text-red-600 font-bold' : x.result === RESULT_NONE ? 'text-gray-400' : 'text-gray-700') + td(esc(x.repair))}
        ${td(x.photos.length ? `<button type="button" data-rih-photo="${esc(x.pid)}" class="text-xs bg-white border border-gray-300 hover:bg-gray-50 text-gray-700 font-bold px-2 rounded min-h-[36px]">${esc(photoText(x.photos))}</button>`
        : '<span class="text-gray-300">없음</span>')}
    </tr>`).join('');
    const empty = narrowed() ? '찾는 기록이 없습니다.' : '이 기간에 교환반품 입고 기록이 없습니다.';
    return `<div class="overflow-x-auto border border-gray-200 rounded-lg bg-white"><table class="min-w-full">
        <thead class="bg-gray-50"><tr>${pickTh}${cols().map(headTh).join('')}</tr></thead>
        <tbody>${body || `<tr><td colspan="${cols().length + (adm ? 1 : 0)}" class="text-center text-gray-400 py-6 text-sm">${empty}</td></tr>`}</tbody></table></div>`
        + (list.length > LIST_MAX ? `<div class="text-xs text-gray-500 mt-1">앞 ${n(LIST_MAX)}줄만 보입니다(전체 ${n(list.length)}줄${narrowed() ? '' : '은 엑셀로 받으세요'}).</div>` : '');
}
const countText = (list) => `${n(new Set(list.map(x => x.pid)).size)}건 · ${n(list.length)}줄`;

function toolbar(p) {
    const today = kstDate(), off = loading || exporting || deleting ? 'disabled' : '', xoff = off || !cache ? 'disabled' : '';
    return `<div class="flex flex-wrap items-center gap-2">
        <select id="rih-range" class="${FIELD}" aria-label="기간" ${exporting || deleting ? 'disabled' : ''}>
            ${RANGES.map(d => `<option value="${d}" ${d === range ? 'selected' : ''}>${d === 1 ? '오늘' : `최근 ${d}일`}</option>`).join('')}
            <option value="0" ${range === 0 ? 'selected' : ''}>직접 고르기</option>
        </select>
        <span class="flex items-center gap-1 ${range ? 'hidden' : ''}">
            <input id="rih-from" type="date" value="${esc(p.from)}" min="2026-01-01" max="${esc(today)}" class="${FIELD}" aria-label="시작일" ${off}>
            <span class="text-gray-400">~</span>
            <input id="rih-to" type="date" value="${esc(p.to)}" min="2026-01-01" max="${esc(today)}" class="${FIELD}" aria-label="끝일" ${off}>
        </span>
        <button id="rih-refresh" type="button" ${off} class="${BTN}">새로고침</button>
        <button id="rih-excel" type="button" ${xoff} class="${BTN}">엑셀 받기(사진 포함)</button>
        <button id="rih-excel-plain" type="button" ${xoff} class="${BTN}">사진 없이 받기</button>
        <span class="text-xs text-gray-500">기준: 입고한 날 ${esc(p.from)} ~ ${esc(p.to)}</span>
    </div>
    <div class="text-xs text-gray-500">엑셀과 사진에는 고객 이름·주소·송장번호가 있습니다. 회사 밖으로 보내지 마세요. <span id="rih-msg" class="font-bold text-gray-700" role="status" aria-live="polite">${esc(expMsg)}</span></div>`;
}
function cardsHtml(t) {
    return card('입고 건수', `${n(t.parcels)}건`) + card('상품 수량', `${n(t.qty)}개`)
        + (cache.graded ? card('정상', `${n(t.ok)}개`, 'text-green-700') + card('불량', `${n(t.bad)}개`, 'text-red-600')
            + (t.none ? card(RESULT_NONE, `${n(t.none)}개`, 'text-gray-500', '불량을 따로 적은 기록') : '') : '')
        + card('박스', `${n(t.boxes)}개`, 'text-gray-800', '날짜마다 따로 셈') + card('사진 없는 건', `${n(t.noPhoto)}건`, t.noPhoto ? 'text-amber-700' : 'text-gray-800', '아직 올리는 중일 수 있음')
        + card('기록한 날', `${n(t.days)}일`);
}

/** 화면 그리기 — container = #intake-history-view-container */
export async function renderIntakeHistory(container, { force = false } = {}) {
    if (!container) return;
    wire(container);
    if (!canView()) { container.innerHTML = '<div class="text-center text-gray-500 py-10">「교환반품 스캔」 보기 권한이 필요합니다.</div>'; return; }
    owner = uidNow();
    if (exporting || deleting) { draw(container); return; }   // 엑셀을 만드는 중 — 받아 둔 기록으로 다시 그리기만
    const my = ++seq;
    const p = period();
    loading = true;
    expMsg = '';
    container.innerHTML = `<div class="flex flex-col gap-4">${toolbar(p)}<div class="text-center text-gray-500 py-10">교환반품 입고 기록을 불러오는 중입니다...</div></div>`;
    try {
        const data = await fetchParcels(p, force);
        if (my !== seq) return;   // 늦게 끝난 앞 회차는 그리지도, 받아 두지도 않는다
        cache = data;
        loading = false;
        draw(container);
    } catch (e) {
        if (my !== seq) return;
        loading = false;
        cache = null;
        if (uidNow() !== owner) return;   // 계정이 바뀌면 resetAll 이 비운다
        console.error('[교환반품 입고 이력] 읽기 실패:', e && (e.code || e.message));
        const msg = e && e.code === 'permission-denied' ? '교환반품 기록을 볼 권한이 없습니다.' : '입고 기록을 불러오지 못했습니다. 연결을 확인하고 [새로고침] 해 주세요.';
        container.innerHTML = `<div class="flex flex-col gap-4">${toolbar(p)}<div class="text-center text-red-500 py-10">${msg}</div></div>`;
    }
}
function noticeHtml() {
    const box = (t) => `<div class="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded p-2">${t}</div>`;
    return (cache.cutDay ? box(cache.partial ? `기록이 많아 ${esc(cache.cutDay)} 의 앞 ${n(PARCEL_LIMIT)}건만 보입니다. 이날 합계는 전체가 아닙니다.` : `기록이 많아 ${esc(cache.from)} 부터만 보입니다. 그 전은 기간을 직접 골라 주세요.`) : '')
        + (period().from < fromOfRange(kstDate(), EXPIRE_DAYS) ? box(`입고한 지 ${EXPIRE_DAYS}일이 지난 기록과 사진은 지워졌을 수 있습니다.`) : '');
}
/** 받아 둔 기록으로 그리기 — 이미 그려져 있으면 도구줄·카드·목록만 바꾼다(찾기 칸에 글자를 치는 중일 수 있음) */
function draw(container) {
    if (!cache || !container) return;
    if (!container.querySelector('#intake-history')) {
        container.innerHTML = `
    <div class="flex flex-col gap-4 pb-6" id="intake-history">
        <div id="rih-tools" class="flex flex-col gap-4"></div>
        <div id="rih-notice" class="flex flex-col gap-2"></div>
        <div class="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2" id="rih-cards"></div>
        <div>
            <div class="flex flex-wrap items-center gap-2 mb-2">
                <h4 class="text-sm font-bold text-gray-700">입고 기록 <span id="rih-count" class="text-xs font-normal text-gray-500"></span></h4>
                <button id="rih-fclear" type="button" hidden class="text-xs bg-white border border-gray-300 hover:bg-gray-50 text-gray-700 font-bold px-2 rounded min-h-[36px]">필터·정렬 지우기</button>
                <span id="rih-delbox"></span>
                <input id="rih-search" type="search" value="${esc(search)}" placeholder="송장번호·보내는분·상품·박스" autocomplete="off"
                       class="text-sm border border-gray-300 rounded px-2 min-h-[40px] bg-white flex-1 min-w-[12rem] md:max-w-sm" aria-label="입고 기록 찾기">
                <span id="rih-fnote" hidden class="text-xs text-amber-700">엑셀은 필터·찾기와 상관없이 기간 전체를 받습니다.</span>
            </div>
            <div id="rih-list"></div>
        </div>
    </div>`;
    }
    setCols();
    container.querySelector('#rih-tools').innerHTML = toolbar(period());
    container.querySelector('#rih-notice').innerHTML = noticeHtml();
    container.querySelector('#rih-cards').innerHTML = cardsHtml(totalsOf(cache.parcels));
    rerenderList();
}
/** 고른 건 중 지금 보이는 줄에 있는 것 */
const pickedShown = (list) => [...new Set(list.slice(0, LIST_MAX).map(x => x.pid))].filter(id => picked.has(id));
function rerenderList() {
    if (!cache) return;
    setCols();
    const list = shownLines();
    const el = (id) => document.getElementById(id);
    if (!el('rih-list')) return;
    el('rih-list').innerHTML = listHtml(list);
    el('rih-count').textContent = countText(list);
    el('rih-fclear').hidden = !(filterOn() || sort);
    el('rih-fnote').hidden = !narrowed();
    const k = pickedShown(list).length;
    el('rih-delbox').innerHTML = histIsAdmin() ? `<button id="rih-del" type="button" ${k && !deleting && !exporting ? '' : 'disabled'} class="disabled:opacity-40 text-sm bg-white border border-red-300 hover:bg-red-50 text-red-600 font-bold px-3 rounded shadow-sm min-h-[40px]">${deleting ? '지우는 중…' : `선택 삭제${k ? ` (${n(k)}건)` : ''}`}</button>` : '';
}
/** 계정이 바뀜·로그아웃 — 기록·사진·찾던 글자까지 비운다(늦게 온 응답은 seq·exporting 번호로 버린다) */
function resetAll(container) {
    seq++; exporting = 0; deleting = 0; picked.clear(); loading = false; owner = '';
    cache = null; search = ''; filters = {}; sort = null; expMsg = '';
    closeBig(); closeFloatingFilter();
    container.innerHTML = '<div class="text-center text-gray-500 py-10">계정이 바뀌어 화면을 비웠습니다. 메뉴에서 다시 열어 주세요.</div>';
}

// ───────── 사진 크게 보기 ─────────
let bigSeq = 0, bigUrl = '', bigFrom = null;
function bigBox() {
    let el = document.getElementById('rih-big');
    if (el) return el;
    el = document.createElement('div');
    el.id = 'rih-big';
    el.setAttribute('data-esc-modal', '');   // ESC 는 js/modal-esc.js 가 [닫기]를 누른다
    el.hidden = true;
    el.style.cssText = 'position:fixed;inset:0;z-index:2147483000;background:#111418;color:#E6E8EC;flex-direction:column;display:none';
    el.innerHTML = `<div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:8px 12px;background:#1A1E24">
            <span id="rih-big-title" style="flex:1;min-width:10rem;font-size:14px;font-weight:700"></span>
            <span id="rih-big-tabs" style="display:flex;flex-wrap:wrap;gap:6px"></span>
            <button type="button" id="rih-big-close" data-esc-close style="min-width:64px;min-height:44px;border-radius:6px;background:#fff;color:#111418;font-weight:700">닫기</button>
        </div>
        <div id="rih-big-body" style="flex:1;min-height:0;display:flex;overflow:auto">
            <p id="rih-big-msg" role="status" aria-live="polite" style="margin:auto;padding:20px;font-size:14px"></p>
            <img id="rih-big-img" alt="입고 사진 — 누르면 맞춤·원래 크기" hidden style="margin:auto;cursor:zoom-in">
        </div>`;
    document.body.appendChild(el);
    el.addEventListener('click', (e) => {
        const tab = e.target.closest('[data-rih-shot]');
        if (e.target.closest('#rih-big-close')) closeBig();
        else if (tab) showShot(tab.dataset.rihId, tab.dataset.rihShot);
        else if (e.target.id === 'rih-big-img') fitBig(e.target.dataset.full !== '1');
    });
    return el;
}
function fitBig(full) {
    const img = document.getElementById('rih-big-img');
    img.dataset.full = full ? '1' : '';
    img.style.maxWidth = img.style.maxHeight = full ? 'none' : '100%';
    img.style.flex = full ? 'none' : '';
    img.style.cursor = full ? 'zoom-out' : 'zoom-in';
}
function dropBigUrl() { if (bigUrl) URL.revokeObjectURL(bigUrl); bigUrl = ''; }
function closeBig() {
    const el = document.getElementById('rih-big');
    if (!el || el.hidden) return;
    bigSeq++;
    document.getElementById('rih-big-img').removeAttribute('src');
    dropBigUrl();
    el.hidden = true; el.style.display = 'none';
    if (bigFrom && bigFrom.isConnected) bigFrom.focus({ preventScroll: true });
    bigFrom = null;
}
function openBig(pid, fromEl) {
    const r = cache && cache.parcels.find(x => x.id === pid);
    if (!r || !r.photos.length) return;
    const el = bigBox(), seen = {};
    const names = [...r.photos].sort((a, b) => a[0].localeCompare(b[0]));   // 송장(l) 먼저, 반품서(s)
    document.getElementById('rih-big-title').textContent = `${r.date} · ${r.box} 박스 · ${fmtWaybill(r.wb)}`;
    document.getElementById('rih-big-tabs').innerHTML = names.map(name => {
        const k = name[0]; seen[k] = (seen[k] || 0) + 1;
        return `<button type="button" data-rih-id="${esc(pid)}" data-rih-shot="${esc(name)}" style="min-height:44px;padding:0 12px;border-radius:6px;border:1px solid #6B7280;color:inherit">${esc(PHOTO_KINDS[k] || '사진')}${names.filter(x => x[0] === k).length > 1 ? ` ${seen[k]}` : ''}</button>`;
    }).join('');
    bigFrom = fromEl;
    el.hidden = false; el.style.display = 'flex';
    document.getElementById('rih-big-close').focus({ preventScroll: true });
    showShot(pid, names[0]);
}
async function showShot(pid, name) {
    const my = ++bigSeq;
    const img = document.getElementById('rih-big-img'), msg = document.getElementById('rih-big-msg');
    document.querySelectorAll('#rih-big-tabs [data-rih-shot]').forEach(b => {
        const on = b.dataset.rihShot === name;
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
        b.style.background = on ? '#2563EB' : 'transparent';
    });
    img.hidden = true; img.removeAttribute('src');
    dropBigUrl();
    fitBig(false);
    msg.textContent = '사진 받는 중…'; msg.hidden = false;
    try {
        const url = await fullUrl(pid, name);
        if (my !== bigSeq) { URL.revokeObjectURL(url); return; }   // 그 사이 닫았거나 다른 사진
        bigUrl = url;
        img.src = url;
        img.hidden = false; msg.hidden = true;
    } catch (e) {
        console.warn('[교환반품 입고 이력] 사진 열기 실패:', e && (e.code || e.message));
        if (my !== bigSeq) return;
        const c = e && e.code;
        msg.textContent = c === 'storage/unauthorized' ? '사진을 볼 권한이 없습니다.' : c === 'storage/object-not-found' ? '사진 파일이 없습니다(보관 기간이 지났을 수 있음).' : '사진을 열지 못했습니다 — 연결을 확인한 뒤 다시 눌러 주세요.';
    }
}

// ───────── 엑셀 ─────────
const setMsg = (s) => { expMsg = s; const el = document.getElementById('rih-msg'); if (el) el.textContent = s; };
async function exportXlsx(container, photos) {
    if (exporting || deleting || loading || !cache) return;
    const p = period(), uid = uidNow(), my = ++expSeq;
    const alive = () => exporting === my && !!uid && uid === uidNow();
    const say = (t) => { if (alive()) setMsg(t); };
    exporting = my;
    expMsg = '받는 중…';
    draw(container);
    try {
        let data = cache;
        if (data.key !== keyOf(p) || p.to >= fromOfRange(kstDate(), 3)) {   // 그제까지는 사진이 더 올라올 수 있다(저장 뒤 36시간)
            data = await fetchParcels(p, true);
            if (!alive()) return;
            cache = data;
        }
        if (!data.parcels.length) { say('이 기간에 받을 기록이 없습니다.'); return; }
        const over = photos ? overPicLimit(data.parcels) : null;
        if (over) {
            say(`사진이 ${n(over.photos)}장이라 한 번에 받을 수 없습니다(한 파일 ${n(PIC_LIMIT)}장까지). 시작일을 ${over.from} 로 바꾸면 받을 수 있습니다. 나머지는 기간을 나눠 받거나 [사진 없이 받기]를 누르세요.`);
            return;
        }
        const sheet = periodSheet(data.parcels, { photos });
        const r = await downloadIntakeXlsx(sheet, periodFileName(data.from, data.to, data.partial), { onMsg: say, alive });
        if (!r) return;   // 그 사이 로그아웃·계정 바뀜 — 파일을 남기지 않는다
        say(`${narrowed() ? '필터·찾기와 상관없이 기간 전체 ' : ''}${n(data.parcels.length)}건 · ${n(sheet.aoa.length - 1)}줄${photos ? ` · 사진 ${n(r.images)}장` : ' · 사진 없이'} 받았습니다.`
            + (data.partial ? ` 기록이 많아 앞 ${n(PARCEL_LIMIT)}건만 들어 있습니다(합계도 일부).` : '')
            + (r.stopped ? ' 연결이 불안정해 남은 사진은 받지 않았습니다.' : '')
            + (r.fails ? ` 사진 ${n(r.fails)}장은 받지 못해 칸에 '사진 못 받음'으로 적었습니다.` : ''));
    } catch (e) {
        if (!alive()) return;
        console.error('[교환반품 입고 이력] 엑셀 실패:', e && (e.code || e.message));
        say(e && e.code === 'permission-denied' ? '기록을 볼 권한이 없습니다.' : '받지 못했습니다 — 연결을 확인한 뒤 다시 눌러 주세요.');
    } finally {
        if (exporting === my) { exporting = 0; draw(container); }
    }
}

// ───────── 지우기(관리자) ─────────
/** 고른 건 지우기 — 건마다 사진 → 기록·불량 줄 차례로. 한 건이 안 돼도 다음 건을 계속하고, 이어서 3건이 안 되면 그만둔다(끊긴 연결) */
async function deletePicked(container) {
    if (deleting || exporting || loading || !cache || !histAdminOk()) return;
    const ids = new Set(pickedShown(shownLines()));
    const todo = cache.parcels.filter(r => ids.has(r.id));
    if (!todo.length) return;
    const t = totalsOf(todo), bad = todo.reduce((a, r) => a + r.items.filter(it => it.g === 'd').length, 0);
    const one = todo.length === 1 ? `${todo[0].date} · ${todo[0].box} 박스 · ${fmtWaybill(todo[0].wb)} 건` : `고른 ${n(todo.length)}건`;
    const key = cache.key, uid = uidNow();
    const yes = await showConfirm(`${one}(상품 ${n(t.qty)}개)을 지웁니다. 송장 한 건에 든 상품은 모두 지워집니다.${t.photos ? ` 사진 ${n(t.photos)}장도 같이 지웁니다.` : ''}${bad ? ` 불량 ${n(bad)}줄도 지웁니다(교환반품 이력에서 빠짐).` : ''} 되돌릴 수 없습니다.`,
        { title: '교환반품 입고 기록을 삭제할까요?', okText: '삭제하기', danger: true });
    if (!yes || deleting || exporting || loading || !cache || cache.key !== key || uidNow() !== uid) return;
    const my = deleting = ++delSeq;
    const alive = () => deleting === my && uidNow() === uid;
    let done = 0, kept = 0, half = 0, rest = 0, row = 0, changed = 0, denied = false;
    draw(container);
    for (const r of todo) {
        if (!alive()) return;
        setMsg(`지우는 중 ${n(done + kept + 1)}/${n(todo.length)}`);
        const res = await deleteParcel(State.db, r);
        if (res.ok) window.dispatchEvent(new CustomEvent('return-parcels-deleted'));
        if (!alive()) return;
        if (res.ok) {
            done++; row = 0; if (res.step === 'rest') rest++;
            picked.delete(r.id);
            cache.parcels = cache.parcels.filter(x => x.id !== r.id);
            cache.lines = cache.lines.filter(x => x.pid !== r.id);
        } else if (res.step === 'changed') {   // 지우고 같은 송장을 새로 저장한 건 — 옛 목록으로 지우지 않는다
            kept++; changed++; picked.delete(r.id);
        } else {
            kept++; row++; if (res.step === 'doc' && res.gone) half++;
            denied = /permission-denied|unauthorized/.test(String((res.err && res.err.code) || ''));
            if (denied || row >= 3) break;
        }
    }
    deleting = 0;
    const left = todo.length - done - changed;
    setMsg(`입고 기록 ${n(done)}건을 지웠습니다.`
        + (left ? ` ${n(left)}건은 지우지 못했습니다 — ${denied ? '지울 권한이 없습니다(관리자만).' : '연결을 확인한 뒤 다시 눌러 주세요.'}${half ? ` 그중 ${n(half)}건은 사진만 지워졌습니다.` : ''}` : '')
        + (changed ? ` ${n(changed)}건은 목록을 연 뒤 새로 저장된 건이라 지우지 않았습니다 — [새로고침] 뒤 확인해 주세요.` : '')
        + (rest ? ` ${n(rest)}건은 그 사이 올라온 사진이 남았는지 확인하지 못했습니다.` : ''));
    draw(container);
}

function wire(container) {
    if (wired === container) return;
    wired = container;
    window.addEventListener('hashchange', () => { closeBig(); closeFloatingFilter(); });   // 다른 화면으로 옮김(뒤로 가기)
    try { State.auth.onAuthStateChanged((u) => { if (owner && (!u || u.uid !== owner)) resetAll(container); }); } catch (_) { /* 로그인 전이면 화면도 없다 */ }
    container.addEventListener('change', (e) => {
        const t = e.target;
        if (t.id === 'rih-range') {
            const v = Number(t.value) || 0;
            if (!v) { const p = period(); from = p.from; to = p.to; }
            range = v;
            renderIntakeHistory(container);
        } else if (t.id === 'rih-from') from = t.value;   // 키보드로 고치는 중에도 change 가 난다 — 칸을 벗어날 때(focusout) 읽는다
        else if (t.id === 'rih-to') to = t.value;
        else if (t.id === 'rih-pick-all') {
            shownLines().slice(0, LIST_MAX).forEach(x => (t.checked ? picked.add(x.pid) : picked.delete(x.pid)));
            rerenderList();
        } else if (t.classList.contains('rih-pick')) {   // 한 건의 상품 줄은 같이 골라진다
            const pid = t.dataset.rihPid;
            if (t.checked) picked.add(pid); else picked.delete(pid);
            rerenderList();
        }
    });
    container.addEventListener('focusout', (e) => {
        if ((e.target.id !== 'rih-from' && e.target.id !== 'rih-to') || range || exporting || deleting) return;
        const nxt = e.relatedTarget && e.relatedTarget.id;
        if (nxt === 'rih-from' || nxt === 'rih-to') return;   // 시작일 → 끝일로 옮겨 가는 중
        if (!cache || cache.key !== keyOf(period())) renderIntakeHistory(container);
    });
    container.addEventListener('input', (e) => { if (e.target.id === 'rih-search') { search = e.target.value; rerenderList(); } });
    container.addEventListener('click', (e) => {
        const at = (s) => e.target.closest(s);
        const s = at('[data-rih-sort]'), f = at('[data-rih-filter]'), ph = at('[data-rih-photo]');
        if (s) { sort = nextSort(sort, s.dataset.rihSort); closeFloatingFilter(); rerenderList(); }
        else if (f && cache) {
            const k = f.dataset.rihFilter, col = cols().find(c => c.k === k);
            // 값 목록 = 찾기·다른 열 필터를 통과한 줄의 값 + 지금 걸린 값(목록에 없어도 — 빼 둔 값이 조용히 돌아오지 않게)
            const cur = Array.isArray(filters[k]) ? filters[k].map(String) : [];
            const options = [...new Set([...pickValues(cache.lines.filter(x => matchSearch(x, search)), k, filters), ...cur])];
            if (!options.length) { closeFloatingFilter(); showToast('이 열에 고를 값이 없습니다 — [필터·정렬 지우기]로 풀어 주세요.'); return; }
            openFloatingFilter(f, { key: 'rih|' + k, label: col.label, options, current: filters[k],
                onChange: (v) => { if (v == null) delete filters[k]; else filters[k] = v; rerenderList(); } });
        }
        else if (ph) openBig(ph.dataset.rihPhoto, ph);
        else if (at('#rih-fclear')) { filters = {}; sort = null; closeFloatingFilter(); rerenderList(); }
        else if (at('#rih-del')) deletePicked(container);
        else if (at('#rih-refresh')) renderIntakeHistory(container, { force: true });
        else if (at('#rih-excel')) exportXlsx(container, true);
        else if (at('#rih-excel-plain')) exportXlsx(container, false);
    });
}

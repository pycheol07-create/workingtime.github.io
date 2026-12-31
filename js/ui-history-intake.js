// === js/ui-history-intake.js ===
// 데이터 관리 '교환반품 입고 이력'(2026-12-22) — 교환반품 스캔이 저장한 입고 건(ReturnParcels)을 기간으로 모아 본다. 고치기 = 줄의 [수정](2026-12-31, 교환반품 편집 권한 — js/return-edit.js) 또는 스캔 화면(당일), 관리자는 여기서 건을 골라 지운다([선택 삭제] — 불량 줄까지, js/return-parcel-delete.js).
//   읽기: where date 범위 + orderBy date(단일 칸 — 복합 색인 없음), 최대 PARCEL_LIMIT 건(넘치면 덜 읽힌 날은 통째로 뺌). 같은 기간은 [새로고침] 전까지 다시 읽지 않는다.
//     끝일이 오늘이면 엑셀은 누를 때 다시 읽는다(화면을 연 뒤 저장한 건이 빠지지 않게). 서버 답이 없으면(이 기기 사본) 실패로 본다 — '기록 없음'으로 오해하지 않게.
//   화면: 요약 카드 · 상품 줄 목록(최대 500줄, 머리글 정렬·필터·찾기). 기록한 사람은 내지 않는다. 사진은 2026-12-23 부터 저장하지 않는다.
//   엑셀: SheetJS(history.html 이 불러 둔 것), 표는 js/lib/return-intake-stats.js sheetsOf(반품서가 든 건과 아닌 건을 두 시트로). 콘솔에는 오류 코드만.
//     [박스별로 받기](2026-12-23): 날짜·박스마다 엑셀 하나씩을 zip 하나로(JSZip 은 누를 때 불러온다).
//     [NAS 업로드](2026-12-29): 고른 기간의 박스별 엑셀을 사무실 PC 가 NAS 에 올린다(js/return-nas-save.js — 누를 때만. 전에는 업무 마감 뒤 자동).
//     [바코드 출력](2026-12-23): 고른 건의 상품을 이지어드민 라벨 양식대로 인쇄(js/product-label-print.js, 누를 때 불러온다).
//   권한: data.intake(js/history-sections.js) — 여기서도 한 번 더 본다.
// ⚠️ 대화상자 역할 속성·act 데이터 속성 금지(업무마감봇·업무예상알림 선택자 — tests/history-sections.test.js 가 본다).
import * as State from './state.js?v=c7f5fc984ef9-a2ce38c0';
import { escapeHtml as esc, showToast, showConfirm } from './utils.js?v=a4954994ca3e-a6b412f1';
import { collection, getDocs, query, where, orderBy, limit as fsLimit } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { kstDate, DATE_RE } from './lib/return-defect.js?v=5aabb4b09e8f-12214634';
import { fromOfRange } from './lib/return-defect-stats.js?v=6e05a6fe6179-c9639bc6';
import { parcelRowOf, wbPairText, feeTotals, EXPIRE_DAYS } from './lib/return-intake.js?v=64bec2ec4560-8f0b5baf';
import { filterOnCol, nextSort } from './lib/col-table.js?v=9c0887492aed-b281858d';
import { RANGES, DEFAULT_RANGE, PARCEL_LIMIT, RESULT_NONE, GRADE_COLS, colsFor, hasOrder, isGraded, kdCount, KD_LABEL, slipCount, lineRows, totalsOf, cellOf, pickValues, tableRows, matchSearch,
    cutPartialDay, sheetsOf, periodFileName, boxSheets, bookOf, boxZipName } from './lib/return-intake-stats.js?v=1871af622e4a-24577a68';
import { filterCount, openFloatingFilter, closeFloatingFilter } from './table-filter.js?v=fd197c3531ef-b92b1b78';
import { histCan, histIsAdmin, histAdminOk, histEditOk } from './history-perm.js?v=e195fd1729f1-de6b3da0';
import { withTimeout } from './lib/with-timeout.js?v=bafa3d517bec-c5f70181';
import { deleteParcel } from './return-parcel-delete.js?v=20c4702eaf36-14e420fa';
import { watchNas, paintNas, stopNas, sendNas } from './return-nas-save.js?v=7823c69ea252-8e2c90ff';
import { groupByCode } from './lib/product-label.js?v=9401103adfca-f19613f7';

const LIST_MAX = 500;
const READ_MS = 30000;
const canView = () => histCan('data.intake');
const uidNow = () => (State.auth && State.auth.currentUser && State.auth.currentUser.uid) || '';
const n = (x) => Number(x || 0).toLocaleString();

const JSZIP = { src: 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.2/jszip.min.js', sri: 'sha384-DdGlNq+wVXAn83gXqwyeFHB7iyXy6L0rLrNzgDmhKWPjiJLg9vj6qosYmZmkMfQ+' };   // js/ship.js 와 같은 파일
let zipP = null;
function loadZip() {
    if (window.JSZip) return Promise.resolve(window.JSZip);
    zipP = zipP || new Promise((res, rej) => {
        const s = document.createElement('script');
        s.src = JSZIP.src; s.integrity = JSZIP.sri; s.crossOrigin = 'anonymous'; s.referrerPolicy = 'no-referrer';
        s.onload = () => (window.JSZip ? res(window.JSZip) : rej(new Error('JSZip 없음')));
        s.onerror = () => { s.remove(); rej(new Error('JSZip 못 불러옴')); };
        document.head.appendChild(s);
    }).catch(e => { zipP = null; throw e; });   // 다음에 누르면 다시
    return zipP;
}
function saveBlob(blob, name) {
    const a = document.createElement('a'), url = URL.createObjectURL(blob);
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
}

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
const picked = new Set();      // 고른 건 id — [바코드 출력](모두)·[선택 삭제](관리자). 보이는 줄의 건만 쓴다
let editor = null;             // 고치기 창 모듈(처음 누를 때 불러온다)
let label = null;              // 바코드 출력 창 모듈(처음 누를 때 불러온다)
let labelBusy = false;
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
const cols = () => colsFor(!!(cache && cache.graded), !!(cache && cache.order));   // 정상·불량을 같이 적은 건(12/21~22)이 없는 기간이면 결과·수선 열이 없다
/** 결과·수선(·주문번호) 열이 없는 기간 — 그 열에 걸린 필터·정렬을 푼다(안 보이는 필터로 목록이 비지 않게) */
function setCols() {
    cache.graded = isGraded(cache.parcels);   // 그릴 때마다 — 지우고 나면 달라질 수 있다
    cache.order = hasOrder(cache.parcels);
    const gone = [...(cache.graded ? [] : GRADE_COLS), ...(cache.order ? [] : ['ono'])];
    if (gone.some(k => filters[k])) filters = Object.fromEntries(Object.entries(filters).filter(([k]) => !gone.includes(k)));
    if (sort && gone.includes(sort.k)) sort = null;
}
const filterOn = () => cols().some(c => filterOnCol(filters, c.k));
const narrowed = () => !!search.trim() || filterOn();
const shownLines = () => (cache ? tableRows(cache.lines, { filters, sort }).filter(x => matchSearch(x, search)) : []);
function listHtml(list) {
    const shown = list.slice(0, LIST_MAX), off = deleting ? 'disabled' : '', edit = histCan('dash.defectEdit');
    const pickTh = `<th class="px-3 py-2"><input type="checkbox" id="rih-pick-all" class="w-4 h-4 align-middle" aria-label="보이는 건 모두 고르기" ${off} ${shown.length && shown.every(x => picked.has(x.pid)) ? 'checked' : ''}></th>`;
    const body = shown.map(x => `<tr class="border-t border-gray-100${picked.has(x.pid) ? ' bg-blue-50' : ''}">
        ${td(`<input type="checkbox" class="rih-pick w-4 h-4 align-middle" data-rih-pid="${esc(x.pid)}" aria-label="이 건 고르기" ${off} ${picked.has(x.pid) ? 'checked' : ''}>`)}${edit ? td(`<button type="button" data-rih-edit="${esc(x.pid)}" class="text-xs bg-white border border-gray-300 hover:bg-gray-50 text-gray-700 font-bold px-2 rounded min-h-[32px] disabled:opacity-40" ${deleting || exporting ? 'disabled' : ''}>수정</button>`) : ''}
        ${td(esc(x.date))}${td(esc(x.box))}${td(esc(cellOf(x, 'ret') || '-'), 'tabular-nums')}${td(esc(cellOf(x, 'orig') || '-'), 'tabular-nums')}${cache.order ? td(esc(x.ono), 'tabular-nums') : ''}${td(esc(x.sender))}
        ${td(esc(x.name || '-'), 'max-w-[18rem] truncate')}${td(esc(cellOf(x, 'option')))}${td(esc(x.code))}${td(n(x.qty), 'text-right font-bold')}
        ${!cache.graded ? '' : td(esc(x.result), x.bad ? 'text-red-600 font-bold' : x.result === RESULT_NONE ? 'text-gray-400' : 'text-gray-700') + td(esc(x.repair))}${td(esc(cellOf(x, 'slip')))}${td(esc(cellOf(x, 'fee')), 'text-right')}${td(esc(cellOf(x, 'kd')), 'text-red-600 font-bold')}
    </tr>`).join('');
    const empty = narrowed() ? '찾는 기록이 없습니다.' : '이 기간에 교환반품 입고 기록이 없습니다.';
    return `<div class="overflow-x-auto border border-gray-200 rounded-lg bg-white"><table class="min-w-full">
        <thead class="bg-gray-50"><tr>${pickTh}${edit ? '<th class="px-3 py-2 text-xs font-bold text-gray-600 whitespace-nowrap text-left">수정</th>' : ''}${cols().map(headTh).join('')}</tr></thead>
        <tbody>${body || `<tr><td colspan="${cols().length + (edit ? 2 : 1)}" class="text-center text-gray-400 py-6 text-sm">${empty}</td></tr>`}</tbody></table></div>`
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
        <button id="rih-excel" type="button" ${xoff} class="${BTN}">엑셀 받기</button>
        <button id="rih-boxes" type="button" ${xoff} class="${BTN}" title="박스마다 엑셀 파일을 따로 만들어 압축파일 하나로 받습니다">박스별로 받기</button>
        <button id="rih-nas" type="button" ${xoff} data-off="${xoff ? 1 : ''}" class="${BTN}" title="화면에서 고른 기간 전체를 박스마다 엑셀 하나씩 NAS '교환.반품 처리건' 월 폴더에 올립니다">NAS 업로드</button>
        <span class="text-xs text-gray-500">기준: 입고한 날 ${esc(p.from)} ~ ${esc(p.to)}</span>
    </div>
    <div class="text-xs text-gray-500">엑셀에는 송장번호와 보내는분(가린 이름)이 있습니다. 회사 밖으로 보내지 마세요. <span id="rih-msg" class="font-bold text-gray-700" role="status" aria-live="polite">${esc(expMsg)}</span></div>
    <div id="rih-nas-msg" class="text-xs text-gray-500" role="status"></div>`;
}
function cardsHtml(t) {
    const f = feeTotals(cache.parcels), kd = kdCount(cache.parcels), slip = slipCount(cache.parcels);
    return card('입고 건수', `${n(t.parcels)}건`) + card('상품 수량', `${n(t.qty)}개`)
        + (cache.graded ? card('정상', `${n(t.ok)}개`, 'text-green-700') + card('불량', `${n(t.bad)}개`, 'text-red-600')
            + (t.none ? card(RESULT_NONE, `${n(t.none)}개`, 'text-gray-500', '불량을 따로 적은 기록') : '') : '')
        + card('박스', `${n(t.boxes)}개`, 'text-gray-800', '날짜마다 따로 셈') + card('기록한 날', `${n(t.days)}일`)
        + (slip ? card('반품서 동봉', `${n(slip)}건`) : '')
        + (f.n ? card('동봉(교환반품비)', `${n(f.n)}건`, 'text-gray-800', `합계 ${n(f.sum)}원${f.unknown ? ` · 금액 모름 ${n(f.unknown)}건` : ''}`) : '')
        + (kd ? card(KD_LABEL, `${n(kd)}건`, 'text-red-600') : '');
}

/** 화면 그리기 — container = #intake-history-view-container */
export async function renderIntakeHistory(container, { force = false } = {}) {
    if (!container) return;
    wire(container);
    if (!canView()) { container.innerHTML = '<div class="text-center text-gray-500 py-10">「교환반품 입고 이력」 권한이 필요합니다.</div>'; return; }
    owner = uidNow();
    watchNas(State.db, owner);
    if (exporting || deleting) { draw(container); return; }   // 엑셀을 만드는 중 — 받아 둔 기록으로 다시 그리기만
    const my = ++seq;
    const p = period();
    loading = true;
    expMsg = '';
    container.innerHTML = `<div class="flex flex-col gap-4">${toolbar(p)}<div class="text-center text-gray-500 py-10">교환반품 입고 기록을 불러오는 중입니다...</div></div>`;
    paintNas();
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
        paintNas();
    }
}
function noticeHtml() {
    const box = (t) => `<div class="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded p-2">${t}</div>`;
    return (cache.cutDay ? box(cache.partial ? `기록이 많아 ${esc(cache.cutDay)} 의 앞 ${n(PARCEL_LIMIT)}건만 보입니다. 이날 합계는 전체가 아닙니다.` : `기록이 많아 ${esc(cache.from)} 부터만 보입니다. 그 전은 기간을 직접 골라 주세요.`) : '')
        + (period().from < fromOfRange(kstDate(), EXPIRE_DAYS) ? box(`입고한 지 ${EXPIRE_DAYS}일이 지난 기록은 지워졌을 수 있습니다.`) : '');
}
/** 받아 둔 기록으로 그리기 — 이미 그려져 있으면 도구줄·카드·목록만 바꾼다(찾기 칸에 글자를 치는 중일 수 있음) */
function draw(container) {
    if (!cache || !container) return;
    if (!container.querySelector('#intake-history')) {
        container.innerHTML = `
    <div class="flex flex-col gap-4 pb-6" id="intake-history">
        <div id="rih-tools" class="flex flex-col gap-4"></div>
        <div id="rih-notice" class="flex flex-col gap-2"></div>
        <div class="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2" id="rih-cards"></div>
        <div>
            <div class="flex flex-wrap items-center gap-2 mb-2">
                <h4 class="text-sm font-bold text-gray-700">입고 기록 <span id="rih-count" class="text-xs font-normal text-gray-500"></span></h4>
                <button id="rih-fclear" type="button" hidden class="text-xs bg-white border border-gray-300 hover:bg-gray-50 text-gray-700 font-bold px-2 rounded min-h-[36px]">필터·정렬 지우기</button>
                <span id="rih-labelbox"></span>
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
    paintNas();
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
    el('rih-labelbox').innerHTML = `<button id="rih-label" type="button" ${k && !deleting && !exporting && !labelBusy ? '' : 'disabled'} title="왼쪽 칸에서 건을 고르면 그 상품의 바코드 라벨을 인쇄합니다" class="disabled:opacity-40 text-sm bg-white border border-blue-300 hover:bg-blue-50 text-blue-700 font-bold px-3 rounded shadow-sm min-h-[40px]">바코드 출력${k ? ` (${n(k)}건)` : ''}</button>`;
    el('rih-delbox').innerHTML = histIsAdmin() ? `<button id="rih-del" type="button" ${k && !deleting && !exporting ? '' : 'disabled'} class="disabled:opacity-40 text-sm bg-white border border-red-300 hover:bg-red-50 text-red-600 font-bold px-3 rounded shadow-sm min-h-[40px]">${deleting ? '지우는 중…' : `선택 삭제${k ? ` (${n(k)}건)` : ''}`}</button>` : '';
}
/** 계정이 바뀜·로그아웃 — 기록·찾던 글자까지 비운다(늦게 온 응답은 seq·exporting 번호로 버린다) */
function resetAll(container) {
    seq++; exporting = 0; deleting = 0; picked.clear(); loading = false; owner = '';
    cache = null; search = ''; filters = {}; sort = null; expMsg = '';
    closeFloatingFilter();
    stopNas();
    if (label) label.closeLabelPrint(true);
    if (editor) editor.closeEdit();
    container.innerHTML = '<div class="text-center text-gray-500 py-10">계정이 바뀌어 화면을 비웠습니다. 메뉴에서 다시 열어 주세요.</div>';
}

// ───────── 엑셀 ─────────
const setMsg = (s) => { expMsg = s; const el = document.getElementById('rih-msg'); if (el) el.textContent = s; };
async function exportXlsx(container, byBox = false) {
    if (exporting || deleting || loading || !cache) return;
    if (typeof XLSX === 'undefined') { showToast('엑셀 도구를 아직 불러오지 못했습니다. 잠시 뒤 다시 눌러 주세요.', true); return; }
    const p = period(), uid = uidNow(), my = ++expSeq;
    const alive = () => exporting === my && !!uid && uid === uidNow();
    const say = (t) => { if (alive()) setMsg(t); };
    exporting = my;
    expMsg = '받는 중…';
    draw(container);
    try {
        let data = cache;
        if (data.key !== keyOf(p) || p.to >= kstDate()) {   // 끝일이 오늘이면 그 사이 저장한 건이 있을 수 있다
            data = await fetchParcels(p, true);
            if (!alive()) return;
            cache = data;
        }
        if (!data.parcels.length) { say('이 기간에 받을 기록이 없습니다.'); return; }
        let got;
        if (byBox) {
            const Zip = await withTimeout(loadZip(), READ_MS, '압축 도구 불러오기');
            const zip = new Zip(), files = boxSheets(data.parcels);
            for (const f of files) zip.file(f.name, XLSX.write(bookOf(XLSX, f.sheets), { type: 'array', bookType: 'xlsx' }));
            const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
            if (!alive()) return;   // 그 사이 계정이 바뀜
            saveBlob(blob, boxZipName(data.from, data.to, data.partial));
            got = `박스 파일 ${n(files.length)}개`;
        } else {
            const sheets = sheetsOf(data.parcels);
            XLSX.writeFile(bookOf(XLSX, sheets), periodFileName(data.from, data.to, data.partial));
            got = `${n(sheets.reduce((a, s) => a + s.aoa.length - 1, 0))}줄`;
        }
        say(`${narrowed() ? '필터·찾기와 상관없이 기간 전체 ' : ''}${n(data.parcels.length)}건 · ${got} 받았습니다.`
            + (data.partial ? ` 기록이 많아 앞 ${n(PARCEL_LIMIT)}건만 들어 있습니다(합계도 일부).` : ''));
    } catch (e) {
        if (!alive()) return;
        console.error('[교환반품 입고 이력] 엑셀 실패:', e && (e.code || e.message));
        say(e && e.code === 'permission-denied' ? '기록을 볼 권한이 없습니다.' : '받지 못했습니다 — 연결을 확인한 뒤 다시 눌러 주세요.');
    } finally {
        if (exporting === my) { exporting = 0; draw(container); refill(); }
    }
}

// ───────── NAS 업로드 ─────────
async function uploadNas() {
    if (exporting || deleting || loading || !cache) return;
    const p = period(), uid = uidNow();
    if (cache.key !== keyOf(p)) {   // 켜 둔 채 자정을 넘김 — 보이는 목록은 어제 것인데 새 '오늘'만 올라간다
        showToast('날짜가 바뀌어 목록을 새로 읽었습니다. 올릴 기간을 확인하고 다시 눌러 주세요.', true);
        renderIntakeHistory(wired, { force: true });
        return;
    }
    const yes = await showConfirm(`입고한 날 ${p.from === p.to ? p.from : `${p.from} ~ ${p.to}`} 기록을 박스마다 엑셀 하나씩 NAS에 올립니다.${narrowed() ? ' 필터·찾기와 상관없이 기간 전체를 올립니다.' : ''}\n직원이 고친 파일은 덮지 않습니다. NAS에서 지우거나 옮긴 파일은 다시 만들어집니다.`,
        { title: 'NAS에 올릴까요?', okText: '올리기' });
    if (!yes || uidNow() !== uid || !canView()) return;
    const m = await sendNas(State.db, String(State.auth.currentUser.email || '').toLowerCase(), p.from, p.to);
    if (m && uidNow() === uid) showToast(m, true);
}

// ───────── 바코드 출력 ─────────
/** 고른 건(보이는 줄)의 상품을 코드마다 모아 출력 창으로. 인쇄했으면 고른 것을 푼다 — 이어서 [선택 삭제]에 남지 않게 */
async function printLabels() {
    if (labelBusy || deleting || exporting || loading || !cache) return;
    const list = shownLines(), ids = new Set(pickedShown(list)), uid = uidNow();
    const items = groupByCode(list.slice(0, LIST_MAX).filter(x => ids.has(x.pid)).map(x => ({ ...x, option: cellOf(x, 'option') })));
    if (!items.length) { showToast('고른 건에 바코드로 만들 상품코드가 없습니다.', true); return; }
    labelBusy = true;
    rerenderList();
    try {
        label = label || await import('./product-label-print.js?v=78e91552e265-a5aaa0ff');
        if (uidNow() !== uid || deleting || !wired.getClientRects().length) return;   // 불러오는 사이 계정·화면이 바뀜
        const done = await label.openLabelPrint({ items, db: State.db, uid: uidNow });
        if (done) ids.forEach(id => picked.delete(id));
    } catch (e) {
        console.error('[교환반품 입고 이력] 바코드 출력 실패:', e && (e.code || e.message));
        showToast('바코드 출력 창을 열지 못했습니다. 연결을 확인한 뒤 다시 눌러 주세요.', true);
    } finally {
        labelBusy = false;
        rerenderList();
    }
}

// ───────── 고치기 ─────────
/** 한 건 고치기 — 저장하면 받아 둔 기록에서 그 건만 바꿔 다시 그린다(기간을 다시 읽지 않는다) */
async function editRow(container, id) {
    if (deleting || exporting || loading || !cache || !histEditOk('dash.defectEdit')) return;
    const row = cache.parcels.find(r => r.id === id), uid = uidNow();
    if (!row) return;
    let done = null;
    try {
        editor = editor || await import('./return-edit.js?v=e7f4d26ae11f-9d78cae8');
        if (uidNow() !== uid || !wired.getClientRects().length) return;   // 불러오는 사이 계정·화면이 바뀜
        done = await editor.openParcelEdit({ db: State.db, row, admin: histIsAdmin(),
            who: { email: String(State.auth.currentUser.email || '').toLowerCase(), by: String((State.appState && State.appState.currentUser) || '').slice(0, 40) } });
    } catch (e) {
        console.error('[교환반품 입고 이력] 수정 창 실패:', e && (e.code || e.message));
        showToast('수정 창을 열지 못했습니다. 연결을 확인한 뒤 다시 눌러 주세요.', true);
    }
    if (!done || uidNow() !== uid) return;
    if (done.fail) { showToast(done.fail, true); return; }   // 저장하는 사이 다른 화면으로 간 경우
    if (done.same) { showToast('바뀐 내용이 없습니다.'); return; }
    if (row.v >= 2) window.dispatchEvent(new CustomEvent('return-parcels-deleted'));   // 교환반품 이력에도 이 건의 보내는분이 보인다 — 다시 읽게
    if (cache) {
        const r = done.row;
        cache.parcels = cache.parcels.filter(x => x.id !== done.oldId && x.id !== r.id).concat(r.date >= cache.from && r.date <= cache.to ? [r] : []);
        cache.lines = lineRows(cache.parcels);
        if (r.id !== done.oldId) picked.delete(done.oldId);
    }
    if (loading) await renderIntakeHistory(container, { force: true });   // 창이 떠 있는 사이 시작된 읽기는 고치기 전 값일 수 있다
    else if (cache) draw(container);
    if (!cache) return;
    setMsg('기록을 고쳤습니다.' + (done.row.date < cache.from || done.row.date > cache.to ? ' 지금 고른 기간 밖의 날짜라 목록에서는 빠졌습니다.' : '')
        + ' 이미 NAS에 올린 날이면 [NAS 업로드]를 다시 눌러야 파일도 바뀝니다(직원이 고친 파일은 그대로 두거나 (2)로 따로 올라갑니다).'
        + (done.row.date !== row.date || done.row.box !== row.box ? ' 옮기기 전 날짜·박스의 파일은 NAS에 남아 있을 수 있으니 확인해 주세요.' : ''));
}

// ───────── 지우기(관리자) ─────────
/** 고른 건 지우기 — 건마다 기록·불량 줄을 같이. 한 건이 안 돼도 다음 건을 계속하고, 이어서 3건이 안 되면 그만둔다(끊긴 연결) */
async function deletePicked(container) {
    if (deleting || exporting || loading || !cache || !histAdminOk()) return;
    const ids = new Set(pickedShown(shownLines()));
    const todo = cache.parcels.filter(r => ids.has(r.id));
    if (!todo.length) return;
    const t = totalsOf(todo), bad = todo.reduce((a, r) => a + r.items.filter(it => it.g === 'd').length, 0);
    const one = todo.length === 1 ? `${todo[0].date} · ${todo[0].box} 박스 · ${wbPairText(todo[0])} 건` : `고른 ${n(todo.length)}건`;
    const key = cache.key, uid = uidNow();
    const yes = await showConfirm(`${one}(상품 ${n(t.qty)}개)을 지웁니다. 송장 한 건에 든 상품은 모두 지워집니다.${bad ? ` 불량 ${n(bad)}줄도 지웁니다(교환반품 이력에서 빠짐).` : ''} 되돌릴 수 없습니다.`,
        { title: '교환반품 입고 기록을 삭제할까요?', okText: '삭제하기', danger: true });
    if (!yes || deleting || exporting || loading || !cache || cache.key !== key || uidNow() !== uid) return;
    const my = deleting = ++delSeq;
    const alive = () => deleting === my && uidNow() === uid;
    let done = 0, kept = 0, row = 0, changed = 0, denied = false;
    draw(container);
    for (const r of todo) {
        if (!alive()) return;
        setMsg(`지우는 중 ${n(done + kept + 1)}/${n(todo.length)}`);
        const res = await deleteParcel(State.db, r);
        if (res.ok) window.dispatchEvent(new CustomEvent('return-parcels-deleted'));
        if (!alive()) return;
        if (res.ok) {
            done++; row = 0;
            picked.delete(r.id);
            cache.parcels = cache.parcels.filter(x => x.id !== r.id);
            cache.lines = cache.lines.filter(x => x.pid !== r.id);
        } else if (res.step === 'changed') {   // 지우고 같은 송장을 새로 저장한 건 — 옛 목록으로 지우지 않는다
            kept++; changed++; picked.delete(r.id);
        } else {
            kept++; row++;
            denied = /permission-denied/.test(String((res.err && res.err.code) || ''));
            if (denied || row >= 3) break;
        }
    }
    deleting = 0;
    const left = todo.length - done - changed;
    setMsg(`입고 기록 ${n(done)}건을 지웠습니다.`
        + (left ? ` ${n(left)}건은 지우지 못했습니다 — ${denied ? '지울 권한이 없습니다(관리자만).' : '연결을 확인한 뒤 다시 눌러 주세요.'}` : '')
        + (changed ? ` ${n(changed)}건은 목록을 연 뒤 새로 저장된 건이라 지우지 않았습니다 — [새로고침] 뒤 확인해 주세요.` : ''));
    draw(container);
    refill();
}

let filled = false;   // 택배사 목록으로 빈칸이 채워졌다(js/ui-return-carrier.js) — 받아 둔 기록이 옛것이다
/** 다시 읽기 — 엑셀을 만들거나 지우는 중이면 끝난 뒤, 화면이 가려져 있으면 다음에 열 때 */
function refill() {
    if (!filled || exporting || deleting || !wired) return;
    filled = false;
    if (wired.getClientRects().length && owner && owner === uidNow()) renderIntakeHistory(wired, { force: true });
    else cache = null;
}
function wire(container) {
    if (wired === container) return;
    wired = container;
    window.addEventListener('return-parcels-filled', () => { filled = true; refill(); });
    window.addEventListener('hashchange', () => { closeFloatingFilter(); if (label) label.closeLabelPrint(); if (editor) editor.closeEdit(); });   // 다른 화면으로 옮김(뒤로 가기)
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
        const s = at('[data-rih-sort]'), f = at('[data-rih-filter]');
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
        else if (at('#rih-fclear')) { filters = {}; sort = null; closeFloatingFilter(); rerenderList(); }
        else if (at('[data-rih-edit]')) editRow(container, at('[data-rih-edit]').dataset.rihEdit);
        else if (at('#rih-label')) printLabels();
        else if (at('#rih-del')) deletePicked(container);
        else if (at('#rih-refresh')) renderIntakeHistory(container, { force: true });
        else if (at('#rih-excel')) exportXlsx(container);
        else if (at('#rih-boxes')) exportXlsx(container, true);
        else if (at('#rih-nas')) uploadNas();
    });
}

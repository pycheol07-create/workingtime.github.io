// === js/ui-history-returns.js ===
// 데이터 관리 '교환반품 이력'(2026-12-11) — 교환반품 불량 기록(return-defect.html)이 쌓은 ReturnDefects 를 기간으로 모아 본다.
//   지우기(2026-12-11 사용자 요청): 관리자만(규칙 ReturnDefects delete = isAdmin) — 상세 목록에서 골라 [선택 삭제]. 되돌릴 수 없음(확인 창).
//   읽기: where date 범위 + orderBy date(단일 칸 — 복합 색인 없음), 최대 PERIOD_LIMIT 줄. 같은 기간은 [새로고침] 전까지 다시 읽지 않는다
//         (묶기·검색·엑셀은 받아 둔 줄로). 계산은 js/lib/return-defect-stats.js, 줄 모양은 js/lib/return-defect.js rowOf.
//   화면: 요약 카드 · 묶기(일자·상품·사유·박스·분류·수선) 표 · 상세 목록(최대 500줄). 기록한 사람(email·by)은 내지 않는다.
//     수선 여부(2026-12-11 2단계): 상세 목록 끝 '수선' 열 · 묶음표 수선가능·수선불가 수 · 요약 카드 '수선불가' · 묶기 '수선별'. 옛 기록은 빈칸('미기록').
//   엑셀: '기록'(날짜 + 하루치 엑셀과 같은 9열 — 끝 '수선') + 묶음 시트 6개. 거래처 = 관리자가 PC 에서 받을 때만 공급처 코드(js/return-defect-sup.js).
//   권한: 화면은 data.records 그리고 dash.defect|dash.defectEdit(js/history-sections.js SECTION_NEEDS) — 여기서도 한 번 더 본다.
// ⚠️ 대화상자 역할 속성·act 데이터 속성 금지(업무마감봇·업무예상알림 선택자 — tests/history-sections.test.js 가 본다).
import * as State from './state.js?v=c7f5fc984ef9-a2ce38c0';
import { escapeHtml as esc, showToast, showConfirm } from './utils.js?v=65bb3512764f-e315797c';
import { collection, getDocs, query, where, orderBy, limit as fsLimit, writeBatch, doc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { rowOf, kstDate, clsLabel, detailText, optionCell, repairLabel, DATE_RE } from './lib/return-defect.js?v=74c524ba3ccd-6723f7de';
import { RANGES, DEFAULT_RANGE, BYS, PERIOD_LIMIT, periodRows, totalsOf, groupRows, matchSearch, periodAoa, groupAoa, periodFileName, fromOfRange } from './lib/return-defect-stats.js?v=e3c9fdb2dbfa-8a25dad0';
import { histCan, histIsAdmin } from './history-perm.js?v=d18bfcb72355-de6b3da0';
import { supplierLookup, isTouchDevice } from './return-defect-sup.js?v=3978aabce892-6f0d3e5f';
import { S as PS, loadCatalog } from './products-store.js?v=242b0d96a46a-cc078cfc';

const LIST_MAX = 500;
let catalogP = null;   // 상품 DB 는 이 화면에서 한 번만 받는다(엑셀 거래처용)
const ensureCatalogOnce = () => {
    if (!PS.db) PS.db = State.db;
    if (!catalogP) catalogP = loadCatalog().catch(e => { catalogP = null; throw e; });
    return catalogP;
};
const canView = () => histCan('dash.defect') || histCan('dash.defectEdit');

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
    return { key, rows, truncated: snap.size > PERIOD_LIMIT };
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

function groupHtml(rows) {
    const gs = groupRows(rows, by);
    const name = BYS.find(b => b[0] === by)[1].replace('별', '');
    const head = [th(by === 'box' ? '날짜 · 박스' : name, 'text-left'), th('줄 수', 'text-right'), th('수량', 'text-right'),
        th('동대문', 'text-right'), th('제작(폐기)', 'text-right'), th('수선가능', 'text-right'), th('수선불가', 'text-right'), th('상품 수', 'text-right')];
    const body = gs.map(g => `<tr class="border-t border-gray-100">
        ${td(`<span class="font-medium text-gray-800">${esc(by === 'box' ? `${g.sub} · ${g.label}` : g.label)}</span>${by === 'product' && g.sub ? ` <span class="text-xs text-gray-400">${esc(g.sub)}</span>` : ''}`, 'text-left')}
        ${td(n(g.lines), 'text-right')}${td(n(g.qty), 'text-right font-bold')}${td(n(g.ddm), 'text-right')}${td(n(g.make), 'text-right')}
        ${td(n(g.rok), 'text-right')}${td(n(g.rno), `text-right${g.rno ? ' text-red-600 font-bold' : ''}`)}${td(n(g.codes), 'text-right')}
    </tr>`).join('');
    return table(head, body, '이 기간에 교환반품 기록이 없습니다.');
}

function listHtml(rows) {
    const list = periodRows(rows).filter(r => matchSearch(r, search));
    const adm = histIsAdmin();
    const shown = list.slice(0, LIST_MAX);
    const allOn = adm && shown.length > 0 && shown.every(r => picked.has(r.id));
    const head = ['날짜', '분류', '상품명', '옵션', '상품코드', '수량', '박스번호', '상세 사유', '수선'].map((h, i) => th(h, i === 5 ? 'text-right' : 'text-left'));
    if (adm) head.unshift(th(`<input type="checkbox" id="rdh-pick-all" class="w-4 h-4 align-middle" aria-label="보이는 기록 모두 고르기" ${allOn ? 'checked' : ''}>`));
    const body = shown.map(r => `<tr class="border-t border-gray-100${adm && picked.has(r.id) ? ' bg-red-50' : ''}">
        ${adm ? td(`<input type="checkbox" class="rdh-pick w-4 h-4 align-middle" data-rdh-id="${esc(r.id)}" aria-label="이 기록 고르기" ${picked.has(r.id) ? 'checked' : ''}>`) : ''}
        ${td(esc(r.date))}${td(esc(clsLabel(r.cls)))}${td(esc(r.name || '-'), 'max-w-[18rem] truncate')}${td(esc(optionCell(r.option)))}
        ${td(esc(r.code))}${td(n(r.qty), 'text-right font-bold')}${td(esc(r.box))}${td(esc(detailText(r)))}
        ${td(esc(repairLabel(r.repair)), r.repair === 'no' ? 'text-red-600 font-bold' : '')}
    </tr>`).join('');
    const more = list.length > LIST_MAX ? `<div class="text-xs text-gray-500 mt-1">앞 ${n(LIST_MAX)}줄만 보입니다(전체 ${n(list.length)}줄은 엑셀로 받으세요).</div>` : '';
    return { html: table(head, body, search ? '찾는 기록이 없습니다.' : '이 기간에 교환반품 기록이 없습니다.') + more, count: list.length, shownIds: shown.map(r => r.id) };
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
    if (!canView()) { container.innerHTML = '<div class="text-center text-gray-500 py-10">「교환반품 불량 기록」 보기 권한이 필요합니다.</div>'; return; }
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
        <div class="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
            ${card('총 수량', `${n(t.qty)}개`)}
            ${card('동대문', `${n(t.ddm)}개`, 'text-indigo-700')}
            ${card('제작(폐기)', `${n(t.make)}개`, 'text-red-600')}
            ${card('수선불가', `${n(t.rno)}개`, 'text-red-600')}
            ${card('줄 수', `${n(t.lines)}줄`)}
            ${card('상품 수', `${n(t.codes)}개`)}
            ${card('기록한 날', `${n(t.days)}일`)}
        </div>
        <div><h4 class="text-sm font-bold text-gray-700 mb-2">${esc(BYS.find(b => b[0] === by)[1])} 묶음</h4>${groupHtml(data.rows)}</div>
        <div>
            <div class="flex flex-wrap items-center gap-2 mb-2">
                <h4 class="text-sm font-bold text-gray-700">기록 <span id="rdh-count" class="text-xs font-normal text-gray-500">${n(list.count)}줄</span></h4>
                <input id="rdh-search" type="search" value="${esc(search)}" placeholder="상품코드·상품명·옵션·박스·사유·메모·수선" autocomplete="off"
                       class="text-sm border border-gray-300 rounded px-2 min-h-[40px] bg-white flex-1 min-w-[12rem] md:max-w-sm" aria-label="기록 찾기">
                ${histIsAdmin() ? delBtnHtml(list.shownIds) : ''}
            </div>
            <div id="rdh-list">${list.html}</div>
        </div>
    </div>`;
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

function wire(container) {
    if (wired === container) return;
    wired = container;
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
        } else if (t.id === 'rdh-by') { by = t.value; renderReturnsHistory(container); }
    });
    container.addEventListener('focusout', (e) => {
        const t = e.target;
        if ((t.id !== 'rdh-from' && t.id !== 'rdh-to') || range) return;
        const nxt = e.relatedTarget && e.relatedTarget.id;
        if (nxt === 'rdh-from' || nxt === 'rdh-to') return;   // 시작일 → 끝일로 옮겨 가는 중
        if (!cache || cache.key !== keyOf(period())) renderReturnsHistory(container);
    });
    container.addEventListener('input', (e) => { if (e.target.id === 'rdh-search') { search = e.target.value; rerenderList(); } });
    container.addEventListener('click', (e) => {
        const t = e.target;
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
        ws['!cols'] = [11, 10, 10, 34, 24, 12, 6, 10, 24, 9].map(w => ({ wch: w }));
        XLSX.utils.book_append_sheet(wb, ws, '기록');
        BYS.forEach(([k, l]) => XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(groupAoa(groupRows(rows, k), k)), l));
        const [f, t] = cache.key.split('|');
        XLSX.writeFile(wb, periodFileName(f, t));
        showToast(`교환반품 이력 엑셀을 받았습니다${note}.`);
    } catch (e) {
        console.error('[교환반품 이력] 엑셀 실패:', e && (e.code || e.message));
        showToast('엑셀을 만들지 못했습니다. 다시 눌러 주세요.', true);
    } finally { exporting = false; }
}

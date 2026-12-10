// === js/ui-history-rework.js ===
// 검수이력 '재작업 분석' 탭(2026-12-03, 상품재작업 매니저 1단계).
//   ReworkCases 를 발견일(date) 기준으로 기간만큼 읽어(단일 칸 조건·정렬 — 복합 색인 없음) 묶어 센다. 계산은 js/lib/rework.js.
//   결과 수량(정상화·폐기·반송)은 완료 건만, 폐기율 = 폐기 ÷ 완료 대상 수량. 삭제 표시 건은 뺀다.
//   일자별 묶음에는 같은 날 연결 업무(ReworkSettings.taskId — 이름을 바꾼 업무·별칭 포함) 시간 열, 인건비는 moneyOk() 일 때만.
//   엑셀에는 원가·공급처 이름을 넣지 않는다(공급처는 코드만, 사진은 주소만).
//   탭 버튼·viewMode 분기: js/ui-history-inspection.js · js/listeners-history-inspection.js, 권한 dash.rework.
import * as State from './state.js?v=c7f5fc984ef9-a2ce38c0';
import { escapeHtml, showToast } from './utils.js?v=65bb3512764f-e315797c';
import { collection, getDocs, query, where, orderBy, limit as fsLimit } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { aggregate, totals, crossTab, respOverride, taskMinutesByDay, liveRows, pct,
    statusLabel, foundLabel, respLabel, workLabels, photoUrlsOf } from './lib/rework.js?v=700b266f344f-6f9e6630';
import { emulatorEnabled } from './firebase-emulator.js?v=071adc2867a0-c60c17d2';
import { canonicalTaskName } from './lib/task-ids.js?v=9c41e71742ef-83b1f46d';
import { wageMapOf } from './lib/ops-metrics.js?v=5abf5efec2fb-58d6bcbb';
import { histCan, moneyOk } from './history-perm.js?v=2f84336fed13-de6b3da0';
import { loadReworkSettings, reworkTaskName } from './rework-dash.js?v=d7ebfff57836-19b79ad6';

export const REWORK_ANALYSIS_LIMIT = 3000;   // 한 번에 읽는 최대 건수(넘으면 안내)
const RANGES = [30, 90, 180, 365];
const BYS = [['day', '일자별'], ['product', '상품별'], ['reason', '사유별'], ['cause', '원인별'], ['resp', '책임별'], ['sup', '공급처 코드별']];

/** 탭을 보여 줄지 — 재작업 보기 권한 */
export const reworkTabOk = () => histCan('dash.rework');

let range = 90;
let by = 'day';
let cache = null;        // { from, rows, truncated }
let seq = 0;

const n = (x) => Number(x || 0).toLocaleString();
const dayStr = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const fromOf = (days) => { const d = new Date(); d.setDate(d.getDate() - (days - 1)); return dayStr(d); };

async function fetchRows(from, force) {
    if (!force && cache && cache.from === from) return cache;
    const q = query(collection(State.db, 'ReworkCases'), where('date', '>=', from), orderBy('date', 'desc'), fsLimit(REWORK_ANALYSIS_LIMIT));
    const snap = await getDocs(q);
    const rows = [];
    snap.forEach(d => rows.push({ id: d.id, ...d.data() }));
    cache = { from, rows, truncated: rows.length >= REWORK_ANALYSIS_LIMIT };
    return cache;
}

/** 같은 날 연결 업무 시간(분)·인건비 — 업무를 연결하지 않았으면 null */
function taskTimeMap() {
    const name = reworkTaskName();
    if (!name) return null;
    const isTarget = (t) => !!t && canonicalTaskName(t, State.appConfig) === name;
    const days = State.allHistoryData || [];
    const wage = moneyOk() ? wageMapOf(State.appConfig, days) : null;
    return { name, map: taskMinutesByDay(days, isTarget, wage), money: !!wage };
}
const hm = (min) => { const m = Math.round(min || 0); return m >= 60 ? `${Math.floor(m / 60)}시간 ${m % 60}분` : `${m}분`; };

const card = (label, value, cls = 'text-gray-800') => `
    <div class="bg-white border border-gray-200 rounded-lg p-3 shadow-sm">
        <div class="text-xs text-gray-500">${label}</div>
        <div class="text-lg font-bold ${cls}">${value}</div>
    </div>`;

const th = (s, cls = '') => `<th class="px-3 py-2 text-xs font-bold text-gray-600 whitespace-nowrap ${cls}">${s}</th>`;
const td = (s, cls = '') => `<td class="px-3 py-2 text-sm whitespace-nowrap ${cls}">${s}</td>`;

function groupTable(groups, tt) {
    const showTime = by === 'day' && tt;
    const head = [th(BYS.find(b => b[0] === by)[1].replace('별', ''), 'text-left'), th('건수', 'text-right'), th('대상 수량', 'text-right'),
        th('완료 건', 'text-right'), th('정상화', 'text-right'), th('폐기', 'text-right'), th('반송', 'text-right'), th('폐기율', 'text-right')];
    if (showTime) { head.push(th(`'${escapeHtml(tt.name)}' 시간`, 'text-right')); if (tt.money) head.push(th('인건비', 'text-right')); }
    const body = groups.map(g => {
        const cells = [td(escapeHtml(g.label), 'text-left font-medium text-gray-800'), td(n(g.count), 'text-right'), td(n(g.qty), 'text-right'),
            td(n(g.doneCount), 'text-right'), td(n(g.ok), 'text-right text-green-700'), td(n(g.scrap), 'text-right text-red-600'),
            td(n(g.back), 'text-right text-amber-700'), td(pct(g.scrapRate), 'text-right')];
        if (showTime) {
            const t = tt.map.get(g.key);
            cells.push(td(t ? hm(t.minutes) : '-', 'text-right'));
            if (tt.money) cells.push(td(t ? `${n(t.cost)}원` : '-', 'text-right'));
        }
        return `<tr class="border-t border-gray-100">${cells.join('')}</tr>`;
    }).join('');
    return `<div class="overflow-x-auto border border-gray-200 rounded-lg bg-white"><table class="min-w-full">
        <thead class="bg-gray-50"><tr>${head.join('')}</tr></thead>
        <tbody>${body || `<tr><td colspan="${head.length}" class="text-center text-gray-400 py-6 text-sm">이 기간에 재작업 기록이 없습니다.</td></tr>`}</tbody>
    </table></div>`;
}

function crossHtml(rows) {
    const ct = crossTab(rows, 'cause', 'resp');
    if (!ct.rows.length) return '';
    const ov = new Map(respOverride(rows).map(g => [g.key, g]));
    const head = [th('원인', 'text-left'), ...ct.cols.map(c => th(escapeHtml(c.label), 'text-right')), th('기본 책임 고친 비율', 'text-right')];
    const body = ct.rows.map(r => {
        const o = ov.get(r.key);
        return `<tr class="border-t border-gray-100">${td(escapeHtml(r.label), 'text-left font-medium text-gray-800')}${ct.cols.map(c => td(n(ct.cell(r.key, c.key)), 'text-right')).join('')}${td(o ? `${pct(o.rate)} (${n(o.manual)}/${n(o.count)})` : '-', 'text-right')}</tr>`;
    }).join('');
    return `<div class="overflow-x-auto border border-gray-200 rounded-lg bg-white"><table class="min-w-full">
        <thead class="bg-gray-50"><tr>${head.join('')}</tr></thead><tbody>${body}</tbody></table></div>`;
}

function rankHtml(rows) {
    const top = aggregate(rows, 'product').slice(0, 10);
    if (!top.length) return '';
    return `<ol class="bg-white border border-gray-200 rounded-lg divide-y divide-gray-100">${top.map((g, i) => `
        <li class="flex items-center justify-between gap-3 px-3 py-2 text-sm">
            <span class="min-w-0 truncate"><span class="text-gray-400 font-bold mr-2">${i + 1}</span><span class="text-gray-800">${escapeHtml(g.label)}</span>
                <span class="text-xs text-gray-400 ml-1">${escapeHtml(g.key)}</span></span>
            <span class="shrink-0 text-gray-600">${n(g.count)}건 · ${n(g.qty)}개</span>
        </li>`).join('')}</ol>`;
}

/** 탭 내용 그리기 — contentArea = #inspection-content-area */
export async function renderReworkAnalysis(contentArea, { force = false } = {}) {
    if (!contentArea) return;
    if (!reworkTabOk()) { contentArea.innerHTML = '<div class="text-center text-gray-500 py-10">「상품재작업」 보기 권한이 필요합니다.</div>'; return; }
    const my = ++seq;
    contentArea.innerHTML = '<div class="text-center text-gray-500 py-10">재작업 기록을 불러오는 중입니다...</div>';
    let data;
    try {
        await loadReworkSettings();
        data = await fetchRows(fromOf(range), force);
    } catch (e) {
        if (my !== seq) return;
        console.error('[재작업 분석] 읽기 실패:', e && e.code ? e.code : e);
        contentArea.innerHTML = '<div class="text-center text-red-500 py-10">재작업 기록을 불러오지 못했습니다. 잠시 뒤 [새로고침] 해 주세요.</div>';
        return;
    }
    if (my !== seq) return;   // 기다리는 사이 다시 불렸으면 늦게 끝난 앞 회차는 그리지 않는다
    const rows = liveRows(data.rows);
    const t = totals(rows);
    const tt = taskTimeMap();
    contentArea.innerHTML = `
    <div class="h-full overflow-y-auto pr-1 flex flex-col gap-4 pb-6" id="rework-analysis">
        <div class="flex flex-wrap items-center gap-2">
            <select id="rework-an-range" class="text-sm border border-gray-300 rounded px-2 min-h-[44px] bg-white">
                ${RANGES.map(d => `<option value="${d}" ${d === range ? 'selected' : ''}>최근 ${d}일</option>`).join('')}
            </select>
            <select id="rework-an-by" class="text-sm border border-gray-300 rounded px-2 min-h-[44px] bg-white">
                ${BYS.map(([k, l]) => `<option value="${k}" ${k === by ? 'selected' : ''}>${l}</option>`).join('')}
            </select>
            <button id="rework-an-refresh" type="button" class="text-sm bg-white border border-gray-300 hover:bg-gray-50 text-gray-700 font-bold px-3 rounded shadow-sm min-h-[44px]">새로고침</button>
            <button id="rework-an-excel" type="button" class="text-sm bg-white border border-gray-300 hover:bg-gray-50 text-gray-700 font-bold px-3 rounded shadow-sm min-h-[44px]">엑셀 받기</button>
            <span class="text-xs text-gray-500">기준: 발견일 ${escapeHtml(fromOf(range))} ~ 오늘 · 결과 수량은 완료한 건만 · 폐기율 = 폐기 ÷ 완료 대상 수량</span>
        </div>
        ${data.truncated ? `<div class="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded p-2">기록이 많아 최근 ${n(REWORK_ANALYSIS_LIMIT)}건만 셌습니다. 기간을 줄여 보세요.</div>` : ''}
        <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            ${card('건수', `${n(t.count)}건`)}
            ${card('대상 수량', `${n(t.qty)}개`)}
            ${card('정상화', `${n(t.ok)}개`, 'text-green-700')}
            ${card('폐기', `${n(t.scrap)}개`, 'text-red-600')}
            ${card('업체 반송', `${n(t.back)}개`, 'text-amber-700')}
            ${card('폐기율', pct(t.scrapRate))}
        </div>
        ${by === 'day' && !tt ? '<div class="text-xs text-gray-500">업무 시간 열은 관리자가 [목록 설정]에서 연결 업무를 고르면 보입니다.</div>' : ''}
        ${groupTable(aggregate(rows, by), tt)}
        <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div><h4 class="text-sm font-bold text-gray-700 mb-2">많이 걸린 상품 (건수 순 10개)</h4>${rankHtml(rows) || '<div class="text-sm text-gray-400">없음</div>'}</div>
            <div><h4 class="text-sm font-bold text-gray-700 mb-2">원인 × 책임 (건수)</h4>${crossHtml(rows) || '<div class="text-sm text-gray-400">없음</div>'}</div>
        </div>
    </div>`;
}

/** 탭 안 클릭·바꾸기 — js/listeners-history-inspection.js 가 rework 보기일 때 넘긴다. 처리했으면 true */
export function handleReworkAnalysisEvent(e, contentArea) {
    const t = e.target;
    if (!t || !t.closest) return false;
    if (e.type === 'change' && t.id === 'rework-an-range') { range = Number(t.value) || 90; renderReworkAnalysis(contentArea); return true; }
    if (e.type === 'change' && t.id === 'rework-an-by') { by = t.value; renderReworkAnalysis(contentArea); return true; }
    if (e.type === 'click' && t.closest('#rework-an-refresh')) { renderReworkAnalysis(contentArea, { force: true }); return true; }
    if (e.type === 'click' && t.closest('#rework-an-excel')) { downloadReworkExcel(); return true; }
    return false;
}

const sheetOfGroups = (groups, tt) => groups.map(g => {
    const o = { '구분': g.label, '건수': g.count, '대상 수량': g.qty, '완료 건': g.doneCount, '정상화': g.ok, '폐기': g.scrap, '반송': g.back,
        '폐기율(%)': g.scrapRate == null ? '' : Math.round(g.scrapRate * 1000) / 10 };
    if (tt) {
        const x = tt.map.get(g.key);
        o['업무 시간(분)'] = x ? Math.round(x.minutes) : 0;
        if (tt.money) o['인건비(원)'] = x ? x.cost : 0;
    }
    return o;
});

/** 엑셀 — 기록·일자별·상품별·사유별·원인별·책임별·공급처 코드별·원인×책임. 원가·공급처 이름 없음, 사진은 주소만 */
export function downloadReworkExcel() {
    if (!cache) { showToast('먼저 재작업 기록을 불러와 주세요.', true); return; }
    if (typeof XLSX === 'undefined') { showToast('엑셀 도구를 아직 불러오지 못했습니다. 잠시 뒤 다시 눌러 주세요.', true); return; }
    const rows = liveRows(cache.rows);
    const tt = taskTimeMap();
    const wb = XLSX.utils.book_new();
    const add = (name, list) => XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(list.length ? list : [{ '': '기록 없음' }]), name);
    add('기록', [...rows].sort((a, b) => String(b.date).localeCompare(String(a.date))).map(r => ({
        '발견일': r.date || '', '상태': statusLabel(r.status), '상품코드': r.code || '', '상품명': r.name || '', '옵션': r.option || '',
        '패킹 번호': r.packNo || '', '공급처 코드': r.supCode || '', '발견 단계': foundLabel(r.found), '사유': r.reasonLabel || '',
        '원인': r.causeLabel || '', '책임': respLabel(r.resp), '책임 고침': r.respAuto === false ? '예' : '', '작업': workLabels(r.works).join(', '),
        '대상 수량': Number(r.qty) || 0,
        '정상화': r.status === 'done' ? (Number(r.result && r.result.ok) || 0) : '',
        '폐기': r.status === 'done' ? (Number(r.result && r.result.scrap) || 0) : '',
        '반송': r.status === 'done' ? (Number(r.result && r.result.back) || 0) : '',
        '완료일': r.doneDate || '', '등록한 사람': r.createdBy || '', '완료한 사람': r.doneBy || '', '메모': r.memo || '',
        '작업 전 사진': photoUrlsOf(r.photosBefore, { emu: emulatorEnabled() }).join('\n'),   // 운영 Storage 주소만
        '작업 후 사진': photoUrlsOf(r.photosAfter, { emu: emulatorEnabled() }).join('\n'),
    })));
    BYS.forEach(([k, l]) => add(l, sheetOfGroups(aggregate(rows, k), k === 'day' ? tt : null)));
    const ct = crossTab(rows, 'cause', 'resp');
    const ov = new Map(respOverride(rows).map(g => [g.key, g]));
    add('원인x책임', ct.rows.map(r => {
        const o = { '원인': r.label };
        ct.cols.forEach(c => { o[c.label] = ct.cell(r.key, c.key); });
        const x = ov.get(r.key);
        o['기본 책임 고친 비율(%)'] = x ? Math.round(x.rate * 1000) / 10 : '';
        return o;
    }));
    XLSX.writeFile(wb, `상품재작업_${cache.from}_${dayStr(new Date())}.xlsx`);
}

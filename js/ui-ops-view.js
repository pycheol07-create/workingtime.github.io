// === js/ui-ops-view.js ===
// 📊 운영 리포트 탭 안 그리기(운영 리포트 내용 통합, 2026-11-05) — 요약·생산성·인력·비용 탭과 업무 상세(겹침 화면).
//   숫자는 js/lib/ops-view-model.js buildOpsModel 한 번(기간·권한이 같으면 탭끼리 같이 씀). 여기는 그리기만 한다.
//   무거운 것만 옛 함수를 그대로 쓴다: 앞으로의 인원 수급(renderStaffingOutlook) · 채우기→오류 차트(renderFillErrorSection)
//   · 상세 표(renderReport* {only:'tables'}) · 담당 변화(renderTaskOwnerTab — 최근 13개월).
//   펼쳐 보기는 <details>, 그 안 차트는 처음 열 때 그린다. 탭을 바꾸면 차트를 모두 정리한다(destroyOpsCharts).
//   탭 전환·권한·기간·상세 표 열고 닫기는 js/ui-history-ops-report.js.
// 금액: 모델이 권한(data.reports) 없으면 금액 칸을 null 로 준다 — 여기서는 null 을 '—' 로만 그린다.
// 담당 변화(직원 이름·사람별 UPH)는 data.reports(ctx.canOwner)일 때만 그린다 — 없으면 '권한이 없습니다', 요약은 건수만.
// ⚠️ role=dialog·data-act 금지(업무마감봇 선택자). 직원 이름·금액을 콘솔에 찍지 않는다. 모델에는 직원 이름이 없다.

import * as State from './state.js?v=c7f5fc984ef9-a2ce38c0';
import { escapeHtml, escapeHtml as esc, getTodayDateString } from './utils.js?v=a4954994ca3e-a6b412f1';   // escapeHtml 도 같이(2026-11-12 이스케이프 수정이 이름으로 불러 요약 탭이 깨졌다)
import { aliasHistoryView } from './lib/task-alias-view.js?v=2e131477eb8e-af660ceb';
import { buildOpsModel, opsModelInputs, staffMonthsOf, OPS_VIEW_LEVELS } from './lib/ops-view-model.js?v=939353bfe7a7-a7c181af';
import { revenueTotalOf } from './revenue-channels.js?v=553320652df2-c473a26d';
import { D, alpha } from './d-chart.js?v=e918595219dd-dfe55644';
import { histCan } from './history-perm.js?v=94e85e337437-de6b3da0';
import { renderStaffingOutlook } from './ui-history-staffing.js?v=77018cc276ab-f7ed7707';
import { ensureMibalHistory, ensureCorrectCtx } from './ui-history-prediction.js?v=b9f05e6cde3f-6bc28a33';
import { fetchPlannedData } from './history-data-manager.js?v=b9f05e6cde3f-a2851752';
import { renderFillErrorSection, destroyFillErrorCharts } from './ui-history-productivity.js?v=7684d237627b-a604e855';
import { renderReportDaily, renderReportWeekly, renderReportMonthly, renderReportYearly } from './ui-history-reports.js?v=4e29f28b48f3-9b003c86';
import { taskListOf } from './lib/task-owner.js?v=82e303e4c972-e73c99c8';
import { TASK, tName } from './task-names.js?v=33eb5ccd69bc-26ab8ff7';
import { higherOpenThan } from './modal-above.js?v=d7d701b363ef-215d273f';
import { buildOwnerAdvice, adviceForOutput } from './lib/plan-owner-advice.js?v=875cdd255ede-7e84deed';
import { PEOPLE_NOTE } from './lib/plan-skills.js?v=a7320a75001a-166a535f';
import { nextWeekAvailable } from './ui-ops-plan-people.js?v=8fd59391aa12-808bebb0';

const $ = (id) => document.getElementById(id);

// ── 숫자 표시 ─────────────────────────────────────────────────────
const ok = (v) => v != null && isFinite(v);
const n0 = (v) => (ok(v) ? Math.round(v).toLocaleString() : '—');
const n1 = (v) => (ok(v) ? (Math.round(v * 10) / 10).toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : '—');
const hrs = (min) => (ok(min) ? n1(min / 60) : '—');
const signed1 = (v) => (ok(v) ? (v > 0 ? '+' : v < 0 ? '−' : '±') + n1(Math.abs(v)) : '—');
const unitSpan = (u) => (u ? `<span class="opv-kpi-unit">${esc(u)}</span>` : '');

/** 비교 한 줄 — vs(변화 %·%p), better('up'|'down'|null) 로 색. 비교 못 하면 '—'. */
function cmpHtml(label, vs, kind = 'pct', better = 'up') {
    if (!ok(vs)) return `<span>${esc(label)} —</span>`;
    const unit = kind === 'pp' ? '%p' : '%';
    const flat = Math.abs(vs) < 0.5;
    const arrow = flat ? '–' : vs > 0 ? '▲' : '▼';
    const cls = flat || !better ? 'opv-flat' : ((vs > 0) === (better === 'up') ? 'opv-up' : 'opv-down');
    return `<span>${esc(label)} <b class="${cls}">${escapeHtml(arrow)} ${escapeHtml(n1(Math.abs(vs)))}${unit}</b></span>`;
}

function kpiCard({ label, value, unit = '', sub = '', cmps = [], title = '' }) {
    return `<div class="opv-kpi"${title ? ` title="${esc(title)}"` : ''}>
        <div class="opv-kpi-label">${esc(label)}</div>
        <div class="opv-kpi-value">${value}${value === '—' ? '' : unitSpan(unit)}</div>
        ${sub ? `<div class="opv-note">${sub}</div>` : ''}
        ${cmps.length ? `<div class="opv-kpi-cmp">${cmps.join('')}</div>` : ''}
    </div>`;
}

const card = (title, body, hint = '') => `<div class="opv-card">
    <div class="opv-card-head"><h4 class="opv-h">${esc(title)}</h4>${hint ? `<span class="opv-note">${hint}</span>` : ''}</div>
    ${body}
</div>`;

/** 펼쳐 보기(<details>) — fold 이름은 처음 열 때 무엇을 그릴지(js 가 [data-fold] 로 찾음). */
const fold = (name, title, body, hint = '') => `<details class="opv-fold" data-fold="${escapeHtml(name)}">
    <summary>${esc(title)}${hint ? ` <span class="opv-fold-hint">${hint}</span>` : ''}</summary>
    <div class="opv-fold-body">${body}</div>
</details>`;

const empty = (msg) => `<div class="opv-empty">${esc(msg)}</div>`;
const fmtDay = (id) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(id || ''));
    if (!m) return esc(id || '');
    const w = '일월화수목금토'[new Date(`${id}T00:00:00`).getDay()];
    return `${Number(m[2])}/${Number(m[3])}(${w})`;
};

// ── 모델(기간·권한이 같으면 다시 계산하지 않음) ─────────────────────
let cache = null;   // { sig, model, days }

/** 이력·설정이 바뀌었을 때(날짜 클릭·새로고침·기록 수정) — js/ui-history-ops-report.js renderOpsReport 가 부른다. */
export function invalidateOpsModel() { cache = null; }

function modelFor({ gran, key, canCost }) {
    const all = State.allHistoryData || [];
    const sig = `${gran}|${key}|${canCost ? 1 : 0}|${all.length}`;
    if (cache && cache.sig === sig && cache.all === all) return cache;
    const cfg = State.appConfig || {};
    const view = aliasHistoryView(all, cfg) || [];
    const inp = key ? opsModelInputs(gran, key, view) : { days: [], prevDays: [], baselineDays: [], baselineLabel: '' };
    const model = buildOpsModel({
        ...inp, allDays: view, ownerDays: view, cfg, today: getTodayDateString(), canCost: !!canCost
    });
    // 담당 변화 화면(js/ui-history-task-owner.js viewOf)과 같은 대상 업무 — 관리자 개별업무·기록 없는 업무는 빠진다
    const ownerTasks = new Set(taskListOf(view, { exclude: [tName(TASK.admin)] }));
    cache = { sig, all, model, days: inp.days || [], ownerTasks };
    return cache;
}

// ── 차트 ─────────────────────────────────────────────────────────
const charts = {};
function mkChart(name, canvas, config) {
    if (charts[name]) { try { charts[name].destroy(); } catch (e) { /* */ } delete charts[name]; }
    if (!canvas || typeof Chart === 'undefined') return null;
    charts[name] = new Chart(canvas, config);
    return charts[name];
}

/** 탭을 바꿀 때 — 이 화면이 만든 차트 + 채우기→오류 차트를 모두 정리한다(숨은 캔버스에 남기지 않게). */
export function destroyOpsCharts() {
    for (const k of Object.keys(charts)) { try { charts[k].destroy(); } catch (e) { /* */ } delete charts[k]; }
    destroyFillErrorCharts();
}

// ─────────────────────────────────────────────────────────────────
// 요약
// ─────────────────────────────────────────────────────────────────
function periodLine(m) {
    const meta = m.meta;
    if (meta.empty) return '';
    const range = meta.from === meta.to ? fmtDay(meta.from) : `${fmtDay(meta.from)} ~ ${fmtDay(meta.to)}`;
    const base = meta.baselineLabel ? ` · 평소 = ${esc(meta.baselineLabel)}` : '';
    return `<p class="opv-note">${escapeHtml(range)} · 운영일 ${escapeHtml(meta.operatingDays)}일 · 전기 = 직전 같은 단위 기간${base}</p>`;
}

function headlineHtml(m) {
    const H = Object.fromEntries(m.headline.map(h => [h.key, h]));
    const cmp = (h) => [cmpHtml('전기', h.vsPrev, h.deltaKind, h.better), cmpHtml('평소', h.vsBase, h.deltaKind, h.better)];
    const out = [];
    const q = H.qty;
    if (q) out.push(kpiCard({ label: q.label, value: n0(q.value), unit: q.unit, sub: `하루 평균 ${n0(q.perDay)}${esc(q.unit)}`, cmps: cmp(q), title: '전기·평소 비교는 하루 평균끼리' }));
    const u = H.uph;
    if (u) out.push(kpiCard({ label: u.label, value: n1(u.value), unit: u.unit, cmps: cmp(u), title: '전체 처리량 ÷ 전체 업무 기록 시간' }));
    const s = H.staff;
    if (s) {
        const gapTxt = ok(s.gap) ? `<b class="${s.gap < -0.5 ? 'opv-down' : 'opv-flat'}">${escapeHtml(signed1(s.gap))}명</b>` : '—';
        out.push(kpiCard({
            label: '출근 / 필요', value: `${escapeHtml(n1(s.value))}<span class="opv-kpi-unit">/ ${escapeHtml(n1(s.required))}명</span>`,
            sub: `과부족 ${gapTxt}`, cmps: [cmpHtml('출근 전기', s.vsPrev, 'pct', null), cmpHtml('출근 평소', s.vsBase, 'pct', null)],
            title: '일평균 출근 인원 / 평상시 속도로 그날 물량에 필요한 인원(가동률 설정 반영)'
        }));
    }
    const o = H.oee;
    if (o) {
        const lv = { good: ['is-ok', '좋음'], warn: ['is-warn', '보통'], bad: ['is-risk', '낮음'] }[o.level];
        out.push(kpiCard({
            label: o.label, value: n1(o.value), unit: o.unit, sub: lv ? `<span class="opv-chip ${escapeHtml(lv[0])}">${escapeHtml(lv[1])}</span>` : '',
            cmps: cmp(o), title: '가동률 × 효율 × 품질 (가동률·효율은 100% 상한)'
        }));
    }
    const c = H.unitCost;
    if (c) {
        out.push(c.locked
            ? kpiCard({ label: c.label, value: '—', sub: '비용 권한이 있어야 보입니다' })
            : kpiCard({ label: c.label, value: n0(c.value), unit: c.unit, cmps: cmp(c), title: '건당 출고원가(인건비·자재·택배 등)' }));
    }
    return `<div class="opv-kpis">${out.join('')}</div>`;
}

const TONE_DOT = { good: 'is-ok', warn: 'is-warn', bad: 'is-risk', info: '' };
const diagHtml = (m) => card('진단', `<ul class="opv-diag">${m.diagnoses.map(d =>
    `<li><span class="opv-dot ${escapeHtml(TONE_DOT[d.tone] || '')}"></span><span>${esc(d.text)}</span></li>`).join('')}</ul>`);

const notesHtml = (m) => (m.notes && m.notes.length
    ? `<div class="opv-notes"><b>데이터 주의</b><ul>${m.notes.map(n => `<li>${esc(n.text)}</li>`).join('')}</ul></div>` : '');

function problemsHtml(m, canOwner) {
    const p = m.problems;
    const loss = p.lossTasks.length
        ? `<ul class="opv-diag">${p.lossTasks.map(t => `<li><span class="opv-dot is-warn"></span><span>
            <button type="button" class="opv-row-btn" data-ops-task="${esc(t.task)}">${esc(t.task)}</button>
            — 평상시보다 ${escapeHtml(hrs(t.lossMinutes))}시간 더 걸림 <span class="opv-note">(UPH ${escapeHtml(n1(t.uph))} / 평상시 ${escapeHtml(n1(t.stdUph))})</span></span></li>`).join('')}</ul>`
        : `<p class="opv-note">평상시보다 30분 이상 더 걸린 업무가 없습니다.</p>`;
    const short = p.shortDayCount
        ? `<p class="opv-note">부족한 날 ${escapeHtml(p.shortDayCount)}일${escapeHtml(p.spareDayCount ? ` · 여유 있는 날 ${p.spareDayCount}일` : '')}</p>
           <ul class="opv-diag">${p.shortDays.map(d => `<li><span class="opv-dot is-risk"></span><span>${fmtDay(d.date)} 출근 ${escapeHtml(n0(d.attended))}명 / 필요 ${escapeHtml(n1(d.required))}명 (<b class="opv-down">${escapeHtml(signed1(d.gap))}명</b>)</span></li>`).join('')}</ul>`
        : (m.meta.hasBaseline ? `<p class="opv-note">인원이 부족한 날이 없습니다${escapeHtml(p.spareDayCount ? ` (여유 있는 날 ${p.spareDayCount}일)` : '')}.</p>`
            : `<p class="opv-note">평상시 속도가 없어 필요 인원을 계산하지 못했습니다.</p>`);
    let owner = `<p class="opv-note">담당 변화를 계산하지 않았습니다.</p>`;
    if (m.owner && !canOwner) {
        owner = `<p class="opv-note">${esc(m.owner.windowLabel)} 담당이 바뀐 업무 ${escapeHtml(m.owner.changedTasks)}개 · 이 기간 안 ${escapeHtml(m.owner.inPeriodTasks)}개</p>
            <p class="opv-note">업무별 내용은 리포트 권한이 있어야 보입니다.</p>`;
    } else if (m.owner) {
        const items = m.owner.items.slice().sort((a, b) => Number(b.inPeriod) - Number(a.inPeriod)).slice(0, 5);
        owner = `<p class="opv-note">${esc(m.owner.windowLabel)} 담당이 바뀐 업무 ${escapeHtml(m.owner.changedTasks)}개 · 이 기간 안 ${escapeHtml(m.owner.inPeriodTasks)}개</p>`
            + (items.length ? `<ul class="opv-diag">${items.map(i => `<li><span class="opv-dot ${i.inPeriod ? 'is-warn' : ''}"></span><span>
                <button type="button" class="opv-row-btn" data-ops-task="${esc(i.task)}">${esc(i.task)}</button>
                <span class="opv-note">${fmtDay(i.date)} 주부터 새 담당${i.inPeriod ? ' · 이 기간' : ''}${i.tentative ? ' · 잠정(이번 주 기록 기준)' : ''}</span></span></li>`).join('')}</ul>` : '');
    }
    return card('문제 있는 곳', `<div class="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div><div class="opv-sub-title">손실 큰 업무</div>${loss}</div>
        <div><div class="opv-sub-title">인원 부족</div>${short}</div>
        <div><div class="opv-sub-title">담당 바뀐 업무</div>${owner}</div>
    </div>`, '업무 이름을 누르면 업무 상세');
}

/** 재고회전율(추정) = 기간 매출 ÷ 평균 재고금액 — 비율만 보인다(금액은 안 그림). */
function turnoverOf(days) {
    let rev = 0, inv = 0, invDays = 0;
    (days || []).forEach(d => {
        const g = d.management || {};
        rev += revenueTotalOf(g);
        if (Number(g.inventoryAmt) > 0) { inv += Number(g.inventoryAmt); invDays++; }
    });
    const avg = invDays > 0 ? inv / invDays : 0;
    return avg > 0 ? rev / avg : null;
}

function renderSummary(host, c, { canOwner = false } = {}) {
    const m = c.model;
    if (m.meta.empty) { host.innerHTML = periodLine(m) + diagHtml(m) + notesHtml(m); return; }
    host.innerHTML = `
        ${periodLine(m)}
        ${headlineHtml(m)}
        ${diagHtml(m)}
        ${notesHtml(m)}
        ${card('UPH · 인원 추이', m.trend.ids.length ? '<div class="opv-chart"><canvas id="ops-chart-trend"></canvas></div>' : empty('운영일이 없습니다.'), '운영일별')}
        ${problemsHtml(m, canOwner)}
        ${fold('milestones', '마일스톤별 효과', '<div id="ops-milestones-widget"><div class="opv-empty">불러오는 중...</div></div>')}
        ${fold('extras', '근무일수 · 재고회전율', `<div class="opv-kpis">
            ${kpiCard({ label: '평균 근무일수', value: n1(m.extras.avgWorkDays), unit: '일', title: '출근 연인원 ÷ 기간 안 출근한 사람 수(그날 등록 알바 제외)' })}
            ${kpiCard({ label: '재고회전율 (추정)', value: (v => (ok(v) ? v.toFixed(2) : '—'))(turnoverOf(c.days)), unit: '회', title: '기간 매출 ÷ 평균 재고금액(경영 지표 입력값)' })}
        </div>`)}`;
    drawTrend(m);
}

function drawTrend(m) {
    const t = m.trend;
    const canvas = $('ops-chart-trend');
    if (!canvas || !t.ids.length) return;
    const sets = [
        { type: 'line', label: 'UPH', data: t.uph, borderColor: D.accent, backgroundColor: alpha(D.accent, 0.10), fill: true, tension: 0.3, spanGaps: true, yAxisID: 'y' },
        { type: 'bar', label: '출근 인원', data: t.attended, backgroundColor: D.lineStrong, borderRadius: 4, maxBarThickness: 40, yAxisID: 'y1' }
    ];
    if (m.meta.hasBaseline) sets.push({ type: 'line', label: '필요 인원', data: t.required, borderColor: D.warn, backgroundColor: D.warn, borderDash: [5, 4], pointRadius: 2, fill: false, yAxisID: 'y1' });
    mkChart('trend', canvas, {
        type: 'bar',
        data: { labels: t.labels, datasets: sets },
        options: {
            responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
            plugins: { legend: { position: 'top', labels: { usePointStyle: true } } },
            scales: {
                y: { position: 'left', beginAtZero: true, title: { display: true, text: 'UPH (개/시)' } },
                y1: { position: 'right', beginAtZero: true, grid: { drawOnChartArea: false }, title: { display: true, text: '인원 (명)' } }
            }
        }
    });
}

// ─────────────────────────────────────────────────────────────────
// 생산성
// ─────────────────────────────────────────────────────────────────
function renderProductivity(host, c, { canTaskTable }) {
    const m = c.model;
    if (m.meta.empty) { host.innerHTML = periodLine(m) + diagHtml(m); return; }
    const P = m.productivity;
    const uph = m.headline.find(h => h.key === 'uph') || {};
    const pp = (k) => [cmpHtml('전기', P.prev && ok(P[k]) && ok(P.prev[k]) ? P[k] - P.prev[k] : null, 'pp'),
        cmpHtml('평소', P.base && ok(P[k]) && ok(P.base[k]) ? P[k] - P.base[k] : null, 'pp')];
    const kpis = `<div class="opv-kpis">
        ${kpiCard({ label: 'UPH', value: n1(uph.value), unit: '개/시', cmps: [cmpHtml('전기', uph.vsPrev), cmpHtml('평소', uph.vsBase)] })}
        ${kpiCard({ label: '가동률', value: n1(P.utilization), unit: '%', cmps: pp('utilization'), title: '업무 기록 시간 ÷ 재실(출근~퇴근) 시간' })}
        ${kpiCard({ label: '효율', value: n1(P.efficiency), unit: '%', cmps: pp('efficiency'), title: '평상시 속도로 걸렸을 시간 ÷ 실제 업무 시간' })}
        ${kpiCard({ label: 'OEE', value: n1(P.oee), unit: '%', cmps: pp('oee'), title: `가동률 × 효율 × 품질(${n1(P.quality)}%)` })}
    </div>`;

    const partRows = m.parts.map(p => `<tr${p.id === 'total' ? ' style="font-weight:700"' : ''}>
        <td>${esc(p.name)}</td><td class="r">${escapeHtml(hrs(p.minutes))}</td><td class="r">${escapeHtml(n0(p.qty))}</td><td class="r">${escapeHtml(n0(p.members))}</td>
        <td class="r">${escapeHtml(n1(p.uph))}</td><td class="r">${cmpHtml('', p.vsPrevUph)}</td><td class="r">${cmpHtml('', p.vsBaseUph)}</td></tr>`).join('');
    const parts = card('파트', `<div class="opv-table-wrap"><table class="opv-table">
        <thead><tr><th>파트</th><th class="r">시간(h)</th><th class="r">처리량</th><th class="r">인원</th><th class="r">UPH</th><th class="r">전기 대비</th><th class="r">평소 대비</th></tr></thead>
        <tbody>${partRows}</tbody></table></div>`);

    let tasks;
    if (!canTaskTable) tasks = card('업무', '<p class="opv-note">권한이 없습니다.</p>');
    else if (!m.tasks.length) tasks = card('업무', empty('업무 기록이 없습니다.'));
    else {
        const rows = m.tasks.map(t => `<tr data-task-row="1" data-ops-task="${esc(t.task)}">
            <td><button type="button" class="opv-row-btn" data-ops-task="${esc(t.task)}">${esc(t.task)}</button></td>
            <td class="r">${escapeHtml(hrs(t.minutes))}</td><td class="r">${escapeHtml(n1(t.share))}%</td><td class="r">${escapeHtml(t.isQty ? n0(t.qty) : '—')}</td>
            <td class="r">${escapeHtml(n1(t.uph))}</td><td class="r">${escapeHtml(n1(t.stdUph))}</td><td class="r">${escapeHtml(ok(t.efficiency) ? n1(t.efficiency) + '%' : '—')}</td>
            <td class="r">${escapeHtml(t.lossMinutes > 0 ? hrs(t.lossMinutes) : '—')}</td><td class="r">${cmpHtml('', t.vsPrevMinutes, 'pct', null)}</td></tr>`).join('');
        tasks = card('업무', `<div class="opv-table-wrap"><table class="opv-table">
            <thead><tr><th>업무</th><th class="r">시간(h)</th><th class="r">시간 비중</th><th class="r">처리량</th><th class="r">UPH</th><th class="r" title="이력 전체(오늘 제외, 기간 끝까지)의 평상시 속도">평상시 UPH</th><th class="r">효율</th><th class="r" title="평상시 속도보다 더 걸린 시간">손실(h)</th><th class="r">시간 전기 대비</th></tr></thead>
            <tbody>${rows}</tbody></table></div>`, '행을 누르면 업무 상세(UPH 추세·담당 변화)');
    }
    host.innerHTML = `${periodLine(m)}${kpis}${parts}${tasks}
        ${fold('bubble', '리소스 투입 대비 효율', '<p class="opv-note">X축: 투입 시간, Y축: 처리량, 원 크기: 투입 인원</p><div class="opv-chart"><canvas id="ops-chart-bubble"></canvas></div>')}`;
}

function drawBubble(m) {
    const canvas = $('ops-chart-bubble');
    if (!canvas) return;
    const colors = [D.ok, D.warn, D.accentMid, D.risk];
    const list = m.parts.filter(p => p.id !== 'total');
    const maxM = Math.max(1, ...list.map(p => p.members));
    mkChart('bubble', canvas, {
        type: 'bubble',
        data: {
            datasets: list.map((p, i) => ({
                label: p.name, backgroundColor: alpha(colors[i % colors.length], 0.75),
                data: [{ x: Math.round(p.minutes / 6) / 10, y: p.qty, r: p.minutes > 0 ? 6 + 18 * (p.members / maxM) : 0, members: p.members }]
            }))
        },
        options: {
            responsive: true, maintainAspectRatio: false,
            scales: { x: { beginAtZero: true, title: { display: true, text: '투입 시간 (h)' } }, y: { beginAtZero: true, title: { display: true, text: '처리량 (개)' } } },
            plugins: { tooltip: { callbacks: { label: (ctx) => `${ctx.dataset.label}: ${ctx.raw.x}h · ${Number(ctx.raw.y).toLocaleString()}개 · ${ctx.raw.members}명` } } }
        }
    });
}

// ─────────────────────────────────────────────────────────────────
// 인력
// ─────────────────────────────────────────────────────────────────
const VERDICT_CHIP = { bad: 'is-risk', warn: 'is-warn', good: 'is-ok', info: '' };
/** 부족·여유 날의 실제 결과 칸 — 앞 말(실제 부족·여유 확인 등)은 칩, 나머지는 글자 */
function verdictHtml(v) {
    if (!v) return '';
    const [head, ...rest] = String(v.text).split(' · ');
    return `<span class="opv-chip ${VERDICT_CHIP[v.tone] || ''}">${escapeHtml(head)}</span>${rest.length ? ` <span class="opv-note">${escapeHtml(rest.join(' · '))}</span>` : ''}`;
}
/** 접힌 제목 옆 요약 — 부족 N일(늦게 마감 a · 빨리 처리 b) · 여유 N일(확인 c) */
function daysHint(P) {
    const sv = P.shortVerdicts || {}, pv = P.spareVerdicts || {};
    const part = (pairs) => { const t = pairs.filter(([, n]) => n > 0).map(([l, n]) => `${l} ${n}`).join(' · '); return t ? `(${t})` : ''; };
    return `부족 ${P.shortDayCount}일${part([['실제 부족', sv.shortLate || 0], ['빨리 처리해 메움', sv.shortFast || 0]])}`
        + ` · 여유 ${P.spareDayCount}일${part([['여유 확인', pv.spareOk || 0], ['여유 아님', pv.spareLate || 0]])}`;
}

// ── 날짜별 필요 인원(2026-12-16 사용자 요청) — 고른 기간의 모든 운영일 + 날마다 '왜 그 인원인지' ──
//   펼친 날·달·고르기는 다시 그려도 남긴다. openDays 에 값이 없을 때만 '하루 기간이면 처음부터 펼침' 을 쓴다(접은 것이 다시 열리지 않게).
const openDays = new Map();     // 날짜 → true|false
const openMonths = new Set();   // 'YYYY-MM'
let dayFilter = 'all';          // all | short | spare
const DAY_FILTERS = [['all', '전체'], ['short', '부족'], ['spare', '여유']];
const dayIsOpen = (d, m) => (openDays.has(d.date) ? openDays.get(d.date) : m.staffDays.length === 1);
const BASIS_TEXT = { speed: '물량 ÷ 평상시 속도', noSpeed: '평상시 속도 없음 — 기록 시간 그대로', record: '처리량 없는 업무 — 기록 시간 그대로' };
const DAY_COLS = 8;

/** 날 상태 칸 — 부족·여유는 실제 결과, 나머지는 왜 판정이 없는지 */
function dayStatusHtml(d) {
    if (d.verdict) return verdictHtml(d.verdict);
    if (d.status === 'noQty') return `<span class="opv-chip is-warn" title="그날 처리량이 하나도 없어 기록 시간만으로 계산한 값입니다">${d.isToday ? '처리량 입력 전' : '처리량 없음'}</span>`;
    if (d.status === 'noReq') return '<span class="opv-chip">계산할 업무 없음</span>';
    if (d.status === 'noBase') return '';
    return d.isToday ? '<span class="opv-chip">진행 중</span>' : '<span class="opv-chip is-ok">적정</span>';
}

function dayRowHtml(d, m) {
    const open = dayIsOpen(d, m);
    const base = m.meta.hasBaseline;
    const judged = d.status === 'short' || d.status === 'spare' || d.status === 'even';
    const gapCls = d.status === 'short' ? 'opv-down' : d.status === 'spare' ? 'opv-up' : 'opv-flat';
    return `<tr data-ops-sday="${esc(d.date)}" class="opv-sday${d.status === 'short' ? ' is-short' : ''}">
        <td><button type="button" class="opv-x${open ? ' is-open' : ''}" data-ops-sday-btn aria-expanded="${open ? 'true' : 'false'}" aria-label="${esc(fmtDay(d.date))} 계산 근거" title="계산 근거 보기"></button>${dayLinkHtml(d.date, fmtDay(d.date))}${d.estimated ? ' <span class="opv-chip" title="출퇴근 기록이 없어 업무 기록으로 추정">추정</span>' : ''}</td>
        <td class="r">${escapeHtml(n0(d.attended))}</td><td class="r opv-wide">${escapeHtml(n0(d.worked))}</td>
        <td class="r opv-wide">${escapeHtml(hrs(d.demandMinutes))}</td><td class="r opv-wide">${escapeHtml(n1(d.availHours))}</td>
        <td class="r">${judged ? `<b>${escapeHtml(n1(d.required))}</b>` : `<span class="opv-flat">${escapeHtml(base ? n1(d.required) : '—')}</span>`}</td>
        <td class="r">${judged ? `<b class="${gapCls}">${escapeHtml(signed1(d.gap))}</b>` : '—'}</td>
        <td>${dayStatusHtml(d)}</td></tr>`;
}

/** 하루의 근거 — 식 한 줄 + 재실·구성 설명 + 업무별 표 */
function dayDetailHtml(d, m, canTaskTable) {
    const util = m.staffing.utilizationSetting;
    const utilTxt = ok(util) ? `${Math.round(util * 100)}%` : '—';
    const base = m.meta.hasBaseline;
    const formula = base
        ? `필요 시간 <b>${escapeHtml(hrs(d.demandMinutes))}시간</b> ÷ (1인 재실 <b>${escapeHtml(n1(d.availHours))}시간</b> × 가동률 설정 <b>${escapeHtml(utilTxt)}</b>) = 필요 인원 <b>${escapeHtml(n1(d.required))}명</b>`
        : '평상시 속도 기준이 없어 필요 인원을 계산하지 못했습니다. 아래는 업무별 기록 시간입니다.';
    const lines = [];
    if (d.presenceCounted > 0) {
        lines.push(`1인 재실(점심 제외): 퇴근 기록이 있는 ${d.presenceCounted}명 평균 ${n1(d.presenceAvgHours)}시간${d.stdCount > 0 ? ` + 퇴근 기록이 없는 ${d.stdCount}명은 표준 ${n1(d.stdHours)}시간으로 셈` : ''}`);
    } else lines.push(`1인 재실: 퇴근 기록이 없어 표준 근무시간 ${n1(d.stdHours)}시간으로 셈`);
    if (base && d.required > 0) {
        const rec = d.tasks.filter(t => t.basis !== 'speed').reduce((s, t) => s + t.people, 0);
        const r1 = (v) => Math.round(v * 10) / 10;   // 보이는 숫자끼리 더해도 필요 인원과 맞게(2.6 + 0.3 = 2.9)
        lines.push(`필요 인원 구성: 물량 기준 ${n1(r1(d.required) - r1(rec))}명 + 기록 시간을 그대로 센 업무 ${n1(rec)}명`);
    }
    if (d.status === 'noQty') lines.push('처리량이 하나도 없는 날이라 실제 기록 시간만으로 낸 값입니다 — 부족·여유로 판정하지 않습니다.');
    else if (d.isToday) lines.push('오늘은 진행 중이라 처리량과 기록이 더 들어오면 필요 인원이 달라집니다.');
    if (d.capped > 0) lines.push(`12시간 넘는 업무 기록 ${d.capped}건이 있어 실제보다 크게 나왔을 수 있습니다(‘종료’를 안 누른 기록).`);
    const missing = d.tasks.filter(t => t.qtyMissing).length;
    if (missing > 0 && d.status !== 'noQty') lines.push(`처리량을 넣는 업무인데 처리량이 없는 업무 ${missing}개 — 기록 시간을 그대로 셌습니다.`);
    let table;
    if (!canTaskTable) table = '<p class="opv-note">업무별 내역은 볼 수 있는 권한이 없습니다.</p>';
    else if (!d.tasks.length) table = '<p class="opv-note">업무 기록과 처리량이 없습니다.</p>';
    else {
        const rows = d.tasks.map(t => {
            const none = t.basis === 'noSpeed' && !(t.needMinutes > 0);
            const why = none ? '평상시 속도·기록 없음 — 계산에 안 들어감' : t.qtyMissing ? '처리량 미입력 — 기록 시간 그대로' : BASIS_TEXT[t.basis];
            return `<tr><td>${esc(t.task)}</td><td class="r">${escapeHtml(t.qty > 0 ? n0(t.qty) : '—')}</td><td class="r">${escapeHtml(t.basis === 'speed' ? n1(t.stdUph) : '—')}</td>
                <td class="r">${escapeHtml(hrs(t.needMinutes))}</td><td class="r">${escapeHtml(t.minutes > 0 ? hrs(t.minutes) : '—')}</td>
                <td class="r"><b>${escapeHtml(base ? n1(t.people) : '—')}</b></td><td class="opv-note">${esc(why)}</td></tr>`;
        }).join('');
        const act = d.tasks.reduce((s, t) => s + t.minutes, 0);
        table = `<div class="opv-table-wrap"><table class="opv-table opv-sub">
            <thead><tr><th>업무</th><th class="r">처리량</th><th class="r" title="평상시 속도(개/시)">평상시(개/시)</th><th class="r">필요 시간(h)</th><th class="r">실제 시간(h)</th><th class="r">몇 명분</th><th>근거</th></tr></thead>
            <tbody>${rows}</tbody>
            <tfoot><tr><td>합계</td><td></td><td></td><td class="r">${escapeHtml(hrs(d.demandMinutes))}</td><td class="r">${escapeHtml(hrs(act))}</td><td class="r">${escapeHtml(base ? n1(d.required) : '—')}</td><td></td></tr></tfoot></table></div>`;
    }
    return `<tr class="opv-sday-detail" data-ops-sday-detail="${esc(d.date)}"><td colspan="${DAY_COLS}"><div class="opv-sday-box">
        <p class="opv-formula">${formula}</p>
        <ul class="opv-why">${lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul>${table}</div></td></tr>`;
}

function staffDaysCardHtml(c, ctx) {
    const m = c.model, S = m.staffing;
    const canTask = !!(ctx && ctx.canTaskTable);
    const canFilter = m.meta.hasBaseline && m.staffDays.length > 1;
    const filter = canFilter ? dayFilter : 'all';   // 하루 보기·속도 기준 없음 = 고르기 단추도 없다(남은 고르기로 빈 표가 되지 않게)
    const match = (d) => filter === 'all' || d.status === filter;
    const dayBlock = (d) => dayRowHtml(d, m) + (dayIsOpen(d, m) ? dayDetailHtml(d, m, canTask) : '');
    const months = ctx && ctx.gran === 'year' ? staffMonthsOf(m.staffDays) : [];
    const shown = m.staffDays.filter(match);
    let body;
    if (!shown.length) body = `<tr><td colspan="${DAY_COLS}" class="opv-note">${filter === 'short' ? '부족(−0.5명 미만)한 날이 없습니다.' : '여유(+1명 초과)가 있는 날이 없습니다.'}</td></tr>`;
    else if (months.length < 2) body = shown.map(dayBlock).join('');
    else body = months.map(mo => {
        const days = shown.filter(d => d.date.slice(0, 7) === mo.month);
        if (!days.length) return '';
        const open = openMonths.has(mo.month);
        const sum = [`부족 ${mo.shortDays}일`, `여유 ${mo.spareDays}일`, mo.noQtyDays ? `처리량 없음 ${mo.noQtyDays}일` : ''].filter(Boolean).join(' · ');
        return `<tr class="opv-smonth" data-ops-smonth="${esc(mo.month)}">
            <td><button type="button" class="opv-x${open ? ' is-open' : ''}" data-ops-smonth-btn aria-expanded="${open ? 'true' : 'false'}" aria-label="${esc(mo.month)} 날짜 보기" title="날짜 보기"></button><b>${escapeHtml(`${mo.month.slice(0, 4)}년 ${Number(mo.month.slice(5))}월`)}</b> <span class="opv-note">평균 · ${escapeHtml(mo.days)}일</span></td>
            <td class="r">${escapeHtml(n1(mo.attended))}</td><td class="r opv-wide">${escapeHtml(n1(mo.worked))}</td><td class="r opv-wide">${escapeHtml(hrs(mo.demandMinutes))}</td><td class="r opv-wide">${escapeHtml(n1(mo.availHours))}</td>
            <td class="r"><b>${escapeHtml(m.meta.hasBaseline ? n1(mo.required) : '—')}</b></td><td class="r">${escapeHtml(m.meta.hasBaseline ? signed1(mo.gap) : '—')}</td><td class="opv-note">${escapeHtml(m.meta.hasBaseline ? sum : '')}</td></tr>${open ? days.map(dayBlock).join('') : ''}`;
    }).join('');
    const foot = m.staffDays.length > 1 ? `<tfoot><tr><td>기간 평균 <span class="opv-note">전체 ${escapeHtml(m.staffDays.length)}일</span></td>
        <td class="r">${escapeHtml(n1(S.attended))}</td><td class="r opv-wide">${escapeHtml(n1(S.workers))}</td><td class="r opv-wide">${escapeHtml(hrs(S.avgDemandMinutes))}</td><td class="r opv-wide">${escapeHtml(n1(m.staffDays.reduce((t, d) => t + d.availHours, 0) / m.staffDays.length))}</td>
        <td class="r">${escapeHtml(n1(S.required))}</td><td class="r">${escapeHtml(signed1(S.gap))}</td><td></td></tr></tfoot>` : '';
    const w = m.meta.speedWindow;
    const seg = `<span class="opv-seg" data-html2canvas-ignore="true">${DAY_FILTERS.map(([k, t]) => `<button type="button" class="opv-btn" data-ops-sfilter="${k}" aria-pressed="${dayFilter === k ? 'true' : 'false'}">${t}</button>`).join('')}</span>`;
    const filterTxt = filter === 'short' ? '부족한 날만 · ' : filter === 'spare' ? '여유 있는 날만 · ' : '';
    return `<div class="opv-card-head"><h4 class="opv-h">날짜별 필요 인원</h4>${m.meta.hasBaseline ? `<span class="opv-note">${escapeHtml(filterTxt)}${escapeHtml(daysHint(m.problems))}</span>${canFilter ? seg : ''}` : ''}</div>
        <p class="opv-note">날짜 앞 ▸ 나 줄을 누르면 그날 필요 인원이 왜 그 숫자인지 업무별로 보입니다. 날짜를 누르면 그날 업무 이력으로 갑니다.<br>
        평상시 속도 기준: ${w ? `${escapeHtml(w.from)} ~ ${escapeHtml(w.to)} 기록(기간 첫날 직전 4주) — 그때 기록이 적은 업무는 더 긴 이력으로 잽니다` : '직전 4주 기록이 없어 가지고 있는 이력 평균'}${w && ctx && ctx.gran === 'year' ? '. 연간은 연초 직전의 속도로 재므로 같은 날도 일·주·월 보기와 다를 수 있습니다' : ''}</p>
        <div class="opv-table-wrap opv-sday-wrap"><table class="opv-table">
            <thead><tr><th>날짜</th><th class="r">출근</th><th class="r opv-wide">실근무</th><th class="r opv-wide" title="그날 물량을 평상시 속도로 처리하는 데 드는 시간 + 처리량 없는 업무의 기록 시간">필요 시간(h)</th><th class="r opv-wide">1인 재실(h)</th><th class="r">필요</th><th class="r">과부족</th><th title="실제 종료 시각(퇴근·업무 기록 중 가장 늦은 것)·늦게 퇴근한 사람·그날 처리 속도(평상시 대비)로 본 실제 결과">실제 결과</th></tr></thead>
            <tbody>${body}</tbody>${foot}</table></div>
        <p class="opv-note">부족 = 과부족 −0.5명 미만, 여유 = +1명 초과. 실제 결과: 퇴근·업무 기록 중 가장 늦은 시각이 ${esc(OPS_VIEW_LEVELS.dayEnd)} + ${OPS_VIEW_LEVELS.lateGraceMin}분을 넘으면 늦게 끝난 날로 봅니다(마감 버튼을 늦게 누른 것은 보지 않음). 제시간에 끝났으면 그날 처리 속도(평상시 대비)와 기록 없는 시간으로 나눕니다.</p>`;
}

/** 카드만 다시 그린다(고르기·달 펼치기) — 누른 단추로 포커스를 되돌린다 */
function redrawStaffDays(focusSel) {
    const host = $('ops-staffdays');
    if (!host || !cache) return;
    host.innerHTML = staffDaysCardHtml(cache, lastCtx);
    if (focusSel) host.querySelector(focusSel)?.focus({ preventScroll: true });
}
/** 날 하나 펼치기·접기 — 그 줄 아래에 근거 줄만 끼우고 뺀다 */
function toggleStaffDay(tr) {
    const date = tr.dataset.opsSday;
    const d = cache && cache.model.staffDays.find(x => x.date === date);
    if (!d) return;
    const next = tr.nextElementSibling;
    const isOpen = !!(next && next.dataset.opsSdayDetail === date);
    if (isOpen) next.remove(); else tr.insertAdjacentHTML('afterend', dayDetailHtml(d, cache.model, !!(lastCtx && lastCtx.canTaskTable)));
    openDays.set(date, !isOpen);
    const btn = tr.querySelector('[data-ops-sday-btn]');
    if (btn) { btn.setAttribute('aria-expanded', String(!isOpen)); btn.classList.toggle('is-open', !isOpen); }
}
/** 인력 카드 안의 클릭이면 처리하고 true */
function onStaffDaysClick(e) {
    const host = e.target.closest('#ops-staffdays');
    if (!host) return false;
    const f = e.target.closest('[data-ops-sfilter]');
    if (f) { dayFilter = f.dataset.opsSfilter; redrawStaffDays(`[data-ops-sfilter="${dayFilter}"]`); return true; }
    if (e.target.closest('a')) return false;                                   // 날짜 = 그날 업무 이력(2026-11-23 사용자 요청)
    const mo = e.target.closest('tr[data-ops-smonth]');
    if (mo) {
        const k = mo.dataset.opsSmonth;
        if (openMonths.has(k)) openMonths.delete(k); else openMonths.add(k);
        redrawStaffDays(`tr[data-ops-smonth="${k}"] [data-ops-smonth-btn]`);
        return true;
    }
    const day = e.target.closest('tr[data-ops-sday]');
    if (day) { toggleStaffDay(day); return true; }
    return false;
}

/** 업무별 필요 인원(하루 평균) — 합 = 위 '필요 인원' */
function taskNeedsFold(m) {
    const list = (m.staffing.taskNeeds || []).filter(t => t.people > 0);
    if (!list.length) return '';
    const total = list.reduce((s, t) => s + t.people, 0);
    const rows = list.map(t => `<tr><td><button type="button" class="opv-row-btn" data-ops-task="${esc(t.task)}">${esc(t.task)}</button></td>
        <td class="r"><b>${escapeHtml(n1(t.people))}</b></td><td class="r">${escapeHtml(n1(t.people / total * 100))}%</td><td class="r">${escapeHtml(t.qty > 0 ? n0(t.qty) : '—')}</td>
        <td class="r">${escapeHtml(hrs(t.needMinutes))}</td><td class="r">${escapeHtml(t.minutes > 0 ? hrs(t.minutes) : '—')}</td>
        <td class="opv-note">${t.recordPeople <= 0 ? '물량 ÷ 평상시 속도' : t.recordPeople >= t.people - 1e-9 ? '기록 시간 그대로' : `물량 기준 ${escapeHtml(n1(t.people - t.recordPeople))}명 + 기록 시간 ${escapeHtml(n1(t.recordPeople))}명`}</td></tr>`).join('');
    const hint = list.slice(0, 3).map(t => `${esc(t.task)} ${escapeHtml(n1(t.people))}명`).join(' · ');
    return fold('taskneeds', '업무별 필요 인원 (하루 평균)', `<div class="opv-table-wrap"><table class="opv-table">
        <thead><tr><th>업무</th><th class="r">몇 명분</th><th class="r">비중</th><th class="r">처리량 합</th><th class="r">필요 시간 합(h)</th><th class="r">실제 시간 합(h)</th><th>근거</th></tr></thead>
        <tbody>${rows}</tbody><tfoot><tr><td>합계</td><td class="r">${escapeHtml(n1(total))}</td><td class="r">100%</td><td></td><td></td><td></td><td></td></tr></tfoot></table></div>
        <p class="opv-note">필요 시간이 실제 시간보다 크면 평상시보다 빨리 처리한 것이고, 작으면 더 걸린 것입니다. 업무를 누르면 업무 상세가 열립니다.</p>`, hint);
}

function renderStaffing(host, foldsHost, c, ctx) {
    const m = c.model;
    const S = m.staffing;
    const staffH = m.headline.find(h => h.key === 'staff') || {};
    if (m.meta.empty) { host.innerHTML = periodLine(m) + diagHtml(m); if (foldsHost) foldsHost.innerHTML = ''; }
    else {
        const gapCls = ok(S.gap) ? (S.gap < -0.5 ? 'opv-down' : S.gap > 1 ? 'opv-up' : 'opv-flat') : 'opv-flat';
        host.innerHTML = `${periodLine(m)}<div class="opv-kpis">
            ${kpiCard({ label: '출근 인원', value: n1(S.attended), unit: '명', sub: '일평균, 출근 기록 기준', cmps: [cmpHtml('전기', staffH.vsPrev, 'pct', null), cmpHtml('평소', staffH.vsBase, 'pct', null)] })}
            ${kpiCard({ label: '실근무 인원', value: n1(S.workers), unit: '명', sub: '업무 기록에 이름이 있는 사람', title: '출근했어도 업무 기록이 없으면 빠집니다' })}
            ${kpiCard({ label: '필요 인원', value: n1(S.required), unit: '명', sub: `평상시 속도 · 가동률 설정 ${ok(S.utilizationSetting) ? Math.round(S.utilizationSetting * 100) + '%' : '—'}` })}
            ${kpiCard({ label: '과부족', value: `<span class="${gapCls}">${escapeHtml(ok(S.gap) ? signed1(S.gap) : '—')}</span>`, unit: '명', sub: '출근 − 필요' })}
        </div>
        <div id="ops-staffdays" class="opv-card">${staffDaysCardHtml(c, ctx)}</div>
        ${ctx && ctx.canTaskTable ? taskNeedsFold(m) : ''}`;
        const step = (label, v, note) => `<tr><td>${esc(label)}</td><td class="r">${escapeHtml(n1(v))}명</td><td class="opv-note">${esc(note)}</td></tr>`;
        const fte = `<div class="opv-table-wrap"><table class="opv-table"><tbody>
            ${step('출근', S.attended, '출근 기록이 있는 사람(일평균)')}
            ${step('실작업', S.worked, '업무 기록 시간 ÷ 1인 재실 시간')}
            ${step('실작업 필요', S.requiredWork, '평상시 속도로 그날 물량에 필요한 실작업 인원')}
            ${step('유효 인력', S.effective, '실작업 × 효율 × 품질')}
            ${step('명부(참고)', S.rosterAvg, '명부 − 휴가')}
        </tbody></table></div><p class="opv-note">1인 평균 재실 ${escapeHtml(n1(S.avgPresenceHours))}시간</p>`;
        if (foldsHost) foldsHost.innerHTML = fold('fte', 'FTE 단계', fte);
    }
    // 앞날 전망은 선택 기간과 무관하다(예정 물량 기반) — 위쪽이 비어도 그린다. 예정 물량·미발 이력이 실리면 한 번 더.
    renderStaffingOutlook();
    Promise.all([fetchPlannedData(), ensureMibalHistory(), ensureCorrectCtx()]).then(() => renderStaffingOutlook()).catch(() => {});
}

// ─────────────────────────────────────────────────────────────────
// 비용(권한 data.reports — 탭 자체가 그 권한일 때만 열린다)
// ─────────────────────────────────────────────────────────────────
function renderCost(host, c) {
    const m = c.model;
    const C = m.costs;
    if (C.locked) { host.innerHTML = card('비용', '<p class="opv-note">권한이 없습니다.</p>'); return; }
    if (m.meta.empty) { host.innerHTML = periodLine(m) + diagHtml(m); return; }
    const L = C.loss;
    const kpis = `<div class="opv-kpis">
        ${kpiCard({ label: '건당 원가', value: n0(C.unitCost && C.unitCost.total), unit: '원', cmps: [cmpHtml('전기', C.vsPrevUnitCost, 'pct', 'down')], title: '건당 출고원가(인건비·자재·택배 등)' })}
        ${kpiCard({ label: '개당 인건비', value: n0(C.laborPerItem), unit: '원', cmps: [cmpHtml('전기', C.vsPrevLaborPerItem, 'pct', 'down')], title: '인건비 합계 ÷ 처리량' })}
        ${kpiCard({ label: '총 손실', value: n0(L.total.cost), unit: '원', sub: `${hrs(L.total.minutes)}시간`, cmps: [cmpHtml('전기', L.vsPrevTotalCost, 'pct', 'down')] })}
    </div>`;
    const lrow = (label, x, note) => `<tr><td>${esc(label)}<div class="opv-note">${esc(note)}</div></td><td class="r">${escapeHtml(hrs(x.minutes))}</td><td class="r">${escapeHtml(n0(x.cost))}</td></tr>`;
    const lossTable = card('손실', `<div class="opv-table-wrap"><table class="opv-table">
        <thead><tr><th>종류</th><th class="r">시간(h)</th><th class="r">금액(원)</th></tr></thead>
        <tbody>
            ${lrow('기록 없는 시간', L.availability, '재실(출근~퇴근) 중 업무 기록이 없는 시간')}
            ${lrow('느려서 더 걸린 시간', L.performance, '평상시 속도보다 더 걸린 시간')}
            ${lrow('품질 업무', L.quality, '검수·오류 처리 등 품질 업무 시간')}
            <tr style="font-weight:700"><td>합계</td><td class="r">${escapeHtml(hrs(L.total.minutes))}</td><td class="r">${escapeHtml(n0(L.total.cost))}</td></tr>
        </tbody></table></div>`, '금액 = 실제 시급표');

    const u = C.unitCost;
    const ratio = ok(C.totalLaborCost) && C.revenue > 0 ? (C.totalLaborCost / C.revenue) * 100 : null;
    const rev = `<div class="opv-table-wrap"><table class="opv-table"><tbody>
        <tr><td>매출 (경영 지표)</td><td class="r">${escapeHtml(n0(C.revenue))}원</td></tr>
        <tr><td>주문 건수</td><td class="r">${escapeHtml(n0(C.orders))}건</td></tr>
        <tr><td>인건비 합계</td><td class="r">${escapeHtml(n0(C.totalLaborCost))}원</td></tr>
        <tr><td>매출 대비 인건비</td><td class="r">${escapeHtml(ok(ratio) ? n1(ratio) + '%' : '—')}</td></tr>
        ${u ? `<tr><td>건당 원가 — 인건비</td><td class="r">${escapeHtml(n0(u.labor))}원</td></tr>
        <tr><td>건당 원가 — 자재</td><td class="r">${escapeHtml(n0(u.material))}원</td></tr>
        <tr><td>건당 원가 — 택배</td><td class="r">${escapeHtml(n0(u.shipping))}원</td></tr>
        <tr><td>건당 원가 — 직진배송${escapeHtml(u.directDeliveryDays ? ` (${n0(u.directDeliveryDays)}일)` : '')}</td><td class="r">${escapeHtml(n0(u.directDelivery))}원</td></tr>` : ''}
    </tbody></table></div><p class="opv-note">매출은 경영 지표에 입력한 채널 합계입니다(여기서 입력하지 않습니다).</p>`;
    const top = m.tasks.filter(t => t.lossMinutes > 0).slice().sort((a, b) => (b.lossCost || 0) - (a.lossCost || 0) || b.lossMinutes - a.lossMinutes).slice(0, 10);
    const topHtml = top.length ? `<div class="opv-table-wrap"><table class="opv-table">
        <thead><tr><th>업무</th><th class="r">손실(h)</th><th class="r">손실 금액(원)</th><th class="r">인건비(원)</th></tr></thead>
        <tbody>${top.map(t => `<tr><td><button type="button" class="opv-row-btn" data-ops-task="${esc(t.task)}">${esc(t.task)}</button></td>
            <td class="r">${escapeHtml(hrs(t.lossMinutes))}</td><td class="r">${escapeHtml(n0(t.lossCost))}</td><td class="r">${escapeHtml(n0(t.cost))}</td></tr>`).join('')}</tbody></table></div>`
        : '<p class="opv-note">평상시보다 더 걸린 업무가 없습니다.</p>';
    host.innerHTML = `${periodLine(m)}${kpis}${lossTable}
        ${fold('revenue', '매출 연동', rev)}
        ${fold('losstop', '손실 상위 업무', topHtml, '평상시 속도보다 더 걸린 시간의 인건비')}`;
}

// ─────────────────────────────────────────────────────────────────
// 바깥에서 부르는 것
// ─────────────────────────────────────────────────────────────────
/**
 * 탭 하나 그리기. ctx = { gran, key, canCost, canTaskTable }.
 * 그리기 전에 이 화면 차트를 정리한다(지금 보이는 탭만 차트가 있다).
 */
/** 스크롤되는 칸 — 운영 리포트는 #ops-panel 안의 지금 보이는 탭 칸(.ops-pane, overflow-y:auto)이 스크롤된다 */
function scrollHostOf(panelEl) {
    return panelEl ? panelEl.querySelector('.ops-pane:not(.hidden)') : null;
}

export function renderOpsTab(tab, ctx) {
    bindOnce();
    // 다른 날짜·기간을 골라 다시 그려도 펼쳐 둔 칸(부족·여유 일자 등)과 스크롤 위치를 그대로 둔다(2026-11-23 사용자 요청 —
    //   예전엔 innerHTML 을 새로 넣으며 접히고, 내용이 짧아져 화면이 맨 위로 갔다)
    const panelEl = $('ops-panel');
    const openFolds = panelEl ? [...panelEl.querySelectorAll('details.opv-fold[open]')].map(d => d.dataset.fold).filter(Boolean) : [];
    const sh = panelEl ? scrollHostOf(panelEl) : null;
    const keepTop = sh ? sh.scrollTop : 0;
    destroyOpsCharts();
    const c = modelFor(ctx);
    lastCtx = ctx || {};
    if (tab === 'summary') renderSummary($('ops-summary-body'), c, ctx);
    else if (tab === 'productivity') {
        renderProductivity($('ops-productivity-body'), c, ctx);
        const fe = $('ops-fold-fillerror');
        if (fe && fe.open) renderFillErrorSection();    // 펼쳐 둔 채로 다시 그리면 차트도 다시
    } else if (tab === 'staffing') renderStaffing($('ops-staffing-body'), $('ops-staffing-folds'), c, ctx);
    else if (tab === 'cost') renderCost($('ops-cost-body'), c);
    // 업무 상세가 열린 채 기간이 바뀌었으면 머리 숫자도 새 기간으로
    if (isTaskDetailOpen() && detailTask) fillDetailHead(detailTask);
    // 펼쳐 둔 칸 다시 펼치기(toggle 이 차트를 그린다) · 스크롤 되돌리기
    if (panelEl && openFolds.length) {
        panelEl.querySelectorAll('details.opv-fold').forEach(d => { if (openFolds.includes(d.dataset.fold) && !d.open) d.open = true; });
    }
    if (sh && keepTop > 0) { sh.scrollTop = keepTop; requestAnimationFrame(() => { sh.scrollTop = keepTop; }); }
}

/** 날짜 → 그날 업무 이력(업무 기록·처리량) 화면 주소 — 데이터 관리 해시 이동(js/view-state.js, js/hash-state.js) */
function dayLinkHtml(id, label) {
    if (!histCan('data.records')) return label;   // 업무 이력 권한이 없으면 글자만(2026-12-28)
    const href = `history.html#tab=rawdata&sub=work&gran=day&date=${encodeURIComponent(id)}`;
    const onHistory = !!document.getElementById('history-section-nav') && !document.getElementById('dash-root');   // 데이터 관리 페이지(대시보드 안 창이 아님)
    return `<a class="opv-day-link" href="${escapeHtml(href)}"${onHistory ? '' : ' target="_blank" rel="noopener"'} title="이 날 업무 이력(업무 기록·처리량) 보기">${label}</a>`;
}

/** 상세 표(옛 업무 리포트의 표 4개) — 펼쳐 보기를 열었을 때와 기간이 바뀌었을 때. 단위별 칸 하나만 보인다. */
const REPORT_VIEW = { day: 'report-daily-view', week: 'report-weekly-view', month: 'report-monthly-view', year: 'report-yearly-view' };
const REPORT_RENDER = { day: renderReportDaily, week: renderReportWeekly, month: renderReportMonthly, year: renderReportYearly };
export function renderDetailTables({ gran, key, rangeData }) {
    const g = REPORT_VIEW[gran] ? gran : 'day';
    for (const [k, id] of Object.entries(REPORT_VIEW)) $(id)?.classList.toggle('hidden', k !== g);
    const view = $(REPORT_VIEW[g]);
    if (!key) { if (view) view.innerHTML = empty('왼쪽 목록에서 기간을 고르세요.'); return; }
    REPORT_RENDER[g](key, rangeData || [], State.appConfig, State.context, { only: 'tables' });
}

// ── 업무 상세(겹침 화면) ───────────────────────────────────────────
// 열려 있는 동안 밑의 탭 칸(.ops-pane·결산)은 inert(포커스·클릭 막음), Esc 는 문서 어디서든(더 위의 창이 없을 때) 닫는다.
let detailReturnFocus = null;
let detailTask = null;
let lastCtx = {};
const UNDER_IDS = ['ops-summary-panel', 'ops-productivity-panel', 'ops-staffing-panel', 'ops-cost-panel', 'ops-stats-panel', 'ops-plan-panel', 'ops-settle-wrap'];
const setUnderInert = (on) => UNDER_IDS.forEach(id => { const el = $(id); if (el) el.inert = !!on; });
function onDocKey(e) {
    if (e.key !== 'Escape' || !isTaskDetailOpen()) return;
    const host = $('history-modal');
    // 기록 창 자체가 닫혀 있으면(X 로 닫음) Esc 를 막지 않고 상세만 정리한다 — 다른 창의 Esc 를 먹지 않게
    if (!host || host.classList.contains('hidden') || host.offsetParent === null) { closeTaskDetail(); return; }
    if (higherOpenThan(host)) return;     // 위에 다른 창(확인창 등)이 떠 있으면 그 창 몫
    e.stopPropagation();
    e.preventDefault();
    closeTaskDetail();
}
export const isTaskDetailOpen = () => !!($('ops-task-detail') && !$('ops-task-detail').classList.contains('hidden'));

/** 업무 상세 열기 — task 가 없으면 담당 변화 화면의 첫 업무(옛 #tab=taskowner). */
export function openTaskDetail(task, ctx = null) {
    const box = $('ops-task-detail');
    if (!box) return;
    const c = ctx || lastCtx;
    const wasOpen = isTaskDetailOpen();
    if (!wasOpen) detailReturnFocus = document.activeElement;
    detailTask = task || null;
    box.classList.remove('hidden');
    setUnderInert(true);
    if (!wasOpen) document.addEventListener('keydown', onDocKey, true);
    fillDetailHead(task);
    const sec = $('taskowner-body');
    if (!c.canOwner) {
        // 담당 변화는 직원 이름·사람별 UPH 가 보인다 — 리포트 권한(data.reports)일 때만
        if (sec) sec.innerHTML = empty('권한이 없습니다. 담당 변화는 리포트 권한이 있어야 보입니다.');
    } else if (task && cache && cache.ownerTasks && !cache.ownerTasks.has(task)) {
        if (sec) sec.innerHTML = empty('이 업무는 담당 변화 대상이 아닙니다(관리자 개별업무 또는 최근 13개월 기록 없음).');
    } else import('./ui-history-task-owner.js?v=f2b6febcb366-b9214ae0').then(mod => {
        mod.renderTaskOwnerTab(task ? { task } : {});
    }).catch(err => {
        console.error('taskowner module load failed:', err && err.message);
        if (sec) sec.innerHTML = empty('담당 변화 화면을 불러오지 못했습니다. 새로고침 후 다시 시도해 주세요.');
    });
    box.scrollTop = 0;
    $('ops-task-detail-close')?.focus();
}

// 담당 재배치 추천(운영 계획 v2 D5) — 이력 길이·오늘이 같으면 다시 계산하지 않는다. 이름은 메모리·리포트 권한 화면에서만.
let adviceCache = null;
function adviceFor(task) {
    const all = State.allHistoryData || [];
    const today = getTodayDateString();
    if (!adviceCache || adviceCache.all !== all || adviceCache.len !== all.length || adviceCache.today !== today) {
        let list = [];
        try {
            const cfg = State.appConfig || {};
            // 후보 = 다음 주 출근 가능한 사람(운영 계획 주간 '사람·배치' 와 같은 기준)
            const available = nextWeekAvailable(today);
            list = buildOwnerAdvice(aliasHistoryView(all, cfg) || [], cfg, { today, available: available.size ? available : null, excludeTasks: [tName(TASK.admin)] });
        } catch (e) { console.warn('담당 재배치 추천 계산 실패:', e && e.message); }
        adviceCache = { all, len: all.length, today, list };
    }
    return adviceCache.list.find(a => a.task === task) || null;
}
/** 업무 상세 한 줄 — 리포트 권한이면 이름 있는 문장, 아니면 이름 없는 문장(adviceForOutput) */
function adviceLine(task, canOwner) {
    const ad = task ? adviceFor(task) : null;
    if (!ad) return '';
    const text = canOwner ? ad.text : adviceForOutput(ad)[0].text;
    return `<p class="opv-notes">담당 재배치 추천: ${esc(text)}${canOwner ? '' : ` — ${esc(PEOPLE_NOTE)}`}</p>`;
}

/** 업무 상세 머리(제목 + 고른 기간의 이 업무 숫자) — 담당 변화 화면에서 업무를 바꿔도 다시 부른다. */
function fillDetailHead(task) {
    $('ops-task-detail-title').textContent = task ? `업무 상세 — ${task}` : '업무 담당 변화';
    const body = $('ops-task-detail-body');
    const row = task && cache ? cache.model.tasks.find(t => t.task === task) : null;
    if (body) {
        body.innerHTML = !task ? '' : row ? `<div class="opv-kpis">
            ${kpiCard({ label: '시간', value: hrs(row.minutes), unit: 'h', sub: `전체의 ${n1(row.share)}%`, cmps: [cmpHtml('전기', row.vsPrevMinutes, 'pct', null)] })}
            ${row.isQty ? kpiCard({ label: '처리량', value: n0(row.qty), unit: '개' }) : ''}
            ${row.isQty ? kpiCard({ label: 'UPH', value: n1(row.uph), unit: '개/시', sub: `평상시 ${n1(row.stdUph)}`, cmps: [cmpHtml('전기', row.vsPrevUph)] }) : ''}
            ${row.isQty ? kpiCard({ label: '효율', value: n1(row.efficiency), unit: '%', sub: row.lossMinutes > 0 ? `평상시보다 ${hrs(row.lossMinutes)}시간 더 걸림` : '' }) : ''}
        </div>` : `<p class="opv-note">왼쪽에서 고른 기간에는 이 업무 기록이 없습니다.</p>`;
        if (task) body.insertAdjacentHTML('beforeend', adviceLine(task, !!(lastCtx && lastCtx.canOwner)));
    }
}

export function closeTaskDetail() {
    const box = $('ops-task-detail');
    if (!box || box.classList.contains('hidden')) return;
    box.classList.add('hidden');
    setUnderInert(false);
    document.removeEventListener('keydown', onDocKey, true);
    detailTask = null;
    const f = detailReturnFocus;
    detailReturnFocus = null;
    if (f && document.contains(f) && typeof f.focus === 'function') f.focus();
}

// ── 이벤트(한 번만) ───────────────────────────────────────────────
let bound = false;
function bindOnce() {
    if (bound) return;
    const panel = $('ops-panel');
    if (!panel) return;
    bound = true;
    panel.addEventListener('click', (e) => {
        if (e.target.closest('#ops-task-detail-close')) { closeTaskDetail(); return; }
        if (onStaffDaysClick(e)) return;
        const t = e.target.closest('[data-ops-task]');
        if (t && panel.contains(t) && !e.target.closest('#ops-task-detail')) { openTaskDetail(t.dataset.opsTask); }
    });
    // 담당 변화 화면에서 업무를 바꾸면 머리 숫자도 그 업무로(담당 변화 자체는 task-owner 가 다시 그린다)
    $('ops-task-detail')?.addEventListener('change', (e) => {
        if (e.target && e.target.id === 'taskowner-task') { detailTask = e.target.value; fillDetailHead(e.target.value); }
    });
    // 펼쳐 보기 — 처음 열 때(또는 다시 그린 뒤 열 때) 그 안 차트를 그린다. toggle 은 버블링하지 않아 capture 로 받는다.
    panel.addEventListener('toggle', (e) => {
        const d = e.target;
        if (!(d instanceof HTMLDetailsElement) || !d.open) return;
        const name = d.dataset.fold;
        if (name === 'bubble' && cache) drawBubble(cache.model);
        else if (name === 'fillerror') renderFillErrorSection();
        else if (name === 'milestones') {
            const host = $('ops-milestones-widget');
            if (host && !host.dataset.done) {
                host.dataset.done = '1';
                import('./ui-history-milestones.js?v=64c5b4c63f3f-99af0425').then(mod => mod.renderMilestonesInsightWidget(host))
                    .catch(err => { console.warn('milestones widget load failed:', err && err.message); host.innerHTML = empty('마일스톤을 불러오지 못했습니다.'); });
            }
        }
    }, true);
}

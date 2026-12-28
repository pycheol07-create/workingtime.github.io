// === js/widget-today-progress.js ===
// 설명: 메인 대시보드 맨 위의 '오늘 진행' 한 줄 띠.
//   낮에는 아무도 데이터관리 창을 열지 않는다 — 계획 대비 얼마나 왔는지,
//   지금 페이스로 언제 끝나는지를 대시보드에서 바로 보이게 하고, 누르면 자세히 볼 수 있게 한다.

import * as State from './state.js?v=c7f5fc984ef9-a2ce38c0';
import { formatHM } from './utils.js?v=a4954994ca3e-a6b412f1';
import { getTodayProgressSummary, ensureTodayForecastSnapshot, ensureMibalHistory, ensureCorrectCtx } from './ui-history-prediction.js?v=b9f05e6cde3f-6bc28a33';
import { fetchDashboardHistoryData, fetchPlannedData } from './history-data-manager.js?v=b9f05e6cde3f-a2851752';
import { goTo } from './app-shell-bridge.js?v=46a1a2e45ae0-82102f28';
import { can } from './lib/perm.js?v=7441e494479c-88f180a3';

const EL = 'today-progress-strip';
let timer = null;

/** Firebase 로그인이 끝날 때까지 기다린다(최대 90초). 끝내 안 되면 그냥 그리지 않는다. */
const waitForAuth = async (timeoutMs = 90000) => {
    const limit = Date.now() + timeoutMs;
    while (Date.now() < limit) {
        if (State.db && State.auth && State.auth.currentUser) return true;
        await new Promise(r => setTimeout(r, 500));
    }
    return false;
};

const fmtHM = formatHM;   // 정의는 utils.js 한 곳에
const fmtMin = (m) => fmtHM((Number(m) || 0) / 60);

// 막대는 늘 accent(css/dash-d.css 의 tp-bar). 종료 예상 글자색만 정시 대비로 바꾼다.
const tones = (diffMin) => {
    if (diffMin == null) return { text: 't-2' };
    if (diffMin <= 0)    return { text: 't-ok' };
    if (diffMin <= 30)   return { text: 't-warn' };
    return { text: 't-risk' };
};

let loaded = false;   // 자료 로드가 끝났나 — 끝난 뒤의 그리기마다 하단 세 카드(js/dash-insights.js)에 알린다
const notifyInsights = () => { if (loaded) { try { document.dispatchEvent(new Event('dash-forecast-ready')); } catch (_) {} } };
const render = () => {
    const el = document.getElementById(EL);
    if (!el) return;
    notifyInsights();   // 띠가 숨는 경우(계획·실적 없음)에도 카드는 그린다

    // 오늘 계획이 아직 얼려져 있지 않으면 조용히 하나 찍는다.
    // 여기에 두는 이유: 바쁜 날은 아무도 데이터관리 > 업무 예상 탭을 열지 않는다.
    // 메인 화면이라 아침 첫 접속자가 반드시 지나간다. 내부에 하루 1회 가드가 있다.
    void ensureTodayForecastSnapshot();

    const s = getTodayProgressSummary();
    // 계획도 실적도 없으면(주말·데이터 로딩 전 등) 띠 자체를 숨긴다 — 빈 줄이 자리를 먹지 않도록
    if (!s || (!s.started && s.planHours <= 0)) { el.classList.add('hidden'); return; }
    el.classList.remove('hidden');

    const t = tones(s.started ? s.diffMin : null);
    const pct = Math.min(100, Math.max(0, s.pct));

    const right = !s.started
        ? `<span class="text-[13px] font-medium t-3 whitespace-nowrap">아직 시작된 업무 없음</span>`
        : s.finishText == null
            ? `<span class="text-[13px] font-medium t-3 whitespace-nowrap">투입 인원 없음</span>`
            : `<div class="shrink-0">
                 <div class="text-[13px] t-2">종료 예상</div>
                 <div class="text-[17px] font-semibold tabular-nums ${t.text} whitespace-nowrap mt-0.5">${s.finishText}
                   <span class="text-[12.5px] font-medium">(${s.diffMin === 0 ? '정시' : s.diffMin > 0 ? `정시 +${fmtMin(s.diffMin)}` : `정시 −${fmtMin(-s.diffMin)}`})</span>
                 </div>
               </div>`;

    el.innerHTML = `
        <div class="flex items-center gap-x-8 gap-y-3 flex-wrap md:flex-nowrap">
            <div class="shrink-0">
                <div class="text-[13px] t-2 whitespace-nowrap">오늘 진행</div>
                <div class="text-[30px] font-semibold tabular-nums t-1 leading-tight whitespace-nowrap">${s.pct}%</div>
            </div>
            <div class="flex-1 min-w-[160px]">
                <div class="tp-track"><div class="tp-bar" style="width:${pct}%"></div></div>
                <div class="flex justify-between gap-3 mt-2 text-[12.5px] t-3 tabular-nums">
                    <span class="whitespace-nowrap">${fmtHM(s.spentHours)} / ${fmtHM(s.planHours)} 인시${s.activeWorkers > 0 ? ` · ${s.activeWorkers}명 투입` : ''}</span>
                    ${s.started && s.baseFinishText ? `<span class="whitespace-nowrap">정시 ${s.baseFinishText}</span>` : ''}
                </div>
            </div>
            ${right}
            ${isAdmin() ? '<span class="d-btn inline-block">자세히</span>' : ''}
        </div>`;
    el.title = `계획 ${fmtHM(s.planHours)} 중 ${fmtHM(s.spentHours)} 소진`
             + (s.started ? `\n기준 종료 ${s.baseFinishText}` : '')
             // 기준 종료가 왜 그 시각인지 띠만 보는 사람도 알 수 있게 (점심 포함 여부)
             + (s.started && s.baseLunchMin > 0
                    ? ` (점심 ${s.baseLunchMin}분 포함 · ${s.baseLunchText})` : '')
             + '\n\n업무 기록의 실제 투입 시간을 계획과 맞춰 본 값입니다.' + (isAdmin() ? ' 눌러서 업무별로 볼 수 있습니다.' : '');
    el.classList.toggle('cursor-pointer', isAdmin());
    el.classList.toggle('is-link', isAdmin());
};

const isAdmin = () => State.appState && State.appState.currentUserRole === 'admin' && can(State.appState.perm, 'data.forecast');   // 눌러서 업무 예상으로 — 그 화면을 막은 관리자는 보기만(2026-12-28)

/** 대시보드에서 한 번 호출. 이력(대부분 캐시)을 실은 뒤 그리고, 1분마다 갱신한다. */
export const initTodayProgressStrip = async () => {
    const el = document.getElementById(EL);
    if (!el) return;

    // 주소 뒤 해시(#tab=forecast&fview=today)를 보고 데이터관리 창이 그 화면을 바로 연다(view-state.js · hash-state.js)
    // 데이터관리는 관리자 전용(history.html 이 막는다) — 직원에게는 띠를 보기만 하게 한다(2026-10-14).
    // 1b(2026-10-16): 같은 탭에서 연다(이동 전 저장은 공통 상단바가 기다린다). 1c: 해시 형식 통일(옛 #forecast-today 도 계속 읽는다).
    el.addEventListener('click', () => { if (isAdmin()) goTo('history.html#tab=forecast&fview=today'); });

    // 로그인·Firebase 준비가 끝나기 전에 읽으면 실패한다 — 준비될 때까지 기다린다.
    // (대시보드는 로그인 화면이 먼저 뜨는 경우가 있어, 바로 읽으면 permission-denied 가 난다)
    const ready = await waitForAuth();
    if (!ready) return;                       // 로그인하지 않은 채 그대로 두면 띠는 숨겨진 상태로 남는다

    // 저장해 둔 예정 물량까지 실어야 데이터관리의 '오늘 현황'과 같은 계획으로 계산된다
    try {
        // 미발 이력도 — 입고일 오전엔 국내배송 계획에 미발이 더해진다(업무 예상 '오늘 현황'과 같게)
        // 보정 계획(지난 스냅샷)도 — 업무 예상 '오늘 현황'과 같은 계획(못 읽으면 보정 전)
        await Promise.all([fetchDashboardHistoryData(), fetchPlannedData(), ensureMibalHistory(), ensureCorrectCtx()]);   // 이력은 최근 100일만(대시보드 전용 경로)
    } catch (e) { console.warn('[today-progress] 자료 로드 실패:', e); }
    loaded = true;
    render();

    // 오늘 업무 기록은 별도 실시간 구독으로 조금 늦게 도착한다.
    // 처음 한 번만 그리면 그 사이에 '아직 시작된 업무 없음'이 떠 버리므로,
    // 초반 몇 초 동안 몇 번 더 그려 준다.
    [1500, 4000, 8000, 15000].forEach(ms => setTimeout(render, ms));

    clearInterval(timer);
    timer = setInterval(render, 60000);

    // 보정 계획 사본이 새로 실리면(날짜가 바뀌어 다시 읽은 경우 등 — ui-history-prediction.js redrawAfterCorrectCtx) 다시 그린다
    window.addEventListener('forecast-correction-ready', () => { try { render(); } catch (e) {} });

    // 업무 시작·종료가 반영되면 바로 다시 그린다
    document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });
};

/** 다른 화면에서 값이 바뀌었을 때 즉시 갱신하고 싶을 때 */
export const refreshTodayProgressStrip = () => { try { render(); } catch (e) {} };

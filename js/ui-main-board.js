// === js/ui-main-board.js ===
import { formatTimeTo24H, formatDuration, calcTotalPauseMinutes, getTodayDateString, isMemberActiveOn, getCurrentTime, escapeHtml } from './utils.js?v=a4954994ca3e-a6b412f1';
import * as State from './state.js?v=c7f5fc984ef9-a2ce38c0';
import { leaveTypeLabel } from './state.js?v=c7f5fc984ef9-a2ce38c0';
import { leaveNthLabel } from './ui-modals.js?v=d22748204128-57f42e5c';
import { onLeaveScheduleChanged } from './leave-schedule-sync.js?v=152edbc1d09a-ab7817f6';
import { getLeaveDisplayLabel } from './ui-main-utils.js?v=7349ece8f4a4-e67d1f87';
import { myWorkState, recentTasksFor } from './lib/my-work.js?v=470ecb003aaf-1a1aebb7';
import { isLeaveActiveAt, isLeavePendingAt } from './lib/leave-timing.js?v=56494f977986-82fd27e6';
import { isRefillTask, refillAllowed, refillProgressText, refillProgressTone, syncRefillDash } from './refill-dash.js?v=7c6d688b9084-5325a933';
import { isLocRecTask, locRecAllowed, syncLocRecDash } from './locrec-dash.js?v=f4c0b01cb613-50f7cb12';
import { isReworkTask, reworkAllowed } from './rework-dash.js?v=60b25826433e-19b79ad6';   // 상품재작업 매니저(2026-12-03) — 연결 업무는 ReworkSettings.taskId
import { TASK, tName, isT } from './task-names.js?v=33eb5ccd69bc-26ab8ff7';
import { can } from './lib/perm.js?v=394805d3f0f2-7ac181cd';
import { STAFF_SALE_TASK } from './lib/feature-catalog.js?v=199071ddc1b7-6ac2ce91';
import { setupQuickMenu } from './quick-menu.js?v=b9cdc6f7ad77-60f803ff';
import { setupPullRefresh } from './pull-refresh.js?v=daa0d8ec2d56-c48c56b1';

// ===== 업무현황 카드 커버플로우(coverflow) 컨트롤러 =====
// 가운데 업무 카드 1개만 크고 선명하게, 양옆 카드는 작고 흐리게 뒤로 물러남.
// - 자동 롤링 없음(수동만): 좌우 화살표/하단 점/양옆 카드 클릭으로 이동, 클릭한 카드가 가운데로
// - _cfIndex(가운데 카드 위치)는 30초 전체 재렌더에도 유지
// - v4.5: 공통업무/그 외 업무 두 줄로 분리 — rowId('common'|'other')별로 독립 상태 유지
let _cfIndex = { common: 0, other: 0 };
let _cfResizeBound = false;

function _cfCards(rowId) {
    const stage = document.getElementById(`task-coverflow-${rowId}`);
    return stage ? Array.from(stage.querySelectorAll(':scope > .cf-card')) : [];
}

function _cfLayout(rowId) {
    const stage = document.getElementById(`task-coverflow-${rowId}`);
    if (!stage) return;
    const cards = _cfCards(rowId);
    const n = cards.length;
    if (n === 0) return;
    _cfIndex[rowId] = Math.max(0, Math.min(_cfIndex[rowId] || 0, n - 1));

    const W = stage.clientWidth || 1;
    // 가운데 카드 폭 — 휴대폰(화면 폭 768px 이하)만 무대에 맞춤, 데스크톱은 기존 식 그대로.
    //   분기는 화면 기준이어야 한다: 데스크톱에서도 사이드바·그리드 때문에 무대 폭 W 가 480 아래로 자주 내려감(리뷰 2026-10-12)
    //   데스크톱도 무대보다 넓어지면 잘린다(1024px 대에서 260px 하한이 무대 폭을 넘었음) — 무대 폭 - 96 을 넘지 않게 한다.
    // 휴대폰은 양옆 여백을 24px 로 줄여 가운데 카드를 넓힌다(2026-10-26) — 좁은 폰에서 인원 이름·시작·휴식이 한 줄에 들어가게.
    //   좌우 화살표는 무대 바깥 여백으로 뺐다(style.css .task-carousel-arrow.prev/.next, 휴대폰만) — 카드와 겹치지 않는다.
    const fit = Math.max(200, W - (window.matchMedia('(max-width: 768px)').matches ? 24 : 96));
    const cw = window.matchMedia('(max-width: 768px)').matches ? fit : Math.min(440, Math.max(260, W * 0.42), fit);
    cards.forEach((card, i) => {
        card.style.width = cw + 'px';
        const off = i - _cfIndex[rowId];
        const a = Math.abs(off);
        const tx = off * (cw * 0.5);
        const sc = off === 0 ? 1 : (a === 1 ? 0.84 : 0.7);
        const op = off === 0 ? 1 : (a === 1 ? 0.5 : 0.24);
        const bl = off === 0 ? 0 : (a === 1 ? 1.5 : 3);
        card.style.transform = `translate(-50%,-50%) translateX(${tx}px) scale(${sc})`;
        card.style.opacity = a >= 3 ? 0 : op;
        card.style.filter = bl ? `blur(${bl}px)` : 'none';
        card.style.zIndex = String(100 - a);
        card.style.pointerEvents = a >= 3 ? 'none' : 'auto';
        card.style.cursor = off === 0 ? '' : 'pointer';
        card.classList.toggle('is-center', off === 0);
    });

    const dotsWrap = document.getElementById(`task-cf-dots-${rowId}`);
    if (dotsWrap) Array.from(dotsWrap.children).forEach((d, i) => d.classList.toggle('on', i === _cfIndex[rowId]));

    const container = document.getElementById(`task-carousel-${rowId}`);
    if (container) {
        const show = n > 1;
        const prev = container.querySelector('.task-carousel-arrow.prev');
        const next = container.querySelector('.task-carousel-arrow.next');
        if (prev) prev.hidden = !show;
        if (next) next.hidden = !show;
    }
}

function _cfGo(rowId, i) {
    const n = _cfCards(rowId).length;
    if (n === 0) return;
    _cfIndex[rowId] = ((i % n) + n) % n;
    _cfLayout(rowId);
}

function mountTaskCarousel(rowId) {
    const container = document.getElementById(`task-carousel-${rowId}`);
    const stage = document.getElementById(`task-coverflow-${rowId}`);
    if (!container || !stage) return;
    const cards = _cfCards(rowId);
    const n = cards.length;

    if (_cfIndex[rowId] >= n) _cfIndex[rowId] = Math.max(0, n - 1); // 재렌더로 카드 수 변동 시 보정

    // 하단 점 인디케이터
    const dotsWrap = document.getElementById(`task-cf-dots-${rowId}`);
    if (dotsWrap) {
        dotsWrap.innerHTML = '';
        for (let i = 0; i < n; i++) {
            const d = document.createElement('button');
            d.type = 'button';
            d.className = 'task-cf-dot';
            d.setAttribute('aria-label', `${i + 1}번 업무로 이동`);
            d.addEventListener('click', () => _cfGo(rowId, i));
            dotsWrap.appendChild(d);
        }
    }

    // 좌우 화살표
    const prev = container.querySelector('.task-carousel-arrow.prev');
    const next = container.querySelector('.task-carousel-arrow.next');
    if (prev) prev.onclick = () => _cfGo(rowId, _cfIndex[rowId] - 1);
    if (next) next.onclick = () => _cfGo(rowId, _cfIndex[rowId] + 1);

    // 가운데가 아닌 카드를 클릭하면 그 카드를 가운데로 (버튼 동작은 막고 포커스만)
    // 캡처 단계에서 처리해 task-status-board의 위임 클릭보다 먼저 가로챈다.
    stage.addEventListener('click', (e) => {
        const card = e.target.closest('.cf-card');
        if (!card) return;
        const idx = _cfCards(rowId).indexOf(card);
        if (idx !== -1 && idx !== _cfIndex[rowId]) {
            e.preventDefault();
            e.stopPropagation();
            _cfGo(rowId, idx);
        }
    }, true);

    // 모바일 손가락 좌우 스와이프로 카드 넘기기 (세로 스크롤은 유지)
    let _sx = 0, _sy = 0, _st = 0;
    stage.addEventListener('touchstart', (e) => {
        if (e.touches.length !== 1) return;
        _sx = e.touches[0].clientX;
        _sy = e.touches[0].clientY;
        _st = Date.now();
    }, { passive: true });
    stage.addEventListener('touchend', (e) => {
        const t = e.changedTouches[0];
        if (!t) return;
        const dx = t.clientX - _sx;
        const dy = t.clientY - _sy;
        const dt = Date.now() - _st;
        // 가로 이동이 충분하고(40px+) 세로보다 우세하며 빠른 제스처일 때만 스와이프로 처리
        if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.3 && dt < 800) {
            e.preventDefault(); // 스와이프 직후 클릭(카드 포커스) 발생 방지
            if (dx < 0) _cfGo(rowId, _cfIndex[rowId] + 1); // 왼쪽으로 밀면 다음
            else _cfGo(rowId, _cfIndex[rowId] - 1);        // 오른쪽으로 밀면 이전
        }
    }, { passive: false });

    _cfLayout(rowId);

    if (!_cfResizeBound) {
        _cfResizeBound = true;
        window.addEventListener('resize', () => { _cfLayout('common'); _cfLayout('other'); });
    }
}

export const renderAttendanceToggle = (appState) => {
    const currentUser = appState.currentUser;
    if (!currentUser) return;

    const attendance = appState.dailyAttendance?.[currentUser];
    const status = attendance?.status;
    const isClockedIn = status === 'active';
    const isReturned = status === 'returned';

    const pcToggle = document.getElementById('pc-attendance-checkbox');
    const mobileToggle = document.getElementById('mobile-attendance-checkbox');
    const pcCancelBtn = document.getElementById('pc-clock-out-cancel-btn');
    const mobileCancelBtn = document.getElementById('mobile-clock-out-cancel-btn');

    if (pcToggle) pcToggle.checked = isClockedIn;
    if (mobileToggle) mobileToggle.checked = isClockedIn;

    if (pcCancelBtn) pcCancelBtn.classList.toggle('hidden', !isReturned);
    if (mobileCancelBtn) mobileCancelBtn.classList.toggle('hidden', !isReturned);
};

// ===== 대시보드 맨 위 '내 업무' 줄 (UX 개선 1·3번, 2026-10-16) =====
// - 지금 하는 업무의 [휴식/재개][종료] 는 업무 카드와 같은 data-action(pause-/resume-/stop-individual)을 쓴다
//   → listeners-main-board.js 의 handleBoardClick 이 그대로 처리한다(종료는 기존 확인창).
// - 최근 업무 칩 [data-my-start] → 나만 선택된 채 업무 시작 창(listeners-main-board.js).
// - 휴대폰 출근/퇴근 [data-my-act] → 출퇴근 토글과 같은 processClockIn/Out.
// ⚠️ data-act·role=dialog 를 쓰지 않는다(업무마감봇이 [data-act] 와 div[role=dialog] 를 찾는다).
const MY_WORK_RECENT_LIMIT = 5;
const escHtml = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));

export const renderMyWorkBar = (appState) => {
    const bar = document.getElementById('my-work-bar');
    if (!bar) return;
    const me = appState.currentUser || null;
    const { state, record, leave } = myWorkState(me, appState, getCurrentTime());
    if (state === 'none') { bar.classList.add('hidden'); bar.innerHTML = ''; return; }

    const PILL = {
        before:   ['d-pill-mute', '출근 전'],
        idle:     ['d-pill-ok', '대기 중'],
        working:  ['d-pill-accent', '업무 중'],
        paused:   ['d-pill-warn', '휴식 중'],
        returned: ['d-pill-mute', '퇴근 완료'],
        leave:    ['d-pill-mute', `${leaveTypeLabel(leave) || '근태'} 중`],
    };
    const [pillCls, pillText] = PILL[state] || PILL.before;

    let taskHtml = '';
    let actionHtml = '';
    if (record) {
        const pausesJson = escHtml(JSON.stringify(record.pauses || []));
        // 넓은 화면(xl)은 '내 업무' 칸이 좁아(index.html) 업무 이름·시간을 둘째 줄로(order-last + w-full), 버튼은 첫 줄 오른쪽
        taskHtml = `<span class="flex items-center gap-x-3 min-w-0 xl:order-last xl:w-full"><span class="text-sm font-semibold t-1 truncate max-w-[12rem] md:max-w-none xl:max-w-none min-w-0" title="${escHtml(record.task)}">${escHtml(record.task)}</span>
            <span class="text-xs t-2 tabular-nums whitespace-nowrap">${escHtml(formatTimeTo24H(record.startTime))}~
                <span class="ongoing-duration" data-start-time="${escHtml(record.startTime || '')}" data-status="${state === 'paused' ? 'paused' : 'ongoing'}" data-pauses-json="${pausesJson}"></span></span></span>`;
        // 업무 카드와 같은 도형 버튼(재개 ▶ · 휴식 ‖ · 종료 ✕ — 2026-11-25 사용자 요청). 작게(w-6)
        const rid = escHtml(record.id);
        const ico = (d) => `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="w-3.5 h-3.5" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="${d}" /></svg>`;
        const btn = (act, tone, label, d) => `<button type="button" data-action="${act}" data-record-id="${rid}" class="w-6 h-6 flex items-center justify-center d-icobtn ${tone}" title="${label}" aria-label="${label}">${ico(d)}</button>`;
        actionHtml = (state === 'paused'
            ? btn('resume-individual', 'accent', '재개', 'M5.25 5.25l14.25 6.75-14.25 6.75V5.25z')
            : btn('pause-individual', 'warn', '휴식', 'M15.75 5.25v13.5m-7.5-13.5v13.5'))
            + btn('stop-individual', 'risk', '종료', 'M6 18L18 6M6 6l12 12');
    } else if (state === 'before') {
        // 휴대폰은 출퇴근 스위치가 햄버거 메뉴 안에 있어 여기에 버튼을 둔다(PC 는 사이드바 아래 스위치)
        actionHtml = `<button type="button" data-my-act="clock-in" class="md:hidden d-btn d-btn-accent">출근</button>`;
    } else if (state === 'idle') {
        actionHtml = `<button type="button" data-my-act="clock-out" class="md:hidden d-btn">퇴근</button>`;
    }

    // 최근 업무 칩 — 지금 시작할 수 있을 때만(출근 전이면 시작 창의 [출근하고 시작] 으로 이어진다)
    let chipsHtml = '';
    if (state === 'idle' || state === 'before') {
        const taskGroups = State.appConfig?.taskGroups || [];
        const known = new Set([...taskGroups.flatMap(g => (g && g.tasks) || []), ...(State.appConfig?.keyTasks || [])]);
        const recent = recentTasksFor(me, appState.workRecords || [], State.allHistoryData || [], {
            limit: MY_WORK_RECENT_LIMIT,
            today: getTodayDateString(),
            isValid: known.size ? (t => known.has(t)) : undefined,
        });
        const chip = (task) => `<button type="button" data-my-start="${escHtml(task)}" class="d-btn d-btn-sm">${escHtml(task)}</button>`;
        chipsHtml = `
            <div class="mt-2 flex items-center gap-2 overflow-x-auto pb-0.5">
                <span class="text-xs t-2 whitespace-nowrap shrink-0">${recent.length ? '최근 업무' : '업무 시작'}</span>
                ${recent.map(chip).join('')}
                <button type="button" data-my-act="other-task" class="d-btn d-btn-sm t-2">+ 다른 업무</button>
            </div>`;
    }

    // 넓은 화면은 '오늘 진행' 과 한 줄(index.html) — 칸 높이가 맞춰지므로 내용을 가운데로
    bar.innerHTML = `
        <div class="h-full flex flex-col justify-center min-w-0"><div class="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span class="text-[13px] font-semibold t-2 whitespace-nowrap">내 업무</span>
            <span class="${pillCls} text-xs">${escHtml(pillText)}</span>
            ${taskHtml}
            ${actionHtml ? `<div class="ml-auto flex items-center gap-1.5">${actionHtml}</div>` : ''}
        </div>
        ${chipsHtml}</div>`;
    bar.classList.remove('hidden');
};

export const renderRealtimeStatus = (appState, teamGroups = [], keyTasks = [], isMobileTaskViewExpanded = false, isMobileMemberViewExpanded = false) => {

    const memberToggleBtn = document.getElementById('toggle-all-members-mobile');
    if (memberToggleBtn && memberToggleBtn.textContent === '간략히') {
        isMobileMemberViewExpanded = true;
    }

    const currentUserRole = appState.currentUserRole || 'user';
    const currentUserName = appState.currentUser || null;
    
    const taskStatusBoard = document.getElementById('task-status-board');
    const memberStatusBoard = document.getElementById('member-status-board');
    if (!taskStatusBoard || !memberStatusBoard) return;

    taskStatusBoard.innerHTML = '';
    memberStatusBoard.innerHTML = '';

    const dailyLeaves = Array.isArray(appState.dailyOnLeaveMembers) ? appState.dailyOnLeaveMembers : (appState.dailyOnLeaveMembers ? Object.values(appState.dailyOnLeaveMembers) : []);
    const dateLeaves = Array.isArray(appState.dateBasedOnLeaveMembers) ? appState.dateBasedOnLeaveMembers : [];
    const combinedOnLeaveMembers = [...dailyLeaves, ...dateLeaves];
    const nowHHMM = getCurrentTime();
    
    const onLeaveStatusMap = new Map(
        combinedOnLeaveMembers
            .filter(item => isLeaveActiveAt(item, nowHHMM))
            .map(item => [item.member, item])
    );
    const onLeaveMemberNames = new Set(onLeaveStatusMap.keys());

    // ⏰ 예약 근태(아직 시각이 안 된 외출·조퇴) — 카드에 'HH:MM 조퇴 예정' 을 작게 붙이고, 누르면 근태 수정 창
    //    (한 사람에 여러 건이면 가장 이른 것)
    const pendingLeaveMap = new Map();
    dailyLeaves.filter(item => isLeavePendingAt(item, nowHHMM)).forEach(item => {
        const prev = pendingLeaveMap.get(item.member);
        if (!prev || String(item.startTime) < String(prev.startTime)) pendingLeaveMap.set(item.member, item);
    });
    const pendingLeaveHtml = (name) => {
        const p = pendingLeaveMap.get(name);
        if (!p) return '';
        const t = formatTimeTo24H(p.startTime);
        return `<span role="button" data-action="edit-leave-record" data-leave-pending="1" data-member-name="${escapeHtml(name)}"`
            + ` data-leave-type="${escapeHtml(p.type)}" data-start-time="${escapeHtml(p.startTime || '')}" data-end-time="" data-plan-end="${escapeHtml(p.planEnd || '')}" data-start-date="" data-end-date=""`
            + ` class="ms-sub2 text-[10px] mt-0.5 underline cursor-pointer" title="눌러서 근태 수정">${escapeHtml(t)} ${escapeHtml(p.type)} 예정</span>`;
    };

    const baseTasks = keyTasks.length > 0 ? keyTasks : [tName(TASK.domestic), tName(TASK.china), tName(TASK.direct), tName(TASK.fill), '개인담당업무'];

    const ongoingRecords = (appState.workRecords || []).filter(r =>
        (r.status === 'ongoing' || r.status === 'paused') && !onLeaveMemberNames.has(r.member)
    );

    // 카드 정렬 — 1) 본인 진행 업무 → 2) 참여 인원 많은 진행 업무 → 3) 기본 순서
    const allTaskCandidates = [...new Set([...baseTasks, ...ongoingRecords.map(r => r.task)])];

    // task → 고유 참여 멤버 수
    const taskMemberMap = new Map();
    ongoingRecords.forEach(r => {
        if (!taskMemberMap.has(r.task)) taskMemberMap.set(r.task, new Set());
        taskMemberMap.get(r.task).add(r.member);
    });
    const countOf = (task) => (taskMemberMap.get(task)?.size || 0);

    // 현재 사용자가 진행/휴식 중인 업무
    const userOngoingTasks = new Set(
        currentUserName
            ? ongoingRecords.filter(r => r.member === currentUserName).map(r => r.task)
            : []
    );

    const tier1 = []; // 본인이 진행 중인 업무
    const tier2 = []; // 그 외 진행 중인 업무 (참여 인원 많은 순)
    const tier3 = []; // 진행 없는 기본 업무 (baseTasks 원본 순서 유지)
    allTaskCandidates.forEach(task => {
        if (userOngoingTasks.has(task)) tier1.push(task);
        else if (countOf(task) > 0) tier2.push(task);
        else tier3.push(task);
    });
    tier1.sort((a, b) => countOf(b) - countOf(a));
    tier2.sort((a, b) => countOf(b) - countOf(a));

    const tasksToRender = [...tier1, ...tier2, ...tier3];

    // v4.5: 공통업무 vs 그 외 업무(담당/기타/남직원/관리 등) 두 줄로 분리
    // taskGroups(관리자 설정)에서 이름이 '공통'인 그룹의 업무만 위쪽 줄, 나머지는 전부 아래 줄로.
    const taskGroups = State.appConfig?.taskGroups || [];
    const commonGroup = taskGroups.find(g => g && g.name === '공통');
    const commonTaskSet = new Set(commonGroup?.tasks || []);
    const commonTasksToRender = tasksToRender.filter(task => commonTaskSet.has(task));
    const otherTasksToRender = tasksToRender.filter(task => !commonTaskSet.has(task));

    // '채우기' 업무 카드의 [지시서] 버튼·진행률 — 기능 location.refill 이 있을 때만(js/refill-dash.js)
    const showRefill = refillAllowed() && tasksToRender.some(isRefillTask);
    const refillProgHtml = () => `<span data-refill-progress data-tone="${escapeHtml(refillProgressTone())}" class="refill-dash-prog">${escapeHtml(refillProgressText())}</span>`;
    // '로케이션 동선관리' 업무 카드의 [변경추천] 버튼 — 기능 location.locrec 이 있을 때만. 진행률 없음, 누를 때만 표를 읽는다(js/locrec-dash.js)
    const showLocRec = locRecAllowed() && tasksToRender.some(isLocRecTask);
    // '교환반품' 업무 카드의 [스캔] 버튼 → 교환반품 스캔 화면(return-scan.html — 입고·불량 한 화면, 마지막에 고른 쪽으로 열림). 기능 dash.defect 가 있을 때만(2026-12-14)
    const showDefect = can(State.appState && State.appState.perm, 'dash.defect');
    const isDefectTask = (task) => showDefect && isT(task, TASK.return);
    // '직원출고' 업무 카드의 [직원출고 정리] 버튼 → staff-sale.html. 기능 dash.staffSale 이 있을 때만(2026-12-24)
    const isStaffSaleTask = (task) => can(State.appState && State.appState.perm, 'dash.staffSale') && isT(task, STAFF_SALE_TASK);

    // 업무 카드 1개 생성 (공통/그외 두 줄에서 공용으로 사용)
    const buildTaskCard = (task) => {
        const card = document.createElement('div');
        const groupRecords = ongoingRecords.filter(r => r.task === task);
        const isCurrentUserWorkingOnThisTask = groupRecords.some(r => r.member === currentUserName);
        const isPaused = groupRecords.length > 0 && groupRecords.every(r => r.status === 'paused');
        const isOngoing = groupRecords.some(r => r.status === 'ongoing');
        const mobileVisibilityClass = 'flex'; // 캐러셀: 모든 카드를 트랙에 포함하고 롤링으로 노출 제한

        if (groupRecords.length > 0) {
            const firstRecord = groupRecords[0];
            const headTone = isPaused ? 'is-paused' : 'is-on';   // 색은 css/dash-d.css (tc-head)

            card.className = `${mobileVisibilityClass} flex-col min-h-[280px] d-card-inner ${isPaused ? 'is-paused' : ''} overflow-hidden cursor-pointer`;
            card.dataset.task = task;
            card.dataset.groupId = firstRecord.groupId;

            let membersHtml = '<div class="p-2 overflow-y-auto max-h-48 space-y-1 flex-grow">';
            groupRecords.sort((a,b) => (a.startTime || '').localeCompare(b.startTime || '')).forEach(rec => {
                const isRecPaused = rec.status === 'paused';
                const pauseMin = calcTotalPauseMinutes(rec.pauses);
                // 인원 줄 휴식 표시는 짧게 '(휴31분)'(1시간 넘어도 분으로 — '(휴91분)') — 좁은 카드에서도 시작 시각과 한 줄에 들어가게(2026-10-26)
                const memberPauseText = pauseMin > 0 ? `<span class="text-[11px] tc-sub ml-0.5">(휴${Math.round(pauseMin)}분)</span>` : '';

                membersHtml += `
                    <div class="flex flex-wrap items-center justify-between gap-y-1 p-2 tc-member member-row">
                        <div class="flex items-start gap-2 overflow-hidden flex-1 text-sm" style="min-width:min(100%, calc(${Array.from(String(rec.member || '')).length} * 0.92em + 16px))" title="${escapeHtml(rec.member)}"><!-- 이름 글자 수만큼은 늘 보이게(카드 폭까지) — 버튼과 한 줄에 안 들어가면 버튼이 아래 줄로(2026-10-26, 모바일에서 '김…' 으로 잘리던 문제) -->
                            <div class="w-2 h-2 shrink-0 rounded-full ${isRecPaused ? 'd-dot-paused' : 'd-dot-on'} mt-1.5"></div>
                            <div class="flex flex-col min-w-0">
                                <span class="tc-name text-sm truncate" title="${escapeHtml(rec.member)}">${escapeHtml(rec.member)}</span>
                                <span class="text-[11px] tc-sub truncate"><!-- 한 줄 유지(두 줄로 나누면 카드에 보이는 인원 수가 줄어든다 — 2026-10-26 되돌림) -->
                                    (${escapeHtml(formatTimeTo24H(rec.startTime))})${memberPauseText}
                                </span>
                            </div>
                        </div>
                        <div class="flex gap-0.5 shrink-0 member-actions ml-auto pl-1">
                            ${isRecPaused 
                                ? `<button data-action="resume-individual" data-record-id="${escapeHtml(rec.id)}" class="w-7 h-7 flex items-center justify-center d-icobtn accent" title="재개"><svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="w-4 h-4"><path stroke-linecap="round" stroke-linejoin="round" d="M5.25 5.25l14.25 6.75-14.25 6.75V5.25z" /></svg></button>`
                                : `<button data-action="pause-individual" data-record-id="${escapeHtml(rec.id)}" class="w-7 h-7 flex items-center justify-center d-icobtn warn" title="정지"><svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="w-4 h-4"><path stroke-linecap="round" stroke-linejoin="round" d="M15.75 5.25v13.5m-7.5-13.5v13.5" /></svg></button>`
                            }
                            <button data-action="stop-individual" data-record-id="${escapeHtml(rec.id)}" class="w-7 h-7 flex items-center justify-center d-icobtn risk" title="종료"><svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="w-4 h-4"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" /></svg></button>
                            <button data-action="edit-individual-start-time" data-record-id="${escapeHtml(rec.id)}" data-current-start-time="${escapeHtml(rec.startTime || '')}" class="w-7 h-7 flex items-center justify-center d-icobtn" title="시작시간 수정"><svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="w-3.5 h-3.5"><path stroke-linecap="round" stroke-linejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" /></svg></button>
                        </div>
                    </div>`;
            });
            membersHtml += '</div>';

            const earliestStartTime = groupRecords.reduce((earliest, current) => ((current.startTime && (!earliest || current.startTime < earliest)) ? current.startTime : earliest), null);
            const representativeRecord = groupRecords.find(r => r.startTime === earliestStartTime) || groupRecords[0];
            const pausesJson = escapeHtml(JSON.stringify(representativeRecord.pauses || []));   // 속성 안 — 휴식 기록 글자에 따옴표가 있어도 깨지지 않게
            const totalPauseMinutes = calcTotalPauseMinutes(representativeRecord.pauses);
            const pauseDisplay = totalPauseMinutes > 0 ? `<span class="text-[11px] tc-sub font-normal ml-1">(전체휴식: ${escapeHtml(formatDuration(totalPauseMinutes))})</span>` : '';

            let specialButtonHtml = '';
            if (isT(task, TASK.sample)) {
                specialButtonHtml = `
                    <div class="px-3 pt-3 pb-3 shrink-0 border-b d-line">
                        <button data-action="open-inspection" class="w-full d-btn d-btn-accent flex justify-center items-center gap-1">
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="w-5 h-5"><path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" /></svg>
                            정밀검수 매니저 열기
                        </button>
                    </div>
                `;
            } else if (isT(task, TASK.full)) {
                specialButtonHtml = `
                    <div class="px-3 pt-3 pb-3 shrink-0 border-b d-line">
                        <button data-action="open-total-inspection" class="w-full d-btn d-btn-accent flex justify-center items-center gap-1">
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="w-5 h-5"><path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" /></svg>
                            전량검수 창 열기
                        </button>
                    </div>
                `;
            } else if (showRefill && isRefillTask(task)) {
                specialButtonHtml = `
                    <div class="px-3 pt-3 pb-3 shrink-0 border-b d-line">
                        <button type="button" data-action="open-refill" class="w-full d-btn d-btn-accent flex justify-center items-center gap-1" title="채우기 지시서 열기">
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="w-5 h-5"><path stroke-linecap="round" stroke-linejoin="round" d="M9 12h3.75M9 15h3.75M9 18h3.75m3 .75H18a2.25 2.25 0 002.25-2.25V6.108c0-1.135-.845-2.098-1.976-2.192a48.424 48.424 0 00-1.123-.08m-5.801 0c-.065.21-.1.433-.1.664 0 .414.336.75.75.75h4.5a.75.75 0 00.75-.75 2.25 2.25 0 00-.1-.664m-5.8 0A2.251 2.251 0 0113.5 2.25H15c1.012 0 1.867.668 2.15 1.586m-5.8 0c-.376.023-.75.05-1.124.08C9.095 4.01 8.25 4.973 8.25 6.108V8.25m0 0H4.875c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V9.375c0-.621-.504-1.125-1.125-1.125H8.25z" /></svg>
                            지시서 ${refillProgHtml()}
                        </button>
                    </div>
                `;
            } else if (showLocRec && isLocRecTask(task)) {
                specialButtonHtml = `
                    <div class="px-3 pt-3 pb-3 shrink-0 border-b d-line">
                        <button type="button" data-action="open-locrec" class="w-full d-btn d-btn-accent flex justify-center items-center gap-1" title="로케이션 변경 추천 표 열기">
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="w-5 h-5"><path stroke-linecap="round" stroke-linejoin="round" d="M7.5 21L3 16.5m0 0L7.5 12M3 16.5h13.5m0-13.5L21 7.5m0 0L16.5 12M21 7.5H7.5" /></svg>
                            변경추천
                        </button>
                    </div>
                `;
            } else if (isDefectTask(task)) {
                // [스캔](2026-12-14) — 교환반품 스캔 화면(return-scan.html, 입고·불량은 화면 위에서 고름). 권한 dash.defect
                specialButtonHtml = `
                    <div class="px-3 pt-3 pb-3 shrink-0 border-b d-line">
                        <button type="button" data-action="open-return-scan" class="w-full d-btn d-btn-accent flex justify-center items-center gap-1" title="교환반품 스캔(입고·불량) 화면 열기">
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="w-5 h-5"><path stroke-linecap="round" stroke-linejoin="round" d="M4 8V5h3M17 5h3v3M20 16v3h-3M7 19H4v-3M8 12h8" /></svg>
                            스캔
                        </button>
                    </div>
                `;
            } else if (reworkAllowed() && isReworkTask(task)) {   // 권한 먼저 — 권한 없는 직원은 설정을 읽지 않는다
                specialButtonHtml = `
                    <div class="px-3 pt-3 pb-3 shrink-0 border-b d-line">
                        <button type="button" data-action="open-rework" class="w-full d-btn d-btn-accent flex justify-center items-center gap-1" title="상품재작업 매니저 열기">
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="w-5 h-5"><path stroke-linecap="round" stroke-linejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99" /></svg>
                            재작업 창 열기
                        </button>
                    </div>
                `;
            } else if (isStaffSaleTask(task)) {   // 직원출고(2026-12-24) — 구매자·금액 정리 화면
                specialButtonHtml = `
                    <div class="px-3 pt-3 pb-3 shrink-0 border-b d-line">
                        <button type="button" data-action="open-staff-sale" class="w-full d-btn d-btn-accent flex justify-center items-center gap-1" title="직원이 산 상품과 금액을 정리합니다">직원출고 정리</button>
                    </div>
                `;
            }

            card.innerHTML = `
                <div class="px-4 py-3 tc-head ${headTone} border-b flex justify-between items-start gap-2 shrink-0">
                    <div class="min-w-0">
                        <h3 class="tc-title text-lg tracking-tight">${escapeHtml(task)}</h3>
                        <div class="text-[11px] tc-time mt-1 group-time-display cursor-pointer" data-action="edit-group-start-time" data-group-id="${escapeHtml(firstRecord.groupId)}" data-current-start-time="${escapeHtml(earliestStartTime || '')}" title="그룹 시작시간 수정">
                            시작: ${escapeHtml(formatTimeTo24H(earliestStartTime))}
                            <span class="ongoing-duration ml-1" data-start-time="${escapeHtml(earliestStartTime || '')}" data-status="${isOngoing ? 'ongoing' : 'paused'}" data-pauses-json="${pausesJson}"></span>
                            ${pauseDisplay}
                        </div>
                    </div>
                    <span class="${isPaused ? 'd-pill-warn' : 'd-pill-accent'} text-xs shrink-0">${groupRecords.length}명 참여</span>
                </div>
                ${specialButtonHtml}
                ${membersHtml}
                <div class="p-3 border-t d-line flex gap-2 shrink-0 card-actions">
                    <button data-task="${escapeHtml(task)}" class="${isPaused ? 'resume-work-group-btn d-btn d-btn-accent' : 'pause-work-group-btn d-btn'} flex-1 flex justify-center items-center gap-1">${isPaused ? '전체재개' : '전체정지'}</button>
                    <button data-task="${escapeHtml(task)}" class="stop-work-group-btn d-btn d-btn-risk flex-1 flex justify-center items-center gap-1">전체종료</button>
                </div>
            `;
        } else {
            card.className = `${mobileVisibilityClass} flex-col justify-center items-center min-h-[280px] tc-empty cursor-pointer group`;
            card.dataset.action = 'start-task';
            card.dataset.task = task;
            card.innerHTML = `
                <div class="w-14 h-14 rounded-full tc-plus flex items-center justify-center mb-4 text-2xl font-light">+</div>
                <h3 class="tc-empty-title text-lg">${escapeHtml(task)} 시작</h3>
                <p class="text-xs tc-empty-sub mt-2 font-medium">클릭하여 인원 선택</p>
                ${showRefill && isRefillTask(task)
                    ? `<button type="button" data-action="open-refill" class="mt-3 d-btn d-btn-sm d-btn-accent flex items-center gap-1" title="채우기 지시서 열기">지시서 ${refillProgHtml()}</button>`
                    : ''}
                ${showLocRec && isLocRecTask(task)
                    ? `<button type="button" data-action="open-locrec" class="mt-3 d-btn d-btn-sm d-btn-accent flex items-center gap-1" title="로케이션 변경 추천 표 열기">변경추천</button>`
                    : ''}
                ${isT(task, TASK.full)
                    ? `<button type="button" data-action="open-total-inspection" class="mt-3 d-btn d-btn-sm d-btn-accent flex items-center gap-1" title="업무를 시작하지 않아도 전량검수 창을 엽니다">전량검수 창</button>`
                    : ''}
                ${isDefectTask(task)
                    ? `<button type="button" data-action="open-return-scan" class="mt-3 d-btn d-btn-sm d-btn-accent flex items-center gap-1" title="업무를 시작하지 않아도 교환반품 스캔(입고·불량) 화면을 엽니다">스캔</button>`
                    : ''}
                ${reworkAllowed() && isReworkTask(task)
                    ? `<button type="button" data-action="open-rework" class="mt-3 d-btn d-btn-sm d-btn-accent flex items-center gap-1" title="업무를 시작하지 않아도 재작업 창을 엽니다">재작업 창</button>`
                    : ''}
                ${isStaffSaleTask(task)
                    ? `<button type="button" data-action="open-staff-sale" class="mt-3 d-btn d-btn-sm d-btn-accent flex items-center gap-1" title="업무를 시작하지 않아도 직원출고 정리 화면을 엽니다">직원출고 정리</button>`
                    : ''}
            `;
        }
        card.classList.add('cf-card'); // 커버플로우 카드 (className 할당 이후에 추가)
        return card;
    };

    const buildOtherTaskCard = () => {
        const otherTaskCard = document.createElement('div');
        otherTaskCard.className = `flex flex-col justify-center items-center min-h-[280px] tc-empty cursor-pointer group`;
        otherTaskCard.classList.add('cf-card');
        otherTaskCard.dataset.action = 'other';
        otherTaskCard.innerHTML = `
            <div class="w-14 h-14 rounded-full tc-plus flex items-center justify-center mb-4 text-xl">
                <svg xmlns="http://www.w3.org/2000/svg" class="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8"><path stroke-linecap="round" stroke-linejoin="round" d="M12 5v14M5 12h14" /></svg>
            </div>
            <h3 class="tc-empty-title text-lg">기타 업무</h3>
            <p class="text-xs tc-empty-sub mt-2 font-medium">새로운 업무 만들기</p>
        `;
        return otherTaskCard;
    };

    // 커버플로우 한 줄(row) 생성 — rowId별 독립 DOM/상태('common'|'other')
    const buildCarouselRow = (rowId, label, tasks, appendOtherCard) => {
        const rowWrap = document.createElement('div');
        rowWrap.className = 'task-carousel-row';

        const rowLabel = document.createElement('div');
        rowLabel.className = 'task-row-label';
        rowLabel.textContent = label;
        rowWrap.appendChild(rowLabel);

        const presetTaskContainer = document.createElement('div');
        presetTaskContainer.className = 'task-carousel relative';
        presetTaskContainer.id = `task-carousel-${rowId}`;
        presetTaskContainer.innerHTML = `
            <button type="button" class="task-carousel-arrow prev" aria-label="이전 업무" hidden>
                <svg xmlns="http://www.w3.org/2000/svg" class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5"><path stroke-linecap="round" stroke-linejoin="round" d="M15 19l-7-7 7-7"/></svg>
            </button>
            <button type="button" class="task-carousel-arrow next" aria-label="다음 업무" hidden>
                <svg xmlns="http://www.w3.org/2000/svg" class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5"><path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7"/></svg>
            </button>`;

        const presetGrid = document.createElement('div');
        presetGrid.className = 'task-coverflow';
        presetGrid.id = `task-coverflow-${rowId}`;

        tasks.forEach(task => presetGrid.appendChild(buildTaskCard(task)));
        if (appendOtherCard) presetGrid.appendChild(buildOtherTaskCard());

        if (presetGrid.children.length === 0) {
            const emptyNote = document.createElement('div');
            emptyNote.className = 'task-row-empty';
            emptyNote.textContent = '표시할 업무가 없습니다.';
            presetGrid.appendChild(emptyNote);
        }

        presetTaskContainer.appendChild(presetGrid);
        rowWrap.appendChild(presetTaskContainer);

        const cfDots = document.createElement('div');
        cfDots.className = 'task-cf-dots';
        cfDots.id = `task-cf-dots-${rowId}`;
        rowWrap.appendChild(cfDots);

        return rowWrap;
    };

    const carouselStack = document.createElement('div');
    carouselStack.className = 'task-carousel-stack';
    carouselStack.appendChild(buildCarouselRow('common', '공통업무', commonTasksToRender, false));
    carouselStack.appendChild(buildCarouselRow('other', '그 외 업무', otherTasksToRender, true));

    // ── 우측 빠른시작 리스트: 진행중 업무(이름카드, 공통/그외 두 줄) + 기타 업무 ──
    const quickList = document.createElement('div');
    quickList.className = 'task-quick-list';
    const ongoingTasks = [...tier1, ...tier2]; // 진행 중인 업무 (본인 → 참여 많은 순)
    const ongoingCommon = ongoingTasks.filter(task => commonTaskSet.has(task));
    const ongoingOther = ongoingTasks.filter(task => !commonTaskSet.has(task));

    // 빠른시작 항목 1개 HTML (커버플로우 카드 클릭과 동일한 data-cf-focus 위임)
    const buildQuickItem = (task) => {
        const grp = ongoingRecords.filter(r => r.task === task);
        const cnt = new Set(grp.map(r => r.member)).size;
        const paused = grp.length > 0 && grp.every(r => r.status === 'paused');
        return `
            <div class="task-quick-card" data-cf-focus="${escapeHtml(task)}" title="'${escapeHtml(task)}' 업무 카드 보기">
                <span class="task-quick-dot ${paused ? 'is-paused' : 'is-on'}"></span>
                <span class="task-quick-name">${escapeHtml(task)}</span>
                <span class="task-quick-badge">${escapeHtml(cnt)}</span>
            </div>`;
    };

    let quickHtml = `<div class="task-quick-title">공통업무</div>`;
    quickHtml += ongoingCommon.length > 0
        ? ongoingCommon.map(buildQuickItem).join('')
        : `<div class="task-quick-empty">진행 중인 공통업무가 없습니다</div>`;

    quickHtml += `<div class="task-quick-title task-quick-title-second">그 외 업무</div>`;
    quickHtml += ongoingOther.length > 0
        ? ongoingOther.map(buildQuickItem).join('')
        : `<div class="task-quick-empty">진행 중인 업무가 없습니다</div>`;

    // 기타 업무(새 업무 시작) — data-action="other" 위임 핸들러 재사용
    quickHtml += `
        <div class="task-quick-card task-quick-other" data-action="other" title="새 업무 시작">
            <span class="task-quick-plus">+</span>
            <span class="task-quick-name">기타 업무</span>
        </div>`;
    quickList.innerHTML = quickHtml;

    // 진행중 항목 클릭 → 해당 업무가 속한 줄(공통/그외)의 커버플로우에서 그 업무 카드를 가운데로
    quickList.addEventListener('click', (e) => {
        const item = e.target.closest('[data-cf-focus]');
        if (!item) return;
        const task = item.dataset.cfFocus;
        const rowId = commonTaskSet.has(task) ? 'common' : 'other';
        const idx = _cfCards(rowId).findIndex(c => c.dataset.task === task);
        if (idx >= 0) _cfGo(rowId, idx);
    });

    // ── 좌(커버플로우 두 줄) + 우(빠른시작) 레이아웃 ──
    const boardLayout = document.createElement('div');
    boardLayout.className = 'task-board-layout';
    boardLayout.appendChild(carouselStack);
    boardLayout.appendChild(quickList);

    taskStatusBoard.appendChild(boardLayout);

    mountTaskCarousel('common');
    mountTaskCarousel('other');
    // 채우기 카드가 있을 때만 지시서 구독(없어지면 끊는다 — 문서에 엑셀이 들어 있어 읽기를 아낀다)
    syncRefillDash(showRefill);
    // 동선관리 카드가 사라졌는데 변경 추천 창이 열려 있으면 닫는다(창이 닫히면 구독도 끊긴다)
    syncLocRecDash(showLocRec);

    const allMembersContainer = document.createElement('div');
    allMembersContainer.id = 'all-members-container';
    if (isMobileMemberViewExpanded) allMembersContainer.classList.add('mobile-expanded');
    
    allMembersContainer.innerHTML = ``;

    const ongoingMembers = new Set(ongoingRecords.filter(r => r.status === 'ongoing').map(r => r.member));
    const pausedMembers = new Set(ongoingRecords.filter(r => r.status === 'paused').map(r => r.member));
    const workingMembersMap = new Map(ongoingRecords.map(r => [r.member, r.task]));

    const orderedTeamGroups = [
        teamGroups.find(g => g.name === '관리'), teamGroups.find(g => g.name === '공통파트'), teamGroups.find(g => g.name === '담당파트'), teamGroups.find(g => g.name === '제작파트')
    ].filter(Boolean);

    orderedTeamGroups.forEach(group => {
        const groupContainer = document.createElement('div');
        groupContainer.className = 'mb-6';
        groupContainer.innerHTML = `<div class="flex items-center gap-2 mb-3 hidden md:flex"><h4 class="text-[12.5px] ms-group-title">${escapeHtml(group.name)}</h4><div class="h-px d-rule flex-grow"></div></div>`;
        const groupGrid = document.createElement('div');
        groupGrid.className = 'flex flex-wrap gap-2.5';
        
        [...new Set(group.members)].forEach(member => {
            if (!isMemberActiveOn(member, null, State.appConfig)) return; // 🚪 퇴사자(오늘 기준 비활성) 제외
            const card = document.createElement('button');
            const leaveInfo = onLeaveStatusMap.get(member);
            const isOnLeave = !!leaveInfo;
            const isWorking = ongoingMembers.has(member) || pausedMembers.has(member);
            
            const attendance = appState.dailyAttendance?.[member];
            const isClockedIn = attendance && attendance.status === 'active';
            const isReturned = attendance && attendance.status === 'returned';
            
            const isSelf = (member === currentUserName);
            const visibilityClass = (isSelf || isMobileMemberViewExpanded) ? 'flex' : 'hidden md:flex mobile-member-hidden';
            
            card.className = `ms-card p-2 text-center min-h-[76px] ${visibilityClass} ${isSelf ? 'w-full md:w-[110px]' : 'w-[110px]'} flex-col justify-center`;
            card.dataset.memberName = member;

            if (isOnLeave) {
                card.dataset.action = 'member-toggle-leave'; 
                card.dataset.leaveType = leaveInfo.type; 
                card.dataset.startTime = leaveInfo.startTime || ''; 
                card.dataset.startDate = leaveInfo.startDate || ''; 
                card.dataset.endTime = leaveInfo.endTime || ''; 
                card.dataset.endDate = leaveInfo.endDate || '';
                
                card.className += ' ms-leave';
                if (currentUserRole === 'admin' || isSelf) {
                    card.className += ' cursor-pointer ms-click';
                } else {
                    card.className += ' cursor-not-allowed';
                }
                
                const displayLabel = getLeaveDisplayLabel(member, leaveInfo);
                let detailText = leaveInfo.startTime ? formatTimeTo24H(leaveInfo.startTime) + (leaveInfo.endTime ? ` - ${formatTimeTo24H(leaveInfo.endTime)}` : (leaveInfo.type === '외출' ? (leaveInfo.planEnd ? ` ~ (예상 ${formatTimeTo24H(leaveInfo.planEnd)})` : ' ~') : '')) : (leaveInfo.startDate ? leaveInfo.startDate.substring(5) + (leaveInfo.endDate && leaveInfo.endDate !== leaveInfo.startDate ? ` ~ ${leaveInfo.endDate.substring(5)}` : '') : '');
                
                card.innerHTML = `<div class="ms-name text-sm mb-0.5">${escapeHtml(member)}</div><div class="ms-sub text-[11px]">${escapeHtml(displayLabel)}</div>${detailText ? `<div class="ms-sub2 text-[11px] mt-0.5">${escapeHtml(detailText)}</div>` : ''}`;
            } else if (isWorking) {
                card.dataset.action = 'member-toggle-leave';
                card.className += ' cursor-not-allowed';
                
                card.className += ongoingMembers.has(member) ? ' ms-working' : ' ms-paused';

                card.innerHTML = `<div class="ms-name text-sm mb-1">${escapeHtml(member)}</div><div class="ms-sub text-[11px] truncate px-1" title="${escapeHtml(workingMembersMap.get(member))}">${escapeHtml(ongoingMembers.has(member) ? workingMembersMap.get(member) : '휴식 중')}</div>`;
            } else if (isClockedIn) {
                card.dataset.action = 'member-toggle-leave';
                card.className += ' ms-idle';
                if (currentUserRole === 'admin' || isSelf) {
                    card.className += ' cursor-pointer ms-click';
                } else {
                    card.className += ' cursor-not-allowed opacity-70';
                }
                card.innerHTML = `<div class="ms-name text-sm mb-1">${escapeHtml(member)}</div><div class="ms-sub text-[11px]">대기 중</div>`;
            } else if (isReturned) {
                card.dataset.action = 'member-toggle-leave';
                card.className += ' ms-off';
                if (currentUserRole === 'admin' || isSelf) {
                    card.className += ' cursor-pointer ms-click';
                } else {
                    card.className += ' cursor-not-allowed opacity-60';
                }
                card.innerHTML = `<div class="ms-name text-sm mb-1">${escapeHtml(member)}</div><div class="ms-sub text-[11px]">퇴근 완료</div>`;
            } else {
                card.dataset.action = 'member-toggle-leave';
                card.className += ' ms-before opacity-60';
                 if (currentUserRole === 'admin' || isSelf) {
                     card.className += ' cursor-pointer ms-click';
                 } else {
                     card.className += ' cursor-not-allowed';
                 }
                card.innerHTML = `<div class="ms-name text-sm mb-1">${escapeHtml(member)}</div><div class="ms-sub text-[11px]">출근 전</div>`;
            }
            if (!isOnLeave) card.insertAdjacentHTML('beforeend', pendingLeaveHtml(member));
            groupGrid.appendChild(card);
        });
        groupContainer.appendChild(groupGrid);
        allMembersContainer.appendChild(groupContainer);
    });

    const activePartTimers = (appState.partTimers || []).filter(pt => ongoingMembers.has(pt.name) || onLeaveStatusMap.has(pt.name) || appState.dailyAttendance?.[pt.name]);
    if (activePartTimers.length > 0) {
        const albaContainer = document.createElement('div'); albaContainer.className = 'mb-6'; 
        albaContainer.innerHTML = `<div class="flex items-center gap-2 mb-3 hidden md:flex"><h4 class="text-[12.5px] ms-group-title">알바</h4><div class="h-px d-rule flex-grow"></div></div>`;
        const albaGrid = document.createElement('div'); albaGrid.className = 'flex flex-wrap gap-2.5';
        
        activePartTimers.forEach(pt => {
             const card = document.createElement('button');
             const isSelfAlba = (pt.name === currentUserName);
             const visibilityClassAlba = (isSelfAlba || isMobileMemberViewExpanded) ? 'flex' : 'hidden md:flex mobile-member-hidden';
             
             card.className = `ms-card p-2 text-center min-h-[76px] ${visibilityClassAlba} ${isSelfAlba ? 'w-full md:w-[110px]' : 'w-[110px]'} flex-col justify-center`;
             
             const albaLeaveInfo = onLeaveStatusMap.get(pt.name);
             const isAlbaOnLeave = !!albaLeaveInfo;
             const isAlbaWorking = workingMembersMap.has(pt.name) || pausedMembers.has(pt.name);
             const albaAttendance = appState.dailyAttendance?.[pt.name];
             const isAlbaClockedIn = albaAttendance && albaAttendance.status === 'active';
             const isAlbaReturned = albaAttendance && albaAttendance.status === 'returned';

            card.dataset.memberName = pt.name;
            
            if (isAlbaOnLeave) {
                card.dataset.action = 'member-toggle-leave'; card.dataset.leaveType = albaLeaveInfo.type; card.dataset.startTime = albaLeaveInfo.startTime || ''; card.dataset.startDate = albaLeaveInfo.startDate || ''; card.dataset.endTime = albaLeaveInfo.endTime || ''; card.dataset.endDate = albaLeaveInfo.endDate || '';
                
                card.className += ' ms-leave';
                if (currentUserRole === 'admin' || isSelfAlba) {
                    card.className += ' cursor-pointer ms-click';
                } else {
                    card.className += ' cursor-not-allowed';
                }

                const displayLabel = getLeaveDisplayLabel(pt.name, albaLeaveInfo);
                let detailText = albaLeaveInfo.startTime ? formatTimeTo24H(albaLeaveInfo.startTime) + (albaLeaveInfo.endTime ? ` - ${formatTimeTo24H(albaLeaveInfo.endTime)}` : (albaLeaveInfo.type === '외출' ? (albaLeaveInfo.planEnd ? ` ~ (예상 ${formatTimeTo24H(albaLeaveInfo.planEnd)})` : ' ~') : '')) : (albaLeaveInfo.startDate ? albaLeaveInfo.startDate.substring(5) + (albaLeaveInfo.endDate && albaLeaveInfo.endDate !== albaLeaveInfo.startDate ? ` ~ ${albaLeaveInfo.endDate.substring(5)}` : '') : '');
                card.innerHTML = `<div class="ms-name text-sm mb-0.5">${escapeHtml(pt.name)}</div><div class="ms-sub text-[11px]">${escapeHtml(displayLabel)}</div>${detailText ? `<div class="ms-sub2 text-[11px] mt-0.5">${escapeHtml(detailText)}</div>` : ''}`;
            } else if (isAlbaWorking) {
                card.dataset.action = 'member-toggle-leave';
                card.className += ' cursor-not-allowed';
                
                card.className += ongoingMembers.has(pt.name) ? ' ms-working' : ' ms-paused';

                card.innerHTML = `<div class="ms-name text-sm mb-1">${escapeHtml(pt.name)}</div><div class="ms-sub text-[11px] truncate px-1">${escapeHtml(ongoingMembers.has(pt.name) ? workingMembersMap.get(pt.name) : '휴식 중')}</div>`;
            } else if (isAlbaClockedIn) {
                 card.dataset.action = 'member-toggle-leave';
                 card.className += ' ms-idle';
                 if (currentUserRole === 'admin' || isSelfAlba) {
                     card.className += ' cursor-pointer ms-click';
                 } else {
                     card.className += ' cursor-not-allowed opacity-70';
                 }
                 card.innerHTML = `<div class="ms-name text-sm mb-1">${escapeHtml(pt.name)}</div><div class="ms-sub text-[11px]">대기 중</div>`;
            } else if (isAlbaReturned) {
                 card.dataset.action = 'member-toggle-leave';
                 card.className += ' ms-off';
                 if (currentUserRole === 'admin' || isSelfAlba) {
                     card.className += ' cursor-pointer ms-click';
                 } else {
                     card.className += ' cursor-not-allowed opacity-60';
                 }
                 card.innerHTML = `<div class="ms-name text-sm mb-1">${escapeHtml(pt.name)}</div><div class="ms-sub text-[11px]">퇴근 완료</div>`;
            } else {
                 card.dataset.action = 'member-toggle-leave';
                 card.className += ' ms-before opacity-60';
                 if (currentUserRole === 'admin' || isSelfAlba) {
                     card.className += ' cursor-pointer ms-click';
                 } else {
                     card.className += ' cursor-not-allowed';
                 }
                 card.innerHTML = `<div class="ms-name text-sm mb-1">${escapeHtml(pt.name)}</div><div class="ms-sub text-[11px]">출근 전</div>`;
            }
             if (!isAlbaOnLeave) card.insertAdjacentHTML('beforeend', pendingLeaveHtml(pt.name));
             albaGrid.appendChild(card);
        });
        albaContainer.appendChild(albaGrid); allMembersContainer.appendChild(albaContainer);
    }
    
    memberStatusBoard.appendChild(allMembersContainer);

    renderAttendanceToggle(appState);
    renderMyWorkBar(appState);
    renderLeaveScheduleWidget();
};

// 🔗 근태가 어디서 바뀌든(연차관리 모달·캘린더·데이터관리·다른 사용자) 이 위젯을 다시 그린다.
onLeaveScheduleChanged('leave-widget', () => {
    try { renderLeaveScheduleWidget(); } catch (e) { console.warn('근태예정 위젯 갱신 실패:', e); }
});

// 🗓️ 근태 예정 리스트 위젯 (전체 팀원 현황 옆) — 당일 포함 예정된 근태만 표시
export const renderLeaveScheduleWidget = () => {
    const el = document.getElementById('leave-schedule-widget');
    if (!el) return;
    const today = getTodayDateString();
    const leaves = (State.persistentLeaveSchedule && State.persistentLeaveSchedule.onLeaveMembers) || [];

    const items = leaves.map(l => {
        const start = l.startDate || l.date || (l.startTime ? String(l.startTime).substring(0, 10) : '');
        const end = l.endDate || start;
        return { member: l.member || l.name || '', type: l.type || '', customLabel: l.customLabel || '', start, end };
    }).filter(l => l.start && l.end >= today)
      .sort((a, b) => (a.start || '').localeCompare(b.start || '')
                   || (a.end || '').localeCompare(b.end || '')
                   || (a.member || '').localeCompare(b.member || ''));

    if (!items.length) {
        el.innerHTML = '<div class="text-xs t-3 italic py-3 text-center">예정된 근태가 없습니다.</div>';
        return;
    }

    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
    const mk = (ds) => { const p = String(ds).split('-'); return `${Number(p[1])}/${Number(p[2])}`; };
    const dLabel = (start, end) => {
        const diff = Math.round((new Date(start) - new Date(today)) / 86400000);
        let head = diff === 0 ? '오늘' : (diff === 1 ? '내일' : mk(start));
        if (end && end !== start) head += `~${mk(end)}`;
        return head;
    };
    // 근태 종류별 배지 색 (D안 토큰 — css/dash-d.css 의 d-pill-*)
    const tone = (t) => {
        if (t.includes('연차') || t.includes('반차')) return 'd-pill-accent';
        if (t.includes('출장') || t.includes('외근') || t.includes('외출')) return 'd-pill-ok';
        if (t.includes('결근')) return 'd-pill-risk';
        if (t.includes('재택')) return 'd-pill-home';
        if (t.includes('매장')) return 'd-pill-warn';
        return 'd-pill-mute';   // 휴직·기타
    };

    // 연차는 몇 번째인지 함께 보인다(내 연차관리와 같은 계산 — leaveNthLabel)
    const typeText = (m, g) => {
        const label = leaveTypeLabel(m);
        if (m.type !== '연차') return label;
        const nth = leaveNthLabel(m.member, g.start, g.end);
        return nth ? `${label} ${nth}` : label;
    };

    // 같은 시작일(+기간)은 한 줄에 묶어서 표시 — 날짜를 근태마다 반복하지 않는다.
    const groups = [];
    const byKey = new Map();
    items.forEach(l => {
        const key = `${l.start}|${l.end}`;
        let g = byKey.get(key);
        if (!g) {
            g = { start: l.start, end: l.end, members: [] };
            byKey.set(key, g);
            groups.push(g);
        }
        g.members.push({ member: l.member, type: l.type, customLabel: l.customLabel });
    });

    el.innerHTML = groups.map((g, i) => {
        const isToday = g.start <= today && g.end >= today;
        // 같은 날짜 안의 근태는 세로로 한 줄씩 쌓는다.
        // 한 줄 = [날짜] [이름 … 유형배지] — 두 열 모두 고정 폭이라
        // 행이 달라도 이름 시작과 배지 오른쪽 끝이 같은 자리에 선다.
        const chips = g.members.map(m => `
            <span class="flex items-center gap-1.5 w-full min-h-[18px]">
                <span class="text-xs font-semibold t-1 truncate" title="${esc(m.member)}">${esc(m.member)}</span>
                <span class="text-[11px] shrink-0 ml-auto ${escapeHtml(tone(m.type))}" title="${esc(typeText(m, g))}">${esc(typeText(m, g))}</span>
            </span>`).join('');
        // 날짜 그룹 사이를 가로선으로 나눈다(마지막 줄은 제외).
        const divider = (i < groups.length - 1) ? ' border-b d-line' : '';
        return `<div class="flex items-start gap-2 px-2 py-2${escapeHtml(divider)} ${isToday ? 'd-row-today' : 'd-row-hover'}">
            <span class="text-[11px] font-semibold tabular-nums whitespace-nowrap ${isToday ? 't-accent' : 't-2'} w-[66px] lg:w-[84px] shrink-0 pt-1">${esc(dLabel(g.start, g.end))}</span>
            <span class="flex-1 min-w-0 flex flex-col gap-1">${chips}</span>
        </div>`;
    }).join('');
};

export const renderCompletedWorkLog = (appState) => {
    const workLogBody = document.getElementById('work-log-body');
    if (!workLogBody) return;
    workLogBody.innerHTML = '';

    const allRecords = appState.workRecords || [];
    const completedRecords = allRecords.filter(r => r.status === 'completed');

    if (completedRecords.length === 0) {
        workLogBody.innerHTML = `<div class="text-center py-10 t-3 text-sm font-medium">오늘 완료된 업무가 없습니다.</div>`;
        return;
    }

    completedRecords.sort((a, b) => (b.endTime || '').localeCompare(a.endTime || ''));

    completedRecords.forEach(record => {
        const item = document.createElement('div');
        // 구분선 목록 행(D안) — 카드 테두리·그림자 없이 아래 선으로만 나눈다
        item.className = 'px-1 py-3 border-b d-line last:border-b-0 relative group';
        
        const pauseMin = calcTotalPauseMinutes(record.pauses);
        const pauseText = pauseMin > 0 ? `<span class="text-[11px] t-3 ml-1 font-normal">(휴:${escapeHtml(formatDuration(pauseMin))} 포함)</span>` : '';
        
        item.innerHTML = `
            <div class="flex justify-between items-center gap-2 mb-1">
                <span class="font-semibold text-sm t-1 truncate">${escapeHtml(record.task)}</span>
                <span class="text-[11px] d-pill-accent tabular-nums shrink-0">${escapeHtml(formatDuration(record.duration))}</span>
            </div>
            <div class="flex justify-between items-center gap-2 text-xs t-2">
                <div class="truncate">${escapeHtml(record.member)}</div>
                <div class="tabular-nums shrink-0">${escapeHtml(formatTimeTo24H(record.startTime))} ~ ${escapeHtml(formatTimeTo24H(record.endTime))}${pauseText}</div>
            </div>
            <div class="absolute top-2 right-1 opacity-0 group-hover:opacity-100 m-touch-show transition-opacity d-hoverbar px-2 py-1 flex gap-3">
                <button data-action="edit" data-record-id="${escapeHtml(record.id)}" class="text-[11px] t-accent hover:underline font-semibold">수정</button>
                <div class="w-px d-rule"></div>
                <button data-action="delete" data-record-id="${escapeHtml(record.id)}" class="text-[11px] t-risk hover:underline font-semibold">삭제</button>
            </div>
        `;
        workLogBody.appendChild(item);
    });
};

// 휴대폰: 오른쪽 아래 둥근 단추는 퀵메뉴(js/quick-menu.js — 예전 새로고침 단추 자리), 새로고침은 #app-content 를 당겨서(js/pull-refresh.js). 2026-11-27
//   퀵메뉴는 대시보드에서만 — 이 파일은 데이터 관리(history.html)도 싣는데, 그 화면에는 dash-d.css 가 없어 모양 없는 단추가 떴다.
//   다른 화면은 공통 셸 퀵메뉴(js/app-shell.js app-shell-quick, 2026-12-01)가 맡는다.
if (document.body && document.body.dataset.shell === 'index') setupQuickMenu();
setupPullRefresh();
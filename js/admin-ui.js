// === js/admin-ui.js ===
// 설명: 관리자 페이지의 UI 렌더링을 전담하는 모듈입니다. (다크모드 지원)

import { cleanPosition, POSITIONS } from './lib/member-title.js?v=9a5f2a824905-0bafbd16';
import { withBuiltinMenus, MENU_TARGETS, isActionMenuName, BUILTIN_MENU_ITEMS, HIDDEN_MENU_PAGES } from './menu-catalog.js?v=1feb93487bbc-bda14b1d';
import { menuLabel } from './app-shell-data.js?v=c0969c70b4dc-5c2d130c';   // 보이는 이름만 바꾼 메뉴(예: 내 연차관리 → 내 연차·근태관리)
import { renderPermissionPanel } from './admin-perm.js?v=12823b8ea39d-72efcfec';
import { taskIdOf, isSystemTaskId } from './lib/task-ids.js?v=9c41e71742ef-83b1f46d';
import { duplicateTasks, taskWidgetDefs, taskIdOfWidget, taskWidgetId } from './lib/task-config-sync.js?v=970a6d3589ff-85dd0720';
import { isAutoLeave, isYmd, leaveEntitlement, cleanPeriods, setManualPeriod, roundHalf, manualRangeFor, BASIS_LABEL, nextLeaveText } from './lib/leave-entitle.js?v=65b1754a7140-7afd3716';

// 📱 순서 바꾸기 ▲▼ — HTML5 끌어 옮기기는 터치에서 안 되므로, 터치 화면(hover 없음)에서만 보인다(admin.html .move-btns).
//    누르면 같은 종류의 앞/뒤 줄과 자리를 바꾼다(admin.js handleMoveClick). 마우스 환경은 ☰ 끌기 그대로.
export const MOVE_BTNS = '<span class="move-btns items-center gap-0.5 shrink-0">'
    + '<button type="button" class="move-up-btn text-xs text-gray-500 dark:text-gray-400 border border-gray-200 dark:border-gray-600 rounded px-2 py-1" aria-label="위로" title="위로">▲</button>'
    + '<button type="button" class="move-down-btn text-xs text-gray-500 dark:text-gray-400 border border-gray-200 dark:border-gray-600 rounded px-2 py-1" aria-label="아래로" title="아래로">▼</button>'
    + '</span>';

export const DASHBOARD_ITEM_DEFINITIONS = {
    'total-staff': { title: '총원 (직원/알바)' },
    'leave-staff': { title: '휴무' },
    'active-staff': { title: '근무 (직원/알바)' },
    'working-staff': { title: '업무중' },
    'idle-staff': { title: '대기' },
    'ongoing-tasks': { title: '진행업무' },
    'total-work-time': { title: '업무진행시간' },
    'domestic-invoice': { title: '국내송장(예상)', isQuantity: true },
    'china-production': { title: '중국제작', isQuantity: true },
    'direct-delivery': { title: '직진배송', isQuantity: true }
};

// 업무 수량 위젯(task-<업무id>)은 taskIdNames 로 만든다(제목 = 지금 업무 이름). dashboardCustomItems 의 task- 항목은 옛 버전 탭용 사본이라 쓰지 않는다.
export function getAllDashboardDefinitions(config) {
    const customs = {};
    Object.entries(config.dashboardCustomItems || {}).forEach(([id, def]) => { if (!taskIdOfWidget(id)) customs[id] = def; });
    return {
        ...DASHBOARD_ITEM_DEFINITIONS,
        ...customs,
        ...taskWidgetDefs(config)
    };
}

export function getAllTaskNamesFromDOM() {
    const taskNames = new Set();
    document.querySelectorAll('#task-groups-container .task-name').forEach(input => {
        const taskName = input.value.trim();
        if (taskName) taskNames.add(taskName);
    });
    return Array.from(taskNames);
}

export function renderAdminUI(config) {
    const wageInput = document.getElementById('default-part-timer-wage');
    if (wageInput) wageInput.value = config.defaultPartTimerWage || 10000;
    // 업무 예상 보정 계획 — 칸이 없으면 켬
    const corrOn = document.getElementById('forecast-correction-on');
    if (corrOn) corrOn.checked = config.forecastCorrection?.on !== false;
    const presOn = document.getElementById('forecast-presence-on');
    if (presOn) presOn.checked = config.forecastCorrection?.presence !== false;

    renderTeamGroups(
        config.teamGroups || [],
        config.memberWages || {},
        config.memberEmails || {},
        config.memberRoles || {},
        config.memberLeaveSettings || {},
        config.memberRanks || {},
        config.resignedMembers || {},
        config.memberPositions || {}
    );

    renderResignedMembers(
        config.teamGroups || [],
        config.memberWages || {},
        config.memberEmails || {},
        config.memberRoles || {},
        config.memberLeaveSettings || {},
        config.memberRanks || {},
        config.resignedMembers || {},
        config.memberPositions || {}
    );

    renderSystemAccountsConfig(config.systemAccounts || []);
    renderPermissionsConfig(config);
    // 편집기에도 사이드바와 똑같은 목록을 보여준다. 저장본만 그리면 코드로 붙는 메뉴
    // (미발계산기·출퇴근 기록표)가 편집기에 안 보여 순서를 바꿀 수 없었다.
    renderDashboardMenu(withBuiltinMenus(config.dashboardMenu || []));
    renderDashboardItemsConfig(config.dashboardItems || [], config);
    renderKeyTasks(config.keyTasks || [], config.taskIdNames);
    renderTaskGroups(config.taskGroups || [], config.taskIdNames);
    renderQuantityTasks(config.quantityTaskTypes || [], config.taskIdNames);
    renderCostAnalysisConfig(config);
    markTaskUsage(config);
}

// 권한 관리 — [사람] [역할] [기능 목록] 화면과 메모리 모델은 js/admin-perm.js 가 맡는다(권한 개편, 2026-10-19).
// 예전 화면은 칸이 없는 사람을 '전부 체크'로 그려, 저장 한 번이면 그 사람에게 전 메뉴가 들어갔다(버그) — 새 화면은
// 실제로 쓸 수 있는 기능(js/lib/perm.js resolve)을 그대로 보여 준다.
export function renderPermissionsConfig(config) {
    renderPermissionPanel(config);
}

// 팀원 1명의 편집 카드 HTML. 활성 팀원(그룹 카드 내부)과 퇴사자 섹션에서 공용으로 사용.
// groupName은 data-group-name으로 심어, 저장 시 퇴사자를 원래 그룹으로 되돌리는 데 사용.
// '+ 팀원 추가'(admin.js)도 이 함수로 새 행을 만든다 — 칸 모양(기본급 월·÷209 시급)을 한 벌로 유지.
export function buildMemberItemHtml(member, maps, groupName, opts = {}) {
    const { memberWages = {}, memberEmails = {}, memberRanks = {}, memberLeaveSettings = {}, resignedMembers = {}, memberPositions = {} } = maps;
    const isResigned = !!opts.isResignedSection;
    const memberEmail = memberEmails[member] || '';
    const currentRank = memberRanks[member] || '사원';
    const currentPosition = cleanPosition(memberPositions[member]);
    const positionOptions = POSITIONS.map(p => `<option value="${escAttr(p)}" ${currentPosition === p ? 'selected' : ''}>${escAttr(p)}</option>`).join('');
    const settings = memberLeaveSettings[member] || {};
    const joinDate = settings.joinDate || '';
    const totalLeave = settings.totalLeave !== undefined ? settings.totalLeave : 15;
    const leaveResetDate = settings.leaveResetDate || '';
    const expirationDate = settings.expirationDate || '';
    const resignDate = resignedMembers[member] || '';
    const leaveAuto = isAutoLeave(settings);
    const ranks = ['사원','주임','대리','과장','차장','부장','이사','상무','전무','사장','대표'];
    const rankOptions = ranks.map(r => `<option value="${escAttr(r)}" ${currentRank === r ? 'selected' : ''}>${escAttr(r)}</option>`).join('');

    const cardBg = isResigned
        ? 'border-gray-400 dark:border-gray-500 bg-gray-100/70 dark:bg-gray-900/50'
        : 'border-gray-200 dark:border-gray-600 bg-gray-50/50 dark:bg-gray-900/30';

    const actionBtns = isResigned
        ? `<div class="flex flex-col gap-1.5">
                <button type="button" class="text-xs bg-green-50 dark:bg-green-900/30 text-green-700 dark:text-green-400 hover:bg-green-100 dark:hover:bg-green-900/50 font-bold px-3 py-2 rounded-md transition reactivate-member-btn">재직 복귀</button>
                <button type="button" class="text-xs bg-red-50 dark:bg-red-900/30 text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900/50 font-bold px-3 py-2 rounded-md transition delete-member-btn" title="과거 기록 계산에서 급여까지 완전히 제거됩니다.">완전 삭제</button>
           </div>`
        : `<button class="text-xs bg-red-50 dark:bg-red-900/30 text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900/50 font-bold px-3 py-2 rounded-md transition delete-member-btn">삭제</button>`;

    const groupBadge = isResigned
        ? `<span class="text-[10px] font-bold text-gray-600 dark:text-gray-300 bg-gray-100 dark:bg-gray-700 border border-gray-200 dark:border-gray-600 rounded px-2 py-1 self-center" title="원래 소속 그룹">${escAttr(groupName)}</span>`
        : '';

    return `
    <div class="flex flex-col gap-3 mb-4 p-4 rounded-xl border ${cardBg} member-item transition-colors" data-group-name="${escAttr(groupName)}" data-orig-name="${escAttr(member)}"${leaveAuto
        ? ` data-leave-auto="1" data-leave-periods="${escAttr(JSON.stringify(cleanPeriods(settings.leavePeriods)))}"` : ''}>
        <div class="flex flex-wrap md:flex-nowrap justify-between items-start gap-4">
            <div class="flex flex-wrap items-center gap-3 w-full md:w-auto">
                <span class="drag-handle text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 cursor-move" draggable="true">☰</span>${isResigned ? '' : MOVE_BTNS}
                ${groupBadge}
                <div class="flex flex-col">
                    <label class="text-[11px] text-gray-500 dark:text-gray-400 font-bold mb-1">이름</label>
                    <input type="text" value="${escAttr(member)}" class="member-name w-24 p-2 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 rounded-md text-sm font-bold dark:text-white outline-none focus:border-blue-500" placeholder="이름">
                </div>
                <div class="flex flex-col">
                    <label class="text-[11px] text-gray-500 dark:text-gray-400 font-bold mb-1">직급</label>
                    <select class="member-rank w-20 p-2 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 rounded-md text-sm font-bold dark:text-white outline-none focus:border-blue-500">${rankOptions}</select>
                </div>
                <div class="flex flex-col">
                    <label class="text-[11px] text-gray-500 dark:text-gray-400 font-bold mb-1">직책</label>
                    <select class="member-position w-24 p-2 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 rounded-md text-sm font-bold dark:text-white outline-none focus:border-blue-500" title="맡은 자리 — 인사말·직원 관리 창 이름 뒤에 붙습니다">${positionOptions}</select>
                </div>
                <div class="flex flex-col">
                    <label class="text-[11px] text-gray-500 dark:text-gray-400 mb-1">이메일</label>
                    <input type="email" value="${escAttr(memberEmail)}" class="member-email w-48 p-2 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 rounded-md text-sm dark:text-white outline-none focus:border-blue-500" placeholder="email">
                </div>
                <div class="flex flex-col">
                    <label class="text-[11px] text-gray-500 dark:text-gray-400 mb-1">기본급 (월)</label>
                    <input type="number" value="${escAttr(memberWages[member] || 0)}" class="member-wage w-28 p-2 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 rounded-md text-sm dark:text-white outline-none focus:border-blue-500" placeholder="월 기본급"
                        oninput="const h=this.closest('.flex.flex-col').nextElementSibling && this.closest('.flex.flex-col').nextElementSibling.querySelector('.member-hourly'); if(h) h.value=Math.round((Number(this.value)||0)/209).toLocaleString();">
                </div>
                <div class="flex flex-col">
                    <label class="text-[11px] text-gray-500 dark:text-gray-400 mb-1">시급 (자동 ÷209)</label>
                    <input type="text" value="${Math.round((Number(memberWages[member]) || 0) / 209).toLocaleString()}" class="member-hourly w-24 p-2 border border-gray-200 dark:border-gray-700 bg-gray-100 dark:bg-gray-900 rounded-md text-sm text-gray-500 dark:text-gray-400 outline-none cursor-not-allowed" readonly tabindex="-1" title="기본급 ÷ 209 (자동 계산, 수정 불가)">
                </div>
            </div>
            ${actionBtns}
        </div>

        <div class="flex flex-wrap items-center gap-3 pt-3 border-t border-gray-200 dark:border-gray-700">
            <span class="text-xs font-bold text-gray-700 dark:text-gray-300 w-full md:w-auto mb-2 md:mb-0">연차 설정${leaveAuto ? ' <span class="ml-1 text-[10px] font-bold text-blue-700 bg-blue-50 border border-blue-200 rounded px-1">자동 계산</span>' : ''}</span>
            <div class="flex flex-col">
                <label class="text-[11px] text-gray-500 dark:text-gray-400 mb-1">입사일자</label>
                <input type="date" value="${escAttr(joinDate)}" class="member-join-date w-32 p-1.5 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 rounded text-xs dark:text-gray-200 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500">
            </div>
            ${leaveAuto ? autoLeaveFieldsHtml(settings, { totalLeave, leaveResetDate, expirationDate }) : `<div class="flex flex-col">
                <label class="text-[11px] text-gray-500 dark:text-gray-400 mb-1">총연차(일)</label>
                <input type="number" value="${escAttr(totalLeave)}" class="member-total-leave w-16 p-1.5 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 rounded text-xs text-center dark:text-gray-200 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500" min="0">
            </div>
            <div class="hidden md:block w-px h-8 bg-gray-300 dark:bg-gray-600 mx-2"></div>
            <div class="flex flex-col">
                <label class="text-[11px] text-gray-500 dark:text-gray-400 mb-1 font-bold">적용 시작일</label>
                <input type="date" value="${escAttr(leaveResetDate)}" class="member-leave-reset-date w-32 p-1.5 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 rounded text-xs font-bold text-gray-700 dark:text-gray-200 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500">
            </div>
            <div class="flex flex-col">
                <label class="text-[11px] text-red-500 dark:text-red-400 mb-1 font-bold">사용 만료일</label>
                <input type="date" value="${escAttr(expirationDate)}" class="member-leave-expiration-date w-32 p-1.5 border border-red-200 dark:border-red-800 bg-white dark:bg-gray-800 rounded text-xs text-red-700 dark:text-red-400 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500">
            </div>
            <span class="text-[11px] text-gray-400 dark:text-gray-500" title="팀원 관리 맨 위 [연차 자동 계산으로 옮기기]">예전 방식(총연차 직접) — 자동 계산은 위 [옮기기]</span>`}
            <div class="hidden md:block w-px h-8 bg-gray-300 dark:bg-gray-600 mx-2"></div>
            <div class="flex flex-col">
                <label class="text-[11px] text-gray-700 dark:text-gray-300 mb-1 font-bold">퇴사일 (비활성)</label>
                <input type="date" value="${escAttr(resignDate)}" class="member-resign-date w-32 p-1.5 border border-gray-400 dark:border-gray-500 bg-white dark:bg-gray-800 rounded text-xs font-bold text-gray-800 dark:text-gray-100 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500" title="입력하면 이 날짜 다음날부터 팀 선택·명단·집계에서 제외되고, 저장 시 아래 '퇴사자' 섹션으로 이동합니다. 급여·과거기록은 그대로 보존됩니다. 비우면 재직으로 복귀합니다.">
            </div>
        </div>
    </div>
    `;
}

// ── 연차 자동 계산(js/lib/leave-entitle.js) ─────────────────────────────────────
// 자동 대상 행: 입사일 · 연차 기준 · 회사 추가 · 이번 기간 요약(읽기 전용) · 이번 기간 직접값(비우면 자동).
// 옛 칸(totalLeave·leaveResetDate·expirationDate)은 숨은 칸으로 들고 다녀 저장 때 그대로 남긴다(되돌리기용).
// 직접값 목록(leavePeriods)은 행의 data-leave-periods 에 — 저장(admin-logic.js)이 화면에서 설정을 통째로 다시 만들기 때문.

/** 로컬 기준 오늘 'YYYY-MM-DD'. */
export const localToday = () => {
    const n = new Date();
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
};

/** 이번 기간 요약 문구 — '이번 기간 s~e · 법정 L + 추가 X = 총 T [자동]'. */
export function leaveSummaryText(settings, asOf = localToday()) {
    const ent = leaveEntitlement(settings, asOf);
    if (ent.warn) return ent.warn;
    const head = `이번 기간 ${ent.start}~${ent.end} · 법정 ${ent.legal} + 추가 ${ent.extra}`;
    return ent.source === 'manual' ? `${head} → 총 ${ent.total} [직접]` : `${head} = 총 ${ent.total} [자동]`;
}

function autoLeaveFieldsHtml(settings, legacy) {
    const asOf = localToday();
    const ent = leaveEntitlement(settings, asOf);
    const basis = settings.leaveBasis === 'fiscal' ? 'fiscal' : 'anniv';
    const basisOptions = Object.entries(BASIS_LABEL).map(([v, l]) => `<option value="${v}" ${basis === v ? 'selected' : ''}>${escAttr(l)}</option>`).join('');
    const manualVal = ent.source === 'manual' ? ent.total : '';
    const range = manualRangeFor(ent);
    return `
            <div class="flex flex-col">
                <label class="text-[11px] text-gray-500 dark:text-gray-400 mb-1">연차 기준</label>
                <select class="member-leave-basis w-24 p-1.5 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 rounded text-xs dark:text-gray-200 outline-none focus:border-blue-500" title="입사일 = 입사일마다 새 기간 · 회계연도 = 1/1~12/31(첫해 월차는 입사일부터 1년). 직급이 바뀌어도 저절로 바뀌지 않습니다">${basisOptions}</select>
            </div>
            <div class="flex flex-col">
                <label class="text-[11px] text-gray-500 dark:text-gray-400 mb-1">회사 추가(일)</label>
                <input type="number" value="${escAttr(roundHalf(settings.extraLeave))}" min="0" step="0.5" class="member-extra-leave w-16 p-1.5 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 rounded text-xs text-center dark:text-gray-200 outline-none focus:border-blue-500" title="1년 이상 정기 연차에 매 기간 더합니다(첫해 월차에는 안 더함)">
            </div>
            <div class="flex flex-col">
                <label class="text-[11px] text-gray-500 dark:text-gray-400 mb-1">이번 기간 직접값</label>
                <input type="number" value="${escAttr(manualVal)}" min="0" step="0.5" placeholder="자동" data-init="${escAttr(manualVal)}" data-s="${escAttr(range.s)}" data-e="${escAttr(range.e)}" class="member-period-total w-16 p-1.5 border border-amber-200 dark:border-amber-800 bg-white dark:bg-gray-800 rounded text-xs text-center dark:text-gray-200 outline-none focus:border-blue-500" title="이번 기간 총연차를 직접 정합니다. 비우면 자동 계산. 기간이 지나면 저절로 자동">
            </div>
            <div class="flex flex-col self-end pb-1.5">
                <span class="member-leave-summary text-[11px] text-gray-600 dark:text-gray-300">${escAttr(leaveSummaryText(settings, asOf))}</span>
                <span class="member-leave-next text-[11px] text-blue-700 dark:text-blue-300" title="지금 설정(입사일·기준·회사 추가)이 그대로일 때 다음 기간에 생길 연차입니다. 사용·소멸은 빼지 않은 숫자">${escAttr(nextLeaveText(settings, asOf))}</span>
            </div>
            <input type="hidden" class="member-total-leave" value="${escAttr(legacy.totalLeave)}">
            <input type="hidden" class="member-leave-reset-date" value="${escAttr(legacy.leaveResetDate)}">
            <input type="hidden" class="member-leave-expiration-date" value="${escAttr(legacy.expirationDate)}">`;
}

/** 행 화면값 → memberLeaveSettings 한 사람(저장·요약·옮기기 공용). 자동 대상이 아니면 옛 4칸만.
 *  stored(선택): 저장 직전 서버(또는 화면을 열 때) 값. 이미 자동 대상이면 직접값 목록은 stored 를 쓰고,
 *  이번 화면에서 직접값 칸을 고쳤을 때만(처음 그린 값 data-init 과 다를 때) 그 기간을 바꾼다 — 대장에서 바꾼 직접값을 덮지 않게. */
export function readMemberLeaveSettings(item, asOf = localToday(), stored = null) {
    const v = (sel) => { const el = item.querySelector(sel); return el ? el.value : ''; };
    const base = {
        joinDate: v('.member-join-date'),
        totalLeave: Number(v('.member-total-leave')) || 0,
        leaveResetDate: v('.member-leave-reset-date'),
        expirationDate: v('.member-leave-expiration-date')
    };
    const ds = item.dataset || {};
    if (ds.leaveAuto !== '1') return base;
    const storedAuto = isAutoLeave(stored);
    let periods = [];
    if (storedAuto) periods = cleanPeriods(stored.leavePeriods);
    else { try { periods = cleanPeriods(JSON.parse(ds.leavePeriods || '[]')); } catch (e) { periods = []; } }
    const pt = item.querySelector('.member-period-total');
    if (pt) {
        const raw = String(pt.value || '').trim();
        const init = String((pt.dataset && pt.dataset.init) || '').trim();
        if (!storedAuto || raw !== init) {
            periods = setManualPeriod(periods, asOf, pt.dataset.s, pt.dataset.e, raw === '' ? null : Number(raw));
        }
    }
    return {
        ...base,
        leaveAuto: 1,
        leaveBasis: v('.member-leave-basis') === 'fiscal' ? 'fiscal' : 'anniv',
        extraLeave: roundHalf(v('.member-extra-leave')),
        leavePeriods: periods
    };
}

/** 입사일·기준·추가·직접값을 고칠 때 요약을 다시 쓴다. 직접값이 비어 있으면 그 칸의 기간(data-s/e)도 새 자동 기간으로. */
export function refreshMemberLeaveSummary(item) {
    if (!item || item.dataset.leaveAuto !== '1') return;
    const asOf = localToday();
    const pt = item.querySelector('.member-period-total');
    const s = readMemberLeaveSettings(item, asOf);
    if (pt && String(pt.value || '').trim() === '') {
        const range = manualRangeFor(leaveEntitlement(s, asOf));
        pt.dataset.s = range.s;
        pt.dataset.e = range.e;
    }
    const notes = [];
    if (pt && String(pt.value || '').trim() !== '' && !(isYmd(pt.dataset.s) && isYmd(pt.dataset.e))) notes.push('기간 없음 — 직접값 저장 안 됨');
    const exEl = item.querySelector('.member-extra-leave');
    const exRaw = exEl ? String(exEl.value || '').trim() : '';
    if (exRaw !== '' && Number(exRaw) !== roundHalf(exRaw)) notes.push(`회사 추가 ${exRaw} → ${roundHalf(exRaw)}(0.5 단위 내림)`);
    const out = item.querySelector('.member-leave-summary');
    const cur = readMemberLeaveSettings(item, asOf);
    if (out) out.textContent = [leaveSummaryText(cur, asOf), ...notes].join(' · ');
    const nextEl = item.querySelector('.member-leave-next');
    if (nextEl) nextEl.textContent = nextLeaveText(cur, asOf);
}

/** [연차 자동 계산으로 옮기기] 줄 — 재직자 중 자동이 아닌 사람이 있을 때만 보인다(화면 행 기준). */
export function updateLeaveMigrateBar() {
    const container = document.getElementById('team-groups-container');
    if (!container) return;
    let bar = document.getElementById('leave-auto-migrate-bar');
    if (!bar) {
        bar = document.createElement('div');
        bar.id = 'leave-auto-migrate-bar';
        bar.className = 'hidden mb-4 p-3 rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/60 dark:bg-blue-900/20 flex flex-wrap items-center gap-3 text-sm';
        bar.innerHTML = '<span class="leave-migrate-text text-gray-700 dark:text-gray-200"></span>'
            + '<button type="button" id="leave-auto-migrate-btn" class="text-xs bg-blue-600 hover:bg-blue-700 text-white font-bold px-3 py-2 rounded-md transition">연차 자동 계산으로 옮기기</button>';
        container.parentNode.insertBefore(bar, container);
    }
    const n = [...container.querySelectorAll('.member-item')].filter(el => el.dataset.leaveAuto !== '1').length;
    bar.classList.toggle('hidden', n === 0);
    const text = bar.querySelector('.leave-migrate-text');
    if (text) text.textContent = `연차를 예전 방식(총연차 직접)으로 쓰는 재직자 ${n}명 — 입사일로 자동 계산하게 옮길 수 있습니다(미리보기 후 [전체 저장]).`;
}

export function renderTeamGroups(teamGroups, memberWages, memberEmails, memberRoles, memberLeaveSettings = {}, memberRanks = {}, resignedMembers = {}, memberPositions = {}) {
    const container = document.getElementById('team-groups-container');
    if (!container) return;
    container.innerHTML = '';
    const maps = { memberWages, memberEmails, memberRanks, memberLeaveSettings, resignedMembers, memberPositions };

    teamGroups.forEach((group, index) => {
        const groupEl = document.createElement('div');
        groupEl.className = 'p-5 border border-gray-200 dark:border-gray-700 rounded-2xl bg-white dark:bg-gray-800 team-group-card transition-colors';
        groupEl.dataset.index = index;

        // 그룹 카드에는 '재직 중'(퇴사일 미지정) 팀원만 표시. 퇴사자는 하단 별도 섹션으로.
        const activeMembers = [...new Set(group.members)].filter(m => !resignedMembers[m]);
        const membersHtml = activeMembers.map(member => buildMemberItemHtml(member, maps, group.name)).join('');

        groupEl.innerHTML = `
            <div class="flex flex-wrap justify-between items-center mb-5 pb-3 border-b border-gray-100 dark:border-gray-700">
                <div class="flex items-center gap-2">
                    <span class="drag-handle mr-2 cursor-move text-lg text-gray-400 hover:text-gray-600 dark:hover:text-gray-300" draggable="true">☰</span>${MOVE_BTNS} 
                    <input type="text" value="${escAttr(group.name)}" class="text-lg font-extrabold text-gray-800 dark:text-white team-group-name w-auto bg-transparent border-b border-transparent hover:border-gray-300 dark:hover:border-gray-600 focus:border-blue-500 p-1 outline-none">
                </div>
                <button class="text-xs bg-red-50 dark:bg-red-900/30 text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900/50 font-bold px-3 py-1.5 rounded-md transition delete-team-group-btn">그룹 삭제</button>
            </div>
            <div class="space-y-3 members-container">${membersHtml}</div>
            
            <div class="mt-4 pt-4 border-t border-gray-100 dark:border-gray-700 text-center">
                <button class="text-sm bg-gray-50 dark:bg-gray-700 hover:bg-gray-100 dark:hover:bg-gray-600 text-gray-600 dark:text-gray-300 font-bold px-4 py-2 rounded-lg transition w-full md:w-auto add-member-btn">+ 팀원 추가</button>
            </div>
        `;
        container.appendChild(groupEl);
    });
    updateLeaveMigrateBar();
}

// 🚪 퇴사자 별도 섹션 렌더. teamGroups 전체에서 resignedMembers에 있는 사람만 원 그룹과 함께 표시.
export function renderResignedMembers(teamGroups, memberWages, memberEmails, memberRoles, memberLeaveSettings = {}, memberRanks = {}, resignedMembers = {}, memberPositions = {}) {
    const section = document.getElementById('resigned-members-section');
    const container = document.getElementById('resigned-members-container');
    const countEl = document.getElementById('resigned-count');
    if (!container) return;
    container.innerHTML = '';
    const maps = { memberWages, memberEmails, memberRanks, memberLeaveSettings, resignedMembers, memberPositions };

    const rows = [];
    (teamGroups || []).forEach(group => {
        [...new Set(group.members || [])].forEach(member => {
            if (resignedMembers[member]) rows.push({ member, groupName: group.name });
        });
    });
    // 퇴사일 늦은 순
    rows.sort((a, b) => (resignedMembers[b.member] || '').localeCompare(resignedMembers[a.member] || ''));

    if (rows.length === 0) {
        if (section) section.classList.add('hidden');
        if (countEl) countEl.textContent = '';
        return;
    }
    if (section) section.classList.remove('hidden');
    if (countEl) countEl.textContent = `(${rows.length}명)`;
    container.innerHTML = rows.map(r => buildMemberItemHtml(r.member, maps, r.groupName, { isResignedSection: true })).join('');
}

// 💡 시스템 전용 계정 렌더링 함수도 하드코딩된 컨테이너에 내용만 채우도록 간소화됨
export function renderSystemAccountsConfig(accounts) {
    let container = document.getElementById('system-accounts-container');
    if (!container) return;
    
    container.innerHTML = '';

    accounts.forEach(acc => {
        const item = document.createElement('div');
        item.className = 'system-account-item flex flex-wrap md:flex-nowrap items-end gap-4 p-4 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/50 dark:bg-gray-900/30 transition-colors';
        item.innerHTML = `
            <div class="flex flex-col flex-1 min-w-[150px]">
                <label class="text-[11px] text-gray-500 dark:text-gray-400 font-bold mb-1">계정 이름 (별칭)</label>
                <input type="text" value="${escAttr(acc.name || '')}" class="sys-name p-2 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 rounded-md text-sm font-bold dark:text-white outline-none focus:border-blue-500" placeholder="예: 외부 관리자">
            </div>
            <div class="flex flex-col flex-1 min-w-[200px]">
                <label class="text-[11px] text-gray-500 dark:text-gray-400 font-bold mb-1">이메일 (로그인 ID)</label>
                <input type="email" value="${escAttr(acc.email || '')}" class="sys-email p-2 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 rounded-md text-sm dark:text-white outline-none focus:border-blue-500" placeholder="admin@example.com">
            </div>
            <button type="button" class="delete-sys-account-btn w-full md:w-auto text-xs bg-red-50 dark:bg-red-900/30 text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900/50 font-bold px-4 py-2.5 rounded-md md:h-[38px] transition-colors shadow-sm">삭제</button>
        `;
        container.appendChild(item);
    });
}

export function renderCostAnalysisConfig(config) {
    const materialInput = document.getElementById('fixed-material-cost');
    if (materialInput) materialInput.value = config.fixedMaterialCost || 0;
    
    const shippingInput = document.getElementById('fixed-shipping-cost');
    if (shippingInput) shippingInput.value = config.fixedShippingCost || 0;
    
    const directDeliveryInput = document.getElementById('fixed-direct-delivery-cost');
    if (directDeliveryInput) directDeliveryInput.value = config.fixedDirectDeliveryCost || 0;

    const container = document.getElementById('cost-calc-tasks-container');
    if (container) {
        container.innerHTML = '';
        
        const allTasks = new Set();
        (config.taskGroups || []).forEach(group => {
            (group.tasks || []).forEach(task => allTasks.add(task));
        });

        const savedTasks = new Set(config.costCalcTasks || []);
        const taskIdNames = config.taskIdNames || {};

        if (allTasks.size === 0) {
             container.innerHTML = '<p class="text-xs text-gray-400 dark:text-gray-500 col-span-full text-center py-4">등록된 업무가 없습니다.</p>';
        } else {
            Array.from(allTasks).sort().forEach(taskName => {
                const isChecked = savedTasks.has(taskName) ? 'checked' : '';
                const div = document.createElement('div');
                div.className = 'flex items-center p-2.5 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg hover:border-blue-300 dark:hover:border-blue-500 transition-colors';
                div.innerHTML = `
                    <input type="checkbox" id="cost-task-${escAttr(taskName)}" value="${escAttr(taskName)}" data-task-id="${escAttr(taskIdOf(taskName, taskIdNames))}" class="cost-calc-task-checkbox w-4 h-4 text-blue-600 border-gray-300 dark:border-gray-600 rounded focus:ring-blue-500 bg-gray-50 dark:bg-gray-900" ${escAttr(isChecked)}>
                    <label for="cost-task-${escAttr(taskName)}" class="ml-2 text-sm font-medium text-gray-700 dark:text-gray-200 cursor-pointer select-none flex-grow">${escAttr(taskName)}</label>
                `;
                container.appendChild(div);
            });
        }
    }
}

export function renderDashboardItemsConfig(itemIds, fullConfig) {
    const container = document.getElementById('dashboard-items-container');
    if (!container) return;
    container.innerHTML = '';
    const allDefinitions = getAllDashboardDefinitions(fullConfig);
    // 옮기기 전 옛 수량 위젯이 아직 업무와 이어져 있나(처리량 → 위젯 연결) — 없으면 숫자가 안 나온다
    const oldLinked = new Set(Object.values(fullConfig.quantityToDashboardMap || {}).filter(Boolean));

    itemIds.forEach((id, index) => {
        const itemDef = allDefinitions[id];
        if (!itemDef) return;

        const itemEl = document.createElement('div');
        const isQuantity = itemDef.isQuantity === true;
        const bgClass = isQuantity ? 'bg-blue-50 dark:bg-blue-900/20 border-blue-100 dark:border-blue-800 text-blue-700 dark:text-blue-400' : 'bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-600 text-gray-700 dark:text-gray-300';

        itemEl.className = `flex items-center gap-3 p-3 rounded-lg border ${bgClass} dashboard-item-config group transition-colors`;
        itemEl.dataset.index = index;

        // 업무 수량 위젯 = '처리량 연동' 배지(인원·시간 항목과 구분), 업무가 없는 옛 수량 위젯 = 경고 배지
        let badge = '';
        if (itemDef.taskId) {
            badge = '<span class="shrink-0 text-[10px] font-bold text-blue-700 dark:text-blue-300 bg-white dark:bg-blue-900/40 border border-blue-200 dark:border-blue-700 rounded px-1.5 py-0.5" title="이 업무의 처리량이 자동으로 표시됩니다">처리량 연동</span>';
        } else if (isQuantity && !oldLinked.has(id)) {
            badge = '<span class="shrink-0 text-[10px] font-bold text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/30 border border-amber-200 dark:border-amber-700 rounded px-1.5 py-0.5" title="연결된 업무가 없습니다 — 지우고 [+ 업무 수량 위젯 추가]로 다시 넣으세요">업무 없음 — 숫자가 안 나옵니다</span>';
        }

        let itemHtml = `
            <span class="drag-handle text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 cursor-move" draggable="true">☰</span>${MOVE_BTNS}
            <span class="dashboard-item-name flex-grow font-bold text-sm" data-id="${escAttr(id)}">
                ${escAttr(itemDef.title).replace(/&lt;br\s*\/?&gt;/gi, '<br>')}
            </span>
            ${badge}
        `;
        itemHtml += `<button class="text-xs text-gray-400 hover:text-red-500 dark:hover:text-red-400 font-bold px-2 py-1 rounded transition delete-dashboard-item-btn opacity-0 group-hover:opacity-100 focus:opacity-100 focus-visible:opacity-100" data-id="${escAttr(id)}">삭제</button>`;
        itemEl.innerHTML = itemHtml;
        container.appendChild(itemEl);
    });
    markQuantityWidgetBadges();
}

// taskIdNames: 업무 id 표 — 줄마다 data-task-id 를 달아 저장 때 지금 이름으로 읽는다(js/lib/task-ids.js)
export function renderKeyTasks(keyTasks, taskIdNames = {}) {
    const container = document.getElementById('key-tasks-container');
    if (!container) return;
    container.innerHTML = '';
    
    keyTasks.forEach((task, index) => {
        const taskEl = document.createElement('div');
        taskEl.className = 'flex items-center gap-3 p-3 rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-800 key-task-item group transition-colors';
        taskEl.dataset.index = index;
        taskEl.dataset.taskId = taskIdOf(task, taskIdNames);
        taskEl.innerHTML = `
            <span class="drag-handle text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 cursor-move" draggable="true">☰</span>${MOVE_BTNS} 
            <span class="flex-grow font-bold text-sm text-gray-700 dark:text-gray-300"><span class="key-task-name">${escAttr(task)}</span></span>
            <button class="text-xs text-gray-400 hover:text-red-500 dark:hover:text-red-400 font-bold px-2 py-1 rounded transition delete-key-task-btn opacity-0 group-hover:opacity-100 focus:opacity-100 focus-visible:opacity-100" data-index="${index}">삭제</button>
        `;
        container.appendChild(taskEl);
    });
}

// 업무 줄 하나. 시스템 업무(프로그램 기능이 고정 id 로 찾는 업무)는 '⚙ 기능 연결됨' 배지 — 이름은 바꿀 수 있다(업무 id 2단계 7, 2026-10-30).
// '+ 업무 추가'(admin.js)도 이 함수로 만든다.
// dup: 같은 업무가 여러 그룹(또는 한 그룹에 두 번)에 있으면 '중복' 배지 — 배지는 늘 그리고 숨김만 바꾼다(markDuplicateTaskRows)
export function taskItemHtml(task, taskId, tIndex = '', dup = false) {
    const sysMark = isSystemTaskId(taskId)
        ? '<span class="task-system-badge shrink-0 text-[10px] font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-900/30 border border-indigo-200 dark:border-indigo-700 rounded px-1.5 py-0.5" title="프로그램 기능(업무 예상·대시보드 등)에 연결된 업무 — 이름을 바꿔도 따라갑니다">⚙ 기능 연결됨</span>'
        : '';
    const dupMark = `<span class="task-dup-badge${dup ? '' : ' hidden'} shrink-0 text-[10px] font-bold text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/30 border border-amber-200 dark:border-amber-700 rounded px-1.5 py-0.5" title="같은 업무가 여러 그룹에 있습니다 — 하나만 남기세요">중복</span>`;
    return `
            <div class="flex items-center justify-between p-2.5 rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-800 hover:border-blue-300 dark:hover:border-blue-500 transition-colors task-item group" data-task-id="${escAttr(taskId || '')}">
                <div class="flex items-center gap-2 flex-grow">
                    <span class="drag-handle text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 cursor-move" draggable="true">☰</span>${MOVE_BTNS}
                    <input type="text" value="${escAttr(task)}" class="task-name flex-grow min-w-0 p-1.5 bg-transparent border-b border-transparent hover:border-gray-300 dark:hover:border-gray-600 focus:border-blue-500 text-sm font-semibold dark:text-white outline-none">
                    ${sysMark}${dupMark}
                    <span class="task-usage flex flex-wrap justify-end gap-0.5 shrink-0"></span>
                </div>
                <button class="text-xs text-gray-400 hover:text-red-500 dark:hover:text-red-400 font-bold px-2 py-1 rounded transition delete-task-btn opacity-0 group-hover:opacity-100 focus:opacity-100 focus-visible:opacity-100" data-t-index="${escAttr(tIndex)}">삭제</button>
            </div>
        `;
}

export function renderTaskGroups(taskGroups, taskIdNames = {}) {
    const container = document.getElementById('task-groups-container');
    if (!container) return;
    container.innerHTML = '';
    const dupNames = new Set(duplicateTasks(taskGroups).map(d => d.name));

    (taskGroups || []).forEach((group, index) => {
        const groupEl = document.createElement('div');
        groupEl.className = 'p-5 border border-gray-200 dark:border-gray-700 rounded-2xl bg-white dark:bg-gray-800 task-group-card transition-colors';
        groupEl.dataset.index = index;

        const tasksHtml = (group.tasks || []).map((task, tIndex) => taskItemHtml(task, taskIdOf(task, taskIdNames), tIndex,
            dupNames.has(String(task == null ? '' : task).trim()))).join('');

        groupEl.innerHTML = `
             <div class="flex flex-wrap justify-between items-center mb-5 pb-3 border-b border-gray-100 dark:border-gray-700">
                <div class="flex items-center gap-2"> 
                   <span class="drag-handle text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 cursor-move text-lg" draggable="true">☰</span>${MOVE_BTNS}
                   <input type="text" value="${escAttr(group.name)}" class="text-lg font-extrabold text-gray-800 dark:text-white task-group-name w-auto bg-transparent border-b border-transparent hover:border-gray-300 dark:hover:border-gray-600 focus:border-blue-500 p-1 outline-none">
                 </div>
                <button class="text-xs bg-red-50 dark:bg-red-900/30 text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900/50 font-bold px-3 py-1.5 rounded-md transition delete-task-group-btn">그룹 삭제</button>
            </div>
            
            <div class="space-y-2 tasks-container grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">${tasksHtml}</div>
            
            <div class="mt-4 pt-4 border-t border-gray-100 dark:border-gray-700">
                <button class="text-sm bg-gray-50 dark:bg-gray-700 hover:bg-gray-100 dark:hover:bg-gray-600 text-gray-600 dark:text-gray-300 font-bold px-4 py-2 rounded-lg transition add-task-btn">+ 업무 추가</button>
            </div>
        `;
        container.appendChild(groupEl);
    });
}

// 업무 줄마다 이 업무가 쓰이는 곳 — [고정] [처리량] [위젯] [원가] 작은 회색 칩(해당하는 것만).
// cfg: 지금 화면 기준 설정(미리보기) 또는 불러온 설정. 이름은 대소문자·앞뒤 공백 무시, 위젯은 업무 id(task-<id>)로 본다.
const USAGE_CHIPS = [
    ['keyTasks', '고정', '메인 보드 고정 업무'],
    ['quantityTaskTypes', '처리량', '처리량 입력 업무'],
    ['widget', '위젯', '상단 위젯(업무 수량)'],
    ['costCalcTasks', '원가', '원가(인건비) 계산']
];
export function markTaskUsage(cfg) {
    if (!cfg) return;
    const norm = (s) => String(s == null ? '' : s).trim().toLowerCase();
    const sets = {};
    ['keyTasks', 'quantityTaskTypes', 'costCalcTasks'].forEach(f => { sets[f] = new Set((cfg[f] || []).map(norm)); });
    const widgets = new Set(cfg.dashboardItems || []);
    document.querySelectorAll('#task-groups-container .task-item').forEach(row => {
        const box = row.querySelector('.task-usage');
        if (!box) return;
        const name = norm(row.querySelector('.task-name')?.value);
        const id = row.dataset.taskId || '';
        const on = (f) => f === 'widget' ? (!!id && widgets.has(taskWidgetId(id))) : (!!name && sets[f].has(name));
        const html = USAGE_CHIPS.filter(([f]) => on(f)).map(([, label, title]) =>
            `<span class="text-[10px] font-semibold text-gray-500 dark:text-gray-400 bg-gray-100 dark:bg-gray-700 rounded px-1 py-0.5" title="${escAttr(title)}">${escAttr(label)}</span>`).join('');
        if (box.innerHTML !== html) box.innerHTML = html;
    });
}

// 화면의 업무 줄을 taskGroups 모양으로 읽어 '중복' 배지를 다시 맞춘다(업무 이름 변경·줄 삭제 뒤 — admin.js refreshTaskViews)
export function markDuplicateTaskRows() {
    const cards = [...document.querySelectorAll('#task-groups-container .task-group-card')];
    const groups = cards.map(card => ({
        name: card.querySelector('.task-group-name')?.value || '',
        tasks: [...card.querySelectorAll('.task-item .task-name')].map(input => input.value)
    }));
    const dupNames = new Set(duplicateTasks(groups).map(d => d.name));
    document.querySelectorAll('#task-groups-container .task-item').forEach(row => {
        const name = (row.querySelector('.task-name')?.value || '').trim();
        row.querySelector('.task-dup-badge')?.classList.toggle('hidden', !dupNames.has(name));
    });
}

export function renderQuantityTasks(quantityTasks, taskIdNames = {}) {
    const container = document.getElementById('quantity-tasks-container');
    if (!container) return;
    container.innerHTML = '';
    
    quantityTasks.forEach((task, index) => {
        const taskEl = document.createElement('div');
        taskEl.className = 'flex items-center gap-3 p-3 rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-800 quantity-task-item group transition-colors';
        taskEl.dataset.index = index;
        taskEl.dataset.taskId = taskIdOf(task, taskIdNames);
        taskEl.innerHTML = `
            <span class="drag-handle text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 cursor-move" draggable="true">☰</span>${MOVE_BTNS} 
            <span class="flex-grow font-bold text-sm text-gray-700 dark:text-gray-300"><span class="quantity-task-name">${escAttr(task)}</span></span>
            <span class="quantity-widget-badge hidden shrink-0 text-[10px] font-bold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-900/30 border border-blue-200 dark:border-blue-700 rounded px-1.5 py-0.5" title="상단 위젯에 이 업무의 처리량이 보입니다">위젯 표시 중</span>
            <button class="text-xs text-gray-400 hover:text-red-500 dark:hover:text-red-400 font-bold px-2 py-1 rounded transition delete-quantity-task-btn opacity-0 group-hover:opacity-100 focus:opacity-100 focus-visible:opacity-100" data-index="${index}">삭제</button>
        `;
        container.appendChild(taskEl);
    });
    markQuantityWidgetBadges();
}

// 처리량 입력 업무 줄의 '위젯 표시 중' 배지 — 지금 화면의 상단 위젯 목록에 그 업무 위젯(task-<id>)이 있으면 켠다
export function markQuantityWidgetBadges() {
    const widgets = new Set([...document.querySelectorAll('#dashboard-items-container .dashboard-item-name')].map(s => s.dataset.id));
    document.querySelectorAll('#quantity-tasks-container .quantity-task-item').forEach(row => {
        const id = row.dataset.taskId || '';
        row.querySelector('.quantity-widget-badge')?.classList.toggle('hidden', !(id && widgets.has(taskWidgetId(id))));
    });
}

// opts.inWidget: 'widget' 일 때 [{ name, inWidget }](js/lib/task-config-sync.js widgetTaskChoices) — 이미 위젯에 있는 업무는 흐리게·못 고름
export function populateTaskSelectModal(targetType, opts = {}) {
    const allTasks = getAllTaskNamesFromDOM();
    const inWidget = new Set((opts.inWidget || []).filter(c => c && c.inWidget).map(c => c.name));
    const listContainer = document.getElementById('select-task-list');
    const modalTitle = document.getElementById('select-task-modal-title');

    if (!listContainer || !modalTitle) return;

    listContainer.innerHTML = '';

    if (targetType === 'key') {
        modalTitle.textContent = "메인 보드에 고정할 업무 선택";
    } else if (targetType === 'quantity') {
        modalTitle.textContent = "처리량을 입력받을 업무 선택";
    } else if (targetType === 'widget') {
        modalTitle.textContent = "상단 위젯에 처리량을 보일 업무 선택";
    }

    if (allTasks.length === 0) {
        listContainer.innerHTML = '<p class="text-gray-500 dark:text-gray-400 col-span-full text-center py-8">먼저 \'업무 등록 관리\' 섹션에서 업무를 1개 이상 생성해주세요.</p>';
        return;
    }

    allTasks.sort((a, b) => a.localeCompare(b)).forEach(taskName => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'task-select-list-btn w-full text-left p-3 rounded-xl border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 hover:bg-blue-50 dark:hover:bg-blue-900/30 hover:border-blue-300 dark:hover:border-blue-500 transition-colors font-bold text-gray-700 dark:text-gray-200 text-sm';
        button.textContent = taskName;
        button.dataset.taskName = taskName;
        if (inWidget.has(taskName)) {
            button.disabled = true;
            button.textContent = `${taskName} (이미 위젯에 있음)`;
            button.classList.add('opacity-50', 'cursor-not-allowed');
        }
        listContainer.appendChild(button);
    });
}

export function openDashboardItemModal(fullConfig) {
    const listContainer = document.getElementById('select-dashboard-item-list');
    if (!listContainer) return;
    listContainer.innerHTML = '';

    const currentItemIds = new Set();
    document.querySelectorAll('#dashboard-items-container .dashboard-item-name').forEach(item => {
        currentItemIds.add(item.dataset.id);
    });

    const allDefinitions = getAllDashboardDefinitions(fullConfig);
    let hasItemsToAdd = false;

    // 인원·시간 항목만 — 수량 항목(기본 국내송장·중국제작·직진배송, 옛 커스텀, 업무 수량 위젯)은 [+ 업무 수량 위젯 추가]로 넣는다(정의는 남긴다)
    Object.keys(allDefinitions).filter(id => allDefinitions[id].isQuantity !== true)
        .sort((a, b) => allDefinitions[a].title.localeCompare(allDefinitions[b].title)).forEach(id => {
        const itemDef = allDefinitions[id];
        const isAlreadyAdded = currentItemIds.has(id);

        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'dashboard-item-select-btn w-full text-left p-3 rounded-xl border transition-colors font-bold text-sm';
        button.textContent = itemDef.title + (id.startsWith('custom-') ? ' (커스텀)' : '');
        button.dataset.id = id;

        if (isAlreadyAdded) {
            button.disabled = true;
            button.classList.add('opacity-50', 'cursor-not-allowed', 'bg-gray-100', 'dark:bg-gray-800', 'border-gray-200', 'dark:border-gray-700', 'text-gray-400', 'dark:text-gray-500');
        } else {
            hasItemsToAdd = true;
            button.classList.add('bg-blue-50', 'dark:bg-blue-900/20', 'border-blue-200', 'dark:border-blue-800', 'text-blue-700', 'dark:text-blue-400', 'hover:bg-blue-100', 'dark:hover:bg-blue-900/40');
        }
        listContainer.appendChild(button);
    });

    if (!hasItemsToAdd) {
        const noItemsMsg = document.createElement('p');
        noItemsMsg.className = 'text-gray-500 dark:text-gray-400 col-span-full text-center py-4';
        noItemsMsg.textContent = '모든 항목이 이미 위젯에 등록되어 있습니다.';
        listContainer.appendChild(noItemsMsg);
    }

    document.getElementById('select-dashboard-item-modal').classList.remove('hidden');
}

// ─────────────────────────────────────────────────────────────────────────
// 🧭 메뉴 연결 대상 고르기
//   예전엔 링크 칸에 'supplies.html' 같은 파일명을 직접 쳐야 했다. 이제 목록에서 고른다.
//   - 화면 기능(action): 고르면 이름을 넣고 잠근다. 사이드바가 '이름'으로 버튼을 찾기 때문에
//     한 글자만 달라도 메뉴는 보이는데 눌러도 아무 일이 없다.
//   - 페이지(page): 고르면 이름이 비어 있을 때 기본 이름을 채운다. 이름은 바꿔도 된다.
//   - 직접 입력: 외부 주소 등 목록에 없는 예외용.
//   select 의 값: 'a:<이름>' · 'p:<링크>' · '__custom__' · ''(미선택)
// ─────────────────────────────────────────────────────────────────────────
const MENU_CUSTOM = '__custom__';
let pageTargets = MENU_TARGETS.filter(t => t.kind === 'page');

const escAttr = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const linkKey = (link) => String(link || '').split(/[?#]/)[0].trim();   // ?v=… 같은 꼬리 무시

// 배포.py 가 만든 pages.json(사이트의 html 목록)을 읽어, 카탈로그에 없는 새 페이지를 붙인다.
// 새 html 을 만들어 배포하기만 하면 여기 목록에 저절로 나온다. 못 읽으면(로컬 등) 카탈로그만 쓴다.
let pageListLoaded = false;   // 같은 탭에서 다시 로그인해도 '새 페이지' 가 두 번 붙지 않게
export async function loadMenuPageList() {
    if (pageListLoaded) return;
    try {
        const res = await fetch('pages.json', { cache: 'no-store' });
        if (!res.ok) return;
        const list = await res.json();
        if (!Array.isArray(list)) return;
        // 화면 기능이 이미 쓰는 링크(index.html·history.html)도 '새 페이지' 로 또 띄우지 않는다.
        const known = new Set(MENU_TARGETS.map(t => linkKey(t.link)).filter(k => k && k !== '#'));
        HIDDEN_MENU_PAGES.forEach(f => known.add(f));
        pageListLoaded = true;
        list.forEach(p => {
            const file = p && p.file ? String(p.file) : '';
            if (!file || known.has(file)) return;
            // '업무 매뉴얼 및 도구 - 물류팀 시스템' → '업무 매뉴얼 및 도구'
            const title = String(p.title || '').split(' - ')[0].trim() || file.replace(/\.html$/, '');
            pageTargets.push({ kind: 'page', name: title, link: file, icon: '📄', auto: true });
            known.add(file);
        });
    } catch (e) { /* 목록이 없어도 편집은 된다 */ }
}

function menuOptionValue(item) {
    if (!item) return '';
    if (isActionMenuName(item.name)) return 'a:' + item.name;
    const raw = String(item.link || '').trim();
    const key = linkKey(raw);
    if (!key || key === '#') return '';
    // 'manual.html#tools' · 'history.html?tab=x' 처럼 꼬리가 붙은 링크는 원문 그대로 지키려고
    // '직접 입력' 으로 둔다. 페이지 목록에서 고르게 하면 저장할 때 꼬리가 조용히 떨어진다.
    if (raw !== key) return MENU_CUSTOM;
    if (pageTargets.some(t => linkKey(t.link) === key)) return 'p:' + key;
    return MENU_CUSTOM;
}

function menuSelectHtml(selected) {
    const opt = (v, label) => `<option value="${escAttr(v)}"${v === selected ? ' selected' : ''}>${escAttr(label)}</option>`;
    const actions = MENU_TARGETS.filter(t => t.kind === 'action')
        .map(t => opt('a:' + t.name, t.name)).join('');
    const pages = pageTargets
        .map(t => opt('p:' + linkKey(t.link), `${t.name}  (${linkKey(t.link)})${t.auto ? ' · 새 페이지' : ''}`)).join('');
    return `<option value=""${selected === '' ? ' selected' : ''}>— 연결할 곳 선택 —</option>`
        + `<optgroup label="화면 기능 (이름 고정)">${actions}</optgroup>`
        + `<optgroup label="페이지">${pages}</optgroup>`
        + `<optgroup label="기타">${opt(MENU_CUSTOM, '직접 입력 (외부 주소 등)')}</optgroup>`;
}

// 메뉴 한 줄. 렌더링(저장본)과 '+ 소분류 추가'(admin.js) 가 같은 모양을 쓰도록 하나로 둔다.
export function menuItemRowHtml(item = {}) {
    const selected = menuOptionValue(item);
    const isAction = selected.startsWith('a:');
    const custom = selected === MENU_CUSTOM ? (item.link || '') : '';
    // 코드로 붙는 메뉴(menu-catalog BUILTIN_MENU_ITEMS)는 지우거나 연결을 바꿔도 다음에 다시 생긴다
    // (withBuiltinMenus 가 링크로 찾아 없으면 끼워 넣는다). 그래서 연결·삭제를 잠그고 이름·순서만 허용한다.
    // 숨기고 싶으면 '권한 관리' 에서 접근을 빼면 된다.
    const isBuiltin = BUILTIN_MENU_ITEMS.some(b => linkKey(item.link) === b.link);
    const builtinTitle = '코드로 추가된 메뉴라 지우거나 연결을 바꿔도 다시 생깁니다. 숨기려면 권한 관리에서 접근을 해제하세요.';
    return `
            <div class="flex items-center justify-between p-2.5 rounded-lg border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 hover:border-blue-300 dark:hover:border-blue-500 transition-colors menu-item group">
                <div class="flex items-center gap-3 flex-grow flex-wrap min-w-0">
                    <span class="drag-handle text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 cursor-move" draggable="true">☰</span>${MOVE_BTNS}
                    <input type="text" value="${escAttr(item.name)}" ${isAction ? 'readonly title="화면 기능은 이름이 정해져 있습니다(바꾸면 메뉴가 열리지 않습니다)"' : ''} class="menu-item-name flex-grow min-w-[8rem] p-1.5 bg-transparent border-b border-transparent hover:border-gray-300 dark:hover:border-gray-600 focus:border-blue-500 text-sm font-semibold dark:text-white outline-none ${isAction ? 'text-gray-500 dark:text-gray-400 cursor-not-allowed' : ''}" placeholder="메뉴 이름">${isAction && menuLabel(item.name) !== item.name ? `<span class="text-[11px] text-gray-500 dark:text-gray-400 whitespace-nowrap" title="저장 이름은 그대로이고 메뉴에는 이 이름으로 보입니다">화면에는 '${escAttr(menuLabel(item.name))}'</span>` : ''}
                    <select ${isBuiltin ? `disabled title="${escAttr(builtinTitle)}"` : ''} class="menu-item-link w-full sm:w-56 p-1.5 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-600 rounded text-xs text-gray-700 dark:text-gray-300 outline-none focus:border-blue-500 ${isBuiltin ? 'opacity-60 cursor-not-allowed' : ''}">${menuSelectHtml(selected)}</select>
                    <input type="text" value="${escAttr(custom)}" class="menu-item-link-custom ${selected === MENU_CUSTOM ? '' : 'hidden'} w-full sm:w-48 p-1.5 bg-transparent border-b border-gray-300 dark:border-gray-600 focus:border-blue-500 text-xs text-gray-500 dark:text-gray-400 outline-none" placeholder="https://… 또는 파일명">
                </div>
                ${isBuiltin
                    ? `<span class="text-[10px] text-gray-400 dark:text-gray-500 px-2 py-1 whitespace-nowrap" title="${escAttr(builtinTitle)}">기본 메뉴</span>`
                    : `<button class="text-xs text-gray-400 hover:text-red-500 dark:hover:text-red-400 font-bold px-2 py-1 rounded transition delete-menu-item-btn opacity-0 group-hover:opacity-100 focus:opacity-100 focus-visible:opacity-100" type="button">삭제</button>`}
            </div>
        `;
}

// 고르면 이름을 채우거나 잠그고, '직접 입력' 이면 입력칸을 연다. 컨테이너에 한 번만 건다.
export function bindMenuItemPickers(container) {
    if (!container || container.dataset.menuPickerBound) return;
    container.dataset.menuPickerBound = '1';
    container.addEventListener('change', (e) => {
        const sel = e.target.closest && e.target.closest('select.menu-item-link');
        if (!sel) return;
        const row = sel.closest('.menu-item');
        const nameEl = row.querySelector('.menu-item-name');
        const customEl = row.querySelector('.menu-item-link-custom');
        const v = sel.value;
        const wasLocked = nameEl.readOnly;
        nameEl.readOnly = false;
        nameEl.removeAttribute('title');
        nameEl.classList.remove('text-gray-500', 'dark:text-gray-400', 'cursor-not-allowed');
        if (customEl) customEl.classList.toggle('hidden', v !== MENU_CUSTOM);
        if (v.startsWith('a:')) {
            nameEl.value = v.slice(2);
            nameEl.readOnly = true;
            nameEl.title = '화면 기능은 이름이 정해져 있습니다(바꾸면 메뉴가 열리지 않습니다)';
            nameEl.classList.add('text-gray-500', 'dark:text-gray-400', 'cursor-not-allowed');
        } else if (v.startsWith('p:')) {
            const t = pageTargets.find(p => linkKey(p.link) === v.slice(2));
            // 이름이 비었거나, 방금 전까지 화면 기능 이름(잠김)이었다면 페이지 기본 이름으로 바꾼다.
            if (t && (!nameEl.value.trim() || wasLocked || nameEl.dataset.autoName === nameEl.value)) {
                nameEl.value = t.name;
                nameEl.dataset.autoName = t.name;
            }
        } else if (v === MENU_CUSTOM) {
            // 이름은 비우지 않는다. 비우면 저장할 때 그 줄이 통째로 빠지는데(이름 없는 줄은 버림),
            // 화면 기능을 실수로 바꾼 경우 '업무 마감' 같은 메뉴가 경고 없이 사라진다.
            customEl?.focus();
        }
    });
}

// 저장할 때 한 줄을 { name, link } 로 읽는다(admin-logic.js 가 쓴다). 이름이 없으면 null.
export function readMenuItem(itemEl) {
    const name = (itemEl.querySelector('.menu-item-name')?.value || '').trim();
    if (!name) return null;
    const v = itemEl.querySelector('.menu-item-link')?.value || '';
    let link = '';
    if (v.startsWith('a:')) {
        const t = MENU_TARGETS.find(x => x.kind === 'action' && x.name === v.slice(2));
        link = t ? t.link : '#';
    } else if (v.startsWith('p:')) {
        link = v.slice(2);
    } else if (v === MENU_CUSTOM) {
        link = (itemEl.querySelector('.menu-item-link-custom')?.value || '').trim();
    }
    return { name, link };
}

// 연결할 곳은 골랐는데 이름이 비어 있는 줄 수 — 저장하면 그 줄이 빠지므로 미리 알린다.
export function countNamelessMenuRows() {
    let n = 0;
    document.querySelectorAll('#menu-categories-container .menu-item').forEach(row => {
        const name = (row.querySelector('.menu-item-name')?.value || '').trim();
        const v = row.querySelector('.menu-item-link')?.value || '';
        if (!name && v) n++;
    });
    return n;
}

// 눌러도 열리지 않을 메뉴(연결 대상이 없거나, '#' 인데 화면 기능 이름이 아님) 이름 목록.
export function findDeadMenuItems(dashboardMenu) {
    const dead = [];
    (dashboardMenu || []).forEach(g => (g.items || []).forEach(i => {
        const l = String(i.link || '').trim();
        if ((!l || l === '#') && !isActionMenuName(i.name)) dead.push(`${g.category} › ${i.name}`);
    }));
    return dead;
}

export function renderDashboardMenu(menuConfig) {
    const container = document.getElementById('menu-categories-container');
    if (!container) return;
    container.innerHTML = '';
    bindMenuItemPickers(container);

    (menuConfig || []).forEach((menuGroup, index) => {
        const groupEl = document.createElement('div');
        groupEl.className = 'p-5 border border-gray-200 dark:border-gray-700 rounded-2xl bg-white dark:bg-gray-800 menu-category-card transition-colors drop-zone';
        groupEl.dataset.index = index;

        const itemsHtml = (menuGroup.items || []).map(item => menuItemRowHtml(item)).join('');

        groupEl.innerHTML = `
             <div class="flex flex-wrap justify-between items-center mb-5 pb-3 border-b border-gray-100 dark:border-gray-700">
                <div class="flex items-center gap-2"> 
                   <span class="drag-handle text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 cursor-move text-lg" draggable="true">☰</span>${MOVE_BTNS}
                   <input type="text" value="${escAttr(menuGroup.category)}" class="text-lg font-extrabold text-gray-800 dark:text-white menu-category-name w-auto bg-transparent border-b border-transparent hover:border-gray-300 dark:hover:border-gray-600 focus:border-blue-500 p-1 outline-none" placeholder="대분류 이름">
                 </div>
                <button class="text-xs bg-red-50 dark:bg-red-900/30 text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900/50 font-bold px-3 py-1.5 rounded-md transition delete-menu-category-btn" type="button">대분류 삭제</button>
            </div>
            
            <div class="space-y-2 menu-items-container min-h-[60px] p-2 -mx-2 rounded-lg border-2 border-transparent border-dashed hover:border-gray-300 dark:hover:border-gray-600 transition-colors">${itemsHtml}</div>
            
            <div class="mt-4 pt-4 border-t border-gray-100 dark:border-gray-700">
                <button class="text-sm bg-gray-50 dark:bg-gray-700 hover:bg-gray-100 dark:hover:bg-gray-600 text-gray-600 dark:text-gray-300 font-bold px-4 py-2 rounded-lg transition add-menu-item-btn" type="button">+ 소분류 추가</button>
            </div>
        `;
        container.appendChild(groupEl);
    });
}
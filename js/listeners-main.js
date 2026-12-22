// === js/listeners-main.js ===
// 설명: 메인 화면의 리스너 (실시간 현황판 제외)

import * as DOM from './dom-elements.js?v=c8b4fbfd8954-aa33fd34';
import * as State from './state.js?v=c7f5fc984ef9-a2ce38c0';
import { openEditRecordModal } from './edit-record-open.js?v=1b40476e24b3-e8d69915';

// app.js에서는 'render'만, app-data.js에서는 'updateDailyData'를 가져옵니다.
import { render } from './app.js?v=ec2659a3c26c-f86e1f07';
import { updateDailyData } from './app-data.js?v=f41d65f1efc2-c4996a74';

import { calcElapsedMinutes, showToast, showConfirm, getTodayDateString, getCurrentTime, formatTimeTo24H, escapeHtml } from './utils.js?v=a4954994ca3e-a6b412f1';
import { AUTO_END_TIME } from './lib/record-close.js?v=c8683e426085-11b6fe97';
import { applyDueLeaves } from './leave-auto-apply.js?v=ae006193c385-afa2df94';
import {
    renderPersonalAnalysis,
    renderQuantityModalInputs,
    applyPlannedPrefill,
    applyLocRecPrefill,
    renderManualAddModalDatalists,
    renderLeaveTypeModalOptions 
} from './ui.js?v=47430f523e05-a84d3554';
import {
    processClockIn, processClockOut, cancelClockOut
} from './app-logic.js?v=688ac929e1ce-5cd27cd7';
import { saveProgress, saveDayDataToHistory, previewDayClose, getPlannedQuantitiesForDate, isDayClosedOnServer, readTodayQuantitiesFromServer } from './history-data-manager.js?v=47430f523e05-a2851752';
import { changedQuantities, changedZeroList } from './lib/history-merge.js?v=f882da56f066-3d3139d2';
import { plannedPrefill, doneTasksOf } from './lib/planned-prefill.js?v=585777796ac6-3504c033';
import { aliasNameMap, aliasTaskName } from './lib/task-alias-view.js?v=2e131477eb8e-af660ceb';
import { checkMissingQuantities } from './analysis-logic.js?v=1cebfc4dbcf2-7bdf1161';
import { isLocRecTask } from './locrec-dash.js?v=6bc752cbb393-50f7cb12';
import { locRecDoneToday, refreshLocRecDone, invalidateLocRecDone } from './locrec-done.js?v=0778ec46a5d7-37785663';

import { 
    doc, updateDoc, collection, query, where, getDocs, setDoc 
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// 출퇴근 스위치를 켤 때 — 이미 퇴근한 상태면 새 출근(출근 시각 덮어쓰기·지각 재등록) 대신 퇴근 취소로 돌린다
const clockInOrUndoClockOut = async (member) => {
    if (State.appState.dailyAttendance?.[member]?.status === 'returned') {
        const yes = await showConfirm('퇴근을 취소하고 다시 근무 상태로 돌릴까요? (출근 시각은 그대로)', { title: '퇴근 취소', okText: '다시 근무' });
        if (!yes) return false;
        return await cancelClockOut(member);
    }
    return await processClockIn(member);
};

// ── 다른 화면(데이터 관리)에서도 부르는 창 열기(2026-12-02 — js/app.js openDashTarget) ──
// '오늘 처리량 입력' 창은 setupMainScreenListeners 안의 함수(마감 확인창 미리보기와 엮여 있음)를 그대로 쓴다 — 설치 전이면 아무것도 안 한다.
// 데이터 관리 업무 이력의 오늘 [처리량 수정]도 마감 전이면 이 창을 연다(2026-12-22 사용자 결정 — 마감 뒤·지난 날짜만 이력 창).
//   opts(데이터 관리가 준다): canSave() 저장 직전 권한 확인(거짓 = 저장 안 함) · onSaved() 저장 뒤 그 화면 새로 그리기
//     saveHistory(쓸값) → 됐는가. 이력에 바뀐 칸만 쓴다 — 없으면(대시보드) saveProgress. 마감과 겹쳐도 확정된 이력을 되돌리지 않는다
//     onClosed(바뀐 칸, 체크를 바꾼 업무 {업무: 참거짓}) 창을 연 사이 마감됨 — 이력 창으로 바꿔 연다(넣은 값 유지)
let todayQuantityOpener = null;
export const openTodayQuantity = (opts) => (todayQuantityOpener ? todayQuantityOpener(opts) : Promise.resolve());

/** 내 연차·근태관리 창 열기(대시보드 PC·휴대폰 버튼과 데이터 관리 바로 열기가 같이 쓴다). 로그인 전이면 안내하고 false */
export function openMyLeave() {
    const currentUser = State.appState.currentUser;
    if (!currentUser) {
        showToast('로그인이 필요합니다.', true);
        if (DOM.loginModal) DOM.loginModal.classList.remove('hidden');
        return false;
    }

    // 컨텍스트 설정
    State.context.memberToSetLeave = currentUser;
    if (DOM.leaveMemberNameSpan) DOM.leaveMemberNameSpan.textContent = currentUser;

    // '연차 현황' 탭으로 모달 열기
    renderLeaveTypeModalOptions(State.LEAVE_TYPES, 'status');

    if (DOM.leaveTypeModal) DOM.leaveTypeModal.classList.remove('hidden');
    return true;
}

export function setupMainScreenListeners() {

    // --- 개인 출퇴근 리스너 ---
    const pcAttendanceCheckbox = document.getElementById('pc-attendance-checkbox');
    if (pcAttendanceCheckbox) {
        pcAttendanceCheckbox.addEventListener('change', async (e) => {
            const currentUser = State.appState.currentUser;
            if (!currentUser) return;
            if (e.target.checked) {
                const ok = await clockInOrUndoClockOut(currentUser);
                if (!ok) e.target.checked = false;
            } else {
                // await 필수 — 예전엔 Promise 를 받아 늘 참이라, 업무 중이라 퇴근이 막혀도 스위치가 '퇴근' 으로 남았다
                const success = await processClockOut(currentUser);
                if (!success) e.target.checked = true;
            }
        });
    }

    const mobileAttendanceCheckbox = document.getElementById('mobile-attendance-checkbox');
    if (mobileAttendanceCheckbox) {
        mobileAttendanceCheckbox.addEventListener('change', async (e) => {
            const currentUser = State.appState.currentUser;
            if (!currentUser) return;
            if (e.target.checked) {
                const ok = await clockInOrUndoClockOut(currentUser);   // 위 PC 쪽과 같은 길
                if (!ok) e.target.checked = false;
            } else {
                const success = await processClockOut(currentUser);   // await 필수 — 위 PC 쪽 주석 참고
                if (!success) e.target.checked = true;
            }
        });
    }

    if (DOM.pcClockOutCancelBtn) {
        DOM.pcClockOutCancelBtn.addEventListener('click', () => {
            const currentUser = State.appState.currentUser;
            if (currentUser) cancelClockOut(currentUser);
        });
    }

    if (DOM.mobileClockOutCancelBtn) {
        DOM.mobileClockOutCancelBtn.addEventListener('click', () => {
            const currentUser = State.appState.currentUser;
            if (currentUser) cancelClockOut(currentUser);
        });
    }
    
    // 내 연차관리 버튼 리스너 (PC)
    if (DOM.openMyLeaveBtn) {
        DOM.openMyLeaveBtn.addEventListener('click', () => {
            if (!openMyLeave()) return;
            if (DOM.menuDropdown) DOM.menuDropdown.classList.add('hidden');
        });
    }

    // 내 연차관리 버튼 리스너 (Mobile)
    if (DOM.openMyLeaveBtnMobile) {
        DOM.openMyLeaveBtnMobile.addEventListener('click', () => {
            if (!openMyLeave()) return;
            if (DOM.navContent) DOM.navContent.classList.add('hidden');
        });
    }


    // --- 하단 완료 로그 리스너 ---
    if (DOM.workLogBody) {
        DOM.workLogBody.addEventListener('click', (e) => {
            const deleteBtn = e.target.closest('button[data-action="delete"]');
            if (deleteBtn) {
                State.context.recordToDeleteId = deleteBtn.dataset.recordId;
                State.context.deleteMode = 'single';
                const msgEl = document.getElementById('delete-confirm-message');
                if (msgEl) msgEl.textContent = '이 업무 기록을 삭제하시겠습니까?';
                if (DOM.deleteConfirmModal) DOM.deleteConfirmModal.classList.remove('hidden');
                return;
            }
            const editBtn = e.target.closest('button[data-action="edit"]');
            if (editBtn) {
                openEditRecordModal(editBtn.dataset.recordId);   // 오래 켜진 업무 경고도 같은 창(js/edit-record-open.js)
                return;
            }
        });
    }

    // --- 하단 버튼 (마감, 저장, 수동추가) 리스너 ---
    // 🔥 [핵심 수정] 진행 중인 업무가 없어도 확인 창을 띄우도록 수정

    // 마감 미리보기를 확인창에 그린다. 마감은 되돌릴 수 없으므로
    // '무엇이 마감되고 무엇이 삭제되는지' 를 누르기 전에 보여 준다.
    const renderEndShiftPreview = () => {
        const box = DOM.endShiftPreview;
        if (!box) return;
        const t = DOM.endShiftTimeInput ? DOM.endShiftTimeInput.value : '';
        if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(t)) {
            box.innerHTML = '<span class="text-red-600">마감 시각을 17:30 형식으로 입력해 주세요.</span>';
            return;
        }
        const p = previewDayClose(State.appState.workRecords || [],
                                 State.appState.dailyAttendance || {}, t);
        const 시간 = (m) => {
            const v = Math.round(m || 0);
            if (v < 60) return `${v}분`;
            return v % 60 ? `${Math.floor(v / 60)}시간 ${v % 60}분` : `${Math.floor(v / 60)}시간`;
        };
        const 줄 = [
            `· 진행 중 기록 <b>${escapeHtml(p.closed)}건</b>이 마감됩니다 (합계 ${시간(p.closedMinutes)})`,
            `· 퇴근 미기록 <b>${escapeHtml(p.outTimeFixed)}명</b>의 퇴근시각이 <b>${escapeHtml(t)}</b>로 확정됩니다`,
        ];
        // 기본값이 17:30 이라 '늦게 눌렀을 때 부풀기' 는 막았지만, 반대로 **진짜 늦게까지
        // 일한 날** 이 조용히 깎인다. 부풀기는 27시간처럼 터무니없는 숫자로 드러나지만
        // 깎이는 쪽은 '조금 적은' 값이라 아무도 신고하지 않는다. 그래서 알려 준다.
        const 지금t = getCurrentTime();
        if (지금t > t) {
            줄.push(`· <span class="text-amber-700">지금 ${escapeHtml(지금t)} 인데 <b>${escapeHtml(t)}</b> 기준으로 마감합니다.`
                + ' 더 늦게까지 일한 날이면 위 시각을 고쳐 주세요.</span>');
        }
        if (p.deleted > 0) {
            const 사유 = [];
            if (p.deletedCompleted) 사유.push(`${p.deletedCompleted}건은 이미 종료된 0분 기록`);
            if (p.lateStart) 사유.push(`${p.lateStart}건은 ${t} 보다 늦게 시작`);
            줄.push(`· <span class="text-red-600 font-bold">${escapeHtml(p.deleted)}건은 0분이 되어 삭제됩니다`
                + (사유.length ? ` (그중 ${사유.join(', ')})` : '') + '</span>');
        }
        if (p.clamped > 0) 줄.push(`· ${p.clamped}건은 조퇴/퇴근 시각까지만 계산됩니다`);
        if (p.outTimeBeforeIn > 0) {
            줄.push(`· <span class="text-red-600 font-bold">${escapeHtml(p.outTimeBeforeIn)}명은 출근시각이 ${escapeHtml(t)} 보다 늦습니다`
                + ' — 이대로는 마감할 수 없습니다</span>');
        }
        if (p.invalid > 0) {
            줄.push('· <span class="text-red-600 font-bold">'
                + `${escapeHtml(p.invalid)}건은 시작시각이 HH:MM 형식이 아닙니다 — 이대로는 마감할 수 없습니다</span>`);
        }
        줄.push(`· 이미 종료된 기록 ${p.kept}건은 그대로 유지됩니다`);
        // 처리량 미입력 — 안내만 한다(마감은 막지 않는다, UX 개선 5번). 진행 중 기록은 마감되면 시간이 생기므로 '한 업무' 로 센다.
        // ⚠️ 업무마감봇이 이 상자의 innerText 를 로그로만 남긴다 — 버튼은 data-act 가 아닌 data-end-shift-qty 로 둔다.
        const 미입력 = checkMissingQuantities({
            workRecords: (State.appState.workRecords || []).map(r =>
                (r && (r.status === 'ongoing' || r.status === 'paused') && !(r.duration > 0)) ? { ...r, duration: 1 } : r),
            taskQuantities: State.appState.taskQuantities || {},
            confirmedZeroTasks: State.appState.confirmedZeroTasks || []
        });
        if (미입력.length > 0) {
            const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
            줄.push(`· <span class="text-amber-700">처리량 미입력 <b>${미입력.length}종</b> (${미입력.map(esc).join(', ')})</span>`
                + ' <button type="button" data-end-shift-qty class="ml-1 font-bold text-blue-700 underline hover:text-blue-900">지금 입력</button>');
        }
        box.innerHTML = 줄.map(x => `<div>${x}</div>`).join('');
    };

    // 마감 미리보기의 [지금 입력] → 오늘 처리량 입력 창(마감 확인창 위에 뜬다). 저장하면 미리보기를 다시 센다.
    if (DOM.endShiftPreview) {
        DOM.endShiftPreview.addEventListener('click', (e) => {
            if (e.target.closest('[data-end-shift-qty]')) openTodayQuantityModal();
        });
    }

    const openEndShiftModal = async () => {
        // ⏰ 시각이 된 예약 외출·조퇴를 먼저 적용한다 — 미리보기·마감이 그 사람의 업무를 마감 시각까지 세지 않게
        try { await applyDueLeaves(); } catch (e) { console.warn('[예약 근태] 마감 전 적용 실패:', e); }
        const ongoingRecords = (State.appState.workRecords || []).filter(r => r.status === 'ongoing' || r.status === 'paused');

        if (ongoingRecords.length > 0) {
            const ongoingTaskNames = new Set(ongoingRecords.map(r => r.task));
            const ongoingTaskCount = ongoingTaskNames.size;
            if (DOM.endShiftConfirmTitle) DOM.endShiftConfirmTitle.textContent = `진행 중인 업무 ${ongoingTaskCount}종`;
            if (DOM.endShiftConfirmMessage) DOM.endShiftConfirmMessage.textContent = `총 ${ongoingRecords.length}명이 참여 중인 ${ongoingTaskCount}종의 업무가 있습니다. 모두 종료하고 마감하시겠습니까?`;
        } else {
            if (DOM.endShiftConfirmTitle) DOM.endShiftConfirmTitle.textContent = `오늘 업무 마감`;
            if (DOM.endShiftConfirmMessage) DOM.endShiftConfirmMessage.textContent = `진행 중인 업무가 없습니다. 이대로 오늘 업무를 마감하시겠습니까?`;
        }
        // 기본값은 업무일 종료시각(17:30). **단 그보다 일찍 마감하면 현재시각.**
        //
        // 왜 현재시각이 아닌가 — 이 칸의 값이 그날 **전원의 퇴근시각**이 된다.
        // 깜빡하고 밤 10시에 마감을 누르면 그대로 10시 퇴근으로 확정됐다
        // (2026-10-01 에 같은 종류로 근무시간이 27시간 부풀었다).
        //
        // 왜 그냥 17:30 이 아닌가 — 오전에 일찍 마감하는 날 17:30 을 넣으면 이번엔
        // 반대로 아직 오지 않은 시각이 퇴근시각이 되어 부풀린다. 둘 중 **이른 쪽**을 쓴다.
        // (늦게까지 일한 날은 이 칸을 손으로 고치면 된다 — 미리보기가 결과를 보여 준다)
        const 지금 = getCurrentTime();
        if (DOM.endShiftTimeInput) {
            DOM.endShiftTimeInput.value = (지금 < AUTO_END_TIME) ? 지금 : AUTO_END_TIME;
        }
        renderEndShiftPreview();
        if (DOM.endShiftConfirmModal) DOM.endShiftConfirmModal.classList.remove('hidden');
    };

    if (DOM.endShiftTimeInput) {
        DOM.endShiftTimeInput.addEventListener('input', renderEndShiftPreview);
        DOM.endShiftTimeInput.addEventListener('change', renderEndShiftPreview);
    }

    if (DOM.endShiftBtn) {
        DOM.endShiftBtn.addEventListener('click', openEndShiftModal);
    }

    if (DOM.endShiftBtnMobile) {
        DOM.endShiftBtnMobile.addEventListener('click', () => {
            openEndShiftModal();
            if (DOM.navContent) DOM.navContent.classList.add('hidden');
        });
    }


    if (DOM.saveProgressBtn) {
        // 수동 저장은 검증 플래그 없이 저장한다 (isQuantityVerified = false)
        DOM.saveProgressBtn.addEventListener('click', () => saveProgress(false, false));
    }

    if (DOM.openManualAddBtn) {
        DOM.openManualAddBtn.addEventListener('click', () => {
            document.getElementById('manual-add-start-time').value = getCurrentTime();
            document.getElementById('manual-add-end-time').value = '';
            renderManualAddModalDatalists(State.appState, State.appConfig);
            if (DOM.manualAddRecordModal) DOM.manualAddRecordModal.classList.remove('hidden');
        });
    }

    // --- 패널 접기/펴기 (모바일) 리스너 ---
    [DOM.toggleCompletedLog, DOM.toggleAnalysis, DOM.toggleSummary].forEach(toggle => {
        if (!toggle) return;
        toggle.addEventListener('click', () => {
            if (window.innerWidth >= 768) return;
            const content = toggle.nextElementSibling;
            const arrow = toggle.querySelector('svg');
            if (!content) return;
            content.classList.toggle('hidden');
            if (arrow) arrow.classList.toggle('rotate-180');
        });
    });

    // --- 헤더 메뉴 / 햄버거 메뉴 리스너 ---
    if (DOM.hamburgerBtn && DOM.navContent) {
        DOM.hamburgerBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            DOM.navContent.classList.toggle('hidden');
        });
        DOM.navContent.addEventListener('click', (e) => {
            if (window.innerWidth < 768 && e.target.closest('a, button')) {
                DOM.navContent.classList.add('hidden');
            }
        });
    }

    if (DOM.menuToggleBtn) {
        DOM.menuToggleBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (DOM.menuDropdown) DOM.menuDropdown.classList.toggle('hidden');
        });
    }

    document.addEventListener('click', (e) => {
        if (DOM.navContent && DOM.hamburgerBtn) {
            const isClickInsideNav = DOM.navContent.contains(e.target);
            const isClickOnHamburger = DOM.hamburgerBtn.contains(e.target);
            if (!DOM.navContent.classList.contains('hidden') && !isClickInsideNav && !isClickOnHamburger) {
                DOM.navContent.classList.add('hidden');
            }
        }
        if (DOM.menuDropdown && DOM.menuToggleBtn) {
            const isClickInsideMenu = DOM.menuDropdown.contains(e.target);
            const isClickOnMenuBtn = DOM.menuToggleBtn.contains(e.target);
            if (!DOM.menuDropdown.classList.contains('hidden') && !isClickInsideMenu && !isClickOnMenuBtn) {
                DOM.menuDropdown.classList.add('hidden');
            }
        }
    });

    // --- 처리량 입력 (메뉴) 리스너 ---
    // PC 사이드바·휴대폰 메뉴·마감 확인창의 [지금 입력] 이 같은 창을 연다(예전엔 PC/휴대폰 두 벌이 복사돼 있었다).
    // 마감된 날은 이 창으로 저장하지 않는다 — 원본이 비어 빈칸으로 열리고, 이력 정정은 데이터 관리 창이 맡는다. 확인이 안 되면 막는다.
    const blockIfDayNotOpen = async () => {
        const 상태 = await isDayClosedOnServer(getTodayDateString());
        if (상태 === 'open') return false;
        showToast(상태 === 'closed'
            ? '오늘은 이미 마감되어 이 창에서는 저장할 수 없습니다. 데이터 관리의 오늘 날짜에서 처리량을 수정해 주세요.'
            : '마감 여부를 확인하지 못해 처리량을 저장할 수 없습니다. 연결을 확인한 뒤 다시 시도해 주세요.', true);
        return true;
    };

    const openTodayQuantityModal = async ({ canSave = null, onSaved = null, saveHistory = null, onClosed = null } = {}) => {
        if (!State.auth || !State.auth.currentUser) {
            showToast('로그인이 필요합니다.', true);
            if (DOM.loginModal) DOM.loginModal.classList.remove('hidden');
            return;
        }
        if (await blockIfDayNotOpen()) return;
        // 오늘 숫자(업무 기록·근태)가 들어온 뒤에 연다 — 저장이 이력에 함께 쓰는 값이라 비어 있으면 안 된다
        const { whenTodayLoaded, getSubscribedDate } = await import('./app-sync.js?v=47430f523e05-2b6d8a03');
        const loaded = await Promise.race([whenTodayLoaded().then(() => true), new Promise(r => setTimeout(() => r(false), 15000))]);
        // 자정을 넘긴 탭 — 메모리는 어제 것이라, 새 날짜에 쓰면 어제 근태가 섞인다. 열 때와 저장 직전에 본다
        const dayKey = getTodayDateString();
        const blockIfDayChanged = () => {
            if (getTodayDateString() === dayKey && getSubscribedDate() === dayKey) return false;
            showToast('날짜가 바뀌었습니다. 화면을 새로고침한 뒤 다시 열어 주세요.', true);
            return true;
        };
        if (loaded && blockIfDayChanged()) return;
        // 칸은 서버 값으로 채운다 — 끊겼다 이어진 화면의 낡은 값으로 열리지 않게
        const now = loaded ? await readTodayQuantitiesFromServer() : null;
        if (!now) { showToast('오늘 처리량을 읽지 못해 창을 열지 않았습니다. 연결을 확인한 뒤 다시 시도해 주세요.', true); return; }

        const todayData = { workRecords: State.appState.workRecords || [], ...now };
        const missingTasksList = checkMissingQuantities(todayData);
        // 정렬: 누락 → 오늘 한 업무(진행 중 포함) → 나머지 (ui-modals.js renderQuantityModalInputs)
        const doneTodayTasks = [...new Set((State.appState.workRecords || []).map(r => r && r.task).filter(Boolean))];

        // 그릴 때의 값 — 저장은 이것과 달라진 칸만 쓴다(저녁 자동 입력·빈 메모리로 그린 칸을 덮지 않게)
        const 그릴때처리량 = { ...now.taskQuantities };
        const 그릴때0건 = [...now.confirmedZeroTasks];
        const 지금이름 = (n) => aliasTaskName(n, State.appConfig);
        renderQuantityModalInputs(그릴때처리량, State.appConfig.quantityTaskTypes || [], missingTasksList, [...new Set(그릴때0건.map(지금이름))], doneTodayTasks);
        // 오늘 작업 기록이 있는데 처리량이 빈 업무는 미리 저장해 둔 오늘 예정 물량으로 채운다(2026-10-26)
        const canon = (n) => aliasTaskName(n, State.appConfig);
        applyPlannedPrefill(plannedPrefill(그릴때처리량, aliasNameMap(getPlannedQuantitiesForDate(getTodayDateString()), State.appConfig),
            그릴때0건, doneTasksOf(State.appState.workRecords, State.appConfig.quantityTaskTypes || [], canon), canon));
        // 로케이션 동선관리 — 변경 추천 표 오늘 완료 건수로 채운다(예정값보다 우선, 2026-11-25). 창을 열 때 새로 읽는다
        const locTask = (State.appConfig.quantityTaskTypes || []).find(isLocRecTask);
        // 이미 처리량이 있거나(옛 이름 칸 포함) '0건 확인'이면 채우지 않는다(리뷰 2026-11-25)
        const locHas = locTask && (Object.keys(그릴때처리량).some(k => 지금이름(k) === locTask && Number(그릴때처리량[k]) > 0)
            || 그릴때0건.map(지금이름).includes(locTask));
        if (locTask && !locHas) {
            const fillLoc = () => {
                const modal = document.getElementById('quantity-modal');
                if (modal && !modal.classList.contains('hidden') && State.context.quantityModalContext.mode === 'today') applyLocRecPrefill(locTask, locRecDoneToday());
            };
            invalidateLocRecDone();
            refreshLocRecDone().then(fillLoc, () => {});   // 대시보드 카드도 같은 값을 받는다(locrec-done.js 콜백 목록)   // 읽기가 끝난 뒤 한 번(못 읽었으면 예전 값 · 없으면 안 채움)
        }

        const title = document.getElementById('quantity-modal-title');
        if (title) title.textContent = '오늘의 처리량 입력';

        State.context.quantityModalContext.mode = 'today';
        State.context.quantityModalContext.dateKey = null;

        // false 를 돌려주면 창을 닫지 않는다(listeners-form-quantity.js) — 저장이 안 됐는데 닫히면 입력이 사라진다.
        State.context.quantityModalContext.onConfirm = async (newQuantities, confirmedZeroTasks) => {
            if (canSave && !canSave()) return false;   // 🔒 연 화면의 권한(데이터 관리 = 이력 기록 수정)
            if (blockIfDayChanged()) return false;
            // 창을 열어 둔 사이 마감됐을 수 있다 — 저장 직전에 다시 본다(false = 창 유지)
            if (onClosed && await isDayClosedOnServer(dayKey) === 'closed') {
                const 처음체크 = new Set(그릴때0건.map(지금이름)), 지금체크 = new Set(confirmedZeroTasks);
                const 바꾼체크 = Object.fromEntries(Object.keys(newQuantities).filter(t => 처음체크.has(t) !== 지금체크.has(t)).map(t => [t, 지금체크.has(t)]));
                await onClosed(changedQuantities(그릴때처리량, newQuantities), 바꾼체크);
                return false;
            }
            if (await blockIfDayNotOpen()) return false;
            // 달라진 칸만 쓴다. 안 바꾼 칸은 빈칸이어도 0 으로 저장하지 않는다.
            const 바뀐칸 = changedQuantities(그릴때처리량, newQuantities);
            const 칸있음 = Object.keys(바뀐칸).length > 0;
            const 새확인목록 = changedZeroList(그릴때0건, Object.keys(newQuantities), confirmedZeroTasks, 지금이름);
            if (!칸있음 && 새확인목록 === null) {
                showToast('바뀐 값이 없습니다.');
                return true;
            }
            const saved = await updateDailyData({
                ...(칸있음 ? { taskQuantities: 바뀐칸 } : {}),
                ...(새확인목록 !== null ? { confirmedZeroTasks: 새확인목록 } : {})
            }, { requireOnline: true, timeoutMs: 10000 });
            if (!saved) return false;   // 오류 안내는 updateDailyData 가 한 번 띄웠다

            if (칸있음) State.appState.taskQuantities = { ...(State.appState.taskQuantities || {}), ...바뀐칸 };
            if (새확인목록 !== null) State.appState.confirmedZeroTasks = 새확인목록;

            // 오늘 입력은 검증 플래그 없이 저장한다
            // (isAutoSave=true 로 주어 saveProgress 자체 토스트를 끄고, 결과만 여기서 한 번 알린다)
            // 처리량 자체는 위 updateDailyData 로 이미 반영됐다 — 확인은 먼저 알린다.
            showToast('오늘의 처리량을 반영했습니다.');
            // 마감 확인창에서 [지금 입력] 으로 왔으면 미리보기의 '처리량 미입력' 줄을 새로 센다
            if (DOM.endShiftConfirmModal && !DOM.endShiftConfirmModal.classList.contains('hidden')) renderEndShiftPreview();

            // ⚠️ await 를 빼면 안 된다. 이 호출이 떠 있는 동안 사용자가 '업무 마감'을 누르면,
            //    뒤늦게 끝난 이쪽이 마감 전 상태(ongoing)로 이력을 통째 덮어쓴다.
            //    (workRecords 는 배열이라 merge 가 아니라 교체다)
            const resToday = saveHistory
                ? (await saveHistory({ ...(칸있음 ? { taskQuantities: 바뀐칸 } : {}), ...(새확인목록 !== null ? { confirmedZeroTasks: 새확인목록 } : {}) }) ? 'saved' : 'failed')
                : await saveProgress(true, false);
            // 'nothing'(저장할 게 없음)은 정상, 'failed' 만 오류로 안내한다.
            if (resToday === 'failed') showToast('처리량은 반영됐지만 이력 저장에 실패했습니다. 연결을 확인해 주세요.', true);
            if (onSaved) { try { await onSaved(); } catch (e) { console.warn('[처리량] 저장 뒤 화면 새로 그리기 실패:', e); } }   // 저장은 끝났다 — 저장 실패로 안내하지 않는다
            return true;
        };

        State.context.quantityModalContext.onCancel = () => {};

        // 다른 모드(데이터 관리의 '수정 저장')가 바꿔 둔 버튼 글자를 되돌린다
        if (DOM.confirmQuantityBtn && !DOM.confirmQuantityBtn.disabled) DOM.confirmQuantityBtn.textContent = '확인 및 저장';

        const quantityModalEl = document.getElementById('quantity-modal');
        if (quantityModalEl) quantityModalEl.classList.remove('hidden');
    };

    todayQuantityOpener = openTodayQuantityModal;   // 데이터 관리 바로 열기(openTodayQuantity)

    if (DOM.openQuantityModalTodayBtn) {
        DOM.openQuantityModalTodayBtn.addEventListener('click', () => {
            openTodayQuantityModal();
            if (DOM.menuDropdown) DOM.menuDropdown.classList.add('hidden');
        });
    }

    if (DOM.openQuantityModalTodayBtnMobile) {
        DOM.openQuantityModalTodayBtnMobile.addEventListener('click', () => {
            openTodayQuantityModal();
            if (DOM.navContent) DOM.navContent.classList.add('hidden');
        });
    }

    // --- 분석 패널 리스너 ---
    const analysisTabs = document.getElementById('analysis-tabs');
    if (analysisTabs) {
        analysisTabs.addEventListener('click', (e) => {
            const button = e.target.closest('.analysis-tab-btn');
            if (!button) return;
            const panelId = button.dataset.tabPanel;
            if (!panelId) return;

            // index.html 의 탭 버튼 클래스와 같은 목록(다크모드 포함)
            const TAB_ON = ['font-bold', 'text-blue-600', 'dark:text-blue-400', 'border-blue-600', 'dark:border-blue-400'];
            const TAB_OFF = ['font-medium', 'text-gray-400', 'dark:text-gray-500', 'border-transparent', 'hover:text-gray-700', 'dark:hover:text-gray-300', 'hover:border-gray-300', 'dark:hover:border-gray-600'];
            analysisTabs.querySelectorAll('.analysis-tab-btn').forEach(btn => {
                btn.classList.remove(...TAB_ON);
                btn.classList.add(...TAB_OFF);
            });
            button.classList.remove(...TAB_OFF);
            button.classList.add(...TAB_ON);

            document.querySelectorAll('.analysis-tab-panel').forEach(panel => {
                panel.classList.add('hidden');
            });
            const panelToShow = document.getElementById(panelId);
            if (panelToShow) {
                panelToShow.classList.remove('hidden');
            }
        });
    }

    if (DOM.analysisMemberSelect) {
        DOM.analysisMemberSelect.addEventListener('change', (e) => {
            const selectedMember = e.target.value;
            renderPersonalAnalysis(selectedMember, State.appState);
        });
    }
}
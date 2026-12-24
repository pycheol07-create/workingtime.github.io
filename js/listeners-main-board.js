// === js/listeners-main-board.js ===
// 설명: 메인 화면의 '실시간 현황판'(업무 카드, 팀원 현황) 관련 리스너를 담당합니다.

import * as DOM from './dom-elements.js?v=c8b4fbfd8954-aa33fd34';
import * as State from './state.js?v=c7f5fc984ef9-a2ce38c0';
import { render } from './app.js?v=c9be24107e82-f86e1f07';
import { showToast, formatTimeTo24H, showConfirm, getCurrentTime } from './utils.js?v=a4954994ca3e-a6b412f1';
import { isLeaveActiveAt } from './lib/leave-timing.js?v=56494f977986-82fd27e6';
import { renderLeaveTypeModalOptions } from './ui.js?v=ba52b1e3781d-a84d3554';
import { nameWithRankPosition } from './lib/member-title.js?v=9a5f2a824905-0bafbd16';
import { openTeamSelectForTask } from './listeners-form-team.js?v=c9be24107e82-b3ccf5fa';
import {
    stopWorkIndividual, pauseWorkGroup, resumeWorkGroup,
    pauseWorkIndividual, resumeWorkIndividual,
    processClockIn, processClockOut, cancelClockOut, cancelClockIn,
    startWorkGroup,
    addMembersToWorkGroup,
    pauseWorkByTask, resumeWorkByTask
} from './app-logic.js?v=ae8302db55a8-5cd27cd7';

import { initializeInspectionSession, openInspectionManager } from './inspection-logic.js?v=2efee05a5066-4c39e921';
import { openTotalInspection } from './total-inspection-logic.js?v=488868a84401-83da7ab4';   // 진행 목록 구독은 창이 열린 동안만(닫으면 해제)
import { isRefillTask, refillAllowed, openRefillFromDash } from './refill-dash.js?v=81334b13175e-5325a933';
import { openLocRecFromDash } from './locrec-dash.js?v=ef8e5c2a016b-50f7cb12';
import { openReworkFromDash } from './rework-dash.js?v=2efee05a5066-19b79ad6';   // 상품재작업 매니저(2026-12-03) — 창 모듈은 열 때 불러온다
import { TASK, isT } from './task-names.js?v=33eb5ccd69bc-26ab8ff7';

// 근태 설정 모달 열기 헬퍼 함수
const openLeaveModal = (memberName) => {
    if (DOM.leaveMemberNameSpan) DOM.leaveMemberNameSpan.textContent = memberName;
    State.context.memberToSetLeave = memberName;
    renderLeaveTypeModalOptions(State.LEAVE_TYPES);
    if (DOM.leaveTypeModal) DOM.leaveTypeModal.classList.remove('hidden');
};

// 통합 액션 모달 열기 (관리자/본인 공용)
const openMemberActionModal = (memberName) => {
    State.context.memberToAction = memberName;
    
    // 💡 직급 정보 가져와서 이름 뒤에 붙여주기
    const displayName = nameWithRankPosition(State.appConfig, memberName);   // '이름 직급 · 직책'
    
    if (DOM.actionMemberName) DOM.actionMemberName.textContent = displayName;

    const ongoingRecord = (State.appState.workRecords || []).find(r => r.member === memberName && r.status === 'ongoing');
    const pausedRecord = (State.appState.workRecords || []).find(r => r.member === memberName && r.status === 'paused');
    const attendance = State.appState.dailyAttendance?.[memberName];
    const status = attendance?.status || 'none';

    // 근태 상태 확인 (일일 근태 + 기간 근태 병합 확인)
    const combinedOnLeaveMembers = [...(State.appState.dailyOnLeaveMembers || []), ...(State.appState.dateBasedOnLeaveMembers || [])];
    // 외출 중이더라도 종료(복귀) 시간이 있으면 근태 중이 아님
    const leaveInfo = combinedOnLeaveMembers.find(m => m.member === memberName && isLeaveActiveAt(m, getCurrentTime()));

    // 상태 배지 & 시간 정보 업데이트
    if (DOM.actionMemberStatusBadge && DOM.actionMemberTimeInfo) {
         if (ongoingRecord) {
            DOM.actionMemberStatusBadge.textContent = `업무 중 (${ongoingRecord.task})`;
            DOM.actionMemberStatusBadge.className = 'inline-flex items-center px-3 py-1 rounded-full text-sm font-semibold bg-blue-100 text-blue-800';
            DOM.actionMemberTimeInfo.textContent = `출근: ${formatTimeTo24H(attendance?.inTime)} | 업무시작: ${formatTimeTo24H(ongoingRecord.startTime)}`;
        } else if (pausedRecord) {
            DOM.actionMemberStatusBadge.textContent = '휴식 중';
            DOM.actionMemberStatusBadge.className = 'inline-flex items-center px-3 py-1 rounded-full text-sm font-semibold bg-yellow-100 text-yellow-800';
            DOM.actionMemberTimeInfo.textContent = `출근: ${formatTimeTo24H(attendance?.inTime)}`;
        } else if (leaveInfo) {
            // 근태 중일 때의 배지 표시
            DOM.actionMemberStatusBadge.textContent = `${leaveInfo.type} 중`;
            DOM.actionMemberStatusBadge.className = 'inline-flex items-center px-3 py-1 rounded-full text-sm font-semibold bg-gray-200 text-gray-700';
            
            let timeInfo = '';
            if (leaveInfo.startTime) {
                timeInfo = `${formatTimeTo24H(leaveInfo.startTime)} ~ ${leaveInfo.endTime ? formatTimeTo24H(leaveInfo.endTime) : ''}`;
            } else if (leaveInfo.startDate) {
                timeInfo = `${leaveInfo.startDate} ~ ${leaveInfo.endDate || ''}`;
            }
            DOM.actionMemberTimeInfo.textContent = timeInfo;

        } else if (status === 'active') {
            DOM.actionMemberStatusBadge.textContent = '대기 중';
            DOM.actionMemberStatusBadge.className = 'inline-flex items-center px-3 py-1 rounded-full text-sm font-semibold bg-green-100 text-green-800';
            DOM.actionMemberTimeInfo.textContent = `출근: ${formatTimeTo24H(attendance.inTime)}`;
        } else if (status === 'returned') {
            DOM.actionMemberStatusBadge.textContent = '퇴근 완료';
            DOM.actionMemberStatusBadge.className = 'inline-flex items-center px-3 py-1 rounded-full text-sm font-semibold bg-gray-100 text-gray-600';
            DOM.actionMemberTimeInfo.textContent = `출근: ${formatTimeTo24H(attendance.inTime)} / 퇴근: ${formatTimeTo24H(attendance.outTime)}`;
        } else {
            DOM.actionMemberStatusBadge.textContent = '출근 전';
            DOM.actionMemberStatusBadge.className = 'inline-flex items-center px-3 py-1 rounded-full text-sm font-semibold bg-gray-100 text-gray-400';
            DOM.actionMemberTimeInfo.textContent = '';
        }
    }

    // [버튼 표시 로직]
    const isOnLeave = !!leaveInfo;
    
    // 1. 출근/퇴근/복귀(퇴근취소) 버튼: 근태 중이 아닐 때만 상황에 맞춰 표시
    if (DOM.adminClockInBtn) DOM.adminClockInBtn.classList.toggle('hidden', isOnLeave || status === 'active' || status === 'returned');
    if (DOM.adminClockOutBtn) DOM.adminClockOutBtn.classList.toggle('hidden', isOnLeave || status !== 'active');
    if (DOM.adminCancelClockOutBtn) DOM.adminCancelClockOutBtn.classList.toggle('hidden', isOnLeave || status !== 'returned');
    // 출근 취소: 출근(또는 퇴근)했고 업무 중이 아닐 때. 막는 조건은 cancelClockIn 이 다시 본다
    const cancelInBtn = document.getElementById('admin-cancel-clock-in-btn');
    if (cancelInBtn) cancelInBtn.classList.toggle('hidden', isOnLeave || !!ongoingRecord || !!pausedRecord || (status !== 'active' && status !== 'returned'));
    
    // 2. 근태 취소(복귀) 버튼: 근태 중일 때만 표시 (빨간 버튼)
    if (DOM.adminCancelLeaveBtn) {
        DOM.adminCancelLeaveBtn.classList.toggle('hidden', !isOnLeave);
        if (isOnLeave && DOM.adminCancelLeaveText) {
            // "외출", "조퇴" 이면 "복귀", 그 외(연차, 결근 등)면 "취소"
            const actionText = (leaveInfo.type === '외출' || leaveInfo.type === '조퇴') ? '복귀' : '취소';
            DOM.adminCancelLeaveText.textContent = `${leaveInfo.type} ${actionText}`;
        }
    }

    // 3. 근태 설정 버튼: 항상 표시 (파란 버튼) - 근무 중이어도 조퇴/외출 설정 가능
    if (DOM.openLeaveModalBtn) {
        DOM.openLeaveModalBtn.classList.remove('hidden');
    }

    if (DOM.memberActionModal) DOM.memberActionModal.classList.remove('hidden');
};

export function setupMainBoardListeners() {

    // 업무를 새로 시작할 때 그 업무의 창을 연다(인원 추가 때는 열지 않음).
    //   샘플검수 → 검수 창, 전량검수 → 전량검수 창, 채우기 → 지시서 창(오늘 지시서가 없거나 휴일이면 안내만 — js/refill-dash.js).
    //   #confirm-team-select-btn 은 dom-elements.js 에 내보내져 있지 않아 문서 위임으로 받는다
    //   (예전 DOM.confirmTeamSelectBtn 은 undefined 라 검수 창 자동 열기가 동작하지 않았다 — 2026-10-20 수정).
    //   [출근하고 시작] 이 코드로 누르는 click() 도 여기로 온다. 값은 클릭 순간(시작 처리 전)에 읽는다.
    //   시작이 실패하면(출근 전·이미 업무 중·충돌) 열지 않는다 — 인원 선택 창이 닫히고 선택한 사람 모두의 진행 기록이
    //   생긴 것을 짧게 확인한 뒤에만 연다(최대 START_WAIT_MS, 넘으면 포기).
    const START_WAIT_MS = 6000, START_POLL_MS = 200;
    const openSampleInsp = () => {
        initializeInspectionSession();
        if (DOM.inspectionManagerModal) DOM.inspectionManagerModal.classList.remove('hidden');
        // 휴대폰·터치 화면에서는 자동 초점을 주지 않는다(키보드가 올라와 창을 가림)
        if (!matchMedia('(max-width:768px), (pointer:coarse)').matches) {
            if (DOM.inspProductNameInput) DOM.inspProductNameInput.focus();
        }
    };
    const openTotalInsp = () => openTotalInspection();
    document.addEventListener('click', (e) => {
        const t = e.target;
        if (!t || !t.closest || !t.closest('#confirm-team-select-btn')) return;
        const task = State.context.selectedTaskForStart;
        let open = null;
        if (isT(task, TASK.sample)) open = openSampleInsp;
        else if (isT(task, TASK.full)) open = openTotalInsp;
        else if (isRefillTask(task) && refillAllowed()) open = openRefillFromDash;
        if (!open) return;
        const members = [...(State.context.tempSelectedMembers || [])];
        if (State.context.selectedGroupForAdd || !members.length) return;
        const until = Date.now() + START_WAIT_MS;
        const started = () => {
            const modal = document.getElementById('team-select-modal');
            if (!modal || !modal.classList.contains('hidden')) return false;
            const recs = State.appState.workRecords || [];
            return members.every(m => recs.some(r => r && r.member === m && r.task === task && r.status === 'ongoing'));
        };
        const poll = () => {
            if (started()) { open(); return; }
            if (Date.now() < until) setTimeout(poll, START_POLL_MS);
        };
        setTimeout(poll, 300);
    });

    // 💡 분리된 두 보드(업무현황, 팀원현황)에 공통으로 적용할 클릭 핸들러
    const handleBoardClick = (e) => {

        // 그룹 종료 버튼 클릭 시 Task 기준으로 종료 준비
        const stopGroupButton = e.target.closest('.stop-work-group-btn');
        if (stopGroupButton) {
            const taskName = stopGroupButton.dataset.task;
            
            State.context.taskToStop = taskName; 
            State.context.groupToStopId = null; 

            const msgEl = document.getElementById('stop-group-confirm-message');
            if (msgEl) msgEl.textContent = `'${taskName}' 업무를 전체 종료하시겠습니까? (모든 참여 인원)`;
            
            if (DOM.stopGroupConfirmModal) {
                DOM.stopGroupConfirmModal.classList.remove('hidden');
            }
            return;
        }

        const pauseGroupButton = e.target.closest('.pause-work-group-btn');
        if (pauseGroupButton) {
            pauseWorkByTask(pauseGroupButton.dataset.task); return;
        }
        const resumeGroupButton = e.target.closest('.resume-work-group-btn');
        if (resumeGroupButton) {
            resumeWorkByTask(resumeGroupButton.dataset.task); return;
        }
        const individualPauseBtn = e.target.closest('[data-action="pause-individual"]');
        if (individualPauseBtn) {
            pauseWorkIndividual(individualPauseBtn.dataset.recordId); return;
        }
        const individualResumeBtn = e.target.closest('[data-action="resume-individual"]');
        if (individualResumeBtn) {
            resumeWorkIndividual(individualResumeBtn.dataset.recordId); return;
        }
        const individualStopBtn = e.target.closest('button[data-action="stop-individual"]');
        if (individualStopBtn) {
            State.context.recordToStopId = individualStopBtn.dataset.recordId;
            const record = (State.appState.workRecords || []).find(r => String(r.id) === String(State.context.recordToStopId));
            if (DOM.stopIndividualConfirmMessage && record) {
                DOM.stopIndividualConfirmMessage.textContent = `${record.member}님의 '${record.task}' 업무를 종료하시겠습니까?`;
            }
            if (DOM.stopIndividualConfirmModal) DOM.stopIndividualConfirmModal.classList.remove('hidden');
            return;
        }
        const individualEditTimeBtn = e.target.closest('button[data-action="edit-individual-start-time"]');
        if (individualEditTimeBtn) {
            const recordId = individualEditTimeBtn.dataset.recordId;
            const currentStartTime = individualEditTimeBtn.dataset.currentStartTime;
            const record = (State.appState.workRecords || []).find(r => String(r.id) === String(recordId));
            if (!record) return;
            State.context.recordIdOrGroupIdToEdit = recordId;
            State.context.editType = 'individual';
            if (DOM.editStartTimeModalTitle) DOM.editStartTimeModalTitle.textContent = '개별 시작 시간 변경';
            if (DOM.editStartTimeModalMessage) DOM.editStartTimeModalMessage.textContent = `${record.member}님의 시작 시간을 변경합니다.`;
            if (DOM.editStartTimeInput) DOM.editStartTimeInput.value = currentStartTime;
            if (DOM.editStartTimeContextIdInput) DOM.editStartTimeContextIdInput.value = recordId;
            if (DOM.editStartTimeContextTypeInput) DOM.editStartTimeContextTypeInput.value = 'individual';
            if (DOM.editStartTimeModal) DOM.editStartTimeModal.classList.remove('hidden');
            return;
        }
        const groupTimeDisplay = e.target.closest('.group-time-display[data-action="edit-group-start-time"]');
        if (groupTimeDisplay) {
            const groupId = groupTimeDisplay.dataset.groupId;
            const currentStartTime = groupTimeDisplay.dataset.currentStartTime;
            if (!groupId || !currentStartTime) return;
            State.context.recordIdOrGroupIdToEdit = groupId;
            State.context.editType = 'group';
            if (DOM.editStartTimeModalTitle) DOM.editStartTimeModalTitle.textContent = '그룹 시작 시간 변경';
            if (DOM.editStartTimeModalMessage) DOM.editStartTimeModalMessage.textContent = '이 그룹의 모든 팀원의 시작 시간이 변경됩니다.';
            if (DOM.editStartTimeInput) DOM.editStartTimeInput.value = currentStartTime;
            if (DOM.editStartTimeContextIdInput) DOM.editStartTimeContextIdInput.value = groupId;
            if (DOM.editStartTimeContextTypeInput) DOM.editStartTimeContextTypeInput.value = 'group';
            if (DOM.editStartTimeModal) DOM.editStartTimeModal.classList.remove('hidden');
            return;
        }

        // 💡 [신규 추가] '정밀검수 매니저 열기' 버튼 클릭 처리
        const openInspectionBtn = e.target.closest('button[data-action="open-inspection"]');
        if (openInspectionBtn) {
            e.stopPropagation(); // 카드 클릭이 중복 발생하지 않도록 차단
            openInspectionManager();   // 휴대폰 퀵메뉴(js/quick-menu.js)와 같은 동작
            return;
        }

        // '채우기 지시서' 버튼(채우기 업무 카드) — 카드 클릭(업무 시작·인원 추가)으로 이어지지 않게 막는다
        const openRefillBtn = e.target.closest('button[data-action="open-refill"]');
        if (openRefillBtn) {
            e.stopPropagation();
            openRefillFromDash();
            return;
        }

        // '변경추천' 버튼(로케이션 동선관리 업무 카드) — 같은 방식. 업무 시작 때 저절로 열지는 않는다(js/locrec-dash.js)
        const openLocRecBtn = e.target.closest('button[data-action="open-locrec"]');
        if (openLocRecBtn) {
            e.stopPropagation();
            openLocRecFromDash();
            return;
        }

        // 💡 [신규 추가] '전량검수 창 열기' 버튼 클릭 처리
        const openTotalInspectionBtn = e.target.closest('button[data-action="open-total-inspection"]');
        if (openTotalInspectionBtn) {
            e.stopPropagation();
            openTotalInspection();
            return;
        }

        // '스캔' 버튼(교환반품 업무 카드, 2026-12-14) → 교환반품 스캔 화면(입고·불량 한 화면)으로 이동. 모드는 안 붙인다 — 그 기기에서 마지막에 고른 쪽.
        //   카드 클릭(업무 시작·인원 추가)으로 이어지지 않게
        const openReturnScanBtn = e.target.closest('button[data-action="open-return-scan"]');
        if (openReturnScanBtn) {
            e.stopPropagation();
            window.location.href = 'return-scan.html';
            return;
        }

        // '직원출고 정리' 버튼(직원출고 업무 카드, 2026-12-24) → 직원출고 화면. 카드 클릭(업무 시작·인원 추가)으로 이어지지 않게
        const openStaffSaleBtn = e.target.closest('button[data-action="open-staff-sale"]');
        if (openStaffSaleBtn) {
            e.stopPropagation();
            window.location.href = 'staff-sale.html';
            return;
        }

        // '재작업 창' 버튼(설정에서 연결한 업무 카드) — 카드 클릭(업무 시작·인원 추가)으로 이어지지 않게 막는다
        const openReworkBtn = e.target.closest('button[data-action="open-rework"]');
        if (openReworkBtn) {
            e.stopPropagation();
            openReworkFromDash();
            return;
        }

        // --- 근태 기록 수정 (리스트 카드 내 수정) ---
        const editLeaveCard = e.target.closest('[data-action="edit-leave-record"]');
        if (editLeaveCard) {
            const memberName = editLeaveCard.dataset.memberName;
            const currentType = editLeaveCard.dataset.leaveType;
            const currentStartTime = editLeaveCard.dataset.startTime;
            const currentStartDate = editLeaveCard.dataset.startDate;
            const currentEndTime = editLeaveCard.dataset.endTime;
            const currentEndDate = editLeaveCard.dataset.endDate;

            const role = State.appState.currentUserRole || 'user';
            const selfName = State.appState.currentUser || null;
            if (role !== 'admin' && memberName !== selfName) {
                showToast('본인의 근태 기록만 수정할 수 있습니다.', true); return;
            }

            // 예약(아직 시각이 안 된) 외출은 복귀가 아니라 수정 창으로 — 시각을 고치거나 지울 수 있게
            if (currentType === '외출' && editLeaveCard.dataset.leavePending !== '1') {
                State.context.memberToCancelLeave = memberName;
                if (DOM.cancelLeaveConfirmMessage) DOM.cancelLeaveConfirmMessage.textContent = `${memberName}님을 '${currentType}' 상태에서 복귀(취소) 처리하시겠습니까?`;
                if (DOM.cancelLeaveConfirmModal) DOM.cancelLeaveConfirmModal.classList.remove('hidden');
                return;
            }

            const modal = document.getElementById('edit-leave-record-modal');
            const titleEl = document.getElementById('edit-leave-modal-title');
            const nameEl = document.getElementById('edit-leave-member-name');
            const typeSelect = document.getElementById('edit-leave-type');
            const timeFields = document.getElementById('edit-leave-time-fields');
            const dateFields = document.getElementById('edit-leave-date-fields');
            const startTimeInput = document.getElementById('edit-leave-start-time');
            const endTimeInput = document.getElementById('edit-leave-end-time');
            const startDateInput = document.getElementById('edit-leave-start-date');
            const endDateInput = document.getElementById('edit-leave-end-date');
            const originalNameInput = document.getElementById('edit-leave-original-member-name');
            const originalStartInput = document.getElementById('edit-leave-original-start-identifier');
            const originalTypeInput = document.getElementById('edit-leave-original-type');

            if (!modal || !typeSelect) return;

            titleEl.textContent = `${memberName}님 근태 수정`;
            nameEl.textContent = memberName;
            typeSelect.innerHTML = '';
            State.LEAVE_TYPES.forEach(type => {
                const option = document.createElement('option');
                option.value = type; option.textContent = type;
                if (type === currentType) option.selected = true;
                typeSelect.appendChild(option);
            });
            const isTimeBased = (currentType === '외출' || currentType === '조퇴');
            timeFields.classList.toggle('hidden', !isTimeBased);
            dateFields.classList.toggle('hidden', isTimeBased);
            if (isTimeBased) { startTimeInput.value = currentStartTime || ''; endTimeInput.value = currentEndTime || ''; }
            else { startDateInput.value = currentStartDate || ''; endDateInput.value = currentEndDate || ''; }
            const endTimeWrapper = document.getElementById('edit-leave-end-time-wrapper');
            if (endTimeWrapper) endTimeWrapper.classList.add('hidden');   // 실제 복귀(endTime)는 [복귀] 때만 — 종료 시간 칸은 planEnd 하나(2026-11-23)
            const planEndWrapper = document.getElementById('edit-leave-plan-end-wrapper');
            if (planEndWrapper) planEndWrapper.classList.toggle('hidden', currentType !== '외출');
            const planEndInput = document.getElementById('edit-leave-plan-end');
            if (planEndInput) planEndInput.value = currentType === '외출' ? (editLeaveCard.dataset.planEnd || '') : '';
            // 예약(아직 시작 전) 외출은 종료 시각을 넣지 못하게 — 자동 복귀는 하지 않는다(사용자 결정 ①). 저장 때도 한 번 더 막는다.
            const isPendingLeave = editLeaveCard.dataset.leavePending === '1';
            endTimeInput.disabled = isPendingLeave;
            endTimeInput.title = isPendingLeave ? '시작 전 외출은 종료 시각을 넣지 않습니다 — 복귀할 때 [복귀]로 채워집니다.' : '';
            if (isPendingLeave) endTimeInput.value = '';
            originalNameInput.value = memberName;
            originalStartInput.value = isTimeBased ? currentStartTime : currentStartDate;
            originalTypeInput.value = isTimeBased ? 'daily' : 'persistent';
            modal.classList.remove('hidden');
            return;
        }

        // --- 팀원 카드 클릭 (근태 토글 및 관리) ---
        const memberCard = e.target.closest('[data-action="member-toggle-leave"]');
        if (memberCard) {
            const memberName = memberCard.dataset.memberName;
            const role = State.appState.currentUserRole || 'user';
            const selfName = State.appState.currentUser || null;

            // 1. 권한 체크 (타인 수정 불가, 관리자 제외)
            if (role !== 'admin' && memberName !== selfName) {
                showToast('본인의 근태 현황만 설정할 수 있습니다.', true); return;
            }

            // 2. 통합 관리 모달 열기 (관리자/본인 모두)
            openMemberActionModal(memberName);
            return;
        }

        if (e.target.closest('.members-list, .card-actions, .group-time-display')) { e.stopPropagation(); return; }
        
        const card = e.target.closest('div[data-group-id], div[data-action]');
        if (card) {
            const action = card.dataset.action;
            const groupId = card.dataset.groupId;
            const task = card.dataset.task;
            if (action === 'start-task') {
                // 본인 미리 선택(UX 개선 2번) — listeners-form-team.js
                openTeamSelectForTask(task);
                return;
            } else if (action === 'other') {
                if (DOM.taskSelectModal) DOM.taskSelectModal.classList.remove('hidden');
                return;
            } else if (groupId && task) {
                // 💡 [수정됨] 예외 규칙을 삭제하여 모든 업무 카드의 여백 클릭 시 '인원 추가'가 열리도록 통일했습니다.
                openTeamSelectForTask(task, groupId);
                return;
            }
        }
    };

    // 💡 분리된 두 보드(업무 현황, 팀원 현황)에 각각 리스너 연결
    const taskBoard = document.getElementById('task-status-board');
    if (taskBoard) taskBoard.addEventListener('click', handleBoardClick);

    const memberBoard = document.getElementById('member-status-board');
    if (memberBoard) memberBoard.addEventListener('click', handleBoardClick);

    // 대시보드 맨 위 '내 업무' 줄 (UX 개선 1·3번) — 그리기는 ui-main-board.js renderMyWorkBar
    const myWorkBar = document.getElementById('my-work-bar');
    if (myWorkBar) {
        myWorkBar.addEventListener('click', async (e) => {
            const me = State.appState.currentUser;
            const startChip = e.target.closest('[data-my-start]');
            if (startChip) {
                openTeamSelectForTask(startChip.dataset.myStart);
                return;
            }
            const act = e.target.closest('[data-my-act]');
            if (act) {
                const kind = act.dataset.myAct;
                if (kind === 'other-task') {
                    if (DOM.taskSelectModal) DOM.taskSelectModal.classList.remove('hidden');
                    return;
                }
                if (!me || act.disabled) return;
                // 출퇴근 토글(listeners-main.js)과 같은 함수 — 두 번 누르기만 막는다
                act.disabled = true;
                try {
                    if (kind === 'clock-in') await processClockIn(me);
                    else if (kind === 'clock-out') await processClockOut(me);
                } finally {
                    act.disabled = false;
                }
                return;
            }
            // [휴식][재개][종료] — 업무 카드와 같은 data-action 이라 같은 처리기로 보낸다
            if (e.target.closest('[data-action="pause-individual"], [data-action="resume-individual"], button[data-action="stop-individual"]')) {
                handleBoardClick(e);
            }
        });
    }

    // 하위 호환성 (혹시라도 예전 아이디가 있으면 붙여둠)
    if (DOM.teamStatusBoard) DOM.teamStatusBoard.addEventListener('click', handleBoardClick);

    // 모바일에서의 '전체보기' 토글 버튼 (팀원 현황 전용 — 업무 현황은 커버플로우로 대체되어 토글 없음)
    const toggleMemberBtn = document.getElementById('toggle-all-members-mobile');
    if (toggleMemberBtn) {
        toggleMemberBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            State.context.isMobileMemberViewExpanded = !State.context.isMobileMemberViewExpanded;
            // ui-main-board.js 가 이 글자('간략히')로도 펼침을 판단하므로 render 전에 맞춘다
            toggleMemberBtn.textContent = State.context.isMobileMemberViewExpanded ? '간략히' : '전체보기';
            render();
        });
    }
    
    // 모달 내부 버튼 리스너 (DOM ID는 admin- prefix를 쓰지만 공용으로 사용)
    if (DOM.adminClockInBtn) {
        DOM.adminClockInBtn.addEventListener('click', () => {
            if (State.context.memberToAction) {
                processClockIn(State.context.memberToAction, true);
                if (DOM.memberActionModal) DOM.memberActionModal.classList.add('hidden');
            }
        });
    }
    if (DOM.adminClockOutBtn) {
        DOM.adminClockOutBtn.addEventListener('click', () => {
             if (State.context.memberToAction) {
                processClockOut(State.context.memberToAction, true);
                if (DOM.memberActionModal) DOM.memberActionModal.classList.add('hidden');
            }
        });
    }
    if (DOM.adminCancelClockOutBtn) {
        DOM.adminCancelClockOutBtn.addEventListener('click', () => {
             if (State.context.memberToAction) {
                cancelClockOut(State.context.memberToAction, true);
                if (DOM.memberActionModal) DOM.memberActionModal.classList.add('hidden');
            }
        });
    }
    
    const cancelInBtn = document.getElementById('admin-cancel-clock-in-btn');
    if (cancelInBtn) {
        cancelInBtn.addEventListener('click', async () => {
            const member = State.context.memberToAction;
            if (!member) return;
            const inTime = State.appState.dailyAttendance?.[member]?.inTime;
            const yes = await showConfirm(`${member}님의 오늘 출근(${formatTimeTo24H(inTime) || '-'})을 취소할까요?\n'출근 전' 상태로 돌아가고, 자동 지각이 있으면 같이 지워집니다.`,
                { title: '출근 취소', okText: '출근 취소', danger: true });
            if (!yes) return;
            const isSelf = member === State.appState.currentUser;
            const ok = await cancelClockIn(member, !isSelf);
            if (ok && DOM.memberActionModal) DOM.memberActionModal.classList.add('hidden');
        });
    }

    // [설정] 버튼 클릭 시 -> 근태 설정(입력) 모달로 이동
    if (DOM.openLeaveModalBtn) {
        DOM.openLeaveModalBtn.addEventListener('click', () => {
            if (State.context.memberToAction) {
                // 근무 중이어도 '조퇴', '외출' 등의 설정이 가능해야 하므로 차단 로직 제거
                if (DOM.memberActionModal) DOM.memberActionModal.classList.add('hidden');
                setTimeout(() => openLeaveModal(State.context.memberToAction), 100);
            }
        });
    }

    // [복귀/취소] 버튼 클릭 시 -> 확인 모달 띄우기
    if (DOM.adminCancelLeaveBtn) {
        DOM.adminCancelLeaveBtn.addEventListener('click', () => {
            const memberName = State.context.memberToAction;
            if (memberName) {
                State.context.memberToCancelLeave = memberName;
                
                const combinedOnLeaveMembers = [...(State.appState.dailyOnLeaveMembers || []), ...(State.appState.dateBasedOnLeaveMembers || [])];
                const leaveInfo = combinedOnLeaveMembers.find(m => m.member === memberName && isLeaveActiveAt(m, getCurrentTime()));
                const leaveType = leaveInfo ? leaveInfo.type : '근태';
                const actionText = (leaveType === '외출' || leaveType === '조퇴') ? '복귀' : '취소';

                if (DOM.cancelLeaveConfirmMessage) {
                    DOM.cancelLeaveConfirmMessage.textContent = `${memberName}님의 '${leaveType}' 상태를 ${actionText} 하시겠습니까?`;
                }
                
                if (DOM.memberActionModal) DOM.memberActionModal.classList.add('hidden');
                if (DOM.cancelLeaveConfirmModal) DOM.cancelLeaveConfirmModal.classList.remove('hidden');
            }
        });
    }
}
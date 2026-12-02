// === js/listeners-history-attendance.js ===
// 설명: 이력 보기의 '근태 이력' 관리(추가/수정/삭제 요청) 관련 리스너를 담당합니다.

import * as DOM from './dom-elements.js?v=2b9f19ecbde2-82fbef91';
import * as State from './state.js?v=c7f5fc984ef9-a2ce38c0';
import { isPersistentLeaveType, leaveTypeLabel } from './state.js?v=c7f5fc984ef9-a2ce38c0';
import { showToast, showConfirm, getTodayDateString, getCurrentTime } from './utils.js?v=65bb3512764f-e315797c';
import { renderAttendanceDailyHistory } from './ui-history.js?v=55ebd838e10b-b575143a';
import { clearLocalCache, updateAttendanceTime } from './history-data-manager.js?v=55ebd838e10b-05c81804';
import { validateClockInOut, normalizeClock } from './lib/clock-in-out.js?v=2b0fa162a240-d1eeb61e';
import { updateLeaveSchedule } from './config.js?v=f37aaf429f84-7da08469';
import { notifyLeaveScheduleChanged } from './leave-schedule-sync.js?v=152edbc1d09a-ab7817f6';
import { findDailyLeaveDup } from './lib/attendance-guard.js?v=2a8059f9ce4c-c8aba679';
import { augmentHistoryWithPersistentLeave } from './history-enricher.js?v=c341849aeebc-c768d8df';
import { histEditOk } from './history-perm.js?v=8966cf19cc0e-de6b3da0';
import { doc, updateDoc, setDoc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// 수정 모달이 지금 다루고 있는 근태의 '원본'.
// 화면 목록(State.allHistoryData)에는 그날 문서에 실제로 있는 기록과,
// leaveSchedule에서 날짜별로 펼쳐 넣은 사본이 섞여 있다.
// 그래서 행 번호(index)만으로는 어느 문서를 고쳐야 하는지 알 수 없고,
// 펼쳐 넣은 항목은 그날 문서 배열 범위를 넘어가 '수정할 항목을 찾을 수 없습니다'가 떴다.
let editingAttendance = null;   // { dateKey, index, record, fromSchedule }

/** 두 근태 기록이 같은 것인지 — id가 있으면 id, 없으면 내용으로 판정한다. */
const isSameLeave = (a, b) => {
    if (!a || !b) return false;
    if (a.id && b.id) return a.id === b.id;
    return a.member === b.member
        && a.type === b.type
        && (a.startDate || '') === (b.startDate || '')
        && (a.startTime || '') === (b.startTime || '');
};

/** 기존 값(id·기타항목명 등)은 살리되, 유형이 바뀌면 반대쪽 필드는 없앤다. */
const mergeLeave = (prev, next, isTimeBased) => {
    const merged = { ...(prev || {}), ...next };
    if (isTimeBased) { delete merged.startDate; delete merged.endDate; }
    else             { delete merged.startTime; delete merged.endTime; }
    if (merged.type !== '외출') delete merged.planEnd;   // 복귀 예상은 외출만(2026-11-23)
    return merged;
};

/** 현재 조회 기간 필터가 걸린 이력 목록 — 화면을 다시 그릴 때 쓴다. */
const filteredHistoryForView = () => {
    const start = State.context.historyStartDate;
    const end = State.context.historyEndDate;
    if (!start && !end) return State.allHistoryData;
    return State.allHistoryData.filter(d => {
        if (start && end) return d.id >= start && d.id <= end;
        if (start) return d.id >= start;
        return d.id <= end;
    });
};

/** 그날 근태가 저장되는 문서 — 오늘은 daily_data, 지난 날짜는 history. */
const dayDocRef = (dateKey) => doc(State.db, 'artifacts', 'team-work-logger-v2',
    (dateKey === getTodayDateString()) ? 'daily_data' : 'history', dateKey);

/** 같은 날 지각·조퇴 2건, 같은 시각 외출 2건을 막는다(오늘 화면 등록과 같은 기준). */
const dupError = (entry) => {
    const e = new Error(`${entry.member} 님은 그날 이미 ${entry.type} 기록이 있습니다.`);
    e.code = 'LEAVE_DUP';
    return e;
};

/** 그날 문서에 근태 한 건 덧붙이기(문서가 없으면 만든다). */
const appendToDayDoc = async (dateKey, entry) => {
    const docRef = dayDocRef(dateKey);
    // ⚠️ 읽기 실패를 '문서 없음'으로 넘기지 않는다.
    //    예전엔 .catch(() => null) 이라 네트워크 오류 한 번이 아래 '문서 생성' 분기로 빠졌고,
    //    merge 없는 setDoc 이 그 날짜의 업무기록·처리량·경영지표를 통째로 지웠다.
    const snap = await getDoc(docRef);
    let list = [];
    if (snap && snap.exists()) {
        const raw = snap.data().onLeaveMembers;
        list = Array.isArray(raw) ? raw : (raw ? Object.values(raw) : []);
        if (findDailyLeaveDup(list, entry)) throw dupError(entry);
        list.push(entry);
        await updateDoc(docRef, { onLeaveMembers: list });
    } else {
        list = [entry];
        // merge 필수 — 없으면 문서 전체 교체다.
        await setDoc(docRef, { id: dateKey, onLeaveMembers: list }, { merge: true });
    }
    const i = State.allHistoryData.findIndex(d => d.id === dateKey);
    if (i > -1) State.allHistoryData[i].onLeaveMembers = list;
    return list;
};

/** 근태 일정 저장 — mutate 를 서버 목록에 트랜잭션으로 적용하고, 성공하면 메모리에 반영한다.
 *  메모리를 먼저 고치지 않으므로 실패해도 되돌릴 것이 없다(예외는 그대로 던진다).
 *  mutate 는 재시도 때 여러 번 불리니 동기·순수로 쓴다. */
const applySchedule = async (mutate) => {
    const r = await updateLeaveSchedule(State.db, mutate);
    if (r.changed) {
        if (!State.persistentLeaveSchedule) State.setPersistentLeaveSchedule({ onLeaveMembers: [] });
        State.persistentLeaveSchedule.onLeaveMembers = r.list;
    }
    return r;
};

/** 수정 내용을 leaveSchedule에 반영한다.
 *  · 기간형  → 일정에 없으면 새로 넣고(upsert), 있으면 갱신한다.
 *              (그래야 시작일 하루가 아니라 기간 전체 날짜에 표시된다)
 *  · 당일형  → 외출·조퇴·지각은 기간 개념이 없으므로 일정에서 뺀다.
 *  반환값: 일정이 실제로 바뀌었는지 여부. */
const syncScheduleForEdit = async (origin, newEntry, isTimeBased) => {
    // id 는 트랜잭션 밖에서 정한다(재시도 때 같은 id).
    const fallbackId = origin.id || `leave-${Date.now()}`;
    const r = await applySchedule(list => {
        const si = list.findIndex(l => isSameLeave(l, origin));
        if (isTimeBased) {
            if (si < 0) return false;
            return list.filter((_, i) => i !== si);
        }
        const merged = mergeLeave(si > -1 ? list[si] : {}, newEntry, false);
        if (!merged.id) merged.id = fallbackId;
        return si > -1 ? list.map((l, i) => (i === si ? merged : l)) : [...list, merged];
    });
    return r.changed;
};

export function setupHistoryAttendanceListeners() {
    // 1. 리스트 뷰 내 버튼 클릭 이벤트 (수정/삭제/추가 팝업 열기)
    if (DOM.attendanceHistoryViewContainer) {
        DOM.attendanceHistoryViewContainer.addEventListener('click', handleAttendanceListClicks);
    }

    // 2. 모달 내부 버튼 및 입력 제어 이벤트
    setupAttendanceModalButtons();
}

// 리스트 내 클릭 핸들러 (위임)
function handleAttendanceListClicks(e) {
    // 🔒 출퇴근·근태 추가·수정·삭제 = 근태 수정 권한(2026-12-01). 버튼은 그릴 때 숨기고 여기서 한 번 더 막는다
    if (e.target.closest('button[data-action="edit-clockinout"], button[data-action="edit-attendance"], button[data-action="delete-attendance"], button[data-action="open-add-attendance-modal"]')
        && !histEditOk('data.editAttendance')) return;
    // 0. 출퇴근 시각 수정 — dailyAttendance 전용. onLeaveMembers 와 섞지 않는다.
    const clockBtn = e.target.closest('button[data-action="edit-clockinout"]');
    if (clockBtn) {
        const dateKey = clockBtn.dataset.dateKey;
        const member = clockBtn.dataset.member;
        if (!dateKey || !member) return;

        const day = State.allHistoryData.find(d => d.id === dateKey);
        const a = (day && day.dailyAttendance && day.dailyAttendance[member]) || {};

        if (DOM.editClockInOutMember) DOM.editClockInOutMember.value = member;
        // ⚠️ 0채움으로 고쳐서 넣는다. <input type="time"> 은 '9:10' 을 무효로 보고 빈칸으로
        //    버리는데, 빈 출근시각은 저장이 거부돼 그 레코드를 영영 못 고치게 된다.
        //    하필 그런 레코드가 집계에서 빠져 있어서 가장 먼저 고쳐야 하는 값이다.
        if (DOM.editClockInOutIn) DOM.editClockInOutIn.value = normalizeClock(a.inTime) || '';
        if (DOM.editClockInOutOut) DOM.editClockInOutOut.value = normalizeClock(a.outTime) || '';
        if (DOM.editClockInOutDateKey) DOM.editClockInOutDateKey.value = dateKey;
        if (DOM.editClockInOutWarn) {
            // 원래 저장돼 있던 값이 입력칸에 그대로 못 들어갔으면 그 사실을 보여 준다.
            const 못담음 = [['출근', a.inTime], ['퇴근', a.outTime]]
                .filter(([, v]) => v && !normalizeClock(v))
                .map(([k, v]) => `${k} ${v}`);
            DOM.editClockInOutWarn.textContent = 못담음.length
                ? `저장된 값을 입력칸에 담을 수 없습니다 (${못담음.join(' · ')}). 올바른 시각으로 다시 넣어 주세요.`
                : '';
            DOM.editClockInOutWarn.classList.toggle('hidden', 못담음.length === 0);
        }
        if (DOM.editClockInOutModal) DOM.editClockInOutModal.classList.remove('hidden');
        return;
    }

    // 1. 수정 버튼
    const editBtn = e.target.closest('button[data-action="edit-attendance"]');
    if (editBtn) {
        const dateKey = editBtn.dataset.dateKey;
        const index = parseInt(editBtn.dataset.index, 10);
        if (!dateKey || isNaN(index)) return;
        
        const dayData = State.allHistoryData.find(d => d.id === dateKey);
        // onLeaveMembers가 배열인지 확인
        const leaves = Array.isArray(dayData?.onLeaveMembers) ? dayData.onLeaveMembers : [];
        
        if (!dayData || !leaves[index]) {
            showToast('데이터를 찾을 수 없습니다.', true); return;
        }
        const record = leaves[index];

        // 모달 폼 채우기
        if (DOM.editAttendanceMemberName) DOM.editAttendanceMemberName.value = record.member;
        if (DOM.editAttendanceTypeSelect) {
            DOM.editAttendanceTypeSelect.innerHTML = '';
            State.LEAVE_TYPES.forEach(type => {
                const option = document.createElement('option');
                option.value = type;
                option.textContent = type;
                if (type === record.type) option.selected = true;
                DOM.editAttendanceTypeSelect.appendChild(option);
            });
        }

        const isTimeBased = ['외출', '조퇴', '지각'].includes(record.type);
        const isDateBased = isPersistentLeaveType(record.type);
        const isOuting = (record.type === '외출');
        
        if (DOM.editAttendanceTimeFields) {
             DOM.editAttendanceTimeFields.classList.toggle('hidden', !isTimeBased);
             const endTimeWrapper = document.getElementById('edit-attendance-end-time-wrapper');
             if(endTimeWrapper) endTimeWrapper.classList.toggle('hidden', !isOuting);
             if(DOM.editAttendanceStartTimeInput) DOM.editAttendanceStartTimeInput.value = record.startTime || '';
             if(DOM.editAttendanceEndTimeInput) DOM.editAttendanceEndTimeInput.value = record.endTime || '';
        }
        if (DOM.editAttendanceDateFields) {
            DOM.editAttendanceDateFields.classList.toggle('hidden', !isDateBased);
            if(DOM.editAttendanceStartDateInput) DOM.editAttendanceStartDateInput.value = record.startDate || '';
            if(DOM.editAttendanceEndDateInput) DOM.editAttendanceEndDateInput.value = record.endDate || '';
        }
        
        // 메타 데이터 저장
        if (DOM.editAttendanceDateKeyInput) DOM.editAttendanceDateKeyInput.value = dateKey;
        if (DOM.editAttendanceRecordIndexInput) DOM.editAttendanceRecordIndexInput.value = index;
        editingAttendance = { dateKey, index, record, fromSchedule: record.__fromSchedule === true };
        
        if (DOM.editAttendanceRecordModal) DOM.editAttendanceRecordModal.classList.remove('hidden');
        return;
    }

    // 2. 삭제 버튼
    const deleteBtn = e.target.closest('button[data-action="delete-attendance"]');
    if (deleteBtn) {
        const dateKey = deleteBtn.dataset.dateKey;
        const index = parseInt(deleteBtn.dataset.index, 10);
        
        // 실제 삭제 로직은 listeners-modals-confirm.js에서 처리
        State.context.deleteMode = 'attendance';
        State.context.attendanceRecordToDelete = { dateKey, index };

        // 무엇이 지워지는지 확인창에 보여 준다(기간형은 기간 전체가 지워진다).
        const dayData = State.allHistoryData.find(d => d.id === dateKey);
        const leaves = Array.isArray(dayData?.onLeaveMembers) ? dayData.onLeaveMembers : [];
        const rec = isNaN(index) ? null : leaves[index];
        const msgEl = document.getElementById('delete-confirm-message');
        if (msgEl) {
            msgEl.style.whiteSpace = 'pre-line';
            if (rec) {
                const detail = isPersistentLeaveType(rec.type)
                    ? `\n기간 ${rec.startDate || ''}~${rec.endDate || rec.startDate || ''} 전체가 지워집니다.`
                    : `\n${dateKey} ${rec.startTime || ''}`;
                msgEl.textContent = `${rec.member}님의 '${leaveTypeLabel(rec)}' 기록을 삭제할까요?${detail}`;
            } else {
                msgEl.textContent = '이 근태 기록을 삭제할까요?';
            }
        }

        if (DOM.deleteConfirmModal) DOM.deleteConfirmModal.classList.remove('hidden');
        return;
    }

    // 3. 추가 버튼 (헤더 영역 등)
    const addBtn = e.target.closest('button[data-action="open-add-attendance-modal"]');
    if (addBtn) {
        const dateKey = addBtn.dataset.dateKey;
        if (DOM.addAttendanceForm) DOM.addAttendanceForm.reset();
        if (DOM.addAttendanceDateKeyInput) DOM.addAttendanceDateKeyInput.value = dateKey;
        if (DOM.addAttendanceStartDateInput) DOM.addAttendanceStartDateInput.value = dateKey;
        
        // 멤버 리스트 갱신 (직원 + 알바)
        if (DOM.addAttendanceMemberDatalist) {
            DOM.addAttendanceMemberDatalist.innerHTML = '';
            const all = [...new Set([...(State.appConfig.teamGroups||[]).flatMap(g=>g.members), ...(State.appState.partTimers||[]).map(p=>p.name)])].sort();
            all.forEach(m=>{const o=document.createElement('option');o.value=m;DOM.addAttendanceMemberDatalist.appendChild(o);});
        }
        
        // 유형 리스트 갱신
        if (DOM.addAttendanceTypeSelect) {
            DOM.addAttendanceTypeSelect.innerHTML = '';
            State.LEAVE_TYPES.forEach((t,i)=>{
                const o=document.createElement('option');o.value=t;o.textContent=t;
                if(i===0)o.selected=true;
                DOM.addAttendanceTypeSelect.appendChild(o);
            });
        }

        // 초기 UI 상태 설정
        const first = State.LEAVE_TYPES[0];
        const isTime = ['외출','조퇴','지각'].includes(first);
        const isDate = !isTime;
        if(DOM.addAttendanceTimeFields) DOM.addAttendanceTimeFields.classList.toggle('hidden', !isTime);
        if(DOM.addAttendanceDateFields) DOM.addAttendanceDateFields.classList.toggle('hidden', !isDate);
        const endWrap = document.getElementById('add-attendance-end-time-wrapper');
        if(endWrap) endWrap.classList.toggle('hidden', first!=='외출');

        if (DOM.addAttendanceRecordModal) DOM.addAttendanceRecordModal.classList.remove('hidden');
    }
}

function setupAttendanceModalButtons() {
    // --- 출퇴근 시각 수정 ---
    if (DOM.confirmEditClockInOutBtn) {
        DOM.confirmEditClockInOutBtn.addEventListener('click', async () => {
            const dateKey = DOM.editClockInOutDateKey?.value;
            const member = DOM.editClockInOutMember?.value;
            const inTime = (DOM.editClockInOutIn?.value || '').trim();
            const outTime = (DOM.editClockInOutOut?.value || '').trim();

            const 경고 = (글) => {
                if (!DOM.editClockInOutWarn) { showToast(글, true); return; }
                DOM.editClockInOutWarn.textContent = 글;
                DOM.editClockInOutWarn.classList.remove('hidden');
            };

            if (!dateKey || !member) { 경고('대상을 찾을 수 없습니다.'); return; }

            // 저장 함수와 **같은 함수**로 검사한다. 예전엔 여기에만 간단한 검사를 두어,
            // 매니저 쪽에서 거부된 값은 모달이 그냥 열린 채 남고 이유가 안 보였다.
            const 검사 = validateClockInOut({ inTime, outTime },
                { isPast: dateKey < getTodayDateString() });
            if (!검사.ok) { 경고(검사.message); return; }

            DOM.confirmEditClockInOutBtn.disabled = true;
            try {
                // 퇴근을 비우면 '아직 근무 중'. 찍으면 'returned' —
                // 집계가 status 를 보기 때문에 둘을 따로 둘 수 없다.
                const ok = await updateAttendanceTime(dateKey, member, {
                    inTime,
                    outTime: outTime || null,
                    status: outTime ? 'returned' : 'active'
                });
                if (!ok) 경고('저장되지 않았습니다. 값을 다시 확인해 주세요.');
                if (!ok) return;   // 실패 안내는 updateAttendanceTime 이 한다
                if (DOM.editClockInOutModal) DOM.editClockInOutModal.classList.add('hidden');
                // 근태 탭만 그리면 인력운영·개인별 숫자가 옛 값으로 남는다.
                if (typeof window.__refreshHistoryViews === 'function') {
                    await window.__refreshHistoryViews();
                }
            } catch (e) {
                console.error('출퇴근 시각 수정 실패:', e);
                경고('저장 중 오류가 발생했습니다: ' + (e.message || e));
            } finally {
                DOM.confirmEditClockInOutBtn.disabled = false;
            }
        });
    }

    if (DOM.cancelEditClockInOutBtn) {
        DOM.cancelEditClockInOutBtn.addEventListener('click', () => {
            if (DOM.editClockInOutModal) DOM.editClockInOutModal.classList.add('hidden');
        });
    }

    // --- 수정 모달 확인 버튼 ---
    if (DOM.confirmEditAttendanceBtn) {
        DOM.confirmEditAttendanceBtn.addEventListener('click', async () => {
            if (!histEditOk('data.editAttendance')) return;   // 🔒
            const dateKey = DOM.editAttendanceDateKeyInput.value;
            const index = parseInt(DOM.editAttendanceRecordIndexInput.value, 10);
            const member = DOM.editAttendanceMemberName.value;
            const type = DOM.editAttendanceTypeSelect.value;

            if (!dateKey || isNaN(index) || !member || !type) {
                showToast('필수 정보가 누락되었습니다.', true); return;
            }

            const isTimeBased = ['외출', '조퇴', '지각'].includes(type);
            const newEntry = { member, type };

            if (isTimeBased) {
                newEntry.startTime = DOM.editAttendanceStartTimeInput.value;
                newEntry.endTime = DOM.editAttendanceEndTimeInput.value;
                if (!newEntry.startTime) { showToast('시작 시간을 입력해주세요.', true); return; }
            } else {
                newEntry.startDate = DOM.editAttendanceStartDateInput.value;
                newEntry.endDate = DOM.editAttendanceEndDateInput.value || newEntry.startDate;
                if (!newEntry.startDate) { showToast('시작일을 입력해주세요.', true); return; }
                if (newEntry.endDate < newEntry.startDate) { showToast('종료일이 시작일보다 빠릅니다.', true); return; }
            }

            const origin = (editingAttendance && editingAttendance.dateKey === dateKey)
                ? editingAttendance.record : null;
            if (!origin) { showToast('수정할 항목을 다시 선택해주세요.', true); return; }

            // 저장이 끝날 때까지 버튼을 잠근다(연타로 같은 수정이 두 번 나가지 않게).
            const btn = DOM.confirmEditAttendanceBtn;
            btn.disabled = true;
            try {
                // ① 기간형 근태의 원본은 persistent_data/leaveSchedule 이다.
                //    그날 문서에만 저장하면 시작일 하루에만 보이므로, 기간형이면 항상 일정에 반영한다.
                //    (반대로 당일형으로 바뀌었으면 일정에서 빼야 한다)
                const scheduleChanged = await syncScheduleForEdit(origin, newEntry, isTimeBased);

                if (editingAttendance.fromSchedule && !isTimeBased) {
                    // 화면에만 펼쳐 넣은 사본 → 그날 문서에는 손댈 것이 없다.
                    if (!scheduleChanged) { showToast('수정할 항목을 찾을 수 없습니다.', true); return; }
                } else if (editingAttendance.fromSchedule && isTimeBased) {
                    // 기간형 → 당일형으로 바뀌었다: 일정에서 빠졌으니 그날 문서에 새로 넣는다.
                    await appendToDayDoc(dateKey, mergeLeave(origin, newEntry, true));
                } else {
                    // ② 그날 문서(daily_data/history)에 실제로 저장된 기록
                    const docRef = dayDocRef(dateKey);

                    // 문서 전체 읽기 → 배열 수정 → 전체 덮어쓰기
                    // (array index update 방식은 Map 변환 버그를 유발하므로 쓰지 않는다)
                    const docSnap = await getDoc(docRef);
                    if (!docSnap.exists()) { showToast('문서를 찾을 수 없습니다.', true); return; }

                    const data = docSnap.data();
                    // 오염된 데이터(Map)일 경우 배열로 변환, 아니면 배열 그대로 사용
                    let currentLeaves = [];
                    if (data.onLeaveMembers) {
                        currentLeaves = Array.isArray(data.onLeaveMembers)
                            ? data.onLeaveMembers
                            : Object.values(data.onLeaveMembers);
                    }

                    // 행 번호는 화면 목록 기준이라 어긋날 수 있으니 내용으로 먼저 찾는다.
                    let target = currentLeaves.findIndex(l => isSameLeave(l, origin));
                    if (target < 0 && index >= 0 && index < currentLeaves.length) target = index;
                    if (target < 0) { showToast('수정할 항목을 찾을 수 없습니다.', true); return; }

                    const merged = mergeLeave(currentLeaves[target], newEntry, isTimeBased);
                    if (findDailyLeaveDup(currentLeaves.filter((_, i) => i !== target), merged)) throw dupError(merged);
                    currentLeaves[target] = merged;
                    await updateDoc(docRef, { onLeaveMembers: currentLeaves });

                    const dayDataIndex = State.allHistoryData.findIndex(d => d.id === dateKey);
                    if (dayDataIndex > -1) {
                        State.allHistoryData[dayDataIndex].onLeaveMembers = currentLeaves;
                    }
                }

                clearLocalCache(); // 캐시 무효화 → 새로고침 시 최신값 재조회(수정 사라짐 방지)
                if (scheduleChanged) notifyLeaveScheduleChanged('attendance-edit');
                // 옛 사본을 걷어내고 새 내용으로 다시 펼친다.
                augmentHistoryWithPersistentLeave(State.allHistoryData, State.persistentLeaveSchedule);
                editingAttendance = null;

                showToast('근태 기록이 수정되었습니다.');
                DOM.editAttendanceRecordModal.classList.add('hidden');
                
                // 3. 화면 갱신 (현재 필터 상태 유지)
                const filteredData = (State.context.historyStartDate || State.context.historyEndDate)
                    ? State.allHistoryData.filter(d => {
                        const date = d.id;
                        const start = State.context.historyStartDate;
                        const end = State.context.historyEndDate;
                        if (start && end) return date >= start && date <= end;
                        if (start) return date >= start;
                        if (end) return date <= end;
                        return true;
                    })
                    : State.allHistoryData;
                renderAttendanceDailyHistory(dateKey, filteredData);

            } catch (e) {
                console.error("Error updating attendance:", e);
                showToast(e && e.code === 'LEAVE_DUP' ? e.message : '수정 중 오류가 발생했습니다.', true);
            } finally {
                btn.disabled = false;
            }
        });
    }

    if (DOM.cancelEditAttendanceBtn) {
        DOM.cancelEditAttendanceBtn.addEventListener('click', () => { 
            if(DOM.editAttendanceRecordModal) DOM.editAttendanceRecordModal.classList.add('hidden'); 
        });
    }
    
    // --- 추가 모달 확인 버튼 ---
    if (DOM.confirmAddAttendanceBtn) {
        DOM.confirmAddAttendanceBtn.addEventListener('click', async () => {
            if (!histEditOk('data.editAttendance')) return;   // 🔒
            const dateKey = DOM.addAttendanceDateKeyInput.value;
            const member = DOM.addAttendanceMemberNameInput.value.trim();
            const type = DOM.addAttendanceTypeSelect.value;

            if (!member || !type) { showToast('이름과 유형을 입력해주세요.', true); return; }

            const isTimeBased = ['외출', '조퇴', '지각'].includes(type);
            const newEntry = {
                member,
                type,
                id: `manual-leave-${Date.now()}` 
            };

            if (isTimeBased) {
                newEntry.startTime = DOM.addAttendanceStartTimeInput.value;
                newEntry.endTime = DOM.addAttendanceEndTimeInput.value;
                if (!newEntry.startTime) { showToast('시작 시간을 입력해주세요.', true); return; }
            } else {
                newEntry.startDate = DOM.addAttendanceStartDateInput.value;
                newEntry.endDate = DOM.addAttendanceEndDateInput.value || newEntry.startDate;
                if (!newEntry.startDate) { showToast('시작일을 입력해주세요.', true); return; }
                if (newEntry.endDate < newEntry.startDate) { showToast('종료일이 시작일보다 빠릅니다.', true); return; }
            }

            // 저장이 끝날 때까지 버튼을 잠근다 — 명단 확인창이 떠 있는 동안 다시 눌려도 두 번 저장되지 않게.
            const btn = DOM.confirmAddAttendanceBtn;
            btn.disabled = true;
            try {
                // 오타로 없는 사람 이름이 들어가는 것을 막는다(명단 = 추가 창을 열 때 채운 목록).
                const roster = DOM.addAttendanceMemberDatalist
                    ? Array.from(DOM.addAttendanceMemberDatalist.options).map(o => o.value)
                    : [];
                if (!roster.includes(member)) {
                    const ok = await showConfirm(`'${member}'은(는) 명단에 없는 이름입니다. 그래도 추가할까요?`,
                        { title: '명단에 없는 이름', okText: '추가' });
                    if (!ok) return;
                }


                const todayKey = getTodayDateString();
                let docRef;
                let isToday = (dateKey === todayKey);

                // 기간형 근태(연차·출장 등)의 원본은 persistent_data/leaveSchedule 이다.
                // 그날 문서에만 넣으면 기간을 잡아도 그 하루에만 표시된다.
                if (!isTimeBased) {
                    const r = await applySchedule(list => [...list, { ...newEntry }]);
                    if (r.changed) notifyLeaveScheduleChanged('attendance-add');
                    augmentHistoryWithPersistentLeave(State.allHistoryData, State.persistentLeaveSchedule);
                    clearLocalCache();

                    showToast('근태 기록이 추가되었습니다.');
                    DOM.addAttendanceRecordModal.classList.add('hidden');
                    renderAttendanceDailyHistory(dateKey, filteredHistoryForView());
                    return;
                }

                if (isToday) {
                    docRef = doc(State.db, 'artifacts', 'team-work-logger-v2', 'daily_data', todayKey);
                } else {
                    docRef = doc(State.db, 'artifacts', 'team-work-logger-v2', 'history', dateKey);
                }

                // ✅ [수정] 추가 로직도 안전하게 변경 (읽고 -> 배열에 push -> 저장)
                // ⚠️ 읽기 실패를 '문서 없음'으로 넘기지 않는다 — 아래 생성 분기로 빠지면
                //    그 날짜의 업무기록·처리량·경영지표가 통째로 날아간다.
                const docSnap = await getDoc(docRef);
                let currentLeaves = [];

                if (docSnap && docSnap.exists()) {
                    const data = docSnap.data();
                    if (data.onLeaveMembers) {
                        currentLeaves = Array.isArray(data.onLeaveMembers)
                            ? data.onLeaveMembers
                            : Object.values(data.onLeaveMembers);
                    }
                    if (findDailyLeaveDup(currentLeaves, newEntry)) throw dupError(newEntry);
                    currentLeaves.push(newEntry);
                    await updateDoc(docRef, { onLeaveMembers: currentLeaves });
                } else {
                    // 문서가 없으면 생성 — merge 필수. 없으면 문서 전체 교체다.
                    currentLeaves = [newEntry];
                    await setDoc(docRef, { id: dateKey, onLeaveMembers: currentLeaves }, { merge: true });
                }

                // 1. 로컬 데이터 업데이트
                const dayDataIndex = State.allHistoryData.findIndex(d => d.id === dateKey);
                if (dayDataIndex > -1) {
                    State.allHistoryData[dayDataIndex].onLeaveMembers = currentLeaves;
                } else if (!isToday) {
                    State.allHistoryData.push({
                        id: dateKey,
                        onLeaveMembers: currentLeaves,
                        workRecords: [],
                        taskQuantities: {},
                        management: {}
                    });
                    State.allHistoryData.sort((a, b) => b.id.localeCompare(a.id));
                }
                clearLocalCache(); // 캐시 무효화 → 새로고침 시 최신값 재조회

                showToast('근태 기록이 추가되었습니다.');
                DOM.addAttendanceRecordModal.classList.add('hidden');

                // 3. 화면 갱신
                 const filteredData = (State.context.historyStartDate || State.context.historyEndDate)
                    ? State.allHistoryData.filter(d => {
                        const date = d.id;
                        const start = State.context.historyStartDate;
                        const end = State.context.historyEndDate;
                        if (start && end) return date >= start && date <= end;
                        if (start) return date >= start;
                        if (end) return date <= end;
                        return true;
                    })
                    : State.allHistoryData;
                renderAttendanceDailyHistory(dateKey, filteredData);

            } catch (e) {
                console.error("Error adding attendance:", e);
                showToast(e && e.code === 'LEAVE_DUP' ? e.message : '추가 중 오류가 발생했습니다.', true);
            } finally {
                btn.disabled = false;
            }
        });
    }

    if (DOM.cancelAddAttendanceBtn) {
        DOM.cancelAddAttendanceBtn.addEventListener('click', () => { 
            if(DOM.addAttendanceRecordModal) DOM.addAttendanceRecordModal.classList.add('hidden'); 
        });
    }
    
    // --- 유형 선택에 따른 UI 토글 (시간/날짜 입력창) ---
    const toggleUI = (select, timeFields, dateFields, endWrapperId) => {
        select.addEventListener('change', e => {
            const t = e.target.value;
            const isTime = ['외출','조퇴','지각'].includes(t);
            timeFields.classList.toggle('hidden', !isTime);
            dateFields.classList.toggle('hidden', isTime);
            const w = document.getElementById(endWrapperId);
            if(w) w.classList.toggle('hidden', t!=='외출');
        });
    };
    
    if(DOM.addAttendanceTypeSelect) toggleUI(DOM.addAttendanceTypeSelect, DOM.addAttendanceTimeFields, DOM.addAttendanceDateFields, 'add-attendance-end-time-wrapper');
    if(DOM.editAttendanceTypeSelect) toggleUI(DOM.editAttendanceTypeSelect, DOM.editAttendanceTimeFields, DOM.editAttendanceDateFields, 'edit-attendance-end-time-wrapper');
}
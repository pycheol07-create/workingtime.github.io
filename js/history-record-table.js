// === js/history-record-table.js ===
// 설명: '기록 관리' 모달 내의 테이블 렌더링 및 필터링 로직을 담당합니다.

import * as DOM from './dom-elements.js?v=c8b4fbfd8954-aa33fd34';
import * as State from './state.js?v=c7f5fc984ef9-a2ce38c0';
import { showToast, formatDuration, calcTotalPauseMinutes, escapeHtml } from './utils.js?v=65bb3512764f-e315797c';
import { deductedPauseMinutes } from './lib/pause-edit.js?v=92411e3106e1-3c05ca8b';
import { histEditOk } from './history-perm.js?v=d18bfcb72355-de6b3da0';

/**
 * 기록 관리 모달을 엽니다.
 */
export const openHistoryRecordManager = (dateKey) => {
    if (!histEditOk('data.editRecords')) return;   // 🔒 기록 관리 창은 통째로 편집 화면이다(2026-12-01) — 창 안 일괄 적용·추가·저장·삭제·복제 처리기(listeners-history-records.js)와 저장 함수(history-data-manager.js)도 따로 막는다
    const data = State.allHistoryData.find(d => d.id === dateKey);
    if (!data) {
        showToast('데이터를 찾을 수 없습니다.', true);
        return;
    }

    if (DOM.historyRecordsDateSpan) DOM.historyRecordsDateSpan.textContent = dateKey;

    // 필터 초기화 및 옵션 채우기
    const records = data.workRecords || [];
    const members = new Set(records.map(r => r.member).filter(Boolean));
    const tasks = new Set(records.map(r => r.task).filter(Boolean));
    
    const memberSelect = document.getElementById('history-record-filter-member');
    const taskSelect = document.getElementById('history-record-filter-task');

    if (memberSelect) {
        memberSelect.innerHTML = '<option value="">전체</option>';
        [...members].sort().forEach(m => {
            memberSelect.innerHTML += `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`;
        });
        memberSelect.value = ''; // Reset
        memberSelect.dataset.prev = '';
    }
    if (taskSelect) {
        taskSelect.innerHTML = '<option value="">전체</option>';
        [...tasks].sort().forEach(t => {
            taskSelect.innerHTML += `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`;
        });
        taskSelect.value = ''; // Reset
        taskSelect.dataset.prev = '';
    }

    // 일괄 수정 패널 숨김 (기존 로직 유지)
    const batchArea = document.getElementById('history-record-batch-edit-area');
    if (batchArea) batchArea.classList.add('hidden');

    // ✅ [신규] 하단 버튼 영역에 '일괄 저장' 버튼 주입
    // 기존의 '닫기' 버튼이 있는 영역을 찾습니다.
    const modalFooter = DOM.historyRecordsModal.querySelector('.border-t.flex.justify-end');
    if (modalFooter) {
        // 기존에 주입된 버튼이 있다면 제거 (중복 방지)
        const oldSaveBtn = modalFooter.querySelector('#history-record-save-all-btn');
        if (oldSaveBtn) oldSaveBtn.remove();

        // 닫기 버튼(기존) 찾기 및 스타일 변경
        const closeBtn = modalFooter.querySelector('button');
        if (closeBtn) {
            closeBtn.textContent = '취소 / 닫기'; 
            closeBtn.classList.remove('bg-white', 'hover:bg-gray-50', 'text-gray-700');
            closeBtn.classList.add('bg-gray-100', 'hover:bg-gray-200', 'text-gray-600', 'mr-2');
        }

        // '일괄 저장' 버튼 생성
        const saveAllBtn = document.createElement('button');
        saveAllBtn.id = 'history-record-save-all-btn';
        saveAllBtn.className = 'bg-blue-600 hover:bg-blue-700 text-white font-bold py-2 px-6 rounded-lg transition shadow-md flex items-center gap-2';
        saveAllBtn.innerHTML = `
            <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                <path fill-rule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clip-rule="evenodd" />
            </svg>
            변경사항 일괄 저장
        `;
        
        // footer에 추가
        modalFooter.appendChild(saveAllBtn);
    }

    renderHistoryRecordsTable(dateKey); // 초기 렌더링 (전체)

    if (DOM.historyRecordsModal) DOM.historyRecordsModal.classList.remove('hidden');
}

/**
 * 표에서 고치고 아직 저장하지 않은 행 수.
 * 표를 다시 그리는 동작(필터·삭제·복제·일괄 수정·새 기록 추가)과 닫기 전에 확인창에 쓴다 — [일괄 저장] 은 화면에 남은 행만 읽는다.
 * 기준은 그릴 때 입력칸에 실제로 들어간 값(tr.dataset.orig*)이다. State 와 비교하면 time 입력이 값을 정리하거나
 * 오늘 진행 중 기록의 endTime 이 동기화로 바뀔 때 고치지 않은 행도 '수정됨' 으로 셌다.
 */
// 한 행이 그릴 때 값(tr.dataset.orig*)과 달라졌는지 — [일괄 저장] 도 이것으로 바뀐 행만 고른다.
export const isRecordRowDirty = (row) => {
    const task = row.querySelector('.history-record-task')?.value ?? '';
    const start = row.querySelector('.history-record-start')?.value ?? '';
    const end = row.querySelector('.history-record-end')?.value ?? '';
    // 휴게칸은 숫자로 비교한다('060' 은 안 바뀐 것). 입력칸이 없는 행은 둘 다 '' 이고, 지운 칸은 바뀐 행으로 세어 저장 때 거부한다.
    const pause = row.querySelector('.history-record-pause')?.value ?? '';
    const origPause = row.dataset.origPause ?? '';
    const pauseDirty = pause !== origPause && (pause.trim() === '' || Number(pause) !== Number(origPause));
    return task !== (row.dataset.origTask ?? '') || start !== (row.dataset.origStart ?? '') || end !== (row.dataset.origEnd ?? '') || pauseDirty;
};

export const countDirtyRecordRows = (dateKey) => {
    if (!DOM.historyRecordsTableBody) return 0;
    let count = 0;
    DOM.historyRecordsTableBody.querySelectorAll('tr.history-record-row').forEach(row => {
        if (isRecordRowDirty(row)) count++;
    });
    return count;
};

/**
 * 기록 관리 테이블을 렌더링합니다. (필터링 및 일괄수정 UI 연동 포함)
 */
export const renderHistoryRecordsTable = (dateKey) => {
    if (!DOM.historyRecordsTableBody) return;
    
    const data = State.allHistoryData.find(d => d.id === dateKey);
    const records = data ? (data.workRecords || []) : [];

    // 필터 값 읽기
    const memberFilter = document.getElementById('history-record-filter-member')?.value;
    const taskFilter = document.getElementById('history-record-filter-task')?.value;

    // 일괄 수정 패널 표시 여부 제어
    const batchArea = document.getElementById('history-record-batch-edit-area');
    if (batchArea) {
        if (taskFilter) {
            batchArea.classList.remove('hidden');
            batchArea.classList.add('flex');
        } else {
            batchArea.classList.add('hidden');
            batchArea.classList.remove('flex');
        }
    }
    
    DOM.historyRecordsTableBody.innerHTML = '';
    
    // 필터링
    const filtered = records.filter(r => {
        if (memberFilter && r.member !== memberFilter) return false;
        if (taskFilter && r.task !== taskFilter) return false;
        return true;
    });

    // 정렬: 시작 시간 순
    const sorted = filtered.sort((a, b) => (a.startTime || '').localeCompare(b.startTime || ''));

    const allTasks = (State.appConfig.taskGroups || []).flatMap(g => g.tasks).sort();
    
    sorted.forEach(r => {
        const tr = document.createElement('tr');
        tr.className = 'bg-white border-b hover:bg-gray-50 transition history-record-row';
        tr.dataset.recordId = r.id; // 행에 ID 저장 (일괄 저장 시 식별용)
        
        // 업무 선택 옵션 생성
        // value 는 이스케이프(업무명에 " 가 있으면 잘렸다). 업무가 비어 있으면 'undefined' 대신 빈 옵션.
        let taskOptions = r.task ? '' : '<option value="" selected></option>';
        const uniqueTasks = new Set(r.task ? [...allTasks, r.task] : allTasks);
        Array.from(uniqueTasks).sort().forEach(t => {
            taskOptions += `<option value="${escapeHtml(t)}" ${t === r.task ? 'selected' : ''}>${escapeHtml(t)}</option>`;
        });

        // 휴식 시간 계산 및 표시
        const pauseMinutes = calcTotalPauseMinutes(r.pauses);
        const pauseText = pauseMinutes > 0 ? ` <span class="text-xs text-gray-400 block">(휴: ${escapeHtml(formatDuration(pauseMinutes))})</span>` : '';
        // 휴게시간(분) 입력칸 — 끝난 기록만. 오늘 진행 중 기록은 휴식을 닫아 놓은 사본이라 저장하면 열린 휴식이 사라진다.
        const pauseEditable = r.status !== 'ongoing' && r.status !== 'paused' && !!r.startTime && !!r.endTime;
        const pauseCell = pauseEditable
            ? `<label class="flex items-center gap-1 mt-1 whitespace-nowrap text-gray-400">휴<input type="number" min="0" step="1" class="history-record-pause w-16 p-1 border border-gray-300 rounded text-xs text-right focus:ring-blue-500 focus:border-blue-500" value="${escapeHtml(deductedPauseMinutes(r.pauses))}">분</label>`
            : pauseText;

        // ✅ [수정] 개별 '저장' 버튼 제거하고 '복제' 버튼 추가
        tr.innerHTML = `
            <td class="px-6 py-4 font-medium text-gray-900 w-[15%]">${escapeHtml(r.member)}</td>
            <td class="px-6 py-4 w-[20%]">
                <select class="history-record-task w-full p-1 border border-gray-300 rounded text-sm focus:ring-blue-500 focus:border-blue-500">
                    ${taskOptions}
                </select>
            </td>
            <td class="px-6 py-4 w-[15%]">
                <input type="time" class="history-record-start w-full p-1 border border-gray-300 rounded text-sm focus:ring-blue-500 focus:border-blue-500" value="${escapeHtml(r.startTime || '')}">
            </td>
            <td class="px-6 py-4 w-[15%]">
                <input type="time" class="history-record-end w-full p-1 border border-gray-300 rounded text-sm focus:ring-blue-500 focus:border-blue-500" value="${escapeHtml(r.endTime || '')}">
            </td>
            <td class="px-6 py-4 text-gray-500 text-xs w-[15%]">
                ${escapeHtml(formatDuration(r.duration))}${pauseCell}
            </td>
            <td class="px-6 py-4 text-right space-x-1 w-[20%]">
                <button class="text-indigo-600 hover:text-indigo-800 font-semibold text-xs border border-indigo-200 rounded px-2 py-1.5 hover:bg-indigo-50 transition" 
                    data-action="duplicate-history-record" 
                    data-date-key="${escapeHtml(dateKey)}" 
                    data-record-id="${escapeHtml(r.id)}"
                    title="이 기록 복제하여 추가">
                    복제
                </button>
                <button class="text-red-500 hover:text-red-700 font-semibold text-xs border border-red-200 rounded px-2 py-1.5 hover:bg-red-50 transition" 
                    data-action="delete-history-record" 
                    data-date-key="${escapeHtml(dateKey)}" 
                    data-record-id="${escapeHtml(r.id)}">
                    삭제
                </button>
            </td>
        `;
        DOM.historyRecordsTableBody.appendChild(tr);
        // 저장 안 한 수정 판정 기준 — 그린 직후 입력칸의 실제 값 (countDirtyRecordRows)
        tr.dataset.origTask = tr.querySelector('.history-record-task').value;
        tr.dataset.origStart = tr.querySelector('.history-record-start').value;
        tr.dataset.origEnd = tr.querySelector('.history-record-end').value;
        tr.dataset.origPause = tr.querySelector('.history-record-pause')?.value ?? '';
    });
    
    if (sorted.length === 0) {
        DOM.historyRecordsTableBody.innerHTML = '<tr><td colspan="6" class="text-center py-8 text-gray-500">조건에 맞는 기록이 없습니다.</td></tr>';
    }
};
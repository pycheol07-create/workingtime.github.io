// === js/ui-history-staffing.js ===
import * as State from './state.js?v=c7f5fc984ef9-a2ce38c0';
import { getStaffingOutlook, ensureMibalHistory, ensureCorrectCtx } from './ui-history-prediction.js?v=0a87aea58f36-6bc28a33';
import { fetchPlannedData } from './history-data-manager.js?v=0a87aea58f36-a2851752';
import { getTodayDateString, escapeHtml } from './utils.js?v=a4954994ca3e-a6b412f1';
import { staffing as opsStaffing, periodSpeeds, lastDayIdOf } from './lib/ops-metrics.js?v=fe0895869e62-2394b131';
import { D } from './d-chart.js?v=e918595219dd-dfe55644';
import { histCan } from './history-perm.js?v=e195ba67941c-de6b3da0';
import { aliasHistoryView } from './lib/task-alias-view.js?v=2e131477eb8e-af660ceb';
import { TASK, tName } from './task-names.js?v=33eb5ccd69bc-26ab8ff7';

const canForecast = () => histCan('data.forecast');   // 줄을 누르면 업무 예상으로 — 그 화면 권한이 없으면 표만(2026-12-28)

let staffingChartInstance = null;

// 수요 바스켓 — 출고성 + 채우기.
//
// ⚠️ 2026.09 부터 이 목록은 '필요 인원 계산'에 쓰지 않는다.
//    예전엔 이 목록의 물량만 수요로 잡았는데, 분모(작업시간)에는 검수·교환반품·재작업이
//    전부 들어가 있어 필요 인원이 구조적으로 낮게 나왔다. 지금은 모든 업무를 순회한다.
//    이 목록은 해설 문구에서 '출고성 업무'를 구분해 보여 주는 용도로만 남는다.
// 🆔 시스템 업무는 업무 id 로 적고 쓸 때 지금 이름으로(tName). 해외배송·택배포장·티니는 고정 id 가 없는 일반 업무라 이름 그대로.
const DEFAULT_STAFFING_TASKS = () => [
    tName(TASK.domestic), tName(TASK.china), tName(TASK.direct), tName(TASK.ably), '해외배송', '택배포장', '티니', tName(TASK.fill)
];

/** 해설 문구용 출고성 업무 목록. 설정에 목록이 있으면 그걸 쓰고, 없으면 기본값. */
const staffingBasketOf = (appConfig) => {
    const custom = appConfig && appConfig.staffingBasketTasks;
    const list = (Array.isArray(custom) && custom.length > 0) ? custom : DEFAULT_STAFFING_TASKS();
    return new Set(list.map(t => String(t).trim()).filter(Boolean));
};

/** 평상시 기준 속도(개/분). 이력 전체(선택 기간의 마지막 날까지)에서 뽑으므로 선택 기간 실적에 끌려가지 않는다 — 순환을 끊는 핵심.
 *  until = 기간 끝 날짜: 옛 기간을 볼 때 그 뒤 시점의 속도가 섞이지 않게.
 *  계산은 운영 지표 표준(js/lib/ops-metrics.js baselineSpeeds = mode 'total'). */
//   2026-11-23: 운영 리포트·업무 예상과 같은 기준 — 선택 기간 직전 최근 4주(periodSpeeds). 인자는 선택 기간 하루 문서들
const baselineSpeeds = (days) => periodSpeeds(aliasHistoryView(State.allHistoryData, State.appConfig), days, {   // 🆔 지금 이름으로
    skipDate: getTodayDateString()   // 오늘은 물량이 덜 차 속도가 튄다
});

/** textContent 안전 세팅 — HTML 조각 로드 실패로 요소가 없어도 뒤 코드가 죽지 않게. */
const setText = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
};

export function renderStaffingTab(filteredData, appConfig) {
    filteredData = aliasHistoryView(filteredData, appConfig);   // 🆔 옛 이름 기록도 지금 이름으로 합쳐 본다(읽기 전용 사본 — js/lib/task-alias-view.js)
    // 앞날 전망은 선택 기간과 무관하다(예정 물량 기반) — 위쪽 분석이 비어도 그린다.
    renderStaffingOutlook();
    // 예정 물량이 아직 안 실렸으면 불러온 뒤 한 번 더 (대부분 캐시라 즉시)
    // 예정 물량·미발 이력(입고일 국내배송에 더해진다)이 실리면 다시 그린다
    Promise.all([fetchPlannedData(), ensureMibalHistory(), ensureCorrectCtx()]).then(() => renderStaffingOutlook()).catch(() => {});

    // 값을 안 지우면 직전 기간 숫자·도넛이 그대로 남아 이 기간 값으로 오독된다.
    const clearStaffingCard = (message) => {
        ['staff-actual', 'staff-worked', 'staff-required'].forEach(id => setText(id, '— 명 / 일'));
        setText('staff-total-loss', '0');
        const el = document.getElementById('staff-fte-comment');
        if (el) el.innerHTML = message;
        if (staffingChartInstance) { staffingChartInstance.destroy(); staffingChartInstance = null; }
    };

    if (!filteredData || filteredData.length === 0) {
        clearStaffingCard('선택 기간에 데이터가 없습니다.');
        return;
    }

    const basket = staffingBasketOf(appConfig);

    // 기준 속도는 선택 기간이 아니라 '전체 이력'에서 뽑는다.
    // 예전엔 선택 기간의 실적을 기준으로 삼아 물량이 약분돼 사라졌고,
    // 그래서 필요 인원이 실제 인원과 항상 붙어 버렸다(= 과부족이 안 보였다).
    const speeds = baselineSpeeds(filteredData);

    // 계산은 운영 지표 표준(js/lib/ops-metrics.js staffing) — 요약·생산성·리포트·결산이 같은 정의를 쓴다.
    //  · 운영일 = 출근 기록이 있거나 업무 기록이 있는 날(세 지표의 분모를 하나로)
    //  · ① 실제 출근 인원 ② 실 근무 인원(같은 명부 기준) ③ 필요 인원 = 수요(인시) ÷ (1인 재실시간 × 가동률)
    //  · 손실 = 재실시간 중 업무 기록이 없는 시간(분자·분모 같은 인원 집합)
    const st = opsStaffing(filteredData, appConfig, { speeds });
    const { operatingDays, dayCount, avgActual, avgWorked, avgRequired, avgPresenceHours,
        totalLossMinutes, donutWorkMinutes, offRosterMinutes, estimatedDays, stdHourDays, hasBaseline } = st;
    const utilization = st.utilizationSetting;

    if (dayCount === 0) {
        // filteredData 는 있는데 전부 빈 날인 경우. 위의 '데이터 없음'과 같은 표기로 통일한다.
        clearStaffingCard('선택 기간에 출근·업무 기록이 있는 날이 없습니다.');
        return;
    }

    // UI 반영
    setText('staff-actual', `${avgActual.toFixed(1)} 명 / 일`);
    setText('staff-worked', `${avgWorked.toFixed(1)} 명 / 일`);
    setText('staff-required', `${avgRequired.toFixed(1)} 명 / 일`);
    setText('staff-total-loss', Math.round(totalLossMinutes).toLocaleString());

    const commentEl = document.getElementById('staff-fte-comment');
    if (commentEl) {
        // 실제로 물량이 잡힌 출고성 업무만 추려 보여 준다 — 빠진 업무가 있으면 여기서 바로 눈에 띈다
        const counted = [...basket].filter(t => operatingDays.some(d => (Number(d.taskQuantities?.[t]) || 0) > 0));
        const basketLabel = counted.length > 0 ? counted.join(' · ') : '해당 물량 없음';

        const todayStr = getTodayDateString();
        const notes = [];
        if (avgPresenceHours > 0) notes.push(`1인 평균 재실 ${avgPresenceHours.toFixed(1)}h (점심 제외)`);
        if (stdHourDays > 0) notes.push(`퇴근기록 없어 표준시간 적용 ${stdHourDays}일`);
        if (estimatedDays > 0) notes.push(`출근기록 없어 업무기록으로 추정 ${estimatedDays}일`);
        if (!hasBaseline) notes.push('평상시 속도 데이터 부족 — 실적 시간 기준');
        if (operatingDays.some(d => d.id === todayStr)) notes.push('오늘 포함(집계 진행 중)');
        if (offRosterMinutes > 0) notes.push(`명부 밖 계정 기록 ${Math.round(offRosterMinutes).toLocaleString()}분 포함(수요에만 반영)`);
        // 선택 기간이 기준 기간(전체 이력)과 거의 같으면 필요 인원이 실적에 수렴해 편차가 줄어든다.
        // 비교는 filteredData 기준 — allHistoryData 는 주말·공휴일까지 빈 문서로 채워져 있어
        // 운영일(dayCount)과 직접 비교하면 100% 겹쳐도 경고가 안 뜬다.
        const historyLen = (State.allHistoryData || []).length;
        if (historyLen > 0 && filteredData.length >= historyLen * 0.9) {
            notes.push('선택 기간이 전체 이력과 겹쳐 편차가 작게 나옵니다 — 기간을 좁혀 보세요');
        }

        const meta = `<span class="block mt-1 text-gray-400 dark:text-gray-500">`
            + `기준 속도: 기간 끝까지의 이력 평균(평상시) · 가동률 ${Math.round(utilization * 100)}% · 운영일 ${dayCount}일`
            + (notes.length > 0 ? ` · ${notes.join(' · ')}` : '')
            + `<br>출고성 업무: ${escapeHtml(basketLabel)}`
            + `</span>`;

        {
            // 기준은 '실제 출근 인원' — 출근한 사람 대비 그날 업무량이 몇 명분이었나
            const diff = avgActual - avgRequired;
            const idle = avgActual - avgWorked;
            const idleNote = idle >= 0.5
                ? ` 출근했지만 업무 기록이 없는 인원이 하루 평균 <strong>${idle.toFixed(1)}명</strong>입니다 — 기록 누락인지 확인해 보세요.`
                : '';
            if (diff > 1.0) {
                commentEl.innerHTML = `출근 인원 대비 업무량이 <strong class="text-amber-500">${diff.toFixed(1)}명분 적습니다</strong>. 인력 재배치나 업무 배분 점검이 권장됩니다.${idleNote}${meta}`;
            } else if (diff < -1.0) {
                commentEl.innerHTML = `업무 과부하! 출근 인원보다 <strong class="text-red-500">${Math.abs(diff).toFixed(1)}명분 더 필요한</strong> 업무량입니다. 추가 인력 소집을 검토하세요.${idleNote}${meta}`;
            } else {
                commentEl.innerHTML = `출근 인원과 업무량이 <strong class="text-green-500">균형</strong>을 이루고 있습니다.${idleNote}${meta}`;
            }
        }
    }

    // 도넛 차트 구성 (재실시간 중 업무 기록이 있는 시간 vs 없는 시간)
    const ctx = document.getElementById('chart-staffing-loss');
    if (ctx) {
        if (staffingChartInstance) staffingChartInstance.destroy();

        staffingChartInstance = new Chart(ctx, {
            type: 'doughnut',
            data: {
                labels: ['업무 기록 시간', '재실 중 미기록·대기'],
                datasets: [{
                    data: [donutWorkMinutes, totalLossMinutes],
                    backgroundColor: [D.accent, D.risk],
                    borderWidth: 1
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } } }
            }
        });
    }
}

// ═══════════════════════════════════════════════════════════
// 📅 앞으로의 인원 수급 — 저장해 둔 예정 물량으로 '모자랄 날'을 미리 본다.
//
// 이 탭의 위쪽은 전부 '지나간 기간의 평균'이라, 정작 필요한
// "다음 주 화요일에 사람이 모자란다"를 알려주지 못했다.
// 예정 물량은 이미 저장되고 있으니(업무 예상의 작업량 저장 · 예정 물량 입력)
// 업무 예상과 같은 계산으로 앞날을 돌려 보여 준다.
// ═══════════════════════════════════════════════════════════

const OUTLOOK_DAYS = 10;

const fmtDay = (dateStr) => {
    const d = new Date(dateStr + 'T00:00:00');
    if (isNaN(d.getTime())) return dateStr;
    const w = ['일', '월', '화', '수', '목', '금', '토'][d.getDay()];
    return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')} (${w})`;
};

const outlookRow = (r, maxNeed, todayStr) => {
    const short = r.gap < 0;
    const barPct = maxNeed > 0 ? Math.min(100, Math.round(r.requiredFTE / maxNeed * 100)) : 0;
    const availPct = maxNeed > 0 ? Math.min(100, Math.round(r.available / maxNeed * 100)) : 0;
    const tone = short ? 'text-rose-600 dark:text-rose-400'
        : (r.gap > 2 ? 'text-emerald-600 dark:text-emerald-400' : 'text-gray-500 dark:text-gray-400');
    const gapText = r.gap === 0 ? '적정' : (r.gap > 0 ? `+${r.gap}명 여유` : `${Math.abs(r.gap)}명 부족`);

    return `
    <tr class="border-t border-gray-100 dark:border-gray-700/60 ${short ? 'bg-rose-50/50 dark:bg-rose-900/10' : ''}
               ${canForecast() ? 'hover:bg-gray-50 dark:hover:bg-gray-900/30 cursor-pointer' : ''} staffing-outlook-row" data-date="${escapeHtml(r.date)}"
        ${canForecast() ? 'title="누르면 업무 예상에서 이 날짜를 자세히 볼 수 있습니다"' : ''}>
        <td class="py-2 px-3 whitespace-nowrap font-medium text-gray-700 dark:text-gray-200">
            ${escapeHtml(fmtDay(r.date))}${r.date === todayStr ? '<span class="ml-1 text-[11px] font-bold text-indigo-500">오늘</span>' : ''}
        </td>
        <td class="py-2 px-3 text-right tabular-nums text-gray-500 dark:text-gray-400 whitespace-nowrap">
            ${r.totalHours.toFixed(1)}<span class="text-[11px] ml-0.5">인시</span>
        </td>
        <td class="py-2 px-3">
            <div class="relative h-4 rounded bg-gray-100 dark:bg-gray-700 overflow-hidden min-w-[90px]">
                <div class="absolute inset-y-0 left-0 ${short ? 'bg-rose-400' : 'bg-indigo-400'} opacity-80" style="width:${escapeHtml(barPct)}%"></div>
                <div class="absolute inset-y-0 border-r-2 border-gray-700 dark:border-gray-200" style="left:${escapeHtml(availPct)}%" title="가용 ${escapeHtml(r.available)}명"></div>
            </div>
        </td>
        <td class="py-2 px-3 text-right tabular-nums font-bold text-gray-800 dark:text-gray-100 whitespace-nowrap"
            ${r.correction && r.correction.applied ? `title="보정 적용 — 보정 전 ${r.correction.rawRequired}명 · ${(Number(r.correction.rawTotalHours) || 0).toFixed(1)}인시"` : ''}>${escapeHtml(r.requiredFTE)}명${r.correction && r.correction.applied ? '<span class="text-[11px] font-bold text-teal-600 dark:text-teal-300 ml-0.5">*</span>' : ''}</td>
        <td class="py-2 px-3 text-right tabular-nums text-gray-600 dark:text-gray-300 whitespace-nowrap">
            ${escapeHtml(r.available)}명${r.onLeave > 0 ? `<span class="text-[11px] text-gray-400 ml-1">(휴무 ${escapeHtml(r.onLeave)})</span>` : ''}
        </td>
        <td class="py-2 px-3 text-right whitespace-nowrap font-bold ${tone}">${escapeHtml(gapText)}</td>
        <td class="py-2 px-2 text-center">
            <span class="text-[11px] font-bold px-1.5 py-0.5 rounded ${r.hasPlanned
                ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
                : 'bg-gray-100 text-gray-400 dark:bg-gray-700 dark:text-gray-500'}"
                  title="${r.hasPlanned ? '저장해 둔 예정 물량으로 계산했습니다' : '예정 물량이 없어 실적 기반 자동 추정으로 계산했습니다'}">${r.hasPlanned ? '예정' : '추정'}</span>
        </td>
    </tr>`;
};

export function renderStaffingOutlook() {
    const host = document.getElementById('staffing-outlook');
    if (!host) return;

    let rows = [];
    try { rows = getStaffingOutlook(OUTLOOK_DAYS) || []; }
    catch (e) { console.error('[staffing-outlook] 실패:', e); }

    if (rows.length === 0) {
        host.innerHTML = '';
        return;
    }

    const todayStr = getTodayDateString();
    const maxNeed = Math.max(...rows.map(r => Math.max(r.requiredFTE, r.available)), 1);
    const shortDays = rows.filter(r => r.gap < 0);
    const worst = shortDays.reduce((a, b) => (a && a.gap <= b.gap ? a : b), null);
    const plannedCount = rows.filter(r => r.hasPlanned).length;
    const correctedCount = rows.filter(r => r.correction && r.correction.applied).length;

    const headline = shortDays.length === 0
        ? `<span class="text-emerald-600 dark:text-emerald-400 font-bold">${rows.length}근무일 모두 인원이 충분합니다.</span>`
        : `<span class="text-rose-600 dark:text-rose-400 font-bold">${rows.length}근무일 중 ${shortDays.length}일 부족</span>`
          + (worst ? ` <span class="text-gray-500 dark:text-gray-400">— 가장 모자란 날 ${escapeHtml(fmtDay(worst.date))} <b>${Math.abs(worst.gap)}명</b></span>` : '');

    host.innerHTML = `
    <div class="bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-700 depth-panel overflow-hidden">
        <div class="px-5 py-4 border-b border-gray-100 dark:border-gray-700 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h4 class="text-sm md:text-md font-bold text-gray-800 dark:text-white">앞으로 ${rows.length}근무일 인원 수급</h4>
            <span class="text-[11px] text-gray-400 dark:text-gray-500">
                저장해 둔 예정 물량 ${escapeHtml(plannedCount)}일 · 나머지는 실적 기반 추정 · 업무 예상과 같은 계산${correctedCount > 0 ? ' · <span class="text-teal-600 dark:text-teal-300 font-bold" title="지난 실적으로 업무별 편향·계획 밖 반복 업무·돌발 여유를 보정했습니다. 필요 인원의 * 에 마우스를 올리면 보정 전 숫자가 보입니다.">보정 적용*</span>' : ' · 보정 전 계획'}
            </span>
        </div>
        <div class="px-5 py-3 text-xs md:text-sm border-b border-gray-100 dark:border-gray-700 bg-gray-50/60 dark:bg-gray-900/20">${headline}</div>
        <div class="overflow-x-auto">
            <table class="w-full text-sm">
                <thead class="text-[11px] text-gray-500 dark:text-gray-400 bg-gray-50 dark:bg-gray-900/40">
                    <tr>
                        <th class="py-2.5 px-3 text-left font-bold">날짜</th>
                        <th class="py-2.5 px-3 text-right font-bold" title="그날 모든 업무의 인시 합계">작업량</th>
                        <th class="py-2.5 px-3 text-left font-bold w-[24%]">필요 대비 가용</th>
                        <th class="py-2.5 px-3 text-right font-bold">필요</th>
                        <th class="py-2.5 px-3 text-right font-bold">가용</th>
                        <th class="py-2.5 px-3 text-right font-bold">과부족</th>
                        <th class="py-2.5 px-2 text-center font-bold" title="예정 = 저장해 둔 물량 / 추정 = 실적 기반 자동값">근거</th>
                    </tr>
                </thead>
                <tbody>${rows.map(r => outlookRow(r, maxNeed, todayStr)).join('')}</tbody>
            </table>
        </div>
        <p class="px-5 py-3 text-[11px] leading-relaxed text-gray-400 dark:text-gray-500 border-t border-gray-100 dark:border-gray-700">
            · 막대는 <b>필요 인원</b>, 세로선은 <b>가용 인원</b>입니다. 막대가 선을 넘으면 그날 사람이 모자랍니다.<br>
            · <b class="text-gray-500 dark:text-gray-300">추정</b>인 날은 예정 물량을 아직 넣지 않아 과거 실적으로 어림한 값입니다 —
              물량을 알고 있다면 <b>업무 예상 › 계획</b>에서 넣어 두면 이 표가 정확해집니다.${canForecast() ? '<br>\n            · 줄을 누르면 업무 예상에서 그 날짜를 자세히 볼 수 있습니다.' : ''}
        </p>
    </div>`;

    // 줄 클릭 → 업무 예상 탭에서 그 날짜 열기
    if (!host.dataset.bound) {
        host.dataset.bound = 'true';
        host.addEventListener('click', (e) => {
            const row = e.target.closest('.staffing-outlook-row');
            if (!row || !row.dataset.date || !canForecast()) return;
            document.querySelector('[data-main-tab="forecast"]')?.click();
            setTimeout(() => {
                const el = document.getElementById('sim-target-date');
                if (!el) return;
                el.value = row.dataset.date;
                el.dispatchEvent(new Event('change', { bubbles: true }));
            }, 500);
        });
    }
}

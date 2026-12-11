// === js/listeners-form-rework.js ===
// 설명: 상품재작업 매니저 창(components/modals-form-rework.html) 리스너. 동작은 js/rework-logic.js. index.html·history.html 에서 붙는다(js/app-listeners.js).
import {
    closeRework, startNewRework, setView, onReworkFilterInput, onReworkListClick, toggleReworkListCollapsed, toggleReworkFullscreen,
    onReworkCauseChange, onReworkRespChange, updateReworkSum, runReworkFind, onReworkPickClick, startReworkScan, stopScan,
    onReworkPackChange, onReworkSupInput, addReworkPhotos, removeReworkPhoto, saveRework, deleteRework, toggleReworkLog, reloadReworkSelected,
    openReworkSettings, closeReworkSettings, setReworkSettingsTab, addReworkSettingsRow, saveReworkSettings
} from './rework-logic.js?v=2a38b297b87e-5f042b6a';

const on = (id, ev, fn) => { const el = document.getElementById(id); if (el) el.addEventListener(ev, fn); };

export function setupReworkListeners() {
    if (!document.getElementById('rework-manager-modal')) return;
    on('rework-close-btn', 'click', closeRework);
    on('rework-fullscreen-btn', 'click', toggleReworkFullscreen);
    on('rework-toggle', 'click', toggleReworkListCollapsed);
    on('rework-new-btn', 'click', () => startNewRework());
    on('rework-settings-btn', 'click', openReworkSettings);
    on('rework-filter', 'input', onReworkFilterInput);
    on('rework-list', 'click', onReworkListClick);
    const tabs = document.getElementById('rework-view-tabs');
    if (tabs) tabs.addEventListener('click', (e) => { const b = e.target.closest('[data-rework-view]'); if (b) setView(b.dataset.reworkView); });

    // 상품 찾기 — Enter·[찾기]·[스캔], 결과 줄 고르기(위임)
    on('rework-find', 'keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); runReworkFind(); } });
    on('rework-find-btn', 'click', runReworkFind);
    on('rework-scan-btn', 'click', startReworkScan);
    on('rework-scan-stop-btn', 'click', stopScan);
    on('rework-find-results', 'click', onReworkPickClick);

    // 패킹No → 공급처 코드 · 원인 → 책임 · 결과 합계
    on('rework-packno', 'change', onReworkPackChange);
    on('rework-supcode', 'input', onReworkSupInput);
    on('rework-cause', 'change', onReworkCauseChange);
    on('rework-resp', 'change', onReworkRespChange);
    ['rework-qty', 'rework-res-ok', 'rework-res-scrap', 'rework-res-back'].forEach(id => on(id, 'input', updateReworkSum));

    // 사진 — 찍기·앨범(여러 장)·장마다 빼기(위임)
    [['before', 'camera'], ['before', 'gallery'], ['after', 'camera'], ['after', 'gallery']].forEach(([kind, src]) =>
        on(`rework-${kind}-${src}`, 'change', (e) => addReworkPhotos(kind, e.target.files)));
    ['rework-before-preview', 'rework-after-preview'].forEach(id => on(id, 'click', (e) => {
        const b = e.target.closest('[data-rework-photo-rm]');
        if (!b) return;
        e.preventDefault();
        const [kind, i] = String(b.dataset.reworkPhotoRm).split(':');
        removeReworkPhoto(kind, Number(i));
    }));

    // 저장·상태
    on('rework-save-btn', 'click', () => saveRework('save'));
    on('rework-start-btn', 'click', () => saveRework('start'));
    on('rework-done-btn', 'click', () => saveRework('done'));
    on('rework-reopen-btn', 'click', () => saveRework('reopen'));
    on('rework-delete-btn', 'click', deleteRework);
    on('rework-log-btn', 'click', toggleReworkLog);
    on('rework-reload-btn', 'click', reloadReworkSelected);

    // 목록 설정(관리자)
    on('rework-settings-close-btn', 'click', closeReworkSettings);
    on('rework-settings-cancel-btn', 'click', closeReworkSettings);
    on('rework-settings-add-btn', 'click', addReworkSettingsRow);
    on('rework-settings-save-btn', 'click', saveReworkSettings);
    const stabs = document.getElementById('rework-settings-tabs');
    if (stabs) stabs.addEventListener('click', (e) => { const b = e.target.closest('[data-rework-stab]'); if (b) setReworkSettingsTab(b.dataset.reworkStab); });
}

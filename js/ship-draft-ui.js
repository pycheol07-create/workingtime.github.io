// === js/ship-draft-ui.js ===
// 플랫폼 출고 화면 '출고요청 초안 만들기' 카드(2026-12-10, 앱\출고요청초안\웹이식_설계.md 5단계).
//   GIP_통합출고요청_YYYYMMDD.xlsx 를 고르거나 놓으면 직진배송·에이블리 도착보장 초안 2개를 만들어 고른 폴더 하나에 저장한다
//   (사용자 결정 ① — 초안 전용 폴더, 처음 한 번 고름. 같은 이름이 있으면 _2). 1·2단계(ship.js 상태 기계)와 따로 돈다.
//   원본 GIP 는 읽기만 한다(원가 '출고권장' 시트는 파싱하지 않음 — js/lib/ship-draft-read.js). 화면에는 건수·파일 이름만.
// 규칙 js/lib/ship-draft.js · 읽기 ship-draft-read.js · 쓰기 ship-draft-xlsx.js. Python 판(출고요청초안.bat)과 병행 중.

import { makeDrafts, freeFileName, TEMPLATE_SPEC } from './lib/ship-draft-xlsx.js?v=3014adaad853-7eeb1284';
import { GIP_NAME_RE } from './lib/ship-draft-read.js?v=3acaf1db0a63-8ee8b35b';
import { PLATFORMS } from './lib/ship-draft.js?v=d0619b86796d-1a6603bd';
import { createSaver, XLSX_MIME } from './lib/save-file.js?v=bcbfafcc4809-4b712714';

export const KEY_DRAFT_DIR = 'draftDir';
/** 통합 상자에 놓인 파일 중 초안 카드로 보낼 것 */
export const isGipFile = (name) => GIP_NAME_RE.test(String(name || '')) && /\.xlsx$/i.test(String(name || ''));

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nowParts = (d = new Date()) => ({ y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate(), H: d.getHours(), M: d.getMinutes() });

/**
 * @param {{ loadLibs: () => Promise<{X, JSZip}>, store: object|null, toast: (s: string, ms?: number) => void, canUse: boolean }} o
 * @returns {{ take(files: File[]): void }}
 */
export function initDraftCard({ loadLibs, store, toast, canUse }) {
    const $ = (id) => document.getElementById(id);
    const card = $('sd-card');
    if (!card) return { take() { /* 카드 없음 */ } };
    const saver = createSaver({ win: window, remember: store, key: KEY_DRAFT_DIR, pickerId: 'ggs-ship-draft' });
    let busy = false;
    let pending = [];          // 만들었지만 아직 저장 못 한 파일 [{ fileName, bytes }]
    let tmplP = null;

    const loadTemplates = () => (tmplP = tmplP || (async () => {
        const get = async (k) => {
            const r = await fetch(`assets/ship/${encodeURIComponent(TEMPLATE_SPEC[k].file)}`, { cache: 'no-cache' });
            if (!r.ok) throw new Error(`초안 양식을 받지 못했습니다(${r.status}) — 새로고침 뒤 다시 해 주세요.`);
            return new Uint8Array(await r.arrayBuffer());
        };
        const [zikjin, ably] = await Promise.all([get('zikjin'), get('ably')]);
        return { zikjin, ably };
    })().catch((e) => { tmplP = null; throw e; }));

    function setBusy(v, msg = '') {
        busy = v;
        card.classList.toggle('is-busy', v);
        for (const b of card.querySelectorAll('button')) b.disabled = v || !canUse;
        if (msg) status(msg);
    }
    function status(msg, cls = '') {
        const el = $('sd-status');
        el.textContent = msg;
        el.className = `sd-status${cls ? ' ' + cls : ''}`;
        el.hidden = !msg;
    }
    function renderFolder() {
        const n = saver.folderName;
        $('sd-folder-name').textContent = n ? `저장 폴더: ${n}` : (saver.supportsFolder() ? '저장 폴더: 아직 안 고름(처음 저장할 때 묻습니다)' : '이 브라우저는 다운로드로 받습니다');
    }
    function renderSave() {
        $('sd-save').hidden = !pending.length;
        $('sd-save').textContent = `초안 ${pending.length}개 저장하기`;
    }

    async function saveAll() {
        const lines = [];
        for (const p of pending) {
            const name = await freeFileName(p.fileName, (n) => saver.exists(n));
            const r = await saver.save(name, p.bytes, XLSX_MIME);
            lines.push(`${name}${r.how === 'folder' ? ` → 폴더 '${r.folder}'` : ' → 다운로드'}`);
        }
        pending = [];
        renderSave();
        renderFolder();
        $('sd-saved').innerHTML = lines.map(l => `<li>${esc(l)}</li>`).join('');
        status('저장했습니다. 초안을 열어 확인·수정한 뒤 아래 출고 상자에 놓으면 1단계가 시작됩니다.', 'ok');
    }

    function renderResults(results) {
        $('sd-result').innerHTML = Object.entries(PLATFORMS).filter(([k]) => results[k]).map(([k, P]) => {
            const r = results[k];
            if (r.error) return `<li class="sd-fail"><b>${esc(P.label)}</b> — 만들지 못함: ${esc(r.error)}</li>`;
            const parts = [`담음 ${r.담기}줄(수량 ${r.qty})`];
            if (r.warn) parts.push(`⚠ 확인 ${r.warn}줄`);
            parts.push(`뺌 ${r.뺌}개`);
            return `<li><b>${esc(P.label)}</b> — ${parts.join(' · ')}</li>`;
        }).join('');
        $('sd-saved').innerHTML = '';
    }

    async function run(file) {
        if (busy) { toast('초안을 만드는 중입니다 — 끝난 뒤 다시 해 주세요.'); return; }
        if (!canUse) { toast('「플랫폼 출고 편집」 권한이 없어 초안을 만들지 않습니다.'); return; }
        if (!/\.xlsx$/i.test(file.name)) { status(`'${file.name}' — GIP 엑셀(.xlsx) 파일만 됩니다.`, 'warn'); return; }
        card.open = true;
        pending = [];
        renderSave();
        $('sd-result').innerHTML = '';
        $('sd-saved').innerHTML = '';
        setBusy(true, `'${file.name}' 읽는 중…`);
        try {
            const bytes = new Uint8Array(await file.arrayBuffer());
            const [{ X, JSZip }, templates] = await Promise.all([loadLibs(), loadTemplates()]);
            status('초안 만드는 중…');
            const { results } = await makeDrafts({ X, JSZip, bytes, gipName: file.name, now: nowParts(), templates });
            renderResults(results);
            pending = Object.keys(PLATFORMS).map(k => results[k]).filter(r => r && r.bytes).map(r => ({ fileName: r.fileName, bytes: r.bytes }));
            if (!pending.length) { status('초안을 만들지 못했습니다 — 위 이유를 확인해 주세요.', 'warn'); return; }
            if (!GIP_NAME_RE.test(file.name)) toast('파일 이름이 GIP_통합출고요청_YYYYMMDD 가 아니라 정기 요일 규칙을 적용하지 않았습니다(초안 기준 시트 참고).', 6000);
            if (await saver.ready()) await saveAll();
            else { renderSave(); status('저장할 폴더를 고르려면 [저장하기] 를 눌러 주세요(처음 한 번).'); }
        } catch (e) {
            console.warn('[출고요청 초안] 실패:', (e && e.name) || 'Error');
            status(`만들지 못했습니다: ${(e && e.message) || e}`, 'warn');
        } finally {
            setBusy(false);
            renderSave();
        }
    }

    // 고르기·놓기·저장·폴더 바꾸기
    $('sd-pick').addEventListener('click', () => { if (busy) return; const i = $('sd-file'); i.value = ''; i.click(); });
    $('sd-file').addEventListener('change', (e) => { const f = e.target.files && e.target.files[0]; if (f) run(f); });
    $('sd-save').addEventListener('click', async () => {
        if (busy || !pending.length) return;
        setBusy(true);
        try { await saver.prepare(); await saveAll(); }
        catch (e) { status(`저장하지 못했습니다: ${(e && e.message) || e}`, 'warn'); }
        finally { setBusy(false); renderSave(); }
    });
    $('sd-folder').addEventListener('click', async () => {
        if (busy) return;
        if (await saver.chooseFolder()) toast(`초안 저장 폴더: ${saver.folderName}`);
        renderFolder();
    });
    const zone = $('sd-drop');
    const isFiles = (e) => !!e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
    zone.addEventListener('dragover', (e) => { if (!isFiles(e)) return; e.preventDefault(); e.stopPropagation(); zone.classList.add('is-over'); });
    zone.addEventListener('dragleave', (e) => { if (!zone.contains(e.relatedTarget)) zone.classList.remove('is-over'); });
    zone.addEventListener('drop', (e) => {
        if (!isFiles(e)) return;
        e.preventDefault();
        e.stopPropagation();               // 아래 출고 상자(window drop)로 가지 않게
        zone.classList.remove('is-over');
        const files = [...e.dataTransfer.files];
        if (files.length > 1) toast('GIP 파일은 한 번에 하나만 — 첫 파일로 만듭니다.');
        if (files[0]) run(files[0]);
    });

    card.hidden = false;
    for (const b of card.querySelectorAll('button')) b.disabled = !canUse;
    if (!canUse) status('이 계정은 「플랫폼 출고 편집」 권한이 없어 초안을 만들 수 없습니다(보기만).', 'warn');
    saver.restore().then(renderFolder, renderFolder);

    return {
        /** 통합 상자에 놓인 GIP 파일을 카드로 넘긴다(첫 파일만) */
        take(files) {
            if (!files.length) return;
            card.open = true;
            card.scrollIntoView({ behavior: 'smooth', block: 'start' });
            toast('GIP 파일은 위 「출고요청 초안 만들기」 카드에서 초안으로 만듭니다.', 4000);
            run(files[0]);
        },
    };
}

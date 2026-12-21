// === js/ship-draft-ui.js ===
// 플랫폼 출고 화면 '출고요청 초안 만들기' 카드(2026-12-10, 앱\출고요청초안\웹이식_설계.md 5단계).
//   GIP_통합출고요청_YYYYMMDD.xlsx 를 고르거나 놓으면 직진배송·에이블리 도착보장 초안 2개를 만들어 고른 폴더 하나에 저장한다
//   (사용자 결정 ① — 초안 전용 폴더, 처음 한 번 고름. 같은 이름이 있으면 _2). 1·2단계(ship.js 상태 기계)와 따로 돈다.
//   원본 GIP 는 읽기만 한다(원가 '출고권장' 시트는 파싱하지 않음 — js/lib/ship-draft-read.js). 화면에는 건수·파일 이름만.
// 규칙 js/lib/ship-draft.js · 읽기 ship-draft-read.js · 쓰기 ship-draft-xlsx.js. Python 판(출고요청초안.bat)과 병행 중.
// 2. 확정본(2026-12-18, 앱\출고요청초안\확정본_설계.md): 고친 초안을 넣으면 검사·요약만 → [NAS 에 올리기] 클릭 안에서 권한 → 같은 이름 확인 → 쓰기.
//   검사·만들기 js/lib/ship-final.js · NAS 엄격 저장 js/lib/final-folder.js(못 쓰면 다운로드로 조용히 넘어가지 않음 — 따로 [다운로드로 받기]).

import { makeDrafts, freeFileName, TEMPLATE_SPEC } from './lib/ship-draft-xlsx.js?v=96439aa6cc9f-dd4355fd';
import { GIP_NAME_RE } from './lib/ship-draft-read.js?v=3acaf1db0a63-8ee8b35b';
import { PLATFORMS } from './lib/ship-draft.js?v=d0619b86796d-1a6603bd';
import { createSaver, XLSX_MIME } from './lib/save-file.js?v=bcbfafcc4809-4b712714';
import { readEdited, finalBytes, FINAL_DIRS } from './lib/ship-final.js?v=ca62fedbb8d6-b3b1913f';
import { createBaseFolder, downloadBytes } from './lib/final-folder.js?v=15755e4ce5d4-083be114';
import { showConfirm } from './utils.js?v=a4954994ca3e-a6b412f1';

export const KEY_DRAFT_DIR = 'draftDir';
export const KEY_FINAL_BASE = 'finalBaseDir';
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
        status('저장했습니다. 초안을 열어 확인·수정한 뒤 아래 「2. 확정본 만들기」에 넣으면 NAS 에 올립니다(출고 1단계는 맨 아래 출고 상자에).', 'ok');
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

    // ── 2. 확정본 ─────────────────────────────────────────────
    const base = createBaseFolder({ win: window, remember: store, key: KEY_FINAL_BASE, pickerId: 'ggs-ship-final' });
    /** 플랫폼별 { src, read, bytes, fileName, state: 'ready'|'bad'|'up'|'fail'|'skip', msg, at } */
    let finals = {};
    const fstatus = (msg, cls = '') => { const el = $('sd-fstatus'); el.textContent = msg; el.className = `sd-status${cls ? ' ' + cls : ''}`; el.hidden = !msg; };
    function renderBase() {
        const n = base.folderName;
        $('sd-fbase').textContent = !base.supportsFolder() ? '이 브라우저는 NAS 폴더에 바로 쓸 수 없습니다 — 크롬·엣지에서 해 주세요(아래 다운로드로 받기만 됨).'
            : n ? `올릴 폴더: ${n} (안의 ${FINAL_DIRS.zikjin} · ${FINAL_DIRS.ably})` : '올릴 폴더: 아직 안 고름 — 처음 올릴 때 NAS 의 「외부출고」 폴더를 고릅니다';
    }
    function renderFinals() {
        const keys = Object.keys(PLATFORMS).filter(k => finals[k]);
        $('sd-fresult').innerHTML = keys.map(k => {
            const f = finals[k], P = PLATFORMS[k], rd = f.read;
            const head = `<b>${esc(P.label)}</b> — ${esc(f.src)}`;
            if (f.state === 'bad') {
                const list = (rd && rd.problems.length ? rd.problems : [f.msg || '만들지 못했습니다']);
                const shown = list.slice(0, 8).map(p => `<li>${esc(p)}</li>`).join('') + (list.length > 8 ? `<li>외 ${list.length - 8}건</li>` : '');
                return `<li class="sd-bad">${head}: 확정본을 만들지 않았습니다 — 초안에서 고친 뒤 다시 넣어 주세요<ul class="sd-why">${shown}</ul></li>`;
            }
            const sum = `${esc(f.fileName)} · ${rd.count}줄 · 수량 ${rd.qty.toLocaleString()}`;
            const notes = rd.notes.length ? `<ul class="sd-note">${rd.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : '';
            let st = '';
            if (f.state === 'up') st = ` <span class="sd-up">올림 → ${esc(f.at)}</span>`;
            else if (f.state === 'skip') st = ' — 덮어쓰지 않아 올리지 않았습니다';
            else if (f.state === 'fail') st = ` <span class="sd-bad">올리지 못함: ${esc(f.msg)}</span>`;
            const dl = f.state === 'fail' || f.state === 'skip' || !base.supportsFolder() ? `<button class="d-btn d-btn-sm" data-sd-dl="${k}">다운로드로 받기</button>` : '';
            return `<li>${head} → ${sum}${st}${dl}${notes}</li>`;
        }).join('');
        const ready = keys.filter(k => finals[k].state === 'ready' || finals[k].state === 'fail');
        $('sd-fup').hidden = !ready.length || !base.supportsFolder();
        $('sd-fup').textContent = ready.length ? `NAS 에 올리기 (${ready.map(k => PLATFORMS[k].label).join(' · ')})` : 'NAS 에 올리기';
    }
    async function takeFinal(files) {
        if (busy) { toast('처리 중입니다 — 끝난 뒤 다시 해 주세요.'); return; }
        if (!canUse) { toast('「플랫폼 출고 편집」 권한이 없어 확정본을 만들지 않습니다.'); return; }
        card.open = true;
        finals = {};
        renderFinals();
        setBusy(true);
        fstatus('고친 초안 읽는 중…');
        try {
            const [{ X, JSZip }, templates] = await Promise.all([loadLibs(), loadTemplates()]);
            const bad = [];
            let stop = '';     // 같은 플랫폼 2개·파일 너무 많음 → 아무것도 올리지 않는다(어느 쪽이 고친 파일인지 모름, 리뷰 2026-12-18)
            if (files.length > 2) stop = `파일이 ${files.length}개입니다 — 직진배송·에이블리 도착보장 고친 초안을 하나씩, 2개까지만 넣어 주세요. 아무것도 올리지 않았습니다.`;
            for (const file of (stop ? [] : files)) {
                if (!/\.xlsx$/i.test(file.name)) { bad.push(`'${file.name}' — 엑셀(.xlsx) 파일만 됩니다`); continue; }
                const rd = readEdited(X, new Uint8Array(await file.arrayBuffer()), file.name, new Date());
                if (!rd.key) { bad.push(`'${file.name}' — ${rd.problems[0] || '알아보지 못했습니다'}`); continue; }
                if (finals[rd.key]) { stop = `${PLATFORMS[rd.key].label} 파일이 두 개입니다('${finals[rd.key].src}' · '${file.name}') — 어느 것이 고친 초안인지 몰라 아무것도 올리지 않았습니다. 고친 파일 하나만 넣어 주세요.`; break; }
                const f = { src: file.name, read: rd, state: rd.problems.length ? 'bad' : 'ready' };
                if (f.state === 'ready') {
                    try { Object.assign(f, await finalBytes({ X, JSZip, key: rd.key, template: templates[rd.key], lines: rd.lines, mmdd: rd.mmdd })); }
                    catch (e) { f.state = 'bad'; f.read = { ...rd, problems: [(e && e.message) || String(e)] }; }
                }
                finals[rd.key] = f;
            }
            if (stop) finals = {};
            renderFinals();
            const ok = Object.values(finals).filter(f => f.state === 'ready').length;
            if (stop) fstatus(stop, 'warn');
            else if (bad.length) fstatus(bad.join(' / '), 'warn');
            else if (ok) fstatus(`검사를 통과했습니다 — 확인한 뒤 [NAS 에 올리기]를 눌러 주세요${base.supportsFolder() ? '' : '(이 브라우저는 다운로드로만 받습니다)'}.`, 'ok');
            else fstatus('확정본을 만들 수 있는 파일이 없습니다 — 위 이유를 확인해 주세요.', 'warn');
        } catch (e) {
            console.warn('[출고요청 확정본] 읽기 실패:', (e && e.name) || 'Error');
            fstatus(`읽지 못했습니다: ${(e && e.message) || e}`, 'warn');
        } finally {
            setBusy(false);
            renderFinals();
        }
    }
    async function upload() {
        const keys = Object.keys(PLATFORMS).filter(k => finals[k] && (finals[k].state === 'ready' || finals[k].state === 'fail'));
        if (busy || !keys.length) return;
        setBusy(true);
        try {
            try { await base.grant(); }       // 클릭 안에서 맨 먼저 — 폴더 고르기·권한
            catch (e) { fstatus((e && e.message) || String(e), 'warn'); return; }
            renderBase();
            for (const k of keys) {
                const f = finals[k], sub = FINAL_DIRS[k];
                try {
                    if (await base.exists(sub, f.fileName)
                        && !(await showConfirm(`NAS 「${sub}」 폴더에 '${f.fileName}' 이 이미 있습니다.\n\n새 확정본으로 덮어쓸까요?`, { title: '같은 이름 파일이 있습니다', okText: '덮어쓰기', danger: true }))) {
                        f.state = 'skip';
                        continue;
                    }
                    const r = await base.write(sub, f.fileName, f.bytes);
                    f.state = 'up';
                    f.at = `${r.folder}\\${r.name}`;
                } catch (e) {
                    f.state = 'fail';
                    f.msg = (e && e.message) || String(e);
                }
                renderFinals();
            }
            const vals = keys.map(k => finals[k]);
            if (vals.every(f => f.state === 'up')) fstatus('NAS 에 올렸습니다.', 'ok');
            else if (vals.some(f => f.state === 'fail')) fstatus('올리지 못한 파일이 있습니다 — 이유를 확인한 뒤 다시 누르거나 [다운로드로 받기]로 받아 직접 옮겨 주세요.', 'warn');
            else fstatus('덮어쓰지 않은 파일은 올리지 않았습니다.', '');
        } finally {
            setBusy(false);
            renderFinals();
        }
    }
    $('sd-fpick').addEventListener('click', () => { if (busy) return; const i = $('sd-ffile'); i.value = ''; i.click(); });
    $('sd-ffile').addEventListener('change', (e) => { const fs = [...(e.target.files || [])]; if (fs.length) takeFinal(fs); });
    $('sd-fup').addEventListener('click', () => { upload(); });
    $('sd-fbase-btn').addEventListener('click', async () => {
        if (busy) return;
        if (!base.supportsFolder()) { toast('이 브라우저는 NAS 폴더에 바로 쓸 수 없습니다 — 크롬·엣지에서 해 주세요.'); return; }
        if (await base.choose()) toast(`올릴 폴더: ${base.folderName}`);
        renderBase();
    });
    $('sd-fresult').addEventListener('click', (e) => {
        const b = e.target.closest('[data-sd-dl]');
        if (!b) return;
        const f = finals[b.getAttribute('data-sd-dl')];
        if (f && f.bytes) downloadBytes(window, f.fileName, f.bytes, XLSX_MIME);
    });
    const fzone = $('sd-fdrop');
    fzone.addEventListener('dragover', (e) => { if (!isFiles(e)) return; e.preventDefault(); e.stopPropagation(); fzone.classList.add('is-over'); });
    fzone.addEventListener('dragleave', (e) => { if (!fzone.contains(e.relatedTarget)) fzone.classList.remove('is-over'); });
    fzone.addEventListener('drop', (e) => {
        if (!isFiles(e)) return;
        e.preventDefault();
        e.stopPropagation();               // 아래 출고 상자(window drop)로 가지 않게
        fzone.classList.remove('is-over');
        const fs = [...e.dataTransfer.files];
        if (fs.length) takeFinal(fs);
    });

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
    function isFiles(e) { return !!e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files'); }   // 위 확정본 칸도 씀(함수 선언이라 먼저 불러도 됨)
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
    base.restore().then(renderBase, renderBase);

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

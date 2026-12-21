// === js/return-reason.js — 교환반품 사유 고르기(입고 칸의 사유 패널, 2026-12-21 입고·불량 합치기) ===
// 옛 [불량] 칸(js/return-defect.js, 2026-12-21 없앰)의 사유 목록 읽기·분류 자동·수선 여부 묻기·관리자 사유 목록 편집을 옮겨 왔다.
//   입고 칸(js/return-intake.js)이 상품을 고르면 open({kind:'new'}), 줄을 누르면 open({kind:'line'}) — 고른 결과는 onDone(대상, grade, 개수)로 돌려준다.
//     grade = 'n'(정상) | { g:'d', r(사유 id), rl(사유 이름), m(메모), rp('ok'|'no'), cl('ddm'|'make') }. 줄 넣기·저장은 입고 칸이 한다.
//   흐름: [정상](맨 앞) → 바로 끝. 불량 사유 → 그 자리가 [수선가능][수선불가]로 바뀜 → 둘 중 하나를 눌러야 끝('기타'는 메모 필수).
//     [사유 다시] = 사유 고르기로 돌아감. [취소]·Esc = 줄을 넣지 않고 닫음(onCancel).
//   USB·블루투스 스캐너 안전: 포커스는 입고 상품 칸(ri-search)에 둔다(단추에 두면 다음 바코드의 Enter 가 단추를 누른다).
//     패널을 열거나 단계가 바뀐 뒤 ASK_GUARD_MS 동안은 단추를 무시한다(두 번 빨리 누르면 둘째 탭이 바뀐 자리 단추에 떨어짐).
//   분류(동대문/제작)는 불량 줄에만 — 로케이션관리 자리의 '공급처' 열로 자동(js/lib/return-defect.js clsForCode). 못 정했을 때만 꼭 고르게 하고,
//     자동으로 정했으면 [바꾸기]로 펼친다. 직접 고른 분류는 이 화면을 연 동안 그 상품코드에 기억한다.
//     ZONE_ 문서가 많아 화면마다 다 읽지 않는다 — 분류표(코드 → 분류만, 공급처 값 없음)를 기기에 두고(LOC_CLS_KEY, 옛 불량 칸과 같은 키)
//     Locations/INFO_CONFIG.lastDataUpdate 가 같고 하루 안이면 그대로 쓴다. 기록 권한자만 읽는다(ensureLocCls).
//   사유 목록: ReturnDefectSettings/main(관리자만 저장) — 없으면 lib 기본값.
import { escapeHtml as esc } from './utils.js?v=a4954994ca3e-a6b412f1';
import { settingsOf, clsMapFromZones, clsForCode, clsLabel, normMemo, ETC_ID, REASONS_MAX, LABEL_MAX, CLS } from './lib/return-defect.js?v=ff3355ae6eed-bbbeca0d';
import { zoneQuery } from './zone-feed.js?v=734b0f70aac0-00071a5b';
import { doc, getDoc, getDocs, setDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

export const ASK_GUARD_MS = 400;
const LOC_CLS_KEY = 'returnDefect.locCls.v1';
const LOC_CLS_MAX_AGE = 24 * 3600 * 1000;
const CLS_MSG = {
    auto: '로케이션관리 공급처로 자동 선택',
    remember: '이 화면에서 앞서 고른 분류',
    manual: '직접 고른 분류',
    none: '로케이션관리에 공급처가 없는 상품입니다 — 분류를 골라 주세요.',
    fail: '로케이션관리를 읽지 못했습니다 — 분류를 골라 주세요.',
    wait: '분류 확인 중…',
};

const lsGet = (k) => { try { return localStorage.getItem(k) || ''; } catch (_) { return ''; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (_) { /* 저장 막힘 — 이 화면 동안만 */ } };

/**
 * 사유 패널 만들기 — 화면 칸 id 는 ri-pick·ri-reasons·ri-ask·ri-cls·ri-memo·ri-admin… (return-scan.html)
 *   opts = { db, canEdit(), isAdmin(), email(), focus(), onDone(target, grade, n), onCancel(target) }
 */
export function reasonPanel({ db, canEdit, isAdmin, email, focus, onDone, onCancel }) {
    const $ = (id) => document.getElementById(id);
    const SETTINGS_REF = doc(db, 'ReturnDefectSettings', 'main');
    let reasons = settingsOf(null).reasons;
    let tgt = null;            // { kind:'new'|'line', x:{c,n,o,known,sibs}, idx, q, key, cls, clsHow, clsOpen, step:'reason'|'ask', reasonId, label, at }
    let adminDraft = null;
    const manualCls = new Map();
    let locClsMap = null, locClsP = null, locClsFail = false;

    // ───────── 분류표 ─────────
    async function loadLocCls() {
        let stamp = 0;
        try { const s = await getDoc(doc(db, 'Locations', 'INFO_CONFIG')); stamp = Number(s.exists() && s.data().lastDataUpdate) || 0; }
        catch (e) { console.warn('[교환반품] 로케이션 업로드 시각 읽기 실패:', e && e.code); }
        try {
            const c = JSON.parse(lsGet(LOC_CLS_KEY) || 'null');
            // 업로드 시각을 못 읽으면(0) 1시간 안 사본만 쓴다 — 열 때마다 전부 다시 읽지 않게
            const fresh = c && (stamp ? c.stamp === stamp && Date.now() - Number(c.at) < LOC_CLS_MAX_AGE : Date.now() - Number(c.at) < 3600 * 1000);
            if (fresh && c.m && typeof c.m === 'object') {
                return new Map(Object.entries(c.m).filter(([, v]) => v === 'make' || v === 'ddm' || v === '?'));
            }
        } catch (_) { /* 깨진 사본 — 새로 읽음 */ }
        const snap = await getDocs(zoneQuery(db));
        const m = clsMapFromZones(snap.docs.map(d => d.data() || {}));
        lsSet(LOC_CLS_KEY, JSON.stringify({ stamp, at: Date.now(), m: Object.fromEntries(m) }));
        return m;
    }
    function ensureLocCls() {
        if (locClsMap || !canEdit()) return Promise.resolve();   // 보기만 권한은 기록하지 않으니 읽지 않음
        if (!locClsP) {
            locClsP = loadLocCls().then((m) => { locClsMap = m; locClsFail = false; })
                .catch((e) => {
                    console.warn('[교환반품] 로케이션 읽기 실패:', e && e.code);
                    locClsFail = true;
                    locClsP = null;   // 다음 상품 때 다시 시도
                });
        }
        return locClsP;
    }
    function applyCls() {
        if (!tgt) return;
        if (tgt.clsHow !== 'manual') {
            const m = manualCls.get(tgt.x.c);
            const a = clsForCode(locClsMap, tgt.x.c, tgt.x.sibs);
            if (tgt.clsHow === 'line') { /* 고르던 줄의 분류 그대로 */ }
            else if (m) { tgt.cls = m; tgt.clsHow = 'remember'; }
            else if (a) { tgt.cls = a; tgt.clsHow = 'auto'; }
            else { tgt.cls = ''; tgt.clsHow = locClsMap ? 'none' : (locClsFail ? 'fail' : 'wait'); }
        }
        renderCls();
    }
    function renderCls() {
        if (!tgt) return;
        const decided = !!tgt.cls && tgt.clsHow !== 'none' && tgt.clsHow !== 'fail' && tgt.clsHow !== 'wait';
        const open = !decided || tgt.clsOpen;
        $('ri-cls').hidden = !open;
        $('ri-cls-change').hidden = open;
        document.querySelectorAll('#ri-cls [data-cls]').forEach(b => {
            const on = b.dataset.cls === tgt.cls;
            b.setAttribute('aria-pressed', on ? 'true' : 'false');
            b.classList.toggle('is-on', on);
        });
        const how = tgt.clsHow === 'line' ? '고르던 줄의 분류' : (CLS_MSG[tgt.clsHow] || '');
        $('ri-cls-msg').textContent = decided ? `불량이면 분류: ${clsLabel(tgt.cls)} — ${how}` : (tgt.cls ? `불량이면 분류: ${clsLabel(tgt.cls)}` : how);
        $('ri-cls-msg').classList.toggle('warn', !tgt.cls && tgt.clsHow !== 'wait');
    }
    function chooseCls(id) {
        if (!tgt || !CLS.some(c => c.id === id)) { focus(); return; }
        tgt.cls = id; tgt.clsHow = 'manual';
        manualCls.set(tgt.x.c, id);
        setMsg('');
        renderCls();
        focus();
    }

    // ───────── 패널 ─────────
    const setMsg = (t) => { const el = $('ri-pick-msg'); el.textContent = t || ''; el.hidden = !t; };
    function render() {
        $('ri-pick').hidden = !tgt;
        if (!tgt) return;
        const x = tgt.x;
        $('ri-pick-name').textContent = x.n || x.c;
        $('ri-pick-sub').innerHTML = x.known === false
            ? `${esc(x.c)} · <span class="warn">상품 DB 에 없는 코드 — 이름 없이 넣습니다</span>`
            : `${esc(x.o || '옵션 없음')} · ${esc(x.c)}`;
        const line = tgt.kind === 'line';
        $('ri-pick-n-row').hidden = !line || tgt.q <= 1;
        $('ri-pick-title').textContent = line ? '이 줄의 사유' : '사유를 고르세요';
        const asking = tgt.step === 'ask';
        $('ri-reasons').innerHTML = `<button type="button" class="rd-reason ri-normal" data-normal="1">정상</button>`
            + reasons.filter(r => r.on).map(r => `<button type="button" class="rd-reason" data-reason="${esc(r.id)}">${esc(r.label)}</button>`).join('');
        $('ri-reasons').hidden = asking;
        $('ri-pick-hint').hidden = asking;
        $('ri-ask').hidden = !asking;
        if (asking) $('ri-ask-title').textContent = `"${tgt.label}" — 수선 여부?`;
        renderCls();
    }
    /** 열기 — target = { kind:'new', x } | { kind:'line', idx, item, key, sibs(같은 상품 다른 옵션 코드 — 분류 자동용), known } (x 는 줄에서 만든다) */
    function open(target) {
        if (!canEdit()) return;
        const line = target.kind === 'line';
        const it = line ? target.item : null;
        const x = line ? { c: it.c, n: it.n, o: it.o, known: target.known !== false, sibs: Array.isArray(target.sibs) ? target.sibs : [] }
            : { ...target.x, sibs: Array.isArray(target.x.sibs) ? target.x.sibs : [] };
        const prev = tgt;
        tgt = { kind: line ? 'line' : 'new', x, idx: line ? target.idx : -1, q: line ? it.q : 1, key: line ? target.key : '',
            cls: '', clsHow: '', clsOpen: false, step: 'reason', reasonId: '', label: '', at: Date.now() };
        if (line && it.g === 'd' && it.cl) { tgt.cls = it.cl; tgt.clsHow = 'line'; }
        // 메모 — 고르던 불량 줄이면 그 메모, 다른 상품이면 비움(앞 상품 메모가 붙지 않게)
        if (line) $('ri-memo').value = it.g === 'd' ? (it.m || '') : '';
        else if (!prev || prev.x.c !== x.c) $('ri-memo').value = '';
        if (line) $('ri-pick-n').value = String(it.q);
        $('ri-pick-n').max = String(tgt.q);
        setMsg('');
        render();
        applyCls();
        if (!locClsMap) { const want = tgt; ensureLocCls().then(() => { if (tgt === want) applyCls(); }); }
        focus();
    }
    function close() { tgt = null; setMsg(''); render(); }
    /** 취소 — 줄을 넣지 않고 닫는다. 열려 있었으면 true */
    function cancel() {
        if (!tgt) return false;
        const t = tgt;
        close();
        onCancel(t);
        return true;
    }
    // 무시한 탭도 커서를 상품 칸으로 되돌린다 — 누른 단추에 커서가 남으면 다음 바코드의 Enter 가 그 단추를 누른다
    const guarded = () => { const g = !tgt || Date.now() - (tgt.at || 0) < ASK_GUARD_MS; if (g) focus(); return g; };
    const countOf = () => {
        if (tgt.kind !== 'line' || tgt.q <= 1) return tgt.q;
        const n = Math.trunc(Number($('ri-pick-n').value));
        return Number.isFinite(n) && n >= 1 && n <= tgt.q ? n : 0;
    };
    function finish(grade) {
        const n = countOf();
        // 개수 칸으로 커서를 옮기지 않는다 — 다음 바코드 숫자가 개수 칸에 들어간다(2026-12-21 리뷰). 고칠 때는 사람이 칸을 누름
        if (!n) { setMsg(`개수는 1~${tgt.q}개입니다 — 개수 칸을 눌러 고친 뒤 다시 골라 주세요.`); focus(); return; }
        const t = tgt;
        close();
        onDone(t, grade, n);
    }
    function chooseNormal() {
        if (guarded()) return;
        finish('n');
    }
    function chooseReason(id) {
        if (guarded()) return;
        const r = reasons.find(x => x.id === id && x.on);
        if (!r) { focus(); return; }
        // 막히는 갈래도 커서를 상품 칸으로 — 누른 사유 단추에 남으면 다음 바코드의 Enter 가 그 단추를 또 누르고 바코드는 사라진다(2026-12-21 리뷰)
        if (!tgt.cls) { setMsg('불량이면 분류(동대문/제작)를 먼저 골라 주세요.'); tgt.clsOpen = true; renderCls(); focus(); return; }
        if (r.id === ETC_ID && !normMemo($('ri-memo').value)) { setMsg('기타는 메모에 사유를 적어 주세요.'); $('ri-memo').focus(); return; }   // 메모를 적어야 하므로 일부러 메모 칸
        setMsg('');
        tgt.step = 'ask'; tgt.reasonId = r.id; tgt.label = r.label; tgt.at = Date.now();
        render();
        try { if (navigator.vibrate) navigator.vibrate(40); } catch (_) { /* 없음 */ }
        focus();
    }
    function chooseRepair(rp) {
        if (guarded()) return;
        if (tgt.step !== 'ask' || (rp !== 'ok' && rp !== 'no')) { focus(); return; }
        // 사유 단계로 돌아가면 누른 단추가 숨는다(커서가 body 로 떨어짐) — 상품 칸으로
        if (!tgt.cls) { tgt.step = 'reason'; tgt.at = Date.now(); render(); setMsg('불량이면 분류(동대문/제작)를 먼저 골라 주세요.'); focus(); return; }
        const m = normMemo($('ri-memo').value);
        if (tgt.reasonId === ETC_ID && !m) { tgt.step = 'reason'; tgt.at = Date.now(); render(); setMsg('기타는 메모에 사유를 적어 주세요.'); focus(); return; }
        finish({ g: 'd', r: tgt.reasonId, rl: tgt.label, m, rp, cl: tgt.cls });
    }
    function backToReasons() {
        if (!tgt || tgt.step !== 'ask') { focus(); return; }
        tgt.step = 'reason'; tgt.at = Date.now();
        render();
        focus();
    }

    // ───────── 사유 목록 읽기·관리자 편집 ─────────
    async function loadSettings() {
        try {
            const s = await getDoc(SETTINGS_REF);
            reasons = settingsOf(s.exists() ? s.data() : null).reasons;
        } catch (e) {
            console.warn('[교환반품] 사유 목록 읽기 실패:', e && e.code);
            reasons = settingsOf(null).reasons;
        }
        if (tgt) render();
    }
    function renderAdmin() {
        $('ri-admin').hidden = !isAdmin();
        if (!isAdmin() || $('ri-admin-body').hidden) return;
        if (!adminDraft) adminDraft = reasons.map(r => ({ ...r }));
        $('ri-admin-list').innerHTML = adminDraft.map((r, i) => `<li>
            <input class="rd-input" data-adm-label="${i}" maxlength="${LABEL_MAX}" value="${esc(r.label)}" aria-label="사유 이름">
            <label><input type="checkbox" data-adm-on="${i}"${r.on ? ' checked' : ''}> 사용</label>
        </li>`).join('');
        $('ri-admin-add').disabled = adminDraft.length >= REASONS_MAX;
    }
    async function saveAdmin() {
        if (!isAdmin() || !adminDraft) return;
        const msg = $('ri-admin-msg');
        const list = adminDraft.map(r => ({ id: r.id, label: String(r.label || '').trim().slice(0, LABEL_MAX), on: !!r.on }));
        if (list.some(r => !r.label)) { msg.textContent = '이름이 빈 사유가 있습니다 — 이름을 적거나, 안 쓰려면 ‘사용’ 을 끄세요.'; return; }
        if (!list.some(r => r.on)) { msg.textContent = '사용하는 사유가 하나는 있어야 합니다.'; return; }
        $('ri-admin-save').disabled = true;
        try {
            await setDoc(SETTINGS_REF, { v: 1, reasons: list, updatedAt: serverTimestamp(), updatedEmail: email() });
            reasons = settingsOf({ reasons: list }).reasons;
            adminDraft = null;
            msg.textContent = '저장했습니다. 다른 사람 화면은 새로고침하면 바뀝니다.';
            renderAdmin();
            if (tgt) render();
        } catch (e) {
            console.warn('[교환반품] 사유 목록 저장 실패:', e && e.code);
            msg.textContent = '저장하지 못했습니다 — 다시 눌러 주세요.';
        } finally { $('ri-admin-save').disabled = false; }
    }

    // ───────── 이벤트 ─────────
    function wire() {
        $('ri-reasons').addEventListener('click', (e) => {
            if (e.target.closest('[data-normal]')) { chooseNormal(); return; }
            const b = e.target.closest('[data-reason]'); if (b) chooseReason(b.dataset.reason);
        });
        $('ri-ask').addEventListener('click', (e) => { const b = e.target.closest('[data-repair]'); if (b) chooseRepair(b.dataset.repair); });
        $('ri-ask-back').addEventListener('click', backToReasons);
        $('ri-pick-cancel').addEventListener('click', () => { cancel(); focus(); });
        $('ri-cls').addEventListener('click', (e) => { const b = e.target.closest('[data-cls]'); if (b) chooseCls(b.dataset.cls); else focus(); });
        $('ri-cls-change').addEventListener('click', () => { if (tgt) { tgt.clsOpen = true; renderCls(); focus(); } });
        // Esc — 사진 크게 보기 같은 창이 떠 있으면 그 창이 먼저(js/modal-esc.js)
        document.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape' || !tgt || document.querySelector('[data-esc-modal]:not([hidden])')) return;
            e.preventDefault();
            cancel();
            focus();
        });
        $('ri-admin-toggle').addEventListener('click', () => {
            const show = $('ri-admin-body').hidden;
            $('ri-admin-body').hidden = !show;
            $('ri-admin-toggle').textContent = show ? '접기' : '펼치기';
            $('ri-admin-toggle').setAttribute('aria-expanded', show ? 'true' : 'false');
            renderAdmin();
        });
        $('ri-admin-list').addEventListener('input', (e) => {
            const l = e.target.closest('[data-adm-label]'); if (l && adminDraft) adminDraft[Number(l.dataset.admLabel)].label = l.value;
        });
        $('ri-admin-list').addEventListener('change', (e) => {
            const c = e.target.closest('[data-adm-on]'); if (c && adminDraft) adminDraft[Number(c.dataset.admOn)].on = c.checked;
        });
        $('ri-admin-add').addEventListener('click', () => {
            if (!adminDraft || adminDraft.length >= REASONS_MAX) return;
            adminDraft.push({ id: 'r_' + Date.now().toString(36), label: '', on: true });
            renderAdmin();
            const inputs = document.querySelectorAll('[data-adm-label]');
            if (inputs.length) inputs[inputs.length - 1].focus();
        });
        $('ri-admin-save').addEventListener('click', saveAdmin);
    }

    return {
        wire, open, close, cancel, loadSettings, ensureLocCls, renderAdmin,
        isOpen: () => !!tgt,
        target: () => tgt,
    };
}

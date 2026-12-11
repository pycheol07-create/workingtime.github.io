// === js/return-intake.js — 교환반품 입고 스캔(return-intake.html, 2026-12-11 1차) ===
// 박스번호를 정해 두고 건(택배)마다 ① [라벨 찍기] → 폰 안 글자 인식으로 송장번호·보내는분 → 사람이 확인·고침(자동 확정 없음)
//   ② 든 상품을 바코드 스캔·검색으로 한 줄씩(수량 ±) ③ [이 건 저장] → 다음 건.
//   저장: ReturnParcels/{parcelIdOf(송장)}(js/lib/return-intake.js) — runTransaction 으로 '없을 때만 만들기'(같은 송장 두 번 못 넣음).
//     연결이 없으면 transaction 이 안 되므로 '연결 필요'로 멈춘다(대기열에 쌓지 않음 — 중복 검사를 서버에서 해야 해서).
//   송장을 넣으면 먼저 오늘 목록·서버 문서로 '이미 기록됨(날짜·박스)'을 알리고 멈춘다.
//   사진: 파일 칸에서 받은 Blob → canvas(js/ocr-engine.js photoCanvas) → 인식 → canvas 비움·파일 칸 비움. 어디에도 보내지 않는다.
//     글자 인식 1판 = kor+eng 전체(쪽 나누기 자동). 송장을 못 찾으면 2판 = 같은 worker 에 숫자·하이픈만 + PSM 6(줄마다).
//     인식 도구는 [라벨 찍기]를 처음 누를 때 받는다(화면을 열 때 미리 받지 않음).
//   기기에 남기는 것은 박스번호뿐(localStorage 'returnIntake.box') — 송장·이름은 남기지 않는다. 인식 글자는 콘솔에도 찍지 않는다.
//   오늘 목록: 오늘(한국 날짜) 문서를 onSnapshot, 박스별 묶음. 기록 권한이면 같은 날 건을 [수정](송장·날짜는 못 바꿈), 관리자는 [지우기].
//   상품 찾기: js/return-defect.js 와 같은 방식(상품 DB ProductCatalog — products-store loadCatalog + lib/insp-manual findCandidates·quickPick).
// 권한: 보기 dash.defect · 기록 dash.defectEdit(교환반품 불량 기록과 같은 기능, 규칙도 같음). 지우기는 관리자.
// 반품서 OCR(3차)은 아직 없다 — 그때 [반품서 찍기] 단추와 lib 의 상품 줄 후보 함수를 더한다(줄의 s = 'ocr').
import { initializeFirebase } from './config.js?v=f37aaf429f84-7da08469';
import { setShellContext } from './app-shell-bridge.js?v=a34fa97eb8f6-738406a2';
import { memberNameFor } from './app-shell-data.js?v=96cd17e8a025-205f88dd';
import { escapeHtml as esc, showAlert, showConfirm } from './utils.js?v=65bb3512764f-e315797c';
import { S as PS, loadCatalog } from './products-store.js?v=242b0d96a46a-cc078cfc';
import { findCandidates, quickPick } from './lib/insp-manual.js?v=25e0bc0396d2-21f87941';
import {
    normBox, normCode, kstDate, DATE_RE, normWaybill, fmtWaybill, fmtWaybillTyping, parseWaybill, parseSender, normSender,
    parcelIdOf, addItem, bumpItem, removeItem, itemsQty, checkParcel, parcelDocOf, parcelRowOf, editableRow, expireAtMs,
    groupByBox, dayTotals, itemText, exportAoa, exportFileName, WB_WHITELIST, ITEMS_MAX
} from './lib/return-intake.js?v=27183faff3ab-175cb2b7';
import { recognize, photoCanvas, releaseCanvas, stopOcr, ocrReady, withTimeout } from './ocr-engine.js?v=e15f882c7f72-5c41cb1c';
import {
    doc, getDoc, getDocs, deleteDoc, collection, query, where, onSnapshot, runTransaction, serverTimestamp, Timestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { canFeature, currentPerm, editOk, onPerm } from './feature-gate.js?v=0a46999e5fad-cda21766';

const { db, auth } = initializeFirebase();
const COL = 'ReturnParcels';
const CONFIG_REF = doc(db, 'artifacts', 'team-work-logger-v2', 'config', 'mainConfig');
const BOX_KEY = 'returnIntake.box';
const UNKNOWN_CODE_RE = /^S[0-9]{4,12}$/;   // 상품 DB 에 없을 때 이름 없이 받아 주는 모양(불량 기록과 같음)
const SAVE_MS = 15000;                      // 저장(transaction) 한도 — 넘으면 '연결 필요'

const $ = (id) => document.getElementById(id);
const canView = () => canFeature('dash.defect') || canFeature('dash.defectEdit');
const canEdit = () => canFeature('dash.defectEdit');
const isAdmin = () => !!(currentPerm() && currentPerm().isAdmin);
const isOnline = () => navigator.onLine !== false;

let me = { email: '', name: '' };
let rows = [];             // 오늘 건(parcelRowOf)
let watchDate = '';
let unwatch = null;
// 지금 만드는(또는 고치는) 건 — 송장·이름은 이 변수와 입력칸에만(기기 저장 없음)
let cur = { editing: null, items: [], dup: null, wbCands: [] };
let cands = [];            // 상품 옵션 고르기 후보
let saving = false;
let ocrBusy = false;
let dupSeq = 0;
let parcelSeq = 0;         // 건이 바뀔 때마다(새 건·수정) +1 — 인식 도중 바뀌면 끝난 결과를 버린다

// ───────── 작은 도구 ─────────
const lsGet = (k) => { try { return localStorage.getItem(k) || ''; } catch (_) { return ''; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (_) { /* 저장 막힘 — 이 화면 동안만 기억 */ } };
const isTouch = () => { try { return matchMedia('(pointer: coarse)').matches; } catch (_) { return false; } };
const hhmm = (ms) => { if (!ms) return ''; const d = new Date(ms + 9 * 3600 * 1000); return d.toISOString().slice(11, 16); };
const errText = (e) => (e && e.code === 'permission-denied'
    ? '권한이 없습니다 — 이 기기 시계(날짜·시각)가 맞는지 먼저 확인하고, 맞으면 관리자에게 교환반품 기록 권한을 요청하세요.'
    : '연결 필요 — 저장하지 못했습니다. 연결을 확인한 뒤 다시 눌러 주세요.');

function setFindMsg(text, ok = false) {
    const el = $('ri-find-msg');
    el.textContent = text || '';
    el.classList.toggle('ok', !!ok);
    el.hidden = !text;
}
function showResult(cls, html) {
    const box = $('ri-result');
    box.className = `ri-result ${cls}`;
    box.innerHTML = html;
    box.hidden = !html;
}
function showError(text) { $('ri-error').textContent = text || ''; $('ri-error').hidden = !text; }
const setOcrMsg = (text) => { $('ri-ocr-msg').textContent = text || ''; };

// 음성 안내 — js/return-defect.js 와 같은 방법(아이폰은 화면을 누른 순간 한 번 풀어야 나중 음성이 난다)
const hasSpeech = () => { try { return !!window.speechSynthesis && typeof SpeechSynthesisUtterance !== 'undefined'; } catch (_) { return false; } };
const isIOS = (() => { try { return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); } catch (_) { return false; } })();
let speechUnlocked = false;
let lastUtter = null;
function unlockSpeech() {
    if (speechUnlocked || !hasSpeech()) return;
    speechUnlocked = true;
    if (!isIOS) return;
    try { const u = new SpeechSynthesisUtterance('.'); u.volume = 0; u.lang = 'ko-KR'; speechSynthesis.speak(u); } catch (_) { /* 무시 */ }
}
if (hasSpeech()) ['touchend', 'click', 'keydown'].forEach(ev => document.addEventListener(ev, unlockSpeech, { capture: true, passive: true }));
function speak(text) {
    try {
        if (!hasSpeech()) return;
        const u = new SpeechSynthesisUtterance(text);
        u.lang = 'ko-KR'; u.rate = 1.1;
        lastUtter = u;
        if (speechSynthesis.speaking || speechSynthesis.pending) {
            speechSynthesis.cancel();
            setTimeout(() => { try { if (lastUtter === u) speechSynthesis.speak(u); } catch (_) { /* 무시 */ } }, 120);
        } else speechSynthesis.speak(u);
    } catch (_) { /* 음성 없음 */ }
}
const buzz = (p = 40) => { try { if (navigator.vibrate) navigator.vibrate(p); } catch (_) { /* 없음 */ } };

// ───────── 박스 ─────────
const curBox = () => normBox($('ri-box').value);
function commitBox() {
    const raw = $('ri-box').value;
    const b = normBox(raw);
    if (b) { $('ri-box').value = b; lsSet(BOX_KEY, b); }
    renderHead(raw && !b ? '박스번호는 영문·숫자·하이픈 20자까지입니다(예: 10-4).' : '');
    renderSave();
}
function renderHead(warn = '') {
    const box = curBox();
    $('ri-box').classList.toggle('empty', !box);
    let msg = warn;
    if (!msg) {
        if (currentPerm() && !canEdit()) msg = '보기 권한만 있습니다 — 오늘 기록 보기·엑셀 받기만 할 수 있습니다.';
        else msg = !box ? '박스번호를 먼저 적어 주세요.' : `${box} 박스 — 바꿀 때까지 이대로 저장됩니다.`;
    }
    $('ri-head-msg').textContent = msg;
}

// ───────── 송장번호·보내는분 ─────────
const curWb = () => normWaybill($('ri-wb').value);
function setWb(v, { check = false } = {}) {
    $('ri-wb').value = fmtWaybillTyping(v);
    $('ri-wb').classList.toggle('check', !!check && !!curWb());
    onWbChange();
}
function renderWbCands() {
    const list = cur.wbCands || [];
    $('ri-wb-cands').innerHTML = list.map((c, i) => `<button type="button" class="ri-chip" data-wbc="${i}">${esc(c.text)}${c.fixed ? ' <small>보정</small>' : ''}</button>`).join('');
    $('ri-wb-cands').hidden = !list.length;
}
/** 송장이 바뀌면 — 오늘 목록 먼저, 없으면 서버 문서로 '이미 기록됨'을 본다(고치는 중에는 안 봄) */
async function onWbChange() {
    const wb = curWb();
    cur.dup = null;
    renderDup();
    renderSave();
    if (!wb || cur.editing) return;
    const local = rows.find(r => r.wb === wb);
    if (local) { cur.dup = local; renderDup(); renderSave(); return; }
    if (!canView()) return;
    const seq = ++dupSeq;
    try {
        const s = await withTimeout(getDoc(doc(db, COL, parcelIdOf(wb))), 10000, '확인');
        if (seq !== dupSeq || curWb() !== wb) return;
        cur.dup = s.exists() ? (parcelRowOf(s.id, s.data()) || { date: '?', box: '?' }) : null;
    } catch (e) {
        if (seq !== dupSeq) return;
        console.warn('[교환반품 입고] 중복 확인 실패:', e && (e.code || e.message));
        // 확인을 못 해도 저장 때 transaction 이 다시 본다
    }
    renderDup();
    renderSave();
}
function renderDup() {
    const d = cur.dup;
    $('ri-dup').hidden = !d;
    if (!d) { $('ri-dup').innerHTML = ''; return; }
    const fix = d.id && canEdit() && editableRow(d) ? ` <button type="button" class="d-btn d-btn-sm" data-dup-edit="${esc(d.id)}">그 건 고치기</button>` : '';
    $('ri-dup').innerHTML = `<b>이미 기록된 송장입니다</b> — ${esc(d.date)} · ${esc(d.box)} 박스. 같은 송장은 한 번만 저장합니다.${fix}`;
}

// ───────── 라벨 찍기(폰 안 글자 인식) ─────────
function onShot() {
    if (!editOk('dash.defectEdit') || ocrBusy || cur.editing) return;
    $('ri-file').value = '';
    $('ri-file').click();
}
async function readLabel(file) {
    if (!file || ocrBusy) return;
    ocrBusy = true;
    const mySeq = parcelSeq;
    $('ri-shot').disabled = true;
    cur.wbCands = []; renderWbCands();
    // 인식 도구(약 9MB)는 화면을 열 때 받지 않고 처음 누를 때 받는다(저사양 폰·데이터 아끼기, 2026-12-11 리뷰)
    setOcrMsg(ocrReady('kor+eng') ? '글자 읽는 중…' : '글자 인식 도구를 처음 한 번 받습니다(약 9MB, 이 기기에 저장 — 다음부터는 빠름)…');
    let cv = null;
    let wbs = [], sender = '', failed = false;
    try {
        cv = await photoCanvas(file);
        file = null;
        $('ri-file').value = '';   // 사진은 canvas 로 옮긴 뒤 바로 놓는다
        const onProg = (m) => {
            if (mySeq === parcelSeq && m && typeof m.progress === 'number' && /load|init/i.test(m.status || '')) setOcrMsg(`글자 인식 도구 받는 중(처음 한 번)… ${Math.round(m.progress * 100)}%`);
        };
        let text = await recognize(cv, { lang: 'kor+eng', psm: '3', onProg });
        if (mySeq === parcelSeq) setOcrMsg('글자 읽는 중…');
        wbs = parseWaybill(text);
        sender = parseSender(text);
        text = '';
        // 2판 — 같은 kor+eng worker 에 숫자·하이픈만 + 줄 나누기(6 = 글자 덩어리 하나로, 라벨 전체에서 줄마다). 끝나면 ocr-engine 이 기본으로 되돌린다
        if (!wbs.length && mySeq === parcelSeq) {
            let t2 = await recognize(cv, { lang: 'kor+eng', whitelist: WB_WHITELIST, psm: '6', onProg });
            wbs = parseWaybill(t2);
            t2 = '';
        }
    } catch (e) {
        console.warn('[교환반품 입고] 글자 인식 실패:', e && e.message);
        failed = true;
        if (mySeq === parcelSeq) setOcrMsg(isOnline() ? '라벨을 읽지 못했습니다 — 다시 찍거나 송장번호를 직접 넣어 주세요.'
            : '연결 필요 — 글자 인식 도구를 처음 받을 때는 인터넷이 필요합니다. 송장번호를 직접 넣어도 됩니다.');
        wbs = [];
    } finally {
        releaseCanvas(cv);
        cv = null;
        $('ri-file').value = '';
        ocrBusy = false;
        $('ri-shot').disabled = false;
    }
    if (mySeq !== parcelSeq) return;   // 인식하는 사이 [새 건]·[수정] — 다른 건에 끼우지 않고 버린다
    if (sender && !$('ri-sender').value.trim()) $('ri-sender').value = normSender(sender);
    if (wbs.length === 1) {
        setWb(wbs[0].wb, { check: true });
        setOcrMsg(`송장 ${wbs[0].fixed ? '(헷갈리는 글자 보정) ' : ''}읽음 — 라벨과 같은지 확인하세요. 다르면 고쳐 주세요.`);
        buzz();
    } else if (wbs.length > 1) {
        cur.wbCands = wbs;
        renderWbCands();
        setOcrMsg(`송장 후보 ${wbs.length}개 — 라벨과 같은 번호를 누르세요.`);
        buzz();
    } else if (!failed) {
        setOcrMsg('송장번호를 찾지 못했습니다 — 라벨을 가까이·밝게 다시 찍거나 직접 넣어 주세요.');
        $('ri-wb').focus();
    }
}

// ───────── 상품 찾기(js/return-defect.js 와 같은 방식) ─────────
let catalogP = null;
function ensureCatalog() {
    if (!PS.db) PS.db = db;
    if (!catalogP) catalogP = loadCatalog().then(() => true).catch(e => { catalogP = null; throw e; });
    return catalogP;
}
async function handleCode(term, src) {
    const t = String(term || '').trim();
    if (!t) return;
    $('ri-search').value = '';
    $('ri-cands').hidden = true;
    let catOk = true;
    if (!PS.meta || !PS.products.size) setFindMsg('상품 DB 불러오는 중…', true);
    try { await ensureCatalog(); } catch (e) {
        catOk = false;
        console.warn('[교환반품 입고] 상품 DB 읽기 실패:', e && e.code ? e.code : e);
    }
    if (catOk) {
        const r = findCandidates(PS.products, t, { limit: 30 });
        const qp = quickPick(r.items);
        if (qp) {
            const c = r.items[qp.ci], o = c.opts[qp.oi];
            return pick({ c: o.code, n: c.name, o: o.option, s: src, known: true });
        }
        const list = [];
        const seen = new Set();
        r.items.forEach(c => {
            const pre = Array.isArray(c.pre) && c.pre.length ? new Set(c.pre) : null;
            c.opts.forEach(o => {
                if (!o.code || seen.has(o.code) || list.length >= 80 || (pre && !pre.has(o.code))) return;
                seen.add(o.code);
                list.push({ c: o.code, n: c.name, o: o.option, s: src, known: true, gone: !!(o.gone || c.gone) });
            });
        });
        if (list.length) {
            cands = list;
            $('ri-cands').innerHTML = list.map((x, i) => `<button type="button" class="ri-cand" data-cand="${i}">${esc(x.n || '-')}
                <small>${esc(x.o || '옵션 없음')} · ${esc(x.c)}${x.gone ? ' · 사라진 상품' : ''}</small></button>`).join('');
            $('ri-cands').hidden = false;
            setFindMsg(`${list.length}개${list.length >= 80 || r.more ? ' (더 있음 — 글자를 더 넣으세요)' : ''} — 옵션을 고르세요.`, true);
            return;
        }
    }
    // 상품 DB 에 없음 — 상품코드 모양(S+숫자)일 때만 이름 없이(불량 기록과 같은 규칙)
    const code = normCode(t);
    if (code && UNKNOWN_CODE_RE.test(code)) return pick({ c: code, n: '', o: '', s: src, known: false });
    setFindMsg(catOk ? '찾는 상품이 없습니다 — 상품코드(S…)나 바코드를 넣어 주세요.'
        : '상품 DB 를 읽지 못해 바코드·이름으로 찾을 수 없습니다 — 상품코드(S…)를 그대로 넣으면 이름 없이 넣을 수 있습니다.');
}
function pick(x) {
    if (!canEdit()) return;
    const r = addItem(cur.items, x);
    cands = [];
    $('ri-cands').hidden = true;
    if (!r.ok) { setFindMsg(r.why); return; }
    cur.items = r.items;
    if (x.known === false) unknownCodes.add(normCode(x.c));
    const it = cur.items.find(y => y.c === normCode(x.c));
    setFindMsg(`${it ? itemText(it) : ''} — 넣었습니다.`, true);
    renderItems();
    buzz();
}
const unknownCodes = new Set();   // 상품 DB 에 없던 코드(안내 표시용, 이 화면 동안)

function renderItems() {
    const list = cur.items;
    $('ri-items').innerHTML = list.length ? list.map((it, i) => `<li class="ri-item">
        <div class="ri-item-main">
            <div class="ri-item-name">${esc(it.n || it.c)}</div>
            <div class="ri-item-sub">${esc(it.o || '옵션 없음')} · ${esc(it.c)}${unknownCodes.has(it.c) && !it.n ? ' · <span class="warn">상품 DB 에 없는 코드</span>' : ''}</div>
        </div>
        <button type="button" class="d-btn" data-dec="${i}" aria-label="1개 빼기"${it.q <= 1 ? ' disabled' : ''}>−</button>
        <span class="ri-item-qty num">${it.q}</span>
        <button type="button" class="d-btn" data-inc="${i}" aria-label="1개 더하기">+</button>
        <button type="button" class="d-btn" data-del="${i}" aria-label="이 줄 빼기">✕</button>
    </li>`).join('') : `<li class="ri-empty">상품 바코드를 찍거나 검색해서 넣어 주세요(${ITEMS_MAX}줄까지).</li>`;
    renderSave();
}

// ───────── 저장 ─────────
function renderSave() {
    const btn = $('ri-save');
    const wb = curWb();
    let why = '';
    if (!canEdit()) why = '기록 권한이 없습니다.';
    else if (!isOnline()) why = '연결 필요 — 인터넷이 연결되면 저장할 수 있습니다.';
    else if (!(cur.editing ? cur.editing.box : curBox())) why = '박스번호를 먼저 적어 주세요.';
    else if (!wb) why = '송장번호 12자리를 넣어 주세요.';
    else if (cur.dup) why = '이미 기록된 송장입니다.';
    else if (!cur.items.length) why = '상품을 하나 이상 넣어 주세요.';
    btn.disabled = !!why || saving;
    btn.textContent = cur.editing ? '고친 내용 저장' : '이 건 저장';
    $('ri-save-msg').textContent = saving ? '저장 중…' : (why || `${cur.items.length}줄 · ${itemsQty(cur.items)}개 — 저장하면 다음 건으로 넘어갑니다.`);
    $('ri-offline').hidden = isOnline();
}
async function save() {
    if (saving || !editOk('dash.defectEdit')) return;
    if (!isOnline()) { renderSave(); showResult('bad', '<b>연결 필요</b> — 인터넷이 연결되면 다시 눌러 주세요.'); return; }
    const editing = cur.editing;
    // 고칠 때는 그 건의 박스 그대로(작업 박스 칸은 지금 여는 박스 — 건드리지 않는다)
    const x = { date: editing ? editing.date : kstDate(), box: editing ? editing.box : curBox(), wb: editing ? editing.wb : curWb(),
        sender: $('ri-sender').value, items: cur.items };
    const err = checkParcel(x);
    if (err) { showResult('bad', esc(err)); return; }
    let d;
    try { d = parcelDocOf(x, { by: me.name, email: me.email }); } catch (e) { showResult('bad', esc(e.message)); return; }
    if (!editing && x.date !== watchDate) startWatch();   // 자정을 넘김 — 새 날짜로 구독
    const ref = doc(db, COL, editing ? editing.id : parcelIdOf(d.wb));
    const what = `${esc(d.box)} 박스 · ${esc(fmtWaybill(d.wb))} · ${d.nItems}줄 ${d.qty}개`;
    saving = true;
    renderSave();
    try {
        const r = await withTimeout(runTransaction(db, async (tx) => {
            const s = await tx.get(ref);
            if (editing) {
                if (!s.exists()) return { gone: true };
                if (normWaybill(s.data().wb) !== d.wb) return { gone: true };
                tx.update(ref, { box: d.box, sender: d.sender, items: d.items, nItems: d.nItems, qty: d.qty,
                    at: serverTimestamp(), email: d.email, by: d.by });
                return { ok: true };
            }
            if (s.exists()) return { dup: parcelRowOf(s.id, s.data()) || { date: '?', box: '?' } };
            tx.set(ref, { ...d, createdAt: serverTimestamp(), at: serverTimestamp(), expireAt: Timestamp.fromMillis(expireAtMs()) });
            return { ok: true };
        }), SAVE_MS, '저장');
        if (r.dup) {
            cur.dup = r.dup; renderDup();
            showResult('bad', `<b>이미 기록된 송장</b> — ${esc(r.dup.date)} · ${esc(r.dup.box)} 박스. 저장하지 않았습니다.`);
            speak('이미 기록된 송장');
            return;
        }
        if (r.gone) { showResult('bad', '그 건이 지워졌거나 바뀌었습니다 — 새 건으로 다시 넣어 주세요.'); resetParcel(); return; }
        showResult('ok', `<b>${editing ? '고쳤습니다' : '저장됨'}</b> — ${what}`);
        speak(editing ? '수정 저장' : `저장. ${d.qty}개`);
        buzz([40, 60, 40]);
        resetParcel({ keepResult: true });
    } catch (e) {
        console.warn('[교환반품 입고] 저장 실패:', e && (e.code || e.message));
        showResult('bad', `${esc(errText(e))}<br><small>${what} — 저장됐는지 오늘 기록에서 확인한 뒤 다시 눌러 주세요.</small>`);
    } finally {
        saving = false;
        renderSave();
    }
}
function resetParcel({ keepResult = false } = {}) {
    cur = { editing: null, items: [], dup: null, wbCands: [] };
    dupSeq++;
    parcelSeq++;
    $('ri-wb').value = '';
    $('ri-wb').readOnly = false;
    $('ri-wb').classList.remove('check');
    $('ri-sender').value = '';
    $('ri-file').value = '';
    $('ri-edit-tag').hidden = true;
    $('ri-edit-tag').textContent = '수정 중';
    $('ri-shot').hidden = false;
    $('ri-search').value = '';
    $('ri-cands').hidden = true;
    setFindMsg('');
    setOcrMsg('');
    if (!keepResult) showResult('', '');
    renderWbCands();
    renderDup();
    renderItems();
}
function startEdit(id) {
    if (!editOk('dash.defectEdit')) return;
    const r = rows.find(o => o.id === id);
    if (!r || !editableRow(r)) { showResult('bad', '오늘 기록한 건만 고칠 수 있습니다.'); return; }
    resetParcel();
    cur.editing = { id: r.id, wb: r.wb, date: r.date, box: r.box };
    cur.items = r.items.map(it => ({ ...it }));
    $('ri-wb').value = fmtWaybill(r.wb);
    $('ri-wb').readOnly = true;
    $('ri-sender').value = r.sender;
    $('ri-edit-tag').textContent = `${r.box} 박스 건 수정 중`;
    $('ri-edit-tag').hidden = false;
    $('ri-shot').hidden = true;
    setOcrMsg(`송장번호·박스(${r.box})는 바꿀 수 없습니다 — 틀렸으면 관리자에게 지워 달라고 한 뒤 새로 넣어 주세요. 위 박스번호 칸은 지금 작업 박스 그대로입니다.`);
    renderItems();
    $('ri-parcel').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
async function removeParcel(id) {
    if (!isAdmin()) return;
    const r = rows.find(o => o.id === id);
    if (!r) return;
    const yes = await showConfirm(`${r.box} 박스 · ${fmtWaybill(r.wb)} 건을 지울까요? 되돌릴 수 없습니다.`, { title: '건 지우기', okText: '지우기', danger: true });
    if (!yes) return;
    try { await withTimeout(deleteDoc(doc(db, COL, id)), SAVE_MS, '지우기'); }
    catch (e) { console.warn('[교환반품 입고] 지우기 실패:', e && (e.code || e.message)); showResult('bad', esc(errText(e))); }
}

// ───────── 오늘 목록 ─────────
function stopWatch() { if (unwatch) { try { unwatch(); } catch (_) { /* 무시 */ } unwatch = null; } }
function startWatch() {
    stopWatch();
    watchDate = kstDate();
    rows = [];
    unwatch = onSnapshot(query(collection(db, COL), where('date', '==', watchDate)), (snap) => {
        rows = snap.docs.map(d => parcelRowOf(d.id, d.data({ serverTimestamps: 'estimate' }))).filter(Boolean);
        showError('');
        renderList();
        if (!cur.editing && curWb() && !cur.dup) onWbChange();   // 다른 폰이 방금 같은 송장을 넣었을 때
    }, (e) => {
        console.warn('[교환반품 입고] 목록 구독 실패:', e && e.code);
        showError(e && e.code === 'permission-denied' ? '기록을 볼 권한이 없습니다 — 관리자에게 요청하세요.' : '오늘 기록을 불러오지 못했습니다 — 새로고침해 주세요.');
    });
}
function renderList() {
    const t = dayTotals(rows);
    $('ri-sum').textContent = rows.length ? `오늘 ${t.boxes}박스 · ${t.parcels}건 · 상품 ${t.qty}개` : '오늘 기록이 아직 없습니다.';
    const edit = canEdit(), admin = isAdmin();
    $('ri-list').innerHTML = groupByBox(rows).map(g => `<div class="ri-group">
        <div class="ri-group-head">${esc(g.box)} 박스 <span class="t-2">${g.n}건 · ${g.qty}개</span></div>
        ${g.parcels.map(r => `<div class="ri-parcel">
            <div class="ri-parcel-main">
                <div class="ri-parcel-wb">${esc(fmtWaybill(r.wb))} <span class="t-2">${esc(r.sender || '-')}</span></div>
                <div class="ri-parcel-items">${r.items.map(it => esc(itemText(it))).join(' · ')}</div>
                <div class="ri-parcel-sub">${esc(r.by || '-')}${r.createdMs ? ' · ' + hhmm(r.createdMs) : ''}</div>
            </div>
            ${edit && editableRow(r) ? `<button type="button" class="d-btn d-btn-sm" data-edit="${esc(r.id)}">수정</button>` : ''}
            ${admin ? `<button type="button" class="d-btn d-btn-sm d-btn-risk" data-remove="${esc(r.id)}">지우기</button>` : ''}
        </div>`).join('')}
    </div>`).join('');
}

// ───────── 엑셀 받기 ─────────
const XLSX_URL = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
const XLSX_SRI = 'sha384-vtjasyidUo0kW94K5MXDXntzOJpQgBKXmE7e2Ga4LG0skTTLeBi97eFAXsqewJjw';   // js/return-defect.js 와 같은 판
let xlsxP = null;
function loadXLSX() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    if (xlsxP) return xlsxP;
    xlsxP = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = XLSX_URL; s.integrity = XLSX_SRI; s.crossOrigin = 'anonymous'; s.referrerPolicy = 'no-referrer';
        s.onload = () => (window.XLSX ? resolve(window.XLSX) : reject(new Error('XLSX 없음')));
        s.onerror = () => { xlsxP = null; s.remove(); reject(new Error('SheetJS 를 불러오지 못함')); };
        document.head.appendChild(s);
    });
    return xlsxP;
}
let exporting = false;
async function exportDay() {
    if (exporting) return;
    const msg = $('ri-exp-msg');
    const date = $('ri-exp-date').value;
    if (!DATE_RE.test(date)) { msg.textContent = '날짜를 골라 주세요.'; return; }
    exporting = true;
    $('ri-exp').disabled = true;
    msg.textContent = '받는 중…';
    try {
        const snap = await getDocs(query(collection(db, COL), where('date', '==', date)));
        const list = snap.docs.map(d => parcelRowOf(d.id, d.data())).filter(Boolean);
        if (!list.length) { msg.textContent = `${date} 기록이 없습니다.`; return; }
        const aoa = exportAoa(list);
        const XLSX = await loadXLSX();
        const ws = XLSX.utils.aoa_to_sheet(aoa);
        // 송장번호(C열)는 글자 칸 — 엑셀이 숫자·날짜로 바꾸지 않게
        for (let r = 1; r < aoa.length; r++) {
            const a = XLSX.utils.encode_cell({ r, c: 2 });
            if (ws[a]) { ws[a].t = 's'; ws[a].z = '@'; }
        }
        ws['!cols'] = [10, 12, 18, 40, 14, 10, 8, 10].map(w => ({ wch: w }));
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
        XLSX.writeFile(wb, exportFileName(date));
        const t = dayTotals(list);
        msg.textContent = `${date} — ${t.parcels}건 · ${aoa.length - 1}줄(상품 ${t.qty}개) 받았습니다.`;
    } catch (e) {
        console.warn('[교환반품 입고] 엑셀 받기 실패:', e && (e.code || e.message));
        msg.textContent = e && e.code === 'permission-denied' ? '기록을 볼 권한이 없습니다.' : '받지 못했습니다 — 연결을 확인한 뒤 다시 눌러 주세요.';
    } finally {
        exporting = false;
        $('ri-exp').disabled = false;
    }
}

// ───────── 카메라 바코드 스캔(html5-qrcode — js/return-defect.js 와 같은 판·SRI, 누를 때 받음) ─────────
const QR_LIB_URL = 'https://cdnjs.cloudflare.com/ajax/libs/html5-qrcode/2.3.8/html5-qrcode.min.js';
const QR_LIB_SRI = 'sha384-c9d8RFSL+u3exBOJ4Yp3HUJXS4znl9f+z66d1y54ig+ea249SpqR+w1wyvXz/lk+';
let qrLibP = null;
const loadQrLib = () => {
    if (window.Html5Qrcode) return Promise.resolve(window.Html5Qrcode);
    if (qrLibP) return qrLibP;
    qrLibP = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = QR_LIB_URL; s.integrity = QR_LIB_SRI; s.crossOrigin = 'anonymous'; s.referrerPolicy = 'no-referrer';
        s.onload = () => (window.Html5Qrcode ? resolve(window.Html5Qrcode) : reject(new Error('Html5Qrcode 없음')));
        s.onerror = () => { qrLibP = null; s.remove(); reject(new Error('html5-qrcode 를 불러오지 못함')); };
        document.head.appendChild(s);
    });
    return qrLibP;
};
let scanner = null;
let lastCode = { text: '', at: 0 };
function setScanUi(on) {
    $('ri-scan').setAttribute('aria-pressed', on ? 'true' : 'false');
    $('ri-scan').textContent = on ? '스캔 끄기' : '스캔';
    $('ri-reader-wrap').hidden = !on;
}
async function startScan() {
    if (scanner || !editOk('dash.defectEdit')) return;
    const me1 = { inst: null, starting: null, stopped: false };
    scanner = me1;
    setScanUi(true);
    try { await loadQrLib(); } catch (e) {
        console.warn('[교환반품 입고]', e && e.message);
        if (scanner === me1) { scanner = null; setScanUi(false); }
        showAlert('스캐너 도구를 불러오지 못했습니다. 네트워크를 확인한 뒤 다시 눌러 주세요.', { title: '스캔', isError: true });
        return;
    }
    if (me1.stopped) return;
    const F = window.Html5QrcodeSupportedFormats;
    const formats = F ? [F.CODE_128, F.CODE_39, F.EAN_13, F.QR_CODE].filter(v => v !== undefined) : undefined;
    me1.inst = new window.Html5Qrcode('ri-reader', { formatsToSupport: formats, verbose: false, experimentalFeatures: { useBarCodeDetectorIfSupported: true } });
    me1.starting = me1.inst.start({ facingMode: 'environment' }, { fps: 10, qrbox: { width: 260, height: 140 } }, (text) => {
        const now = Date.now();
        if (text === lastCode.text && now - lastCode.at < 2500) return;   // 같은 바코드를 비추는 동안은 한 번만
        lastCode = { text, at: now };
        handleCode(text, 'scan');
    });
    me1.starting.catch((err) => {
        console.warn('[교환반품 입고] 카메라 시작 실패:', err && (err.name || err.message || err));
        if (scanner === me1) { scanner = null; setScanUi(false); }
        if (!me1.stopped) showAlert('카메라를 시작할 수 없습니다 — 카메라 권한을 확인해 주세요. USB 스캐너는 상품 칸에 바로 읽히면 됩니다.', { title: '스캔', isError: true });
    });
}
async function stopScan() {
    const s = scanner;
    scanner = null;
    setScanUi(false);
    if (!s) return;
    s.stopped = true;
    if (!s.inst) return;
    if (s.starting) { try { await s.starting; } catch (_) { return; } }
    try { await s.inst.stop(); } catch (_) { /* 이미 멈춤 */ }
    try { s.inst.clear(); } catch (_) { /* 무시 */ }
}

// ───────── 권한에 따라 보이기 ─────────
function renderPerm() {
    $('ri-parcel').hidden = !canEdit();
    renderHead();
    renderSave();
    renderList();
}

// ───────── 이벤트 ─────────
function wire() {
    $('ri-box').value = normBox(lsGet(BOX_KEY));
    $('ri-box').addEventListener('change', commitBox);
    $('ri-box').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); commitBox(); $('ri-box').blur(); } });
    $('ri-box').addEventListener('input', () => { renderHead(); renderSave(); });
    $('ri-shot').addEventListener('click', onShot);
    $('ri-file').addEventListener('change', () => {
        const f = $('ri-file').files && $('ri-file').files[0];
        if (f) readLabel(f);
    });
    $('ri-wb-cands').addEventListener('click', (e) => {
        const b = e.target.closest('[data-wbc]');
        const c = b && cur.wbCands[Number(b.dataset.wbc)];
        if (!c) return;
        cur.wbCands = []; renderWbCands();
        setWb(c.wb, { check: true });
        setOcrMsg('고른 번호가 라벨과 같은지 한 번 더 보세요.');
    });
    $('ri-wb').addEventListener('input', () => {
        if (cur.editing) return;
        const pos = $('ri-wb').value;
        const f = fmtWaybillTyping(pos);
        if (f !== pos) $('ri-wb').value = f;
        $('ri-wb').classList.remove('check');
        onWbChange();
    });
    $('ri-wb').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); $('ri-sender').focus(); } });
    $('ri-sender').addEventListener('change', () => { const v = $('ri-sender').value; if (v.trim()) $('ri-sender').value = normSender(v); });
    $('ri-sender').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); $('ri-search').focus(); } });
    $('ri-dup').addEventListener('click', (e) => { const b = e.target.closest('[data-dup-edit]'); if (b) startEdit(b.dataset.dupEdit); });
    $('ri-scan').addEventListener('click', () => (scanner ? stopScan() : startScan()));
    $('ri-search').addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || e.isComposing) return;
        e.preventDefault();
        handleCode($('ri-search').value, 'manual');
    });
    $('ri-cands').addEventListener('click', (e) => { const b = e.target.closest('[data-cand]'); if (b && cands[Number(b.dataset.cand)]) pick(cands[Number(b.dataset.cand)]); });
    $('ri-items').addEventListener('click', (e) => {
        const i = e.target.closest('[data-inc]'); if (i) { cur.items = bumpItem(cur.items, Number(i.dataset.inc), 1); renderItems(); return; }
        const d = e.target.closest('[data-dec]'); if (d) { cur.items = bumpItem(cur.items, Number(d.dataset.dec), -1); renderItems(); return; }
        const x = e.target.closest('[data-del]'); if (x) { cur.items = removeItem(cur.items, Number(x.dataset.del)); renderItems(); }
    });
    $('ri-save').addEventListener('click', save);
    $('ri-reset').addEventListener('click', () => resetParcel());
    $('ri-list').addEventListener('click', (e) => {
        const ed = e.target.closest('[data-edit]'); if (ed) { startEdit(ed.dataset.edit); return; }
        const rm = e.target.closest('[data-remove]'); if (rm) removeParcel(rm.dataset.remove);
    });
    $('ri-exp-date').value = kstDate();
    $('ri-exp').addEventListener('click', exportDay);
    window.addEventListener('online', renderSave);
    window.addEventListener('offline', renderSave);
    window.addEventListener('pagehide', () => { if (scanner) stopScan(); stopOcr(); });
    // 자정이 지나면 오늘 목록을 새 날짜로(1분마다 날짜만 본다 — 읽기 없음). 고치는 중인 어제 건은 그대로 저장할 수 있다(36시간)
    setInterval(() => {
        if (!unwatch || kstDate() === watchDate) return;
        if ($('ri-exp-date').value === watchDate) $('ri-exp-date').value = kstDate();   // 직접 고른 날짜는 그대로
        startWatch();
    }, 60000);
}

function loadMemberName(user) {
    getDoc(CONFIG_REF).then((snap) => {
        if (!auth.currentUser || auth.currentUser.uid !== user.uid) return;
        const name = memberNameFor(snap.exists() ? snap.data().memberEmails : null, user.email);
        me = { ...me, name: name || '' };
        if (name) setShellContext({ signedIn: true, uid: user.uid, memberName: name });
    }).catch((e) => console.warn('[교환반품 입고] 설정 읽기 실패:', e && e.code));
}

wire();
renderHead();
renderItems();
// 권한 판정이 나오면 목록 구독·기록 칸(로그인 바뀜 포함)
onPerm(() => {
    if (!auth.currentUser) return;
    if (canView() && !unwatch) startWatch();
    if (!canView()) { stopWatch(); rows = []; }
    renderPerm();
});
onAuthStateChanged(auth, async (user) => {
    setShellContext(user ? { signedIn: true, uid: user.uid } : { signedIn: false });
    $('ri-loading').hidden = true;
    if (!user) {
        stopWatch();
        rows = [];
        resetParcel();
        $('ri-gate').hidden = false;
        $('ri-main').hidden = true;
        if (scanner) stopScan();
        return;
    }
    me = { email: String(user.email || '').toLowerCase(), name: '' };
    loadMemberName(user);
    $('ri-gate').hidden = true;
    $('ri-main').hidden = false;
    if (canView() && !unwatch) startWatch();
    renderPerm();
    ensureCatalog().catch(() => { /* 찾을 때 다시 시도 */ });   // 첫 스캔 전에 미리 받아 둔다
    if (!isTouch() && canEdit()) { if ($('ri-box').value) $('ri-search').focus(); else $('ri-box').focus(); }
});

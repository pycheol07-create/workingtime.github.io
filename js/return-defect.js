// === js/return-defect.js — 교환반품 불량 기록(return-scan.html 의 [불량] 칸, 2026-12-10 · 2026-12-14 한 화면으로) ===
// 교환반품 스캔(return-scan.html, js/return-scan.js)이 [불량]을 처음 고를 때만 불러온다 — 입고만 쓰는 사람은 로케이션(ZONE_) 분류표를 읽지 않는다.
//   바꿀 때 leaveMode(수선 묻기는 조용히 취소 — 기록 없음, 카메라 끔)·돌아올 때 enterMode. 상품 DB 는 입고 칸과 같이 받는다(js/return-catalog.js).
// 박스번호(비워도 됨 — 2026-12-29)를 정해 두고 불량 상품 바코드를 찍은 뒤 사유 단추 → 수선 여부(수선가능/수선불가)를 누르면 1개 기록한다. 분류(동대문/제작)는 상품마다 로케이션관리 공급처로 자동(2026-12-11).
//   수선 여부(2026-12-11 2단계): 사유를 누르면 모달 없이 그 자리가 [수선가능][수선불가][취소]로 바뀐다. 둘 중 하나를 눌러야 기록(자동 기록 없음).
//     묻는 중 새 바코드·검색 입력·다른 상품 고르기·Esc → 기록 없이 취소. 옛 기록(수선 여부 없음)은 ±1 해도 그대로 14칸.
//   저장: ReturnDefects/{날짜}_{상품코드}_{8자리}(js/lib/return-defect.js docIdOf) — setDoc(merge) + qty increment(+1). 동시에 눌러도 잃지 않는다.
//   목록: 오늘(한국 날짜) 줄을 onSnapshot — 다른 사람 기록도 바로 보인다. [−1] 은 increment(-1)(0 이 되면 숨김).
//   엑셀 받기는 2026-12-21 사용자 요청으로 이 화면에서 뺐다 — 데이터 관리 '교환반품 이력'(js/ui-history-returns.js)에서 받는다.
//   오늘 기록은 처음엔 접혀 있다(합계 한 줄만, 제목을 누르면 펼침 — setListOpen). 같은 박스를 다른 사람이 쓰면 묻는다(boxGate).
//   상품 찾기: 상품 DB(ProductCatalog — js/products-store.js loadCatalog, IndexedDB 캐시 같이 씀) + lib/insp-manual.js findCandidates·quickPick.
//   사유 목록: ReturnDefectSettings/main(관리자만 저장) — 없으면 lib 기본값.
// 권한: 보기 dash.defect · 기록 dash.defectEdit(규칙도 같은 기능). 사유 목록 저장·줄 지우기는 관리자.
import { initializeFirebase } from './config.js?v=f37aaf429f84-7da08469';
import { setShellContext } from './app-shell-bridge.js?v=46a1a2e45ae0-82102f28';
import { memberNameFor } from './app-shell-data.js?v=fc4259913f0f-220faae5';
import { escapeHtml as esc, showAlert, showConfirm } from './utils.js?v=a4954994ca3e-a6b412f1';
import { S as PS } from './products-store.js?v=242b0d96a46a-cc078cfc';
import { ensureCatalog as ensureSharedCatalog } from './return-catalog.js?v=9d3791d6be69-191a38c9';
import { itemFromLoc, rememberItem } from './loc-item-name.js?v=91b4ec341c50-a6a98558';
import { askItemName } from './item-name-ask.js?v=290a5804747c-8b4fec17';
import { scanMark, beep } from './scan-mark.js?v=56ab22214856-378bc077';
import { makeSeen } from './lib/waybill-scan.js?v=fda0aabdffdc-35a6c37d';
import { withTimeout } from './lib/with-timeout.js?v=bafa3d517bec-c5f70181';
import { findCandidates, quickPick } from './lib/insp-manual.js?v=e7093e5181c4-1dd53053';
import { cameraSession, LOST_TEXT } from './lib/camera-session.js?v=655639a4302c-f3894323';
import {
    settingsOf, normBox, normMemo, normCode, kstDate, docIdOf, checkEntry, docOf, rowOf, visibleRows, detailText, clsLabel,
    boxSummary, DATE_RE, ETC_ID, REASONS_MAX, LABEL_MAX, clsMapFromZones, clsForCode, repairLabel, isRepair, boxGate, BOX_NONE, BOX_BAD
} from './lib/return-defect.js?v=5aabb4b09e8f-12214634';
import { zoneQuery } from './zone-feed.js?v=734b0f70aac0-00071a5b';
import { scanCode } from './lib/hangul-keys.js?v=a55695793692-11a77aee';
import {
    doc, getDoc, getDocs, setDoc, collection, query, where, onSnapshot, increment, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { canFeature, currentPerm, editOk, onPerm } from './feature-gate.js?v=c661165a0dfb-cda21766';

const { db, auth } = initializeFirebase();
const COL = 'ReturnDefects';
const SETTINGS_REF = doc(db, 'ReturnDefectSettings', 'main');
const CONFIG_REF = doc(db, 'artifacts', 'team-work-logger-v2', 'config', 'mainConfig');
const BOX_KEY = 'returnDefect.box';
const UNKNOWN_CODE_RE = /^S[0-9]{4,12}$/;   // 상품 DB 에 없을 때 이름 없이 받아 주는 모양

const $ = (id) => document.getElementById(id);
// 상단바 연결 — 한 화면에 입고·불량 두 모듈이 있어 늦게 불린 쪽이 {signedIn, uid} 로 덮으면 이름(memberName)이 잠깐 사라진다(12/14 리뷰).
//   같은 계정이면 이미 있는 이름을 합쳐서 넘긴다(setShellContext 자체·다른 화면은 그대로).
const shellCtx = (ctx) => {
    const prev = window.__appShellCtx;
    if (ctx && ctx.signedIn && !ctx.memberName && prev && prev.signedIn && prev.uid === ctx.uid && prev.memberName) ctx = { ...ctx, memberName: prev.memberName };
    setShellContext(ctx);
};
const canView = () => canFeature('dash.defect') || canFeature('dash.defectEdit');
const isAdmin = () => !!(currentPerm() && currentPerm().isAdmin);
const who = () => ({ by: me.name, email: me.email });

let me = { email: '', name: '' };
let reasons = settingsOf(null).reasons;
let cur = null;            // 고른 상품 { code, name, option, known, sibs, cls, clsHow }
let cands = [];            // 옵션 고르기 후보
let rows = [];             // 오늘 줄(rowOf)
// 같은 박스번호를 오늘 다른 사람이 쓰고 있으면 묻는다(2026-12-21 — 입고 칸과 같은 lib boxGate). 오늘 구독(rows)만 본다
const askBox = boxGate({ rows: () => rows, me: () => me.email, date: () => watchDate || kstDate(), kind: 'defect',
    confirm: (msg) => showConfirm(msg, { title: '박스번호 확인', okText: '같은 박스 맞음', cancelText: '박스번호 바꾸기', enterOk: false }) });
let watchDate = '';
let unwatch = null;
let scope = 'box';
let saving = 0;
let started = false;
let adminDraft = null;     // 사유 목록 편집 중 사본
let asking = null;         // 수선 여부 묻는 중 { reasonId, label, item(누른 상품) } — 기록 전

// ───────── 작은 도구 ─────────
const lsGet = (k) => { try { return localStorage.getItem(k) || ''; } catch (_) { return ''; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (_) { /* 저장 막힘 — 이 화면 동안만 기억 */ } };
const isTouch = () => { try { return matchMedia('(pointer: coarse)').matches; } catch (_) { return false; } };
const paneOn = () => { const p = $('rs-pane-defect'); return !p || !p.hidden; };   // 교환반품 스캔에서 [불량] 칸이 보일 때만 커서를 옮긴다
const focusSearch = () => { if (!scanCam.wanted() && !isTouch() && paneOn()) $('rd-search').focus(); };
// 기록이 끝날 때(늦으면 몇 초 뒤) — 그 사이 박스·메모 칸에 적는 중이면 커서를 빼앗지 않는다
const typingElsewhere = () => { const a = document.activeElement; return !!a && a.id !== 'rd-search' && a.matches('input, textarea, select'); };
const errText = (e) => (e && e.code === 'permission-denied'
    ? '권한이 없습니다 — 관리자에게 교환반품 불량 기록 권한을 요청하세요.'
    : '저장하지 못했습니다 — 연결을 확인한 뒤 다시 눌러 주세요.');

function setFindMsg(text, ok = false) {
    const el = $('rd-find-msg');
    el.textContent = text || '';
    el.classList.toggle('ok', !!ok);
    el.hidden = !text;
}
function showResult(cls, html) {
    const box = $('rd-result');
    box.className = `rd-result ${cls}`;
    box.innerHTML = html;
    box.hidden = !html;
}
function showError(text) { $('rd-error').textContent = text || ''; $('rd-error').hidden = !text; }

// 음성 안내 — 아이폰은 화면을 누른 순간에 한 번 풀어야 나중 음성이 난다(js/supplies-io.js 와 같은 방법)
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

// ───────── 박스·분류 ─────────
const curBox = () => normBox($('rd-box').value);
const badBox = () => !!$('rd-box').value.trim() && !curBox();   // 적었는데 모양이 틀림 — 빈칸으로 조용히 저장하지 않는다
function setCls(id) {
    document.querySelectorAll('#rd-cls [data-cls]').forEach(b => {
        const on = b.dataset.cls === id;
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
        b.classList.toggle('is-on', on);
    });
}
// 분류는 상품마다 — 로케이션관리 자리의 '공급처' 열로 자동(코드 = 제작, 글자 = 동대문, js/lib/return-defect.js clsOfRaw).
//   못 정하면 직접 고른다. 직접 고른 분류는 이 화면을 연 동안 그 상품코드에 기억해 둔다(같은 상품을 다시 찍을 때).
const manualCls = new Map();
let locClsMap = null;      // Map(상품코드 → 분류) — 화면을 열 때 ZONE_ 한 번 읽음
let locClsP = null;
let locClsFail = false;
//   ZONE_ 문서가 많아(1천 개 넘음) 화면마다 다 읽지 않는다 — 분류표(코드 → 분류만, 공급처 값 없음)를 이 기기에 두고
//   Locations/INFO_CONFIG.lastDataUpdate(로케이션 업로드 시각)가 같고 하루 안이면 그대로 쓴다.
const LOC_CLS_KEY = 'returnDefect.locCls.v1';
const LOC_CLS_MAX_AGE = 24 * 3600 * 1000;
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
    if (!locClsP) {
        locClsP = loadLocCls().then((m) => {
            locClsMap = m;
            locClsFail = false;
        }).catch((e) => {
            console.warn('[교환반품] 로케이션 읽기 실패:', e && e.code);
            locClsFail = true;
            locClsP = null;   // 다음 상품 때 다시 시도
        });
    }
    return locClsP;
}
function applyCls() {
    if (!cur) return;
    if (cur.clsHow !== 'manual') {
        const m = manualCls.get(cur.code);
        const a = clsForCode(locClsMap, cur.code, cur.sibs);
        if (m) { cur.cls = m; cur.clsHow = 'remember'; }
        else if (a) { cur.cls = a; cur.clsHow = 'auto'; }
        else { cur.cls = ''; cur.clsHow = locClsMap ? 'none' : (locClsFail ? 'fail' : 'wait'); }
    }
    setCls(cur.cls);
    const msg = {
        auto: '로케이션관리 공급처로 자동 선택 — 다르면 눌러서 바꾸세요.',
        remember: '이 화면에서 앞서 고른 분류입니다.',
        manual: '직접 고른 분류로 기록됩니다.',
        none: '로케이션관리에 공급처가 없는 상품입니다 — 분류를 골라 주세요.',
        fail: '로케이션관리를 읽지 못했습니다 — 분류를 골라 주세요.',
        wait: '분류 확인 중…',
    }[cur.clsHow] || '';
    $('rd-cls-msg').textContent = msg;
    $('rd-cls-msg').classList.toggle('warn', !cur.cls && cur.clsHow !== 'wait');
}
function chooseCls(id) {
    if (!cur) return;
    cur.cls = id; cur.clsHow = 'manual';
    manualCls.set(cur.code, id);
    applyCls();
    focusSearch();   // 커서가 단추에 남으면 스캐너 Enter 가 그 단추를 다시 누른다
}
// ask = Enter 로 정했을 때만 겹침을 묻는다 — 칸을 벗어날 때(change)는 묻지 않는다(사유를 누르기 전에 다시 본다, 12/21 리뷰)
function commitBox(ask = false) {
    const raw = $('rd-box').value;
    const b = normBox(raw);
    if (b) $('rd-box').value = b;
    if (b || !raw.trim()) lsSet(BOX_KEY, b);   // 비우면 기억도 지운다
    renderHead();
    renderList();
    if (ask && b && canFeature('dash.defectEdit')) checkBox(b);
}
/** 박스 칸을 정했을 때 — 다른 사람이 쓰는 박스면 묻고, [박스번호 바꾸기]면 칸으로 돌려보낸다 */
async function checkBox(b) {
    if (await askBox(b)) return;
    if (curBox() !== b) return;
    renderHead('다른 사람이 쓰는 박스입니다 — 박스번호를 바꿔 주세요.');
    focusBox();
}
function focusBox() { const el = $('rd-box'); try { el.focus(); el.select(); } catch (_) { /* 표시만 */ } }
function renderHead(warn = '') {
    const box = curBox();
    $('rd-box').classList.toggle('empty', badBox());
    $('rd-head-msg').textContent = warn || (badBox() ? BOX_BAD : !box ? '박스번호 없이 기록됩니다. 필요할 때만 적어 주세요. 분류(동대문/제작)는 상품을 찍으면 자동으로 골라집니다.'
        : `${box} 박스 — 바꿀 때까지 이대로 기록됩니다. 분류(동대문/제작)는 상품을 찍으면 자동으로 골라집니다.`);
}

// ───────── 상품 찾기 ─────────
// 상품 DB 는 입고 칸과 한 번만 받는다(loadCatalog 가 목록을 비우고 다시 채우므로 — js/return-catalog.js)
const ensureCatalog = () => ensureSharedCatalog(db);

// 카메라로 찍은 뒤(2026-12-30 사용자 요청 — 찍혔는지 몰라 여러 번 찍음): 카메라 칸을 크게 덮고, 사유를 골라 기록하거나 [다시 스캔]을 누를 때까지 다른 바코드를 받지 않는다.
//   held: '' 받는 중 · 'find' 찾는 중 · 'item' 상품을 찍음 · 'cands' 옵션 고르기 · 'done' 기록한 직후(잠깐)
const DONE_MS = 1300, DONE_WHY = '방금 기록한 상품입니다. 하나 더 있으면 아래 사유를 한 번 더 눌러 주세요.';
let held = '', doneTimer = null, recNo = 0;
const mark = scanMark($('rd-reader-wrap'), rescan);
const camOn = () => scanCam.wanted();
const buzz = (p) => { try { if (navigator.vibrate) navigator.vibrate(p); } catch (_) { /* 없음 */ } };
function release() { clearTimeout(doneTimer); held = ''; mark.hide(); }
/** 카메라 칸의 상품 표시(이름을 늦게 찾으면 다시) */
function markItem() {
    if (!camOn() || held !== 'item' || !cur) return;
    mark.show({ kind: 'ok', title: cur.name || (cur.naming ? '상품명 찾는 중' : '상품명 모름'), sub: `${cur.option ? cur.option + ' · ' : ''}${cur.code}`, note: '찍혔습니다. 아래에서 사유를 골라 주세요.', btn: '다시 스캔' });
}
function hold(kind) {
    clearTimeout(doneTimer);
    held = kind;
    if (kind === 'item') markItem();
    else mark.show({ kind: 'ask', title: '옵션을 골라 주세요', note: '아래 목록에서 고르면 됩니다.', btn: '다시 스캔' });
    if (isTouch()) $('rd-reader-wrap').scrollIntoView({ block: 'start' });   // 표시와 아래 사유가 한 화면에
}
/** [다시 스캔] — 찍은 상품을 기록하지 않고 버린다 */
function rescan() {
    if (saving) return;
    cancelAsk({ quiet: true });
    const from = held === 'item' && cur ? cur.from : got;
    cur = null;
    cands = [];
    $('rd-cands').hidden = true;
    $('rd-memo').value = '';
    setFindMsg('');
    showResult('', '');
    renderCard();
    release();
    whys.set(from, '방금 취소한 바코드입니다. 잠깐 뗐다가 다시 비춰 주세요.');
}
/** 카메라로 읽은 바코드 */
async function onCam(text) {
    held = 'find';
    if (!PS.meta || !PS.products.size) mark.show({ kind: 'wait', title: '상품을 찾는 중입니다' });
    const why = await handleCode(text);
    if (held !== 'find') return;   // 상품·옵션 고르기가 떴다(또는 그 사이 카메라를 껐다)
    release();
    if (!why || !camOn()) return;
    whys.set(text, why);
    mark.show({ kind: 'warn', title: why, ms: 2500 });
    buzz([80, 60, 80]);
    beep(false);
}

/** 상품 찾기 → 못 넣은 까닭(넣었거나 옵션을 고르는 중이면 '') */
async function handleCode(term) {
    const t = scanCode(term);   // PC 키보드가 한글이어도 찍은 코드로 읽는다
    if (!t) return '';
    cancelAsk();   // 수선 여부 묻는 중 새 바코드 — 앞 상품은 기록하지 않는다
    $('rd-search').value = '';
    $('rd-cands').hidden = true;
    let catOk = true;
    if (!PS.meta || !PS.products.size) setFindMsg('상품 DB 불러오는 중…', true);
    try { await ensureCatalog(); } catch (e) {
        catOk = false;
        console.warn('[교환반품] 상품 DB 읽기 실패:', e && e.code ? e.code : e);
    }
    if (catOk) {
        const r = findCandidates(PS.products, t, { limit: 30 });
        const qp = quickPick(r.items);
        if (qp) {
            const c = r.items[qp.ci], o = c.opts[qp.oi];
            return pick({ code: o.code, name: c.name, option: o.option, known: true, sibs: c.opts.map(y => y.code) });
        }
        const list = [];
        const seen = new Set();
        r.items.forEach(c => {
            const pre = Array.isArray(c.pre) && c.pre.length ? new Set(c.pre) : null;
            c.opts.forEach(o => {
                if (!o.code || seen.has(o.code) || list.length >= 80 || (pre && !pre.has(o.code))) return;
                seen.add(o.code);
                list.push({ code: o.code, name: c.name, option: o.option, known: true, gone: !!(o.gone || c.gone), sibs: c.opts.map(y => y.code) });
            });
        });
        if (list.length) {
            cands = list;
            $('rd-cands').innerHTML = list.map((x, i) => `<button type="button" class="rd-cand" data-cand="${i}">${esc(x.name || '-')}
                <small>${esc(x.option || '옵션 없음')} · ${esc(x.code)}${x.gone ? ' · 사라진 상품' : ''}</small></button>`).join('');
            $('rd-cands').hidden = false;
            setFindMsg(`${list.length}개${list.length >= 80 || r.more ? ' (더 있음 — 글자를 더 넣으세요)' : ''} — 옵션을 고르세요.`, true);
            if (camOn()) hold('cands');
            return '';
        }
    }
    // 상품 DB 에 없음 — 상품코드 모양(S+숫자)일 때만 이름 없이 기록할 수 있게(엑셀에서 사람이 채움).
    //   바코드 숫자·검색어·박스 라벨이 상품코드로 저장되지 않게 그 밖의 글자는 멈춘다
    const code = normCode(t);
    if (code && UNKNOWN_CODE_RE.test(code)) return pick({ code, name: '', option: '', known: false });
    setFindMsg(catOk ? '찾는 상품이 없습니다 — 상품코드(S…)나 바코드를 넣어 주세요.'
        : '상품 DB 를 읽지 못해 바코드·이름으로 찾을 수 없습니다 — 상품코드(S…)를 그대로 넣으면 이름 없이 기록할 수 있습니다.');
    return catOk ? '찾는 상품이 없습니다. 상품 라벨의 바코드를 비춰 주세요.' : '상품 목록을 읽지 못했습니다. 연결을 확인한 뒤 다시 찍어 주세요.';
}

function pick(x) {
    const code = normCode(x.code);
    if (!code) { setFindMsg('이 상품코드는 기록할 수 없는 모양입니다(영문·숫자·하이픈만).'); return '기록할 수 없는 상품코드입니다.'; }
    cancelAsk();
    if (!cur || cur.code !== code) $('rd-memo').value = '';   // 다른 상품 — 앞 상품 메모가 붙지 않게
    cur = { ...x, code, sibs: Array.isArray(x.sibs) ? x.sibs : [], cls: '', clsHow: '', from: got };   // from = 카메라로 찍은 글자(아니면 '')
    cands = [];
    $('rd-cands').hidden = true;
    setFindMsg('');
    showResult('', '');
    if (x.known === false) fillName(cur);
    renderCard();
    applyCls();
    if (!locClsMap && canFeature('dash.defectEdit')) { const want = cur; ensureLocCls().then(() => { if (cur === want) applyCls(); }); }
    if (camOn()) hold('item');
    buzz(150);
    beep();
    return '';
}

/** 상품 DB 에 아직 없는 새 상품(2026-12-29) — 이름·옵션을 로케이션 데이터에서 찾는 대로 채운다(cur 를 새로 만들지 않는다 — 수선 묻기가 같은 상품인지 본다) */
function fillName(want) {
    want.naming = itemFromLoc(db, want.code).catch(() => null).then((loc) => {
        const row = loc ? null : rows.find(o => o.code === want.code && o.name), it = loc || (row && { n: row.name, o: row.option });   // 오늘 다른 기기에서 적은 이름
        want.naming = null;
        if (want.name) return;
        if (it) Object.assign(want, { name: it.n, option: it.o, known: true, typed: !loc || !!loc.typed });   // typed = 사람이 적은 이름(다시 고칠 수 있게)
        if (cur === want) renderName();   // 사유 단추는 다시 그리지 않는다 — 누르는 중이면 사라진다
    });
}

let typing = false;        // 상품명 적기 창이 떠 있음 — 카메라가 읽은 것은 받지 않는다
async function typeName() {
    const want = cur;
    if (!want || typing) return;
    cancelAsk({ quiet: true });
    typing = true;
    let v = null;
    try { v = await askItemName({ code: want.code, n: want.name, o: want.option }); } finally { typing = false; }
    if (v) {
        rememberItem(want.code, v);
        Object.assign(want, { name: v.n, option: v.o, typed: true });
        if (cur === want) renderName();
    }
    focusSearch();
}

function renderCard() {
    $('rd-card').hidden = !cur;
    if (!cur) return;
    renderName();
    renderReasons();
}
function renderName() {
    markItem();
    $('rd-card-name').textContent = cur.name || cur.code;
    $('rd-name-btn').hidden = !cur.typed && !!(cur.name || cur.known || cur.naming);
    $('rd-name-btn').textContent = cur.name ? '상품명 고치기' : '상품명 적기';
    $('rd-card-sub').innerHTML = cur.known || cur.name
        ? `${esc(cur.option || '옵션 없음')} · ${esc(cur.code)}`
        : cur.naming ? `${esc(cur.code)} · 상품명 찾는 중` : `${esc(cur.code)} · <span class="warn">상품 DB 에 없는 코드 — 이름 없이 기록됩니다</span>`;
}
function renderReasons() {
    const on = reasons.filter(r => r.on);
    $('rd-reasons').innerHTML = on.map(r => `<button type="button" class="rd-reason" data-reason="${esc(r.id)}"${saving ? ' disabled' : ''}>${esc(r.label)}</button>`).join('');
    $('rd-reasons').hidden = !!asking;
    $('rd-reason-hint').hidden = !!asking;
    $('rd-ask').hidden = !asking;
    if (asking) {
        $('rd-ask-title').textContent = `"${asking.label}" — 수선 여부?`;
        document.querySelectorAll('#rd-ask [data-repair]').forEach(b => { b.disabled = !!saving; });
    }
}

// ───────── 기록 ─────────
const entryOf = (reasonId, label, repair) => ({ date: kstDate(), code: cur.code, box: curBox(), cls: cur.cls, reasonId, reasonLabel: label,
    memo: normMemo($('rd-memo').value), name: cur.name, option: cur.option, repair });
function entryError(x, needRepair) {
    const err = badBox() ? BOX_BAD : checkEntry(x, { needRepair });
    if (!err) return false;
    showResult('bad', esc(err));
    if (badBox()) $('rd-box').focus(); else if (x.reasonId === ETC_ID && !x.memo) $('rd-memo').focus(); else focusSearch();
    return true;
}
/** 사유 단추 — 먼저 박스·분류·메모를 보고(수선 여부 없이), 통과하면 그 자리를 수선 여부 묻기로 바꾼다 */
async function askRepair(reasonId) {
    if (!cur || saving) return;
    if (!editOk('dash.defectEdit')) return;   // 보기만 직원은 묻기도 열리지 않는다
    const r = reasons.find(x => x.id === reasonId);
    if (!r) return;
    const x0 = entryOf(reasonId, r.label, '');
    if (entryError(x0, false)) return;
    // 다른 사람이 오늘 같은 박스에 기록했으면 수선 여부 전에 한 번 묻는다(같은 박스·같은 사람들이면 다시 묻지 않음)
    const item0 = cur;
    if (!(await askBox(x0.box))) {
        showResult('info', '기록하지 않았습니다 — 위 박스번호를 바꾼 뒤 다시 골라 주세요.');
        focusBox();
        return;
    }
    if (cur !== item0 || saving || curBox() !== x0.box) return;   // 묻는 사이 상품·박스가 바뀜 — 다시 고르게
    asking = { reasonId, label: r.label, item: cur, at: Date.now() };
    if (camOn()) { clearTimeout(doneTimer); held = 'item'; markItem(); }   // 묻는 동안 다른 바코드가 끼어들지 않게(같은 상품을 하나 더 기록할 때)
    showResult('', '');
    renderReasons();
    try { if (navigator.vibrate) navigator.vibrate(40); } catch (_) { /* 없음 */ }
    // 포커스는 검색칸에 둔다 — 수선 단추에 두면 USB·블루투스 스캐너의 다음 바코드 Enter 가 [수선가능]을 눌러 버린다(12/11 리뷰).
    //   검색칸에 글자가 들어오면 input → cancelAsk 로 취소되고 새 상품을 찾는다.
    focusSearch();
}
/** 묻기 취소 — 기록 없음. quiet 면 안내도 안 냄 */
function cancelAsk({ quiet = false } = {}) {
    if (!asking) return false;
    asking = null;
    renderReasons();
    if (!quiet) showResult('info', '취소됨 — 기록하지 않았습니다.');
    return true;
}
const ASK_GUARD_MS = 400;   // 사유를 두 번 빨리 누르면 둘째 탭이 같은 자리의 수선 단추에 떨어진다 — 열고 잠깐은 무시
function chooseRepair(repair) {
    if (!asking || saving || !isRepair(repair)) return;
    if (Date.now() - (asking.at || 0) < ASK_GUARD_MS) { focusSearch(); return; }
    const a = asking;
    if (cur !== a.item) { cancelAsk(); focusSearch(); return; }   // 그 사이 상품이 바뀜 — 기록하지 않음
    asking = null;
    renderReasons();
    record(a.reasonId, repair);
}

async function record(reasonId, repair) {
    if (!cur || saving) return;
    if (!editOk('dash.defectEdit')) return;
    const r = reasons.find(x => x.id === reasonId);
    const item = cur;   // 저장이 끝나기 전에 다른 상품을 찍어도 안내는 누른 상품으로
    if (!r) { showResult('bad', '그 사유가 방금 꺼졌습니다 — 사유를 다시 골라 주세요.'); return; }
    const x = entryOf(reasonId, r.label, repair);
    if (entryError(x, true)) return;
    if (x.date !== watchDate) startWatch();   // 자정을 넘김 — 새 날짜로 구독
    const id = docIdOf(x);
    const what = () => `${esc(x.box || BOX_NONE)} · ${esc(x.name || x.code)}${x.option ? ' ' + esc(x.option) : ''} · ${esc(detailText(x))} · ${esc(repairLabel(x.repair))}`;
    if (x.memo && $('rd-memo').value && normMemo($('rd-memo').value) === x.memo) $('rd-memo').value = '';
    saving++;
    renderReasons();
    // 연결이 끊기면 setDoc 은 오류 없이 연결될 때까지 기다린다(오프라인 캐시) — 쓰기는 대기열에 있으니 4초 뒤 단추를 다시 연다
    let released = false;
    const mine = ++recNo;
    // 카메라를 다시 받게 — 그 사이 다른 상품을 찍었거나 카메라를 껐으면 그대로 둔다
    const next = (title) => {
        if (!camOn() || held === 'find' || held === 'cands' || cur !== item || asking || mine !== recNo) return;   // 늦게 끝난 앞 저장이 지금 묻는(저장하는) 것의 잠금을 풀지 않게
        clearTimeout(doneTimer);
        held = 'done';
        whys.set(item.from, DONE_WHY);
        mark.show({ kind: 'ok', title, sub: `${r.label} · ${repairLabel(x.repair)}`, note: '다음 상품을 찍어 주세요.' });
        doneTimer = setTimeout(release, DONE_MS);
    };
    const done = () => { if (released) return; released = true; saving--; renderReasons(); if (!typingElsewhere()) focusSearch(); };
    const slow = setTimeout(() => {
        showResult('bad', `<b>연결 대기 중</b> — ${what()} 1개는 연결되면 저장됩니다. 계속 기록해도 됩니다.`);
        next('연결되면 저장됩니다');
        done();
    }, 4000);
    try {
        if (item.naming) await withTimeout(item.naming, 3000, '상품명').catch(() => {});   // 이름을 찾는 중에 눌렀으면 잠깐 기다린다
        const same = item.name ? item : rows.find(o => o.id === id && o.name) || item;   // 못 찾았으면 이미 기록된 줄의 이름을 지킨다(빈칸으로 덮지 않게)
        x.name = same.name; x.option = same.option;
        await setDoc(doc(db, COL, id), { ...docOf(x, who()), qty: increment(1), at: serverTimestamp() }, { merge: true });
        const row = rows.find(o => o.id === id);
        const n = row ? row.qty : 1;
        showResult('ok', `<b>기록됨</b> — ${what()} <b>${n}개</b>`);
        speak(`${r.label} ${repairLabel(x.repair)} ${n}개`);
        next('기록했습니다');
    } catch (e) {
        console.warn('[교환반품] 기록 실패:', e && e.code);
        showResult('bad', `${esc(errText(e))}<br><small>${what()}</small>`);
    } finally {
        clearTimeout(slow);
        done();
    }
}

// 입고 건 연결 줄(p — 2026-12-21~22 합친 화면에서 저장)은 그 건의 수량이라 여기서 ± 하지 않는다
const bumping = new Set();   // 줄마다 쓰는 중 — 빨리 두 번 누르면 0 아래로 내려가 규칙에 막히는 것을 막는다
async function bump(id, delta) {
    if (!editOk('dash.defectEdit')) return;
    const row = rows.find(o => o.id === id);
    if (!row || row.p || bumping.has(id) || (delta < 0 && row.qty <= 0)) return;
    bumping.add(id);
    const done = setTimeout(() => bumping.delete(id), 4000);   // 연결이 끊겨 기다릴 때도 4초 뒤엔 다시 누를 수 있게
    try {
        await setDoc(doc(db, COL, id), { ...docOf(row, who()), qty: increment(delta), at: serverTimestamp() }, { merge: true });
    } catch (e) {
        console.warn('[교환반품] 수량 고치기 실패:', e && e.code);
        showResult('bad', esc(errText(e)));
    } finally {
        clearTimeout(done);
        bumping.delete(id);
    }
}

// ───────── 오늘 목록 ─────────
function stopWatch() { if (unwatch) { try { unwatch(); } catch (_) { /* 무시 */ } unwatch = null; } }
function startWatch() {
    stopWatch();
    watchDate = kstDate();
    rows = [];
    unwatch = onSnapshot(query(collection(db, COL), where('date', '==', watchDate)), (snap) => {
        rows = snap.docs.map(d => rowOf(d.id, d.data({ serverTimestamps: 'estimate' }))).filter(Boolean);
        showError('');
        renderList();
    }, (e) => {
        console.warn('[교환반품] 목록 구독 실패:', e && e.code);
        showError(e && e.code === 'permission-denied' ? '기록을 볼 권한이 없습니다 — 관리자에게 요청하세요.' : '오늘 기록을 불러오지 못했습니다 — 새로고침해 주세요.');
    });
}
// 오늘 기록 접기(2026-12-21 사용자 요청) — 화면을 열 때마다 접힘(기기에 기억하지 않음). 접혀 있어도 합계 한 줄(rd-sum)은 보인다
let listOpen = false;
function setListOpen(on) {
    listOpen = !!on;
    $('rd-list-fold').setAttribute('aria-expanded', listOpen ? 'true' : 'false');
    $('rd-list').hidden = !listOpen;
    $('rd-scope').hidden = !listOpen;
}
function renderList() {
    const box = curBox();
    const all = visibleRows(rows);
    const shown = (scope === 'box' ? all.filter(r => !badBox() && r.box === box) : all).sort((a, b) => b.atMs - a.atMs);
    const sum = boxSummary(all);
    const total = all.reduce((s, r) => s + r.qty, 0);
    const rno = all.reduce((s, r) => s + (r.repair === 'no' ? r.qty : 0), 0);
    $('rd-sum').textContent = all.length
        ? `오늘 ${total}개(수선불가 ${rno}) · ${sum.map(s => `${s.box ? `${s.box} 박스` : BOX_NONE} ${s.qty}개`).join(' · ')}`
        : '오늘 기록이 아직 없습니다.';
    $('rd-list').innerHTML = shown.length ? shown.map(r => `<li class="rd-item">
        <div class="rd-item-main">
            <div class="rd-item-name">${esc(r.name || r.code)}${r.option ? ` <span class="t-2">${esc(r.option)}</span>` : ''}</div>
            <div class="rd-item-sub">${[esc(r.box || BOX_NONE), esc(clsLabel(r.cls)), esc(detailText(r)),
                r.repair ? `<span class="${r.repair === 'no' ? 'rno' : 'rok'}">${esc(repairLabel(r.repair))}</span>` : '', esc(r.code), r.p ? '입고에서 기록' : ''].filter(Boolean).join(' · ')}</div>
        </div>
        ${r.p ? '' : `<button type="button" class="d-btn" data-dec="${esc(r.id)}" aria-label="1개 빼기">−1</button>`}
        <span class="rd-item-qty num">${r.qty}</span>
        ${r.p ? '' : `<button type="button" class="d-btn" data-inc="${esc(r.id)}" aria-label="1개 더하기">+1</button>`}
    </li>`).join('') : `<li class="rd-empty">${scope === 'box' ? (badBox() ? BOX_BAD : box ? '이 박스 기록이 없습니다.' : '박스번호 없이 적은 기록이 없습니다.') : '오늘 기록이 없습니다.'}</li>`;
}

// ───────── 사유 목록(관리자) ─────────
function renderAdmin() {
    $('rd-admin').hidden = !isAdmin();
    if (!isAdmin() || $('rd-admin-body').hidden) return;
    if (!adminDraft) adminDraft = reasons.map(r => ({ ...r }));
    $('rd-admin-list').innerHTML = adminDraft.map((r, i) => `<li>
        <input class="rd-input" data-adm-label="${i}" maxlength="${LABEL_MAX}" value="${esc(r.label)}" aria-label="사유 이름">
        <label><input type="checkbox" data-adm-on="${i}"${r.on ? ' checked' : ''}> 사용</label>
    </li>`).join('');
    $('rd-admin-add').disabled = adminDraft.length >= REASONS_MAX;
}
async function saveAdmin() {
    if (!isAdmin() || !adminDraft) return;
    const msg = $('rd-admin-msg');
    const list = adminDraft.map(r => ({ id: r.id, label: String(r.label || '').trim().slice(0, LABEL_MAX), on: !!r.on }));
    if (list.some(r => !r.label)) { msg.textContent = '이름이 빈 사유가 있습니다 — 이름을 적거나, 안 쓰려면 ‘사용’ 을 끄세요.'; return; }
    if (!list.some(r => r.on)) { msg.textContent = '사용하는 사유가 하나는 있어야 합니다.'; return; }
    $('rd-admin-save').disabled = true;
    try {
        await setDoc(SETTINGS_REF, { v: 1, reasons: list, updatedAt: serverTimestamp(), updatedEmail: me.email });
        reasons = settingsOf({ reasons: list }).reasons;
        adminDraft = null;
        msg.textContent = '저장했습니다. 다른 사람 화면은 새로고침하면 바뀝니다.';
        renderAdmin();
        renderCard();
    } catch (e) {
        console.warn('[교환반품] 사유 목록 저장 실패:', e && e.code);
        msg.textContent = '저장하지 못했습니다 — 다시 눌러 주세요.';
    } finally { $('rd-admin-save').disabled = false; }
}

// ───────── 카메라 스캔(html5-qrcode — js/supplies-io.js 와 같은 판·SRI, 누를 때 받음) ─────────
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
// 같은 바코드를 비추는 동안은 한 번만(뗐다가 2.5초 뒤 다시 비추면 받는다) — 글자마다 기억한다(라벨에 바코드가 둘일 때)
let seen = makeSeen(), got = '';   // got = 지금 상품을 찍은 글자
const whys = new Map();            // 계속 비추고 있으면 보일 말
function setScanUi(on) {
    release();
    $('rd-scan').setAttribute('aria-pressed', on ? 'true' : 'false');
    $('rd-scan').textContent = on ? '스캔 끄기' : '스캔';
    $('rd-reader-wrap').hidden = !on;
}
// 켜기·끄기와 폰 화면이 꺼졌다 켜진 뒤 되살리기는 js/lib/camera-session.js
const scanCam = cameraSession({
    reader: 'rd-reader',
    lib: loadQrLib,
    options: () => {
        const F = window.Html5QrcodeSupportedFormats;
        const formats = F ? [F.CODE_128, F.CODE_39, F.EAN_13, F.QR_CODE].filter(v => v !== undefined) : undefined;
        return { formatsToSupport: formats, verbose: false, experimentalFeatures: { useBarCodeDetectorIfSupported: true } };
    },
    constraints: { facingMode: 'environment' },
    config: { fps: 10, qrbox: { width: 260, height: 140 } },
    onText: (text) => {
        const now = Date.now();
        if (typing || held) {   // 찍은 상품을 처리하는 중 — 다른 바코드를 받지 않는다. 그 상품은 잠깐 뗐다 다시 비췄어도 끝난 뒤 저절로 또 찍히지 않게 이어 막는다
            if (typing || text === got || (cur && text === cur.from) || seen.has(text, now)) seen(text, now, true);
            return;
        }
        if (seen(text, now, true)) {
            const why = whys.get(text);   // 아래 카드가 다른 상품으로 바뀌었으면 '아래 사유를 한 번 더' 라고 하지 않는다
            if (why) mark.show({ kind: 'warn', title: why === DONE_WHY && !(cur && cur.from === text) ? '방금 기록한 상품입니다. 또 기록하려면 잠깐 뗐다가 다시 비춰 주세요.' : why, ms: 1500 });
            return;
        }
        whys.delete(text);
        got = text;
        onCam(text);
    },
    onOff: (why, err) => {
        setScanUi(false);
        if (why === 'gone' || why === 'denied') return;
        console.warn('[교환반품] 카메라 꺼짐:', why, err && (err.name || err.message || err));
        showAlert(why === 'lib' ? '스캐너 도구를 불러오지 못했습니다. 네트워크를 확인한 뒤 다시 눌러 주세요.'
            : why === 'lost' ? LOST_TEXT
            : '카메라를 시작할 수 없습니다 — 카메라 권한을 확인해 주세요. USB 스캐너는 상품 칸에 바로 읽히면 됩니다.', { title: '스캔', isError: true });
    }
});
function startScan() {
    if (scanCam.wanted()) return;
    seen = makeSeen(); got = ''; whys.clear();
    setScanUi(true);
    scanCam.start();
}
function stopScan() {
    scanCam.stop();
    setScanUi(false);
}

// ───────── 이벤트 ─────────
function wire() {
    $('rd-box').value = normBox(lsGet(BOX_KEY));
    $('rd-box').addEventListener('change', () => commitBox());
    $('rd-box').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); commitBox(true); $('rd-box').blur(); } });
    $('rd-box').addEventListener('input', () => { renderHead(); renderList(); });
    $('rd-cls').addEventListener('click', (e) => { const b = e.target.closest('[data-cls]'); if (b) chooseCls(b.dataset.cls); });
    $('rd-scan').addEventListener('click', () => (scanCam.wanted() ? stopScan() : startScan()));
    $('rd-search').addEventListener('input', () => cancelAsk());   // 묻는 중 검색 입력(USB 스캐너 포함) → 취소
    $('rd-search').addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || e.isComposing) return;
        e.preventDefault();
        got = '';   // 카메라로 찍은 것이 아니다
        handleCode($('rd-search').value);
    });
    $('rd-cands').addEventListener('click', (e) => { const b = e.target.closest('[data-cand]'); if (b && cands[Number(b.dataset.cand)]) pick(cands[Number(b.dataset.cand)]); });
    $('rd-reasons').addEventListener('click', (e) => { const b = e.target.closest('[data-reason]'); if (b) askRepair(b.dataset.reason); });
    $('rd-ask').addEventListener('click', (e) => { const b = e.target.closest('[data-repair]'); if (b) chooseRepair(b.dataset.repair); });
    $('rd-ask-cancel').addEventListener('click', () => { cancelAsk(); focusSearch(); });
    $('rd-name-btn').addEventListener('click', typeName);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && cancelAsk()) { e.preventDefault(); focusSearch(); } });
    $('rd-list').addEventListener('click', (e) => {
        if (e.target.closest('[data-inc], [data-dec]')) focusSearch();   // 목록이 다시 그려지면 누른 단추가 사라진다
        const i = e.target.closest('[data-inc]'); if (i) { bump(i.dataset.inc, 1); return; }
        const d = e.target.closest('[data-dec]'); if (d) bump(d.dataset.dec, -1);
    });
    $('rd-scope').addEventListener('click', (e) => {
        const b = e.target.closest('[data-scope]');
        if (!b) return;
        scope = b.dataset.scope;
        document.querySelectorAll('#rd-scope [data-scope]').forEach(x => { const on = x === b; x.classList.toggle('is-on', on); x.setAttribute('aria-pressed', on ? 'true' : 'false'); });
        renderList();
    });
    $('rd-list-fold')?.addEventListener('click', () => setListOpen(!listOpen));
    $('rd-admin-toggle').addEventListener('click', () => {
        const open = $('rd-admin-body').hidden;
        $('rd-admin-body').hidden = !open;
        $('rd-admin-toggle').textContent = open ? '접기' : '펼치기';
        $('rd-admin-toggle').setAttribute('aria-expanded', open ? 'true' : 'false');
        renderAdmin();
    });
    $('rd-admin-list').addEventListener('input', (e) => {
        const l = e.target.closest('[data-adm-label]'); if (l && adminDraft) adminDraft[Number(l.dataset.admLabel)].label = l.value;
    });
    $('rd-admin-list').addEventListener('change', (e) => {
        const c = e.target.closest('[data-adm-on]'); if (c && adminDraft) adminDraft[Number(c.dataset.admOn)].on = c.checked;
    });
    $('rd-admin-add').addEventListener('click', () => {
        if (!adminDraft || adminDraft.length >= REASONS_MAX) return;
        adminDraft.push({ id: 'r_' + Date.now().toString(36), label: '', on: true });
        renderAdmin();
        const inputs = document.querySelectorAll('[data-adm-label]');
        if (inputs.length) inputs[inputs.length - 1].focus();
    });
    $('rd-admin-save').addEventListener('click', saveAdmin);
    window.addEventListener('pagehide', () => { if (scanCam.wanted()) stopScan(); });
    // 자정이 지나면 오늘 목록을 새 날짜로(1분마다 날짜만 본다 — 읽기 없음)
    setInterval(() => {
        if (!unwatch || kstDate() === watchDate) return;
        startWatch();
    }, 60000);
}

async function loadSettings() {
    try {
        const s = await getDoc(SETTINGS_REF);
        reasons = settingsOf(s.exists() ? s.data() : null).reasons;
    } catch (e) {
        console.warn('[교환반품] 사유 목록 읽기 실패:', e && e.code);
        reasons = settingsOf(null).reasons;
    }
    renderCard();
}

function loadMemberName(user) {
    getDoc(CONFIG_REF).then((snap) => {
        if (!auth.currentUser || auth.currentUser.uid !== user.uid) return;
        const name = memberNameFor(snap.exists() ? snap.data().memberEmails : null, user.email);
        me = { ...me, name: name || '' };
        if (name) shellCtx({ signedIn: true, uid: user.uid, memberName: name });
    }).catch((e) => console.warn('[교환반품] 설정 읽기 실패:', e && e.code));
}

wire();
renderHead();
// 권한 판정이 나오면 목록 구독·관리자 칸(로그인 바뀜 포함)
onPerm(() => {
    if (!auth.currentUser) return;
    if (canView() && !unwatch) startWatch();
    if (canFeature('dash.defectEdit') && !locClsMap) ensureLocCls();   // 보기만 권한은 기록하지 않으니 읽지 않음
    if (!canView()) { stopWatch(); rows = []; renderList(); }
    renderAdmin();
});
onAuthStateChanged(auth, async (user) => {
    shellCtx(user ? { signedIn: true, uid: user.uid } : { signedIn: false });
    $('rd-loading').hidden = true;
    if (!user) {
        stopWatch();
        $('rd-gate').hidden = false;
        $('rd-main').hidden = true;
        if (scanCam.wanted()) stopScan();
        return;
    }
    me = { email: String(user.email || '').toLowerCase(), name: '' };
    loadMemberName(user);
    $('rd-gate').hidden = true;
    $('rd-main').hidden = false;
    if (!started) { started = true; await loadSettings(); }
    if (canView() && !unwatch) startWatch();
    renderAdmin();
    renderList();
    ensureCatalog().catch(() => { /* 찾을 때 다시 시도 */ });   // 첫 스캔 전에 미리 받아 둔다
    if (canFeature('dash.defectEdit')) ensureLocCls();            // 분류 자동 고르기용(로케이션 ZONE_ 한 번, 기록 권한만)
    focusSearch();
});

// ───────── 교환반품 스캔 모드(js/return-scan.js 가 부른다) ─────────
/** [입고]로 바꿀 때 — 수선 여부 묻는 중이면 조용히 취소(기록 없음, '취소됨' 안내도 안 냄), 카메라 끔 */
export function leaveMode() {
    cancelAsk({ quiet: true });
    if (scanCam.wanted()) stopScan();
}
/** [불량]으로 돌아올 때 — 목록 다시 그림(그 사이 들어온 기록), PC 는 검색칸에 커서 */
export function enterMode() {
    renderList();
    focusSearch();
}

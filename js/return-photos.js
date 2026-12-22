// === js/return-photos.js — 교환반품 입고 사진(송장·반품서) 만들기·올리기·받기 (2026-12-16) ===
// js/return-intake.js(만들기·올리기)와 데이터 관리 입고 이력 js/ui-history-intake.js·js/return-intake-xlsx.js(받기만, 2026-12-22)·js/return-parcel-delete.js(지우기)가 쓴다. 이름·경로 모양은 js/lib/return-intake.js(photoName·thumbName·xlsxCopyName·photoPath), 규칙은 storage.rules returnParcels/ · firestore.rules photos 칸.
//   만들기: 글자 인식용으로 이미 펼친 canvas(긴 변 3200 까지)에서 원본 JPEG 과 사본 둘(목록용 _t 긴 변 240 · 엑셀용 _x 긴 변 1200) — 다시 그린 그림이라 사진 속 위치정보(Exif)는 남지 않는다.
//   올리기: 화면 메모리의 대기열에서 한 장씩(다음 건을 기다리게 하지 않는다). 사본 둘 → 원본 → 문서 photos 에 이름 더하기(arrayUnion).
//     그래서 문서 photos 에 이름이 있으면 파일이 다 올라간 것이다. 대기열 줄마다 문서 id 를 들고 있어 다른 건과 섞이지 않는다.
//     실패한 줄은 남기고 다음 줄을 계속한다 — 연결이 돌아오거나 화면으로 돌아올 때, 90초마다(화면이 보이고 온라인일 때), [사진 다시 올리기] 때 다시.
//   받기: getBlob(로그인한 요청, 규칙 적용)만 — 누구나 여는 주소를 만들지 않는다. 작은 사진은 이 화면 메모리에만 둔다.
//   사진에는 고객 이름·주소가 보일 수 있다 — 기기에 저장하지 않고(공용 폰), 로그아웃·계정이 바뀌면 clearQueue·clearThumbs 로 비운다. 콘솔에는 오류 코드만.
//   파일은 저절로 지워지지 않는다 — 버킷 수명주기 규칙(returnParcels/ 90일)을 콘솔에서 켜야 실제로 지워진다(2026-12-16 현재 안 켬).
import { getApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getFirestore, doc, updateDoc, runTransaction, arrayUnion } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { getStorage, ref as sRef, uploadBytes, getBlob, getMetadata, deleteObject, listAll } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-storage.js";
import { connectStorageEmulatorIfEnabled } from './firebase-emulator.js?v=071adc2867a0-c60c17d2';
import { withTimeout, releaseCanvas } from './ocr-engine.js?v=2b0a6caba7e6-83a247db';
import { photoName, thumbName, xlsxCopyName, photoPath, PHOTO_DIR, PHOTO_NAME_RE, photosOf, photoAddable, parcelRowOf, PHOTO_BYTES_MAX } from './lib/return-intake.js?v=2c043b1bbca2-6e8da6ac';

const COL = 'ReturnParcels';
const THUMB_LONG = 240;
const XLSX_LONG = 1200;     // 엑셀에 넣는 사본 — 원본을 넣으면 하루치가 수백 MB
const XLSX_Q = 0.7;
const FULL_Q = 0.75;
const FULL_Q2 = 0.5;        // 그래도 규칙 한도(5MB)를 넘는 사진만 한 번 더
const THUMB_Q = 0.7;
const MAKE_MS = 10000;      // 그림 만들기가 안 끝나는 기기 — 글자 인식을 붙잡지 않게
const UP_RETRY_MS = 60000;  // SDK 안의 다시 시도 한도(기본 10분 — 실패가 너무 늦게 보인다)
const UP_MS = 90000;        // 파일 하나
const DOC_MS = 20000;       // 문서에 이름 더하기·확인
const GET_MS = 60000;       // 받기·지우기
const XLSX_GET_MS = 15000;  // 엑셀용 사본 하나 — 여러 장이라 짧게
const HOLD_MS = 10000;      // 건을 지우기 전, 올리던 파일 하나가 끝나기를 기다리는 시간
const RETRY_MS = 90000;     // 못 올린 사진 저절로 다시

const isOnline = () => navigator.onLine !== false;
const code = (e) => String((e && e.code) || '');
const warn = (what, e) => console.warn(`[교환반품 사진] ${what}:`, code(e) || (e && e.message));

// Storage — 처음 쓸 때 만든다(에뮬레이터면 첫 요청 전에 붙인다. 연결 실패면 던져서 운영으로 안 올린다 — js/approval.js 와 같은 방식)
let st = null;
const storage = () => {
    if (!st) { const s = getStorage(getApp()); connectStorageEmulatorIfEnabled(s); s.maxUploadRetryTime = UP_RETRY_MS; st = s; }
    return st;
};
const fileRef = (id, name) => sRef(storage(), photoPath(id, name));
const parcelRef = (id) => doc(getFirestore(getApp()), COL, id);

// ───────── 만들기 ─────────
const toJpeg = (cv, q) => withTimeout(new Promise((res, rej) => {
    cv.toBlob((b) => (b && b.size ? res(b) : rej(new Error('사진을 만들지 못함'))), 'image/jpeg', q);
}), MAKE_MS, '사진 만들기');
const hex8 = () => [...crypto.getRandomValues(new Uint8Array(4))].map(b => b.toString(16).padStart(2, '0')).join('');
/** src 를 긴 변 long 까지 줄인 JPEG */
async function smallJpeg(src, long, q) {
    const k = Math.min(1, long / Math.max(src.width, src.height, 1));
    const cv = document.createElement('canvas');
    try {
        cv.width = Math.max(1, Math.round(src.width * k)); cv.height = Math.max(1, Math.round(src.height * k));
        const g = cv.getContext('2d');
        if (!g) throw new Error('사진을 만들지 못함');
        g.imageSmoothingQuality = 'high';
        g.drawImage(src, 0, 0, cv.width, cv.height);
        return await toJpeg(cv, q);
    } finally { releaseCanvas(cv); }
}
/** 펼친 canvas → { kind, name, full, thumb, xlsx(Blob 셋), w, h }. src 는 건드리지 않는다(비우는 것은 부르는 쪽). 못 만들면 던진다 */
export async function makeShot(src, kind) {
    const name = photoName(kind, Date.now(), hex8());
    const thumb = await smallJpeg(src, THUMB_LONG, THUMB_Q);
    const xlsx = await smallJpeg(src, XLSX_LONG, XLSX_Q);
    let full = await toJpeg(src, FULL_Q);
    if (full.size > PHOTO_BYTES_MAX) full = await toJpeg(src, FULL_Q2);
    if (full.size > PHOTO_BYTES_MAX) throw new Error('사진이 너무 큼');
    return { kind, name, full, thumb, xlsx, w: src.width, h: src.height };
}

// ───────── 올리기 대기열 ─────────
let jobs = [];       // { id(문서), where(안내용 {box, wb}), shot, state 'wait'|'up'|'fail', sent(이미 올린 파일 이름 Set) }
let lost = [];       // 더 올릴 수 없어 뺀 사진의 where(건이 지워짐·36시간 지남·6장 참) — 사람이 닫을 때까지(clearLost)
const held = new Set();   // 지우는 중인 건 — 그동안 올리기를 멈춘다
let upNow = null;    // 지금 올리는 것 { id, p(끝나면 풀림) }
let retryT = 0;
let turn = 0;        // 비울 때마다 +1 — 그 전에 돌던 올리기는 남은 일을 하지 않는다
let running = false;
let listener = null;
/** 대기열이 바뀔 때마다 fn(done) — done = 방금 다 올라간 { id, name } 또는 null */
export function onQueue(fn) { listener = typeof fn === 'function' ? fn : null; }
function tell(done = null) { try { if (listener) listener(done); } catch (e) { console.warn('[교환반품 사진] 화면 표시 실패:', e && e.message); } }

/** 문서 id 의 건에 사진 붙이기 — 바로 돌아온다(올리기는 뒤에서). where = { box, wb } 는 못 올렸을 때 화면 안내에만 */
export function enqueue(id, shots, where = null) {
    const list = (Array.isArray(shots) ? shots : []).filter(Boolean);
    if (!id || !list.length) return;
    jobs = jobs.concat(list.map(shot => ({ id, where, shot, state: 'wait', sent: new Set() })));
    tell();
    run();
}
/** 실패한 사진 모두 다시 */
export function retryAll() {
    if (!jobs.some(j => j.state === 'fail')) return;
    clearTimeout(retryT); retryT = 0;
    jobs.forEach(j => { if (j.state === 'fail') j.state = 'wait'; });
    tell();
    run();
}
/** 실패한 것이 있으면 RETRY_MS 뒤 한 번 — 예약은 늘 하나뿐이고, 실패한 것이 없으면 걸지 않는다 */
function armRetry() {
    if (retryT || !jobs.some(j => j.state === 'fail')) return;
    retryT = setTimeout(() => {
        retryT = 0;
        if (document.hidden || !isOnline()) armRetry(); else retryAll();
    }, RETRY_MS);
}
/** { left(안 올라간 장수), failed(그중 실패), lost([더 올릴 수 없어 뺀 사진의 where]) } */
export const queueState = () => ({ left: jobs.length, failed: jobs.filter(j => j.state === 'fail').length, lost: lost.slice() });
/** '올리지 못했습니다' 안내 닫기 */
export function clearLost() { lost = []; tell(); }
/** 그 건의 안 올라간 사진 [{kind, failed}] */
export const pendingOf = (id) => jobs.filter(j => j.id === id).map(j => ({ kind: j.shot.kind, failed: j.state === 'fail' }));
/** 로그아웃·계정 바뀜 — 남은 사진을 버린다 */
export function clearQueue() { jobs = []; lost = []; held.clear(); clearTimeout(retryT); retryT = 0; turn++; running = false; tell(); }
/** 그 건 올리기만 멈춘다(관리자가 건을 지우는 동안) — 올리던 파일이 있으면 끝나기를 잠깐 기다린다. 다른 건은 계속 */
export async function holdQueue(id) {
    held.add(id);
    if (upNow && upNow.id === id) await withTimeout(upNow.p, HOLD_MS, '올리던 사진').catch(() => { /* 남은 것은 지운 뒤 폴더를 다시 봐서 지운다 */ });
}
/** 멈춘 올리기를 다시(지우기 실패) — 지웠으면 dropQueued 를 먼저 부른다. 올렸던 파일이 지워졌을 수 있어 사본부터 다시 올린다(남아 있는 파일은 putFile 이 올라간 것으로 본다) */
export function releaseQueue(id) {
    if (!held.delete(id)) return;
    jobs.forEach(j => { if (j.id === id) j.sent = new Set(); });
    run();
}
/** 그 건의 남은 사진만 버린다(건을 지운 뒤) */
export function dropQueued(id) { if (!jobs.some(j => j.id === id)) return; jobs = jobs.filter(j => j.id !== id); tell(); }

async function run() {
    if (running) return;
    running = true;
    const my = turn;
    const gone = (j) => my !== turn || !jobs.includes(j);   // 올리는 사이 비워졌거나 건이 지워짐
    for (;;) {
        const j = jobs.find(x => x.state === 'wait' && !held.has(x.id));
        if (!j) break;
        j.state = 'up';
        tell();
        let res = 'fail', free;
        const sent = j.sent, stale = () => held.has(j.id) || j.sent !== sent;   // 지우는 중이거나, 그 사이 멈췄다 풀림(releaseQueue)
        const now = upNow = { id: j.id, p: new Promise(r => { free = r; }) };
        try { res = await upload(j, () => gone(j) || stale()); }
        catch (e) {
            warn('올리기 실패', e);
            if (!gone(j) && !stale()) res = await whyFailed(j, e);
        }
        if (upNow === now) upNow = null;
        free();
        if (my !== turn) return;   // 비워짐 — 새 대기열은 새 run 이 돈다
        if (!jobs.includes(j)) continue;
        if (res !== 'ok' && stale()) { j.state = 'wait'; tell(); continue; }   // 실패로 치지 않는다 — 풀리면 사본부터 다시
        if (res === 'fail') { j.state = 'fail'; tell(); armRetry(); continue; }
        jobs = jobs.filter(x => x !== j);
        if (res === 'lost') { lost.push(j.where); tell(); continue; }
        seedThumb(j.id, j.shot);
        tell({ id: j.id, name: j.shot.name });
    }
    running = false;
    tell();
}
async function upload(j, stop) {
    if (!isOnline()) throw new Error('연결 없음');
    const sent = j.sent;
    for (const [name, blob] of [[thumbName(j.shot.name), j.shot.thumb], [xlsxCopyName(j.shot.name), j.shot.xlsx], [j.shot.name, j.shot.full]]) {
        if (!sent.has(name)) { await putFile(j.id, name, blob); sent.add(name); }
        if (stop()) return 'fail';
    }
    await withTimeout(updateDoc(parcelRef(j.id), { photos: arrayUnion(j.shot.name) }), DOC_MS, '사진 이름 기록');
    if (j.sent !== sent) return 'fail';   // 적는 사이 파일이 지워졌을 수 있다
    return 'ok';
}
async function putFile(id, name, blob) {
    const r = fileRef(id, name);
    try { await withTimeout(uploadBytes(r, blob, { contentType: 'image/jpeg', cacheControl: 'private, no-store' }), UP_MS, '사진 올리기'); }
    catch (e) {
        // 앞서 올라갔는데 답만 못 받은 것 — 덮어쓰기 금지 규칙에 걸려 거부로 온다. 그 파일이 있으면 올라간 것(이름은 장마다 새로 만든 난수)
        if (code(e) === 'storage/unauthorized' && await exists(r)) return;
        throw e;
    }
}
async function exists(r) {
    try { await withTimeout(getMetadata(r), DOC_MS, '사진 확인'); return true; } catch (_) { return false; }
}
/** 거부됐을 때만 문서를 다시 본다 — 이미 적혀 있으면 'ok', 더는 올릴 수 없는 건(지워짐·36시간·6장)이면 'lost', 그 밖은 'fail'(다시 시도) */
async function whyFailed(j, e) {
    if (!['storage/unauthorized', 'permission-denied', 'not-found'].includes(code(e))) return 'fail';
    try {
        // 트랜잭션 읽기 = 늘 서버의 지금 값(화면이 구독 중인 건을 getDocFromServer 로 읽으면 지워진 직후 답이 안 올 때가 있다 — 2026-12-16 에뮬레이터)
        const s = await withTimeout(runTransaction(getFirestore(getApp()), (tx) => tx.get(parcelRef(j.id))), DOC_MS, '건 확인');
        if (!s.exists()) return 'lost';
        if (photosOf(s.data().photos).includes(j.shot.name)) return 'ok';
        return photoAddable(parcelRowOf(s.id, s.data())) ? 'fail' : 'lost';
    } catch (e2) { warn('건 확인 실패', e2); return 'fail'; }
}

// ───────── 받기 ─────────
const thumbs = new Map();   // 경로 → { p(주소 약속), url }
let thumbTurn = 0;
const jpegUrl = (blob) => URL.createObjectURL(new Blob([blob], { type: 'image/jpeg' }));
/** 작은 사진 주소 — 한 번 받으면 이 화면 동안 다시 받지 않는다(못 받으면 다음에 다시) */
export function thumbUrl(id, name) {
    const key = photoPath(id, name);
    const had = thumbs.get(key);
    if (had) return had.p;
    const my = thumbTurn;
    const x = { p: null, url: '' };
    x.p = withTimeout(getBlob(fileRef(id, thumbName(name))), GET_MS, '사진 받기').then((b) => {
        if (my !== thumbTurn || thumbs.get(key) !== x) throw new Error('비워짐');
        return (x.url = jpegUrl(b));
    }).catch((e) => { if (thumbs.get(key) === x) thumbs.delete(key); throw e; });
    thumbs.set(key, x);
    return x.p;
}
/** 이미 받은 작은 사진 주소(없으면 '') */
export const thumbNow = (id, name) => { const x = thumbs.get(photoPath(id, name)); return x ? x.url : ''; };
function seedThumb(id, shot) {   // 방금 올린 사진은 이 기기 것으로 보여 준다(다시 받지 않음)
    const key = photoPath(id, shot.name);
    if (thumbs.has(key)) return;
    const url = jpegUrl(shot.thumb);
    thumbs.set(key, { p: Promise.resolve(url), url });
}
function dropThumb(id, name) {
    const key = photoPath(id, name), x = thumbs.get(key);
    thumbs.delete(key);
    if (x && x.url) URL.revokeObjectURL(x.url);
}
/** 로그아웃·계정 바뀜 — 받아 둔 작은 사진을 비운다 */
export function clearThumbs() {
    thumbTurn++;
    for (const x of thumbs.values()) if (x.url) URL.revokeObjectURL(x.url);
    thumbs.clear();
}
/** 크게 보기 — 원본을 받아 만든 주소. 다 보면 부르는 쪽이 해제한다(URL.revokeObjectURL) */
export async function fullUrl(id, name) {
    return jpegUrl(await withTimeout(getBlob(fileRef(id, name)), GET_MS, '사진 받기'));
}
/** 엑셀에 넣을 사본 → Uint8Array. 끊긴 것을 알면 기다리지 않고 바로 던진다 */
export async function xlsxBytes(id, name) {
    if (!isOnline()) throw new Error('연결 없음');
    const b = await withTimeout(getBlob(fileRef(id, xlsxCopyName(name))), XLSX_GET_MS, '사진 받기');
    return new Uint8Array(await b.arrayBuffer());
}

// ───────── 지우기(관리자) ─────────
/** 그 건 폴더에 있는 파일을 모두 지운다 — 문서 photos 에 없는 것(올리다 만 사진)까지. → 지운 파일 수.
 *  목록을 못 받거나 하나라도 못 지우면 던진다(부르는 쪽이 문서를 지우지 않게). 이미 없는 파일은 넘어간다 */
export async function deletePhotos(id) {
    const { items } = await withTimeout(listAll(sRef(storage(), `${PHOTO_DIR}/${id}`)), GET_MS, '사진 목록');
    for (const f of items) {
        try { await withTimeout(deleteObject(f), GET_MS, '사진 지우기'); }
        catch (e) { if (code(e) !== 'storage/object-not-found') throw e; }
        if (PHOTO_NAME_RE.test(f.name)) dropThumb(id, f.name);
    }
    return items.length;
}

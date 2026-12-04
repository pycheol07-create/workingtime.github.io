// === js/inspection-media.js ===
// 검수 사진: 문서에 Base64 를 쌓지 않고 Firebase Storage(inspection/images/날짜/...)에 올려 URL 만 저장한다.
//   (상품 문서 1MB 한도를 넘으면 그 상품은 저장이 영구히 실패했다)
//   경로·메타데이터에 상품명·사람 정보를 넣지 않는다 — 경로 모양은 js/lib/insp-flow.js inspPhotoPath.
// 샘플검수 사진은 최대 PHOTO_MAX(5)장(2026-12-04 사용자 결정 — 전량검수 js/total-inspection-logic.js 와 같은 방식).
//   기록 모양은 image = 첫 장, 2장 이상이면 images = 전부(js/lib/insp-flow.js withPhotos).
import * as DOM from './dom-elements.js?v=c8b4fbfd8954-aa33fd34';
import { showToast, getTodayDateString, escapeHtml } from './utils.js?v=65bb3512764f-e315797c';
import { searchProductHistory } from './inspection-logic.js?v=2250e5b0a325-4c39e921';
import { isManualAddOpen, feedManualScan } from './inspection-manual.js?v=2250e5b0a325-6555fd07';
import { getApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getStorage, ref, uploadBytes, getDownloadURL } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-storage.js";
import { connectStorageEmulatorIfEnabled } from './firebase-emulator.js?v=071adc2867a0-c60c17d2';
import { inspPhotoPath, samplePhotoList, isDataUrl, PHOTO_MAX } from './lib/insp-flow.js?v=1f0a47374a58-40844998';

export let html5QrCode = null;
export let manualImageBase64 = null;

// photos = [{ src }](불러온 기록의 사진 — URL 또는 옛 Base64) | [{ blob, preview(object URL), url(올린 뒤), upload(올리는 중 Promise) }](이번에 고른 사진)
//   옛 Base64 를 저장 때 올렸으면 그 장의 url 에 기억한다(다시 저장해도 다시 올리지 않게).
let photos = [];
let photoChain = Promise.resolve();   // 줄이기 차례(여러 장을 골라도 한 장씩, 고른 순서대로)
let photoBusyN = 0;           // 읽고 줄이는 중인 장 수
let photoEpoch = 0;           // 상품 회차 — 바뀌면 읽는 중이던 사진은 끝나도 버린다
let photoLocked = false;      // 저장 중 — 고르기·빼기를 막는다(js/inspection-logic.js setPhotoLocked)
const PHOTO_UPLOAD_LIMIT_MS = 60000;
const PHOTO_INPUT_IDS = ['insp-image-upload', 'insp-image-upload-gallery'];

/** 지금 상품의 사진을 읽고 줄이는 중인가 — 그동안 저장 버튼을 막는다(js/inspection-logic.js). */
export const isPhotoBusy = () => photoBusyN > 0;

const emitPhotoBusy = () => {
    document.dispatchEvent(new CustomEvent('insp:photo-busy', { detail: { busy: isPhotoBusy() } }));
};

const revokePreview = (p) => {
    if (p && p.preview) { try { URL.revokeObjectURL(p.preview); } catch (e) { /* 무시 */ } }
};

const resetPhotoInputs = () => {
    PHOTO_INPUT_IDS.forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
};

/** 미리보기 줄·장 수·고르기 막기를 지금 상태로 그린다. */
const renderPhotos = () => {
    const box = DOM.inspImagePreviewBox;
    if (box) {
        box.classList.toggle('hidden', !photos.length);
        box.innerHTML = photos.map((p, i) => `
            <div class="relative">
                <img src="${escapeHtml(p.preview || p.src || '')}" alt="첨부한 사진 ${i + 1}" class="h-20 w-20 object-cover rounded border border-gray-300 bg-white">
                <button type="button" data-insp-photo-rm="${i}"${photoLocked ? ' disabled' : ''} class="absolute -top-2 -right-2 bg-white border border-gray-300 hover:text-red-500 text-gray-600 rounded-full text-xs font-bold w-7 h-7 shadow disabled:opacity-50" title="이 사진 빼기" aria-label="사진 ${i + 1} 빼기">✕</button>
            </div>`).join('');
    }
    const cnt = document.getElementById('insp-photo-count');
    if (cnt) cnt.textContent = photos.length ? `${photos.length} / ${PHOTO_MAX}장` : `최대 ${PHOTO_MAX}장`;
    const busy = document.getElementById('insp-photo-busy');
    if (busy) busy.classList.toggle('hidden', !isPhotoBusy());
    const full = photos.length + photoBusyN >= PHOTO_MAX;
    const off = full || photoLocked;
    PHOTO_INPUT_IDS.forEach(id => { const el = document.getElementById(id); if (el) el.disabled = off; });
    document.querySelectorAll('#inspection-manager-modal .insp-photo-pick').forEach(l => {
        l.classList.toggle('opacity-50', off);
        l.classList.toggle('cursor-not-allowed', off);
        l.classList.toggle('cursor-pointer', !off);
        l.title = full ? `사진은 최대 ${PHOTO_MAX}장까지` : (photoLocked ? '저장 중' : '');
    });
    if (DOM.inspRemoveImageBtn) DOM.inspRemoveImageBtn.disabled = photoLocked || !photos.length;
};

/** 상품이 바뀌었다 — 읽는 중이던 사진은 끝나도 붙이지 않는다. */
export const bumpPhotoEpoch = () => {
    photoEpoch++;
    photoBusyN = 0;
    emitPhotoBusy();
    renderPhotos();
};

/** 저장 중에는 사진 고르기·빼기를 막는다(js/inspection-logic.js saveInspectionAndNext). */
export const setPhotoLocked = (on) => {
    photoLocked = !!on;
    renderPhotos();
};

/** 불러온 기록의 사진을 지금 사진으로 둔다(images 여러 장 또는 image 한 장 — URL·옛 Base64). 미리보기도 맞춘다. */
export const setExistingPhoto = (log) => {
    bumpPhotoEpoch();
    photos.forEach(revokePreview);
    const src = typeof log === 'string' ? { image: log } : log;
    photos = samplePhotoList(src).map(s => ({ src: s }));
    resetPhotoInputs();
    renderPhotos();
};

/** data URL → Blob (수동 사전등록 사진 등). */
export const dataUrlToBlob = (dataUrl) => {
    const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(String(dataUrl || ''));
    if (!m) throw Object.assign(new Error('사진 형식을 읽을 수 없습니다.'), { code: 'insp/bad-data-url' });
    const type = m[1] || 'application/octet-stream';
    if (!m[2]) return new Blob([decodeURIComponent(m[3])], { type });
    const bin = atob(m[3]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type });
};

let inspStorage = null;
const getInspStorage = () => {
    if (inspStorage) return inspStorage;
    const s = getStorage(getApp());
    connectStorageEmulatorIfEnabled(s);   // 에뮬레이터(?emu=1)면 첫 업로드 전에 붙인다. 실패하면 던져서 운영으로 안 올린다
    inspStorage = s;
    return s;
};

/** 검수 사진 한 장을 Storage 에 올리고 내려받기 주소를 돌려준다. 실패하면 SDK 오류(err.code 포함)를 그대로 던진다. */
export const uploadInspectionPhoto = async (blob) => {
    if (!blob) throw Object.assign(new Error('올릴 사진이 없습니다.'), { code: 'insp/no-photo' });
    const storage = getInspStorage();
    const rand = Math.random().toString(36).slice(2, 10);
    const photoRef = ref(storage, inspPhotoPath(getTodayDateString(), Date.now(), rand));
    await uploadBytes(photoRef, blob, { contentType: 'image/jpeg' });
    return await getDownloadURL(photoRef);
};

/** 고른 사진 파일 → 가로 800px 이하 JPEG(품질 0.7) Blob. 샘플검수(handleImageSelect)·전량검수·상품재작업 사진이 같이 쓴다. */
export const resizeToJpegBlob = (file) => new Promise((resolve, reject) => {
    if (!file) { reject(new Error('사진 없음')); return; }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('사진을 읽지 못함'));
    reader.onload = (e) => {
        const img = new Image();
        img.onerror = () => reject(new Error('사진을 열지 못함'));
        img.onload = () => {
            try {
                const MAX_WIDTH = 800;
                let width = img.width, height = img.height;
                if (width > MAX_WIDTH) { height *= MAX_WIDTH / width; width = MAX_WIDTH; }
                const canvas = document.createElement('canvas');
                canvas.width = width;
                canvas.height = height;
                canvas.getContext('2d').drawImage(img, 0, 0, width, height);
                resolve(dataUrlToBlob(canvas.toDataURL('image/jpeg', 0.7)));
            } catch (err) { reject(err); }
        };
        img.src = e.target.result;
    };
    reader.readAsDataURL(file);
});

/** 한 장 올리기 — 한 번만(재시도 땐 같은 주소). 실패하면 다음 저장 때 다시 올린다. 옛 Base64 장은 Blob 으로 바꿔 올린다. */
const uploadOne = (p) => {
    if (p.url) return Promise.resolve(p.url);
    if (!p.upload) {
        const u = Promise.resolve().then(() => uploadInspectionPhoto(p.blob || dataUrlToBlob(p.src)));
        p.upload = u;
        u.then(url => { p.url = url; }).catch(() => { if (p.upload === u) p.upload = null; });
    }
    return p.upload;
};

/** 저장 직전에 부른다. 사진 없음 → [], 있으면 고른 순서대로 주소 배열(새 사진은 올린 주소 — 장마다 한 번만).
 *  옛 Base64 는 최종 2장 이상일 때만 올려 주소로 바꾼다(1장뿐이면 예전처럼 그대로). 60초 넘으면 실패(code insp/photo-timeout). */
export const resolvePhotosForSave = async () => {
    if (!photos.length) return [];
    const list = photos.slice();
    const many = list.length > 1;
    const all = Promise.all(list.map(p => {
        if (p.blob || (many && isDataUrl(p.src))) return uploadOne(p);
        return Promise.resolve(p.src);
    }));
    // 약한 와이파이에서 끝없이 '저장 중…'에 머물지 않게 60초 제한 — 올리던 것은 그대로 두어 다음 [저장]이 이어서 기다린다
    let timer = null;
    const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('사진 올리기 시간 초과'), { code: 'insp/photo-timeout' })), PHOTO_UPLOAD_LIMIT_MS); });
    try { return await Promise.race([all, limit]); }
    finally { clearTimeout(timer); }
};

/** 아직 올라가지 못한 새 사진만 버리고 불러온 사진·이미 올라간 새 사진은 남긴다('사진 빼고 저장'). 읽는 중이던 사진도 버린다. */
export const dropNewPhoto = () => {
    bumpPhotoEpoch();
    photos = photos.filter(p => { if (p.blob && !p.url) { revokePreview(p); return false; } return true; });
    resetPhotoInputs();
    renderPhotos();
};

/** 사진 한 장 빼기(미리보기 ✕). 저장 중이면 무시. */
export const removePhoto = (i) => {
    if (photoLocked) return;
    if (!Number.isInteger(i) || i < 0 || i >= photos.length) return;
    const [p] = photos.splice(i, 1);
    revokePreview(p);
    renderPhotos();
};

/** [사진 모두 지우기] — 저장 중이면 무시. */
export const removeAllPhotos = () => {
    if (photoLocked) return;
    clearImageState();
};

export const toggleScanner = () => {
    if (DOM.inspScannerContainer.classList.contains('hidden')) {
        DOM.inspScannerContainer.classList.remove('hidden');
        startScanner();
    } else {
        stopScanner();
        DOM.inspScannerContainer.classList.add('hidden');
        feedManualScan(null);   // 개별 추가 창에서 카메라를 켰다가 그냥 닫았으면 그 창을 다시 보인다
    }
};

// 바코드 스캐너 라이브러리는 대시보드에서 처음 스캐너를 열 때 받는다(2026-10-22 — 예전엔 index.html 이 버전 미고정으로 매번 읽음).
// 버전 고정 + SRI. 올릴 때는 받은 파일로 sha384 를 다시 계산한다. (scan.html 도 같은 2.3.8)
const QR_LIB_URL = 'https://cdnjs.cloudflare.com/ajax/libs/html5-qrcode/2.3.8/html5-qrcode.min.js';
const QR_LIB_SRI = 'sha384-c9d8RFSL+u3exBOJ4Yp3HUJXS4znl9f+z66d1y54ig+ea249SpqR+w1wyvXz/lk+';
let qrLibP = null;
const loadQrLib = () => {
    if (window.Html5Qrcode) return Promise.resolve(window.Html5Qrcode);
    if (qrLibP) return qrLibP;
    qrLibP = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = QR_LIB_URL;
        s.integrity = QR_LIB_SRI;
        s.crossOrigin = 'anonymous';
        s.referrerPolicy = 'no-referrer';
        s.onload = () => window.Html5Qrcode ? resolve(window.Html5Qrcode) : reject(new Error('Html5Qrcode 없음'));
        s.onerror = () => { qrLibP = null; s.remove(); reject(new Error('html5-qrcode 를 불러오지 못함')); };
        document.head.appendChild(s);
    });
    return qrLibP;
};

/** 다른 창 안에 붙이는 바코드 스캐너(2026-11-17 — 전량검수 개별 추가 창). 샘플검수 스캐너(#reader)와 따로 돈다.
 *  readerId = 카메라 화면을 넣을 빈 div id. onText(글자) 는 한 번 읽으면 부르고 스스로 멈춘다. onFail() 은 켜지 못했을 때.
 *  @returns {{ stop: () => Promise<void> }} */
export const startInlineScanner = (readerId, onText, onFail) => {
    let inst = null;
    let starting = null;     // start() 가 끝나기를 기다리는 Promise — 켜지는 중 닫으면 끝난 뒤 멈추고 지운다(리뷰 4)
    let stopped = false;
    const stop = async () => {
        stopped = true;
        const q = inst;
        inst = null;
        if (!q) return;
        if (starting) { try { await starting; } catch (e) { /* 못 켰으면 멈출 것도 없다 */ } }
        try { await q.stop(); } catch (e) { /* 이미 멈춤 */ }
        try { q.clear(); } catch (e) { /* 무시 */ }
    };
    (async () => {
        try {
            await loadQrLib();
        } catch (e) {
            console.error(e);
            if (!stopped) { showToast('스캐너 도구를 불러오지 못했습니다. 네트워크를 확인한 뒤 다시 눌러 주세요.', true); if (onFail) onFail(); }
            return;
        }
        if (stopped || !document.getElementById(readerId)) return;   // 받는 사이 닫았다
        inst = new Html5Qrcode(readerId);
        const me = inst;
        starting = me.start({ facingMode: 'environment' }, { fps: 10, qrbox: { width: 250, height: 250 } }, (text) => {
            if (inst !== me) return;
            showToast(`바코드 인식: ${text}`);
            stop().then(() => onText(text));
        });
        starting.then(() => { starting = null; }, () => { starting = null; });
        starting.catch(err => {
            console.error('Error starting inline scanner', err);
            if (inst === me) inst = null;
            if (!stopped) { showToast('카메라를 시작할 수 없습니다.', true); if (onFail) onFail(); }
        });
    })();
    return { stop };
};

let scannerLoading = false;
const startScanner = async () => {
    if (html5QrCode || scannerLoading) return;
    scannerLoading = true;
    try {
        await loadQrLib();
    } catch (e) {
        console.error(e);
        showToast("스캐너 도구를 불러오지 못했습니다. 네트워크를 확인한 뒤 다시 눌러 주세요.", true);
        if (DOM.inspScannerContainer) DOM.inspScannerContainer.classList.add('hidden');
        feedManualScan(null);
        return;
    } finally {
        scannerLoading = false;
    }
    // 받는 사이 스캐너를 닫았으면 켜지 않는다
    if (html5QrCode || !DOM.inspScannerContainer || DOM.inspScannerContainer.classList.contains('hidden')) return;
    html5QrCode = new Html5Qrcode("reader");
    const config = { fps: 10, qrbox: { width: 250, height: 250 } };
    html5QrCode.start({ facingMode: "environment" }, config, onScanSuccess)
    .catch(err => {
        console.error("Error starting scanner", err);
        showToast("카메라를 시작할 수 없습니다.", true);
        if(DOM.inspScannerContainer) DOM.inspScannerContainer.classList.add('hidden');
        feedManualScan(null);
    });
};

const stopScanner = () => {
    if (html5QrCode) {
        html5QrCode.stop().then(() => {
            html5QrCode.clear();
            html5QrCode = null;
        }).catch(err => console.error("Failed to stop scanner", err));
    }
};

const onScanSuccess = (decodedText, decodedResult) => {
    const toManual = isManualAddOpen();   // 스캐너를 닫기 전에 본다(닫힌 뒤엔 '숨긴 개별 추가 창'을 열린 것으로 보지 않는다)
    showToast(`바코드 인식: ${decodedText}`);
    stopScanner(); 
    if(DOM.inspScannerContainer) DOM.inspScannerContainer.classList.add('hidden');
    // 개별 추가 창이 열려 있으면 그 창 검색칸으로(js/inspection-manual.js), 아니면 지금처럼 [조회]로
    if (toManual) { feedManualScan(decodedText); return; }
    if(DOM.inspProductNameInput) DOM.inspProductNameInput.value = decodedText;
    searchProductHistory();
};

/** 사진 고름(찍기 한 장·앨범 여러 장) — 한 장씩 차례로 줄여 미리보기에 더한다. 최대 PHOTO_MAX 장, 넘으면 앞에서부터 남은 칸만큼.
 *  저장 중이면 받지 않는다. 그새 상품이 바뀌면(photoEpoch) 줄인 사진은 버린다. */
export const handleImageSelect = (fileOrList) => {
    if (!fileOrList) return;
    const files = (typeof fileOrList.length === 'number' ? Array.from(fileOrList) : [fileOrList]).filter(Boolean);
    resetPhotoInputs();   // 같은 사진을 다시 골라도 change 가 오게
    if (!files.length) return;
    if (photoLocked) { showToast('저장하는 중에는 사진을 고를 수 없습니다.', true); return; }
    const room = PHOTO_MAX - photos.length - photoBusyN;
    if (room <= 0) { showToast(`사진은 최대 ${PHOTO_MAX}장까지 붙일 수 있습니다.`, true); return; }
    if (files.length > room) showToast(`사진은 최대 ${PHOTO_MAX}장 — 앞의 ${room}장만 붙였습니다.`, true);
    const epoch = photoEpoch;
    // 한 장씩 차례로 줄인다(저사양 폰에서 큰 사진 여러 장을 한꺼번에 풀면 탭이 죽을 수 있다). 고른 순서도 지킨다
    files.slice(0, room).forEach(file => {
        photoBusyN++;
        photoChain = photoChain.then(() => (epoch !== photoEpoch ? null : resizeToJpegBlob(file))).then(blob => {
            if (!blob) return;
            if (epoch !== photoEpoch) return;   // 그새 상품이 바뀌었거나 사진을 모두 지웠다
            if (photos.length >= PHOTO_MAX) return;
            photos.push({ blob, preview: URL.createObjectURL(blob), url: null, upload: null });
        }).catch(err => {
            if (epoch !== photoEpoch) return;
            console.error('사진 처리 실패', err && err.message);
            showToast('사진을 읽지 못했습니다. 다시 골라 주세요.', true);
        }).finally(() => {
            if (epoch !== photoEpoch) return;   // bumpPhotoEpoch 가 이미 0 으로 돌렸다
            photoBusyN = Math.max(0, photoBusyN - 1);
            renderPhotos();
            emitPhotoBusy();
        });
    });
    renderPhotos();
    emitPhotoBusy();
};

/** 사진 전부 버림(상품 바뀜·저장 뒤·[사진 모두 지우기]). */
export const clearImageState = () => {
    bumpPhotoEpoch();
    photos.forEach(revokePreview);
    photos = [];
    resetPhotoInputs();
    renderPhotos();
};

export const handleManualImageSelect = (file) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
            const canvas = document.createElement('canvas');
            const MAX_WIDTH = 800;
            let width = img.width;
            let height = img.height;
            if (width > MAX_WIDTH) {
                height *= MAX_WIDTH / width;
                width = MAX_WIDTH;
            }
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, width, height);
            manualImageBase64 = canvas.toDataURL('image/jpeg', 0.7); 
            
            const previewContainer = document.getElementById('manual-insp-image-preview-container');
            const previewImg = document.getElementById('manual-insp-image-preview');
            if (previewContainer && previewImg) {
                previewContainer.classList.remove('hidden');
                previewImg.src = manualImageBase64;
            }
        };
        img.src = e.target.result;
    };
    reader.readAsDataURL(file);
};

export const clearManualImageState = () => {
    manualImageBase64 = null;
    const previewContainer = document.getElementById('manual-insp-image-preview-container');
    const input = document.getElementById('manual-insp-image');
    if (previewContainer) previewContainer.classList.add('hidden');
    if (input) input.value = '';
};
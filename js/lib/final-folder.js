// === js/lib/final-folder.js ===
// 출고요청 확정본을 NAS '외부출고' 폴더 안 하위 폴더에 올리는 엄격 저장(2026-12-18, 앱\출고요청초안\확정본_설계.md 8번).
//   js/lib/save-file.js(createSaver)와 다른 점: 못 쓰면 다운로드로 조용히 넘어가지 않고 예외(한국어 이유)를 던진다.
//   폴더는 '외부출고' 하나만 처음 한 번 고르고(클릭 한 번에 고르기 창은 하나만 뜨므로) 하위 폴더는 이름으로 연다 — 없으면 만들지 않는다.
//   권한 요청(choose·grant)은 사용자 클릭 안에서만 된다(끌어 놓기·파일 고르기 change 는 클릭으로 안 쳐 줌).
// window·저장소는 넘겨받는다(시험). 테스트: tests/final-folder.test.js

/** 쓰기 실패 → 사람이 읽는 이유 */
export function writeErrorText(e) {
    const n = (e && e.name) || '';
    if (n === 'NotAllowedError' || n === 'SecurityError') return '폴더에 쓸 권한이 없습니다 — [NAS 에 올리기]를 다시 눌러 권한을 허용해 주세요.';
    if (n === 'NoModificationAllowedError' || n === 'InvalidModificationError') return '파일을 바꿀 수 없습니다 — 다른 PC 에서 그 파일을 엑셀로 열어 두었으면 닫은 뒤 다시 해 주세요.';
    if (n === 'NotFoundError') return '폴더를 찾지 못했습니다 — NAS 연결을 확인하거나 [폴더 바꾸기]로 외부출고 폴더를 다시 골라 주세요.';
    if (n === 'QuotaExceededError') return 'NAS 저장 공간이 부족합니다.';
    if (n === 'TypeMismatchError') return '같은 이름의 폴더가 있어 파일을 만들 수 없습니다.';
    return `NAS 에 쓰지 못했습니다(${n || '알 수 없는 오류'}) — NAS 연결을 확인한 뒤 다시 해 주세요.`;
}
const fail = (msg) => { const e = new Error(msg); e.final = true; return e; };

/**
 * @param {{ win?: object, remember?: { get(k), put(k, v), del(k) } | null, key?: string, pickerId?: string }} o
 */
export function createBaseFolder({ win = globalThis.window, remember = null, key = 'finalBaseDir', pickerId = 'ggs-ship-final' } = {}) {
    let dir = null;
    let restoring = null;     // 첫 restore 의 promise — 화면이 열리자마자 누른 [올리기]도 기억된 폴더를 기다린다(리뷰 2026-12-18)
    const supportsFolder = () => !!win && typeof win.showDirectoryPicker === 'function' && win.isSecureContext !== false;

    function restore() {
        if (!restoring) {
            restoring = (async () => {
                if (!remember || !supportsFolder()) return;
                try { const h = await remember.get(key); if (h && typeof h.getDirectoryHandle === 'function' && !dir) dir = h; } catch (_) { /* 처음처럼 */ }
            })();
        }
        return restoring;
    }
    /** 권한 상태 — ask=true 면(클릭 안에서) 물어본다. 'granted'|'denied'|'prompt'|'none'(폴더 없음) */
    async function permission(ask) {
        await restore();
        if (!dir) return 'none';
        if (typeof dir.queryPermission !== 'function') return 'granted';
        let p = await dir.queryPermission({ mode: 'readwrite' });
        if (p === 'prompt' && ask && typeof dir.requestPermission === 'function') {
            try { p = await dir.requestPermission({ mode: 'readwrite' }); } catch (_) { p = 'prompt'; }
        }
        return p;
    }
    /** 폴더 고르기(클릭 안에서) — 고르면 true */
    async function choose() {
        if (!supportsFolder()) return false;
        try {
            const h = await win.showDirectoryPicker({ id: pickerId, mode: 'readwrite' });
            dir = h;
            if (remember) { try { await remember.put(key, h); } catch (_) { /* 이번엔 씀 */ } }
            return true;
        } catch (_) { return false; }
    }
    /** 클릭 안에서 — 폴더가 없으면 고르고, 권한을 받는다. 못 받으면 예외 */
    async function grant() {
        if (!supportsFolder()) throw fail('이 브라우저는 NAS 폴더에 바로 쓸 수 없습니다 — 크롬이나 엣지에서 해 주세요.');
        await restore();
        if (!dir && !(await choose())) throw fail('외부출고 폴더를 고르지 않았습니다.');
        const p = await permission(true);
        if (p === 'denied') throw fail('브라우저가 이 폴더에 쓰는 것을 막아 두었습니다 — [외부출고 폴더 바꾸기]로 폴더를 다시 골라 주세요(주소창 왼쪽 사이트 설정에서 풀어도 됩니다).');
        if (p !== 'granted') throw fail('폴더에 쓸 권한을 받지 못했습니다 — [NAS 에 올리기]를 다시 누르고 뜨는 창에서 허용을 눌러 주세요.');
    }
    async function sub(name) {
        if (!dir) throw fail('외부출고 폴더를 아직 고르지 않았습니다.');
        try { return await dir.getDirectoryHandle(name, { create: false }); } catch (e) {
            if (e && (e.name === 'NotFoundError' || e.name === 'TypeMismatchError')) {
                throw fail(`고른 폴더 '${dir.name || ''}' 안에 '${name}' 폴더가 없습니다(또는 NAS 연결이 끊겼습니다) — 탐색기에서 NAS 가 열리는지 확인하고, 그래도 안 되면 [외부출고 폴더 바꾸기]로 NAS 의 '외부출고' 폴더를 골라 주세요.`);
            }
            throw fail(writeErrorText(e));
        }
    }
    /** 하위 폴더에 그 이름 파일이 있나(권한·폴더가 없으면 예외 — 덮어쓰기 확인을 건너뛰지 않게) */
    async function exists(subName, name) {
        const d = await sub(subName);
        try { await d.getFileHandle(name, { create: false }); return true; } catch (e) {
            if (e && e.name === 'NotFoundError') return false;
            throw fail(writeErrorText(e));
        }
    }
    /** 하위 폴더에 쓰기(덮어씀). 실패하면 예외 */
    async function write(subName, name, bytes) {
        const d = await sub(subName);
        let w = null;
        try {
            const fh = await d.getFileHandle(name, { create: true });
            w = await fh.createWritable();
            await w.write(bytes);
            await w.close();
            w = null;
        } catch (e) {
            if (w) { try { await w.abort(); } catch (_) { /* 이미 닫힘 */ } }
            throw fail(writeErrorText(e));
        }
        return { folder: `${dir.name || ''}\\${subName}`, name };
    }
    async function forget() {
        dir = null;
        if (remember) { try { await remember.del(key); } catch (_) { /* 무시 */ } }
    }
    return {
        supportsFolder, restore, choose, grant, permission, exists, write, forget,
        get folderName() { return dir ? (dir.name || '') : ''; },
    };
}

/** 브라우저 다운로드(한 파일) — 올리지 못했을 때 담당자가 직접 옮기도록 */
export function downloadBytes(win, name, bytes, mime) {
    const doc = win.document;
    const url = win.URL.createObjectURL(new win.Blob([bytes], { type: mime || 'application/octet-stream' }));
    const a = doc.createElement('a');
    a.href = url;
    a.download = name;
    a.style.display = 'none';
    doc.body.appendChild(a);
    a.click();
    a.remove();
    win.setTimeout(() => win.URL.revokeObjectURL(url), 60000);
}

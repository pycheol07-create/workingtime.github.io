// === js/lib/ship-draft-read.js ===
// 출고요청 초안 — GIP 통합출고요청 xlsx 바이트 → {rows, heads, dateCols, expo, expoErr} (Python 초안.GIP읽기 와 같은 모양).
// 보안: GIP 의 '출고권장' 시트에는 원가 열이 있다 → 첫 시트와 '직진노출유지' 시트만 파싱한다(SheetJS opts.sheets).
//       읽은 값은 이 브라우저 안에서만 쓰고 어디에도 보내거나 저장하지 않는다. 필요한 열만 돌려준다.
// 날짜 칸은 'YYYY-MM-DD'(시각이 있으면 ' HH:MM') 글자 — Python 초안.칸값 과 같다(계약 시험 앱\출고요청초안\tests\test_JS계약.py).
// 순수 모듈(SheetJS X 는 넘겨받음).
import { normCell, FORMAT, NEVER_READ } from './ship-read.js?v=9772641941be-c8ccce98';
import { workbookParts } from './ship-write.js?v=d6fca35bc7c9-24966730';
import { s_, wantedCols, DATE_COL_RE, EXPO_SHEET, EXPO_NEED } from './ship-draft.js?v=d0619b86796d-1a6603bd';

/** 절대 파싱하지 않는 시트(원가 등, 정의는 ship-read) — 첫 시트가 이것이면 파일 모양이 바뀐 것으로 보고 멈춘다 */
export { NEVER_READ };
export const GIP_NAME_RE = /^GIP_통합출고요청_/;

const pad2 = (n) => String(n).padStart(2, '0');

/** 칸 → 값 (openpyxl read_only·data_only 와 같은 규칙, 날짜 서식 숫자는 날짜 글자) */
function cellValue(X, cell, date1904) {
    if (!cell) return null;
    if (cell.t === 'n' && typeof cell.v === 'number' && cell.z && X.SSF.is_date(cell.z)) {
        const p = X.SSF.parse_date_code(cell.v, { date1904 });
        if (p && p.y) {
            const day = `${p.y}-${pad2(p.m)}-${pad2(p.d)}`;
            return (p.H || p.M) ? `${day} ${pad2(p.H)}:${pad2(p.M)}` : day;
        }
    }
    const v = normCell(cell, FORMAT.XLSX, false);
    return v === '' ? null : v;                 // openpyxl 은 빈 글자 칸을 None 으로 읽는다(12/10 GIP 확인)
}

/** dense 시트 → 행 배열(빈 칸 null, 각 행 길이 = 실제 최대 열 수) */
function denseRows(X, ws, date1904) {
    const data = (ws && ws['!data']) || [];
    let width = 0;
    for (const row of data) if (row) width = Math.max(width, row.length);
    const out = [];
    for (let r = 0; r < data.length; r++) {
        const row = data[r] || [];
        const vals = new Array(width).fill(null);
        for (let c = 0; c < row.length; c++) vals[c] = cellValue(X, row[c], date1904);
        out.push(vals);
    }
    return out;
}

/** GIP 바이트 → 초안 입력. 열이 모자라면 rows 는 그대로 두고 계산 쪽(zikjinResult·ablyResult)이 멈춘다. */
export function readGip(X, bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const names = X.read(u8, { type: 'array', bookSheets: true }).SheetNames || [];
    if (!names.length) throw new Error('시트가 없는 파일입니다.');
    const first = names[0];
    if (NEVER_READ.includes(first)) throw new Error(`첫 시트가 '${first}' 입니다 — GIP 파일 모양이 바뀌었습니다. 담당자에게 알려 주세요.`);
    const want = [first];
    if (names.includes(EXPO_SHEET) && first !== EXPO_SHEET) want.push(EXPO_SHEET);
    const wb = X.read(u8, {
        type: 'array', sheets: want, dense: true, cellNF: true, cellDates: false,
        cellFormula: false, cellHTML: false, cellText: false, cellStyles: false,
    });
    if (want.some(n => NEVER_READ.includes(n)) || Object.keys(wb.Sheets).some(n => NEVER_READ.includes(n))) {
        throw new Error('읽으면 안 되는 시트를 읽었습니다.');   // 안전장치(일어나면 안 됨)
    }
    const date1904 = Boolean(wb.Workbook && wb.Workbook.WBProps && wb.Workbook.WBProps.date1904);

    const main = denseRows(X, wb.Sheets[first], date1904);
    const H = new Map();
    (main[0] || []).forEach((x, i) => {
        const k = s_(x);
        if (k && !H.has(k)) H.set(k, i);
    });
    const dateCols = [...H.keys()].filter(k => DATE_COL_RE.test(k)).slice(-4);
    const cols = wantedCols(dateCols);
    const rows = [];
    for (let r = 1; r < main.length; r++) {
        const src = main[r];
        const d = {};
        for (const c of cols) d[c] = H.has(c) && H.get(c) < src.length ? src[H.get(c)] : null;
        if (s_(d['어드민상품코드'])) rows.push(d);
    }

    let expo = null, expoErr = '';
    if (want.includes(EXPO_SHEET)) {
        const er = denseRows(X, wb.Sheets[EXPO_SHEET], date1904);
        const h2 = (er[0] || []).map(s_);
        const miss = EXPO_NEED.filter(c => !h2.includes(c));
        if (miss.length) {
            expoErr = `'${EXPO_SHEET}' 시트에 열이 없습니다: ${miss.join(', ')}`;
        } else {
            expo = [];
            for (let r = 1; r < er.length; r++) {
                const v = er[r];
                if (!v.length || !v.some(x => x !== null)) continue;
                const e = {};
                const n = Math.min(h2.length, v.length);
                for (let i = 0; i < n; i++) e[h2[i]] = v[i];       // 같은 머리글이면 뒤 칸이 이긴다(Python dict(zip))
                expo.push(e);
            }
        }
    }
    return { rows, heads: new Set(H.keys()), dateCols, expo, expoErr };
}

// SheetJS 0.20.3(0.18.5 도) 는 XML 문자 번호 &#128308; 처럼 0xFFFF 를 넘는 글자(이모지)를 아래 16비트만 남겨 깨뜨린다.
// GIP 는 openpyxl 이 글자를 이 번호로 적는다(상태 '🔴 긴급'·상품명 이모지). 읽을 시트·공유 문자열 XML 에서 그 번호만
// 대리 쌍 번호 두 개(&#55357;&#56628;)로 바꾼 뒤 읽는다(글자를 직접 넣으면 일부 칸이 깨짐 — 12/10 GIP 확인).
const ASTRAL_REF = /&#(?:x([0-9a-fA-F]+)|([0-9]+));/g;
function fixRefs(xml) {
    let changed = false;
    const out = xml.replace(ASTRAL_REF, (m, hx, dec) => {
        const cp = hx ? parseInt(hx, 16) : Number(dec);
        if (!(cp > 0xFFFF && cp <= 0x10FFFF)) return m;
        changed = true;
        const c = String.fromCodePoint(cp);           // 대리 쌍 두 번호로 — SheetJS 가 번호마다 글자 하나를 만들므로 그대로 이어진다
        return `&#${c.charCodeAt(0)};&#${c.charCodeAt(1)};`;
    });
    return changed ? out : null;
}

/** 이모지 번호를 바로잡은 바이트(고칠 게 없으면 원래 바이트). 첫 시트·노출유지 시트·공유 문자열만 본다. */
export async function fixAstralRefs(JSZip, bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let zip;
    try { zip = await JSZip.loadAsync(u8); } catch { return u8; }
    if (!zip.file('xl/workbook.xml') || !zip.file('xl/_rels/workbook.xml.rels')) return u8;
    const info = await workbookParts(zip);
    const parts = new Set();
    const want = info.sheets.filter((x, i) => (i === 0 || x.name === EXPO_SHEET) && !NEVER_READ.includes(x.name));
    for (const x of want) parts.add(x.part);
    if (info.sstPart) parts.add(info.sstPart);
    let any = false;
    for (const p of parts) {
        const f = zip.file(p);
        if (!f) continue;
        const fixed = fixRefs(await f.async('string'));
        if (fixed !== null) { zip.file(p, fixed, { createFolders: false }); any = true; }
    }
    return any ? zip.generateAsync({ type: 'uint8array', compression: 'STORE' }) : u8;
}

/** 화면·러너가 쓰는 입구 — 이모지 바로잡기 → readGip */
export async function readGipFile(X, JSZip, bytes) {
    return readGip(X, await fixAstralRefs(JSZip, bytes));
}

// === js/return-intake-xlsx.js — 교환반품 입고 이력 엑셀(송장·반품서 사진 넣기, 2026-12-22) ===
// 스캔 화면(js/return-intake.js)에 있던 하루치 엑셀(2026-12-16, 12-21 뺌)을 데이터 관리로 옮긴 것. 표·사진 자리는 js/lib/return-intake-stats.js periodSheet.
//   그림을 넣어야 해서 ExcelJS(누를 때만 받음 — SheetJS 무료판은 그림을 못 넣는다). 사진은 엑셀용 사본(_x)만 받는다.
//   못 받은 사진은 칸에 적고 파일은 만든다. 콘솔에는 오류 코드만(사진에 고객 이름·주소가 보일 수 있음).
import { withTimeout } from './ocr-engine.js?v=2b0a6caba7e6-83a247db';
import { xlsxBytes } from './return-photos.js?v=015fe03de627-4550aa86';
import { PIC_PAD, PIC_FAIL_TEXT, placePhotos, jpegSize, fetchAll } from './lib/return-intake.js?v=2c043b1bbca2-6e8da6ac';

const XL_URL = 'https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js';
const XL_SRI = 'sha384-Pqp51FUN2/qzfxZxBCtF0stpc9ONI6MYZpVqmo8m20SoaQCzf+arZvACkLkirlPz';   // js/ship.js 와 같은 판
const XL_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const PX_EMU = 9525;        // 엑셀 그림 자리 단위(1px)
let xlP = null;
function loadExcelJS() {
    if (window.ExcelJS) return Promise.resolve(window.ExcelJS);
    if (xlP) return xlP;
    xlP = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = XL_URL; s.integrity = XL_SRI; s.crossOrigin = 'anonymous'; s.referrerPolicy = 'no-referrer';
        s.onload = () => (window.ExcelJS ? resolve(window.ExcelJS) : reject(new Error('ExcelJS 없음')));
        s.onerror = () => { xlP = null; s.remove(); reject(new Error('ExcelJS 를 불러오지 못함')); };
        document.head.appendChild(s);
    });
    return xlP;
}
/** 엑셀에 넣을 사진 받기 → { out: [{ bytes, w, h } | null(못 받음)], stopped } — 연달아 실패하면 나머지는 그만둔다(lib fetchAll) */
const fetchPics = (pics, alive, onProg) => fetchAll(pics, async (p) => {
    try {
        const bytes = await xlsxBytes(p.id, p.name);
        const size = jpegSize(bytes);
        return size ? { bytes, ...size } : null;
    } catch (e) { console.warn('[교환반품 입고 이력] 엑셀 사진 받기 실패:', e && (e.code || e.message)); throw e; }
}, { skipErr: (e) => !!e && e.code === 'storage/object-not-found', alive, onProg });

function toBook(ExcelJS, sheet, got, placed) {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Sheet1');
    ws.columns = sheet.widths.map(w => ({ width: w + 0.83203125 }));   // 글자 수 + 칸 여백(옛 파일과 같은 폭)
    ws.addRow(sheet.aoa[0]);
    for (const r of sheet.aoa.slice(1)) {
        const row = ws.addRow(r.map(v => (v === '' ? null : v)));
        for (const c of sheet.textCols) row.getCell(c + 1).numFmt = '@';   // 송장번호는 글자 칸 — 엑셀이 숫자·날짜로 바꾸지 않게
    }
    for (const [r, pt] of placed.heights) {
        const row = ws.getRow(r + 1);
        row.height = pt;
        row.eachCell((c) => { c.alignment = { vertical: 'middle' }; });
    }
    for (const x of placed.fails) ws.getCell(x.row + 1, x.col + 1).value = PIC_FAIL_TEXT;
    for (const x of placed.images) {
        ws.addImage(wb.addImage({ buffer: got[x.i].bytes, extension: 'jpeg' }), {
            tl: { nativeCol: x.col, nativeColOff: PIC_PAD * PX_EMU, nativeRow: x.row, nativeRowOff: PIC_PAD * PX_EMU },
            ext: { width: x.w, height: x.h }, editAs: 'oneCell'   // 셀을 따라 움직인다
        });
    }
    return wb;
}
/**
 * periodSheet 결과 → 엑셀 파일 내려받기. → { images, fails, stopped } | null(그 사이 로그아웃·계정 바뀜 — 파일을 만들지 않음)
 *   onMsg(글) = 진행 안내, alive() = 아직 같은 계정·같은 화면인가
 */
export async function downloadIntakeXlsx(sheet, name, { onMsg = () => {}, alive = () => true } = {}) {
    const ExcelJS = await withTimeout(loadExcelJS(), 30000, '엑셀 도구 받기');
    const total = sheet.pics.length;
    if (total) onMsg(`사진 받는 중 0/${total}`);
    const { out: got, stopped } = await fetchPics(sheet.pics, alive, (n) => onMsg(`사진 받는 중 ${n}/${total}`));
    if (!alive()) return null;
    onMsg('엑셀 만드는 중…');
    const placed = placePhotos(sheet.pics, got);
    // 사진(JPEG)은 더 줄지 않는다 — 압축 없이 묶어 메모리·시간을 아낀다
    const buf = await toBook(ExcelJS, sheet, got, placed).xlsx.writeBuffer({ zip: { compression: total ? 'STORE' : 'DEFLATE' } });
    if (!alive()) return null;
    const url = URL.createObjectURL(new Blob([buf], { type: XL_TYPE }));
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return { images: placed.images.length, fails: placed.fails.length, stopped };
}

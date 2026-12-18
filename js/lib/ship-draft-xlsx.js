// === js/lib/ship-draft-xlsx.js ===
// 출고요청 초안 파일 쓰기 — 앱\출고요청초안\양식.py(채우기·표시트·기준시트·저장) 를 옮긴 것(2026-12-10, 웹이식_설계.md 4단계).
//   양식(assets/ship/초안_직진.xlsx·초안_에블.xlsx = 출고요청초안\양식\*.xlsx 바이트 사본, 머리글 + 빈 견본 1줄)을 JSZip 으로 열어
//   ship-write.rewriteXlsx 로 첫 시트 값을 채운다(견본 줄 서식을 줄마다 · 조건부서식·필터 범위를 데이터 끝까지).
//   뒤에 '초안 메모'·'뺀 상품'·'초안 기준' 시트를 붙이고, 메모가 있는 줄은 셀 메모(VML)를 단다(DRAFT_CELL_NOTES — Excel 에서 문제가 나면 false:
//   메모는 '초안 메모' 시트에만 남는다, 사용자 결정 ② 2026-12-10). 끝으로 색복원(applyFill)을 거친다.
// 규칙은 js/lib/ship-draft.js, GIP 읽기는 js/lib/ship-draft-read.js. JSZip·XLSX 는 넘겨받은 것으로만 쓴다(브라우저 CDN · node 공용).

import { rewriteXlsx, rewriteSheetXml, escXml, colName, decodeRef, cellXml, addApplyFill, ILLEGAL } from './ship-write.js?v=d6fca35bc7c9-24966730';
import { readGipFile } from './ship-draft-read.js?v=3acaf1db0a63-8ee8b35b';
import { PLATFORMS, DRAFT_RULES, backHeads, MEMO_SHEET_WIDTHS, OUT_SHEET_WIDTHS } from './ship-draft.js?v=d0619b86796d-1a6603bd';

/** 셀 메모를 다는지(사용자 결정 ②: 먼저 달아 보고, Excel 2019 에서 깨지면 false 로 — 그러면 '초안 메모' 시트만) */
export const DRAFT_CELL_NOTES = true;

/** 양식.py 종류 — 머리글 줄 수·머리(초안은 값을 열 순서로 넣으므로 다르면 멈춘다) */
export const TEMPLATE_SPEC = Object.freeze({
    zikjin: { headRows: 1, file: '초안_직진.xlsx',
        heads: ['지그재그\nSKU번호', '상품코드', '로케이션', '상품명', '옵션', '가용재고', '4일평균발주', '수량', '비고(등록사유)', '옵션id'] },
    ably: { headRows: 2, file: '초안_에블.xlsx',
        heads: ['패키지명', 'SKU번호', '상품바코드번호', '상품명', '옵션정보', '입고예정수량', '어드민\n상품코드', '상품명', '옵션', '가용재고', '4일평균발주', '로케이션'] },
});

const NS_MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const REL_WS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet';
const REL_CM = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments';
const REL_VML = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/vmlDrawing';
const CT_WS = 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml';
const CT_CM = 'application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml';
const CT_VML = 'application/vnd.openxmlformats-officedocument.vmlDrawing';
const FONT = '맑은 고딕';
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

const attrOf = (s, n) => { const m = new RegExp(`(?:^|\\s)${n}="([^"]*)"`).exec(s); return m ? m[1] : null; };
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 양식 머리글 확인(양식.머리확인) — 머리 줄 값과 열 수 */
export function checkTemplate(X, key, bytes) {
    const spec = TEMPLATE_SPEC[key];
    const wb = X.read(bytes, { type: 'array', sheetRows: spec.headRows + 1 });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const got = spec.heads.map((_, j) => { const c = ws[`${colName(j + 1)}${spec.headRows}`]; return c ? c.v : null; });
    const range = ws['!ref'] ? X.utils.decode_range(ws['!ref']) : null;
    const extra = ws[`${colName(spec.heads.length + 1)}${spec.headRows}`];
    if (JSON.stringify(got) !== JSON.stringify(spec.heads) || extra || (range && range.e.c + 1 > spec.heads.length)) {
        throw new Error(`${PLATFORMS[key].label} 양식 머리글이 예상과 다릅니다 — 양식(assets/ship/${spec.file})과 ship-draft-xlsx.js TEMPLATE_SPEC 을 같이 고쳐야 합니다.`);
    }
}

/** 첫 시트 견본 줄(머리 + 1) 의 칸 서식·행 속성 */
function sampleOf(sheetXml, row, ncol) {
    const m = new RegExp(`<row\\b([^>]*?)\\sr="${row}"([^>]*?)(/>|>([\\s\\S]*?)</row>)`).exec(sheetXml);
    const style = new Array(ncol).fill(null);
    let attrs = '';
    if (m) {
        attrs = (m[1] + m[2]).replace(/\s(spans|thickTop|thickBot)="[^"]*"/g, '');
        for (const c of (m[4] || '').matchAll(/<c\b([^>]*?)\/?>/g)) {
            const d = decodeRef(attrOf(c[1], 'r') || '');
            if (d && d.c <= ncol) style[d.c - 1] = attrOf(c[1], 's');
        }
    }
    return { style, attrs };
}

/** 조건부서식 범위를 데이터 줄(start~end)로 다시 건다(양식._조건부_옮기기). end < start 면 지운다 */
export function moveCondFormat(xml, start, end) {
    return xml.replace(/<conditionalFormatting\b[^>]*>[\s\S]*?<\/conditionalFormatting>/g, (blk) => {
        if (end < start) return '';
        return blk.replace(/^(<conditionalFormatting\b[^>]*?\ssqref=")([^"]*)(")/, (_, a, sq, c) => a + sq.trim().split(/\s+/).map(rg => {
            const [p, q] = rg.split(':');
            const d1 = decodeRef(p), d2 = decodeRef(q || p);
            return `${colName(d1.c)}${start}:${colName(d2.c)}${end}`;
        }).join(' ') + c);
    });
}

/** 필터 — 원본 필터가 데이터까지 덮었으면(직진) 데이터 끝까지, 머리글만이면(에블) 그대로. 반환 새 ref 또는 null */
function filterRef(sheetXml, headRows, end) {
    const m = /<autoFilter\b[^>]*?\sref="([^"]*)"/.exec(sheetXml);
    if (!m) return null;
    const [p, q] = m[1].split(':');
    const d1 = decodeRef(p), d2 = decodeRef(q || p);
    if (d2.r <= headRows) return null;
    return `${colName(d1.c)}${d1.r}:${colName(d2.c)}${Math.max(end, d1.r)}`;
}

const absRef = (ref) => ref.split(':').map(x => { const d = decodeRef(x); return `$${colName(d.c)}$${d.r}`; }).join(':');
const qName = (n) => `'${n.replace(/'/g, "''")}'`;

/** 통합 문서의 _xlnm._FilterDatabase(시트 번호 i) 를 ref 로 맞춘다 */
function setFilterName(wbXml, i, sheetName, ref) {
    const re = new RegExp(`<definedName\\b(?=[^>]*name="_xlnm\\._FilterDatabase")(?=[^>]*localSheetId="${i}")[^>]*>[^<]*</definedName>`);
    const el = `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${escXml(`${qName(sheetName)}!${absRef(ref)}`)}</definedName>`;
    if (re.test(wbXml)) return wbXml.replace(re, el);
    if (/<definedNames\s*\/>/.test(wbXml)) return wbXml.replace(/<definedNames\s*\/>/, `<definedNames>${el}</definedNames>`);
    if (/<\/definedNames>/.test(wbXml)) return wbXml.replace(/<\/definedNames>/, `${el}</definedNames>`);
    return wbXml.replace(/<\/sheets>/, `</sheets><definedNames>${el}</definedNames>`);
}

/** 뒤 시트용 글꼴·칸 서식 3개(머리 굵게 가운데 줄바꿈 · 본문 · 기준 항목 굵게) */
function addDraftStyles(styles) {
    const fm = /<fonts\b([^>]*?)(?:\/>|>([\s\S]*?)<\/fonts>)/.exec(styles);
    const xm = /<cellXfs\b([^>]*?)(?:\/>|>([\s\S]*?)<\/cellXfs>)/.exec(styles);
    if (!fm || !xm) throw new Error('양식 styles.xml 에 글꼴·칸 서식 목록이 없습니다.');
    const nFont = (fm[2] || '').match(/<font\b/g)?.length || 0;
    const nXf = (xm[2] || '').match(/<xf\b/g)?.length || 0;
    const fonts = `<font><name val="${FONT}"/><b val="1"/><sz val="10"/></font><font><name val="${FONT}"/><sz val="10"/></font>`;
    const xfs = `<xf numFmtId="0" fontId="${nFont}" fillId="0" borderId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>`
        + `<xf numFmtId="0" fontId="${nFont + 1}" fillId="0" borderId="0" applyFont="1"/>`
        + `<xf numFmtId="0" fontId="${nFont}" fillId="0" borderId="0" applyFont="1"/>`;
    const setCount = (open, n) => open.replace(/\scount="\d+"/, '') + ` count="${n}"`;
    let out = styles.replace(fm[0], `<fonts${setCount(fm[1], nFont + 2)}>${fm[2] || ''}${fonts}</fonts>`);
    const xm2 = /<cellXfs\b([^>]*?)(?:\/>|>([\s\S]*?)<\/cellXfs>)/.exec(out);
    out = out.replace(xm2[0], `<cellXfs${setCount(xm2[1], nXf + 3)}>${xm2[2] || ''}${xfs}</cellXfs>`);
    return { xml: out, head: nXf, body: nXf + 1, key: nXf + 2 };
}

function rowXml(r, vals, ncol, s) {
    let cells = '';
    for (let c = 1; c <= Math.max(ncol, vals.length); c++) {
        const v = c <= vals.length ? vals[c - 1] : null;
        cells += cellXml(`${colName(c)}${r}`, v === undefined ? null : v, c <= ncol ? String(s) : null);
    }
    return cells ? `<row r="${r}">${cells}</row>` : '';
}

/** 뒤쪽 참고 시트(양식.표시트) — 머리 굵게·틀 고정 A2·자료가 있으면 필터 */
export function tableSheetXml(heads, rows, widths, st) {
    const ncol = widths.length;
    const body = [rowXml(1, heads, ncol, st.head), ...rows.map((v, i) => rowXml(i + 2, v, ncol, st.body))].join('');
    const lastCol = Math.max(ncol, heads.length, ...rows.map(v => v.length));
    const dim = `A1:${colName(lastCol)}${rows.length + 1}`;
    const cols = widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');
    return {
        filter: rows.length ? dim : null,
        xml: `${XML_HEAD}<worksheet xmlns="${NS_MAIN}" xmlns:r="${NS_R}"><dimension ref="${dim}"/>`
            + '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>'
            + '<selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>'
            + `<sheetFormatPr defaultRowHeight="15"/><cols>${cols}</cols><sheetData>${body}</sheetData>`
            + (rows.length ? `<autoFilter ref="${dim}"/>` : '')
            + '<pageMargins left="0.75" right="0.75" top="1" bottom="1" header="0.5" footer="0.5"/></worksheet>',
    };
}

/** '초안 기준' 시트(양식.기준시트) — 항목 [[이름, 값]] */
export function criteriaSheetXml(items, st) {
    const body = items.map(([k, v], i) => `<row r="${i + 1}">${cellXml(`A${i + 1}`, k, String(st.key))}${cellXml(`B${i + 1}`, v ?? null, String(st.body))}</row>`).join('');
    return `${XML_HEAD}<worksheet xmlns="${NS_MAIN}" xmlns:r="${NS_R}"><dimension ref="A1:B${Math.max(items.length, 1)}"/>`
        + '<sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/>'
        + `<cols><col min="1" max="1" width="14" customWidth="1"/><col min="2" max="2" width="100" customWidth="1"/></cols><sheetData>${body}</sheetData>`
        + '<pageMargins left="0.75" right="0.75" top="1" bottom="1" header="0.5" footer="0.5"/></worksheet>';
}

/** 셀 메모 XML 두 개(comments·VML). notes: [{ r, c, text }] (1 기준) */
export function notesXml(notes) {
    const list = notes.map(n => {
        if (ILLEGAL.test(n.text)) throw new Error(`메모에 엑셀에 쓸 수 없는 글자가 있습니다 (${colName(n.c)}${n.r}).`);
        const sp = /^\s|\s$|\n/.test(n.text) ? ' xml:space="preserve"' : '';
        return `<comment ref="${colName(n.c)}${n.r}" authorId="0"><text><t${sp}>${escXml(n.text)}</t></text></comment>`;
    }).join('');
    const comments = `${XML_HEAD}<comments xmlns="${NS_MAIN}"><authors><author>초안</author></authors><commentList>${list}</commentList></comments>`;
    const blocks = Math.ceil((1025 + notes.length) / 1024) - 1;
    const idmap = Array.from({ length: blocks }, (_, i) => i + 1).join(',');
    const shapes = notes.map((n, i) => `<v:shape id="_x0000_s${1025 + i}" type="#_x0000_t202" style="position:absolute;margin-left:59.25pt;margin-top:1.5pt;width:240pt;height:67.5pt;z-index:${i + 1};visibility:hidden" fillcolor="#ffffe1" o:insetmode="auto">`
        + '<v:fill color2="#ffffe1"/><v:shadow on="t" color="black" obscured="t"/><v:path o:connecttype="none"/>'
        + '<v:textbox style="mso-direction-alt:auto"><div style="text-align:left"></div></v:textbox>'
        + `<x:ClientData ObjectType="Note"><x:MoveWithCells/><x:SizeWithCells/><x:AutoFill>False</x:AutoFill><x:Row>${n.r - 1}</x:Row><x:Column>${n.c - 1}</x:Column></x:ClientData></v:shape>`).join('');
    const vml = '<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">'
        + `<o:shapelayout v:ext="edit"><o:idmap v:ext="edit" data="${idmap}"/></o:shapelayout>`
        + '<v:shapetype id="_x0000_t202" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe"><v:stroke joinstyle="miter"/><v:path gradientshapeok="t" o:connecttype="rect"/></v:shapetype>'
        + shapes + '</xml>';
    return { comments, vml };
}

function freeName(zip, pattern) {
    for (let i = 1; ; i++) { const p = pattern.replace('#', i); if (!zip.file(p)) return p; }
}
function addOverride(ct, part, type) {
    if (new RegExp(`PartName="/${reEsc(part)}"`).test(ct.xml)) return;
    ct.xml = ct.xml.replace(/<\/Types>/, `<Override PartName="/${part}" ContentType="${type}"/></Types>`);
}
function newRelId(relsXml) {
    const used = new Set([...relsXml.matchAll(/\sId="([^"]*)"/g)].map(m => m[1]));
    for (let i = 1; ; i++) if (!used.has(`rId${i}`)) return `rId${i}`;
}

/** 첫 시트에 셀 메모 붙이기 */
function attachNotes(zip, info, ct, sheetPart, sheetXml, notes) {
    const { comments, vml } = notesXml(notes);
    const cmPart = freeName(zip, 'xl/comments#.xml');
    const vmlPart = freeName(zip, 'xl/drawings/vmlDrawing#.vml');
    zip.file(cmPart, comments, { createFolders: false });
    zip.file(vmlPart, vml, { createFolders: false });
    const i = sheetPart.lastIndexOf('/');
    const relsPart = `${sheetPart.slice(0, i)}/_rels/${sheetPart.slice(i + 1)}.rels`;
    const f = zip.file(relsPart);
    let rels = f ? null : `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`;
    return (async () => {
        if (rels === null) rels = await f.async('string');
        if (/<legacyDrawing\b/.test(sheetXml)) throw new Error('양식 첫 시트에 이미 메모·그림이 있습니다(지원하지 않는 양식).');
        const idC = newRelId(rels);
        rels = rels.replace(/<\/Relationships>/, `<Relationship Id="${idC}" Type="${REL_CM}" Target="/${cmPart}"/></Relationships>`);
        const idV = newRelId(rels);
        rels = rels.replace(/<\/Relationships>/, `<Relationship Id="${idV}" Type="${REL_VML}" Target="/${vmlPart}"/></Relationships>`);
        zip.file(relsPart, rels, { createFolders: false });
        addOverride(ct, cmPart, CT_CM);
        if (!/<Default\b[^>]*Extension="vml"/i.test(ct.xml)) ct.xml = ct.xml.replace(/(<Types\b[^>]*>)/, `$1<Default Extension="vml" ContentType="${CT_VML}"/>`);
        const el = `<legacyDrawing xmlns:r="${NS_R}" r:id="${idV}"/>`;
        const at = /<(legacyDrawingHF|picture|oleObjects|controls|webPublishItems|tableParts|extLst)\b|<\/worksheet>/.exec(sheetXml);
        return sheetXml.slice(0, at.index) + el + sheetXml.slice(at.index);
    })();
}

/** 뒤 시트 하나 붙이기 */
async function addSheet(zip, info, ct, name, xml, filter) {
    const part = freeName(zip, 'xl/worksheets/sheet#.xml');
    zip.file(part, xml, { createFolders: false });
    const id = newRelId(info.relsXml);
    info.relsXml = info.relsXml.replace(/<\/Relationships>/, `<Relationship Id="${id}" Type="${REL_WS}" Target="/${part}"/></Relationships>`);
    zip.file('xl/_rels/workbook.xml.rels', info.relsXml, { createFolders: false });
    const ids = [...info.wbXml.matchAll(/<sheet\b[^>]*\ssheetId="(\d+)"/g)].map(m => Number(m[1]));
    const sid = Math.max(0, ...ids) + 1;
    info.wbXml = info.wbXml.replace(/<\/sheets>/, `<sheet xmlns:r="${NS_R}" name="${escXml(name)}" sheetId="${sid}" state="visible" r:id="${id}"/></sheets>`);
    addOverride(ct, part, CT_WS);
    info.sheets.push({ name, part, kind: 'work' });
    if (filter) info.wbXml = setFilterName(info.wbXml, info.sheets.length - 1, name, filter);
}

/**
 * 한 플랫폼 초안 파일 바이트(초안._만들기한쪽 의 파일 부분).
 * r: ship-draft 결과(zikjinResult/ablyResult), key: 'zikjin'|'ably'
 * backSheets=false: 뒤 시트 3개(초안 메모·뺀 상품·초안 기준)와 그 서식을 붙이지 않는다 — 확정본(js/lib/ship-final.js, 2026-12-18)
 * @returns {Promise<{ bytes: Uint8Array, fileName: string, notes: number, fillFixed: number }>}
 */
export async function draftBytes({ X, JSZip, key, template, r, cellNotes = DRAFT_CELL_NOTES, backSheets = true }) {
    const P = PLATFORMS[key], spec = TEMPLATE_SPEC[key];
    checkTemplate(X, key, template);
    const ncol = spec.heads.length;
    const first = spec.headRows + 1;
    const end = first + r.lines.length - 1;
    const [memoHead, outHead] = backHeads(P.keyCol, P.stateCol, P.allocName);
    let sample = null, fillFixed = 0, notes = 0;
    const res = await rewriteXlsx(JSZip, template, [], {
        before: async (zip, info) => {
            const s = info.sheets[0];
            const sx = await zip.file(s.part).async('string');
            // 메모·필터 이름을 넣는 자리 계산이 이 요소들을 모른다 — 양식을 다시 만들 때 들어오면 멈춘다(Excel '복구' 방지, 리뷰 2026-12-10)
            if (/<extLst\b|<x14:/.test(sx) || /<externalReferences\b|<functionGroups\b/.test(info.wbXml)) {
                throw new Error(`${P.label} 양식에 지원하지 않는 요소(확장 서식·외부 참조)가 있습니다 — 양식을 다시 만들어야 합니다.`);
            }
            sample = sampleOf(sx, first, ncol);
        },
        after: async (zip, info, ct) => {
            const s = info.sheets[0];
            let xml = await zip.file(s.part).async('string');
            xml = rewriteSheetXml(xml, { keepUpTo: spec.headRows, rows: r.lines, styleRow: sample.style, newRowAttrs: sample.attrs, clearCols: Infinity });
            if (!r.lines.length) {   // 양식.채우기 delete_rows(견본, 1) 처럼 견본 줄 서식 칸도 남기지 않는다
                xml = xml.replace(new RegExp(`<row\\b([^>]*?)\\sr="${first}"([^>]*?)(?:/>|>[\\s\\S]*?</row>)`), (m, a, b) => `<row r="${first}"${(a + b).replace(/\s(spans|thickTop|thickBot)="[^"]*"/g, '')}/>`);
            }
            xml = moveCondFormat(xml, first, end);
            const fr = filterRef(xml, spec.headRows, end);
            if (fr) {
                xml = xml.replace(/(<autoFilter\b[^>]*?\sref=")[^"]*(")/, `$1${fr}$2`);
                info.wbXml = setFilterName(info.wbXml, 0, s.name, fr);
            }
            const list = [];
            if (cellNotes) r.memos.forEach((m, i) => { if (m) list.push({ r: first + i, c: P.noteCol, text: m }); });
            if (list.length) xml = await attachNotes(zip, info, ct, s.part, xml, list);
            notes = list.length;
            zip.file(s.part, xml, { createFolders: false });
            const stPath = 'xl/styles.xml';
            let stXml = await zip.file(stPath).async('string');
            if (backSheets) {
                const st = addDraftStyles(stXml);
                stXml = st.xml;
                const memo = tableSheetXml(memoHead, r.memoRows, MEMO_SHEET_WIDTHS, st);
                await addSheet(zip, info, ct, '초안 메모', memo.xml, memo.filter);
                const out = tableSheetXml(outHead, r.outRows, OUT_SHEET_WIDTHS, st);
                await addSheet(zip, info, ct, '뺀 상품', out.xml, out.filter);
                await addSheet(zip, info, ct, '초안 기준', criteriaSheetXml(r.criteria, st), null);
            }
            const fx = addApplyFill(stXml);
            fillFixed = fx.n;
            zip.file(stPath, fx.xml, { createFolders: false });
        },
    });
    return { bytes: res.bytes, fileName: `${r.fileHead}.xlsx`, notes, fillFixed };
}

/**
 * GIP 한 파일 → 두 초안(초안.두개만들기). 한쪽이 실패해도 다른 쪽은 만든다.
 * templates: { zikjin: Uint8Array, ably: Uint8Array }, now: { y, m, d, H, M }
 * @returns {Promise<{ results: { zikjin: {error}|{fileName, bytes, 담기, 뺌, notes}, ably: … } }>}
 */
export async function makeDrafts({ X, JSZip, bytes, gipName, now, templates, rules = DRAFT_RULES, cellNotes = DRAFT_CELL_NOTES, only = null }) {
    const gipD = await readGipFile(X, JSZip, bytes);
    const results = {};
    for (const key of Object.keys(PLATFORMS)) {
        if (only && !only.includes(key)) continue;
        try {
            const r = PLATFORMS[key].result(gipName, gipD, rules[key], now);
            const f = await draftBytes({ X, JSZip, key, template: templates[key], r, cellNotes });
            results[key] = { fileName: f.fileName, bytes: f.bytes, 담기: r.담기.length, 뺌: r.뺌.length, notes: f.notes, fillFixed: f.fillFixed,
                qty: r.담기.reduce((a, x) => a + (Number(x.수량) || 0), 0), warn: r.memos.filter(m => m && m.includes('⚠')).length };
        } catch (e) {
            results[key] = { error: e && e.message ? e.message : String(e) };
        }
    }
    return { results };
}

/** 같은 이름이 있으면 _2, _3 …(양식.저장) — exists(name) → boolean|Promise */
export async function freeFileName(name, exists) {
    if (!(await exists(name))) return name;
    const base = name.replace(/\.xlsx$/i, '');
    for (let i = 2; ; i++) { const n = `${base}_${i}.xlsx`; if (!(await exists(n))) return n; }
}

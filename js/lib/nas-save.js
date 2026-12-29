// === js/lib/nas-save.js ===
// 교환반품 입고 이력 [NAS 업로드] — 단추 상태·안내 글 판정(순수 함수, 2026-12-29). 화면은 js/return-nas-save.js, 올리는 것은 앱\반품입고저장\저장.py --요청확인.
//   req = {at, from, to}(누른 시각·기간) · st = {reqAt, at, ok, warn, msg}(PC 가 쓴 결과). 시험 tests/nas-save.test.js

export const NAS_WAIT_MS = 4 * 60000;   // 사무실 PC 는 1분마다 본다 — 이만큼 답이 없으면 꺼진 것으로 보고 다시 누를 수 있게

const md = (d) => `${Number(String(d).slice(5, 7))}/${Number(String(d).slice(8, 10))}`;
export const rangeText = (from, to) => (from === to ? md(from) : `${md(from)} ~ ${md(to)}`);

/** 아직 답을 못 받은 요청인가 */
export const waiting = (req, st) => !!(req && req.at && (!st || st.reqAt < req.at));
/** 지금 올리는 중으로 보고 새 요청을 막을까 */
export const blocked = (req, st, now) => waiting(req, st) && now - req.at < NAS_WAIT_MS;

/** 새 요청의 기간 — 답을 못 받은 앞 요청(PC 가 꺼짐)이 있으면 합친다. 문서가 하나라 덮으면 앞 기간이 말없이 빠진다 */
export const mergeRange = (req, st, from, to) => (waiting(req, st) && req.from && req.to
    ? { from: req.from < from ? req.from : from, to: req.to > to ? req.to : to } : { from, to });

export function nasView({ req, st, readErr, sending }, now) {
    if (readErr) return { busy: false, text: 'NAS 업로드 상태를 읽지 못했습니다. 새로고침해 주세요.', tone: 'warn' };
    if (sending) return { busy: true, text: '요청하는 중입니다.', tone: '' };
    if (blocked(req, st, now)) return { busy: true, text: `${rangeText(req.from, req.to)} 기록을 NAS에 올리는 중입니다. 1~2분 걸립니다. 이 화면을 닫아도 됩니다.`, tone: '' };
    if (waiting(req, st)) return { busy: false, text: `${rangeText(req.from, req.to)} 기록을 아직 올리지 못했습니다. 사무실 PC가 켜져 있는지 확인해 주세요(켜지면 이어서 올립니다).`, tone: 'risk' };
    if (!st) return { busy: false, text: '', tone: '' };
    const d = new Date(st.at + 9 * 3600000).toISOString(), when = `${d.slice(5, 7)}/${d.slice(8, 10)} ${d.slice(11, 16)}`;
    return st.ok ? { busy: false, text: `${when} NAS 업로드 · ${st.msg}`, tone: st.warn ? 'warn' : '' } : { busy: false, text: `${when} NAS에 올리지 못함 · ${st.msg}`, tone: 'risk' };
}

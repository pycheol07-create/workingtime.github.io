// === js/lib/camera-session.js ===
// 설명: 카메라 바코드 스캐너 한 벌(html5-qrcode) — 켜기·끄기와 '폰 화면이 꺼졌다 켜지면 검은 화면으로 멈추는 것' 되살리기(2026-12-17).
//   폰이 잠기면 운영체제가 카메라를 끊는다(트랙 ended·muted 또는 영상만 멈춤). 라이브러리는 이를 모르고 '켜짐' 으로 남아 검은 화면이 됐다.
//   · 화면이 꺼지면 카메라를 바로 놓고, 켜지면 새로 연다(잠깐 실패하면 두 번 더). 화면 신호 없이 끊긴 것은 2초마다 보고 새로 연다.
//   · 끝내 안 되면 onOff 로 알린다 — 부르는 화면은 단추를 [스캔] 으로 되돌려 사람이 다시 누를 수 있게 한다(검은 화면으로 두지 않는다).
//   · 켤 때마다 reader 안에 새 칸을 만든다 — 늦게 끝난 옛 카메라 정리(clear 는 칸을 통째로 비운다)가 새 화면을 지우지 않게.
//   쓰는 곳: scan.html · js/return-intake.js · js/return-defect.js · js/supplies-io.js · js/inspection-media.js
//   시험: tests/camera-session.test.js · tools/scanner-wake-check.py

export const WAKE_MS = 300;                 // 화면이 켜진 뒤 여는 때까지(바로 열면 아직 카메라를 안 준다)
export const RETRY_MS = [600, 1500];        // 되살리다 실패하면 다시 해 보는 간격
export const WATCH_MS = 2000;               // 살아 있는지 보는 간격
export const STUCK_MS = 8000;               // 켜는 중에 화면이 꺼졌던 카메라를 기다려 주는 시간
export const STUCK_REOPEN_MS = 15000;       // 되살리는 중 성공도 실패도 안 오는 카메라를 기다려 주는 시간(권한을 다시 묻는 폰이 있어 넉넉히)
export const REOPEN_MAX = 3;                // 감시로 다시 여는 것은 1분에 이만큼까지(계속 죽는 카메라로 끝없이 돌지 않게)
const REOPEN_WINDOW = 60000;

let boxNo = 0;
const trackOf = (video) => { const s = video && video.srcObject; return (s && s.getVideoTracks && s.getVideoTracks()[0]) || null; };
const isDenied = (e) => /NotAllowed|Permission/i.test(String((e && e.name) || '') + ' ' + String((e && e.message) || e || ''));

/**
 * @param {object} o
 *   reader       카메라 화면을 넣을 칸 id(빈 div)
 *   lib          () => Promise<Html5Qrcode 클래스>
 *   options      () => Html5Qrcode 둘째 인자(없어도 됨 — 라이브러리를 받은 뒤 부른다)
 *   constraints·config  start() 에 그대로
 *   onText(글자)
 *   onLive(inst) 카메라가 켜질 때마다(되살린 것 포함) · onDown() 카메라를 놓을 때마다
 *   onOff(why, err)  스스로 꺼짐. why = 'lib' 도구를 못 받음 · 'start' 누른 카메라가 안 켜짐 · 'lost' 되살리지 못함 · 'gone' 칸이 안 보임(창을 닫음) · 'denied' allow 가 막음
 *   hold()       참이면 지금은 되살리지 않고 미룬다(알림창이 떠 있는 동안) — 풀리면 poke()
 *   allow()      거짓이면 되살리지 않고 끈다(그 사이 권한이 빠짐)
 *   env          시험용 { doc, win, now, setTimeout, clearTimeout, setInterval, clearInterval }
 * @returns {{ start():void, stop():Promise<void>, poke():void, wanted():boolean, live():boolean, inst():object|null }}
 */
export function cameraSession(o) {
    const env = o.env || {};
    const doc = env.doc || document, win = env.win || window;
    const now = env.now || (() => Date.now());
    const later = env.setTimeout || ((f, ms) => setTimeout(f, ms)), noLater = env.clearTimeout || ((t) => clearTimeout(t));
    const every = env.setInterval || ((f, ms) => setInterval(f, ms)), noEvery = env.clearInterval || ((t) => clearInterval(t));

    let want = false;        // 사람이 켜 둔 상태인가
    let cur = null;          // { inst, box, first, live, hid, at, lastT, bad } — 지금 카메라(켜는 중 포함)
    let timer = null;        // 예약된 '다시 열기'
    let watch = null;
    let tries = 0;           // 이번 되살리기에서 실패한 횟수
    let reopens = [];        // 감시가 다시 연 시각들
    let resting = false;     // 폰 카메라·앨범(파일 고르기)이 떠 있는 중 — 그쪽 카메라를 빼앗지 않는다
    let hiddenN = 0;         // 칸이 안 보인 감시 횟수
    let seq = 0;             // 열기 번호 — 도구를 받는 사이 껐다 켜면 앞의 열기는 버린다
    let loadingN = 0;        // 도구(라이브러리)를 받는 중인 열기 수 — 그동안 감시가 겹쳐 열지 않게
    const loading = () => loadingN > 0;

    const readerEl = () => doc.getElementById(o.reader);
    const shown = () => { const r = readerEl(); return !!r && r.getClientRects().length > 0; };
    const held = () => !!(o.hold && o.hold());
    const unplan = () => { if (timer !== null) { noLater(timer); timer = null; } };
    const plan = (ms) => { unplan(); timer = later(() => { timer = null; reopen(); }, ms); };

    /** 카메라 하나를 놓는다 — 트랙을 먼저 직접 끄고(라이브러리 stop 이 안 끝나도 카메라는 꺼지게) 그 칸만 뗀다 */
    function drop(me) {
        if (!me) return;
        const video = me.box.querySelector('video');
        const stream = video && video.srcObject;
        if (stream && stream.getTracks) stream.getTracks().forEach(t => { try { t.stop(); } catch (_) { /* 이미 꺼짐 */ } });
        try { Promise.resolve(me.inst.stop()).catch(() => { /* 이미 멈춤 */ }); } catch (_) { /* 켜는 중 — 켜지면 open 이 다시 놓는다 */ }
        me.box.remove();
    }
    function dropCur() {
        const me = cur;
        cur = null;
        if (!me) return;
        drop(me);
        if (o.onDown) o.onDown();
    }

    async function open(first) {
        dropCur();
        let Lib;
        const mine = ++seq;
        loadingN++;
        try { Lib = await o.lib(); } catch (e) { if (want && mine === seq) off(first ? 'lib' : 'lost', e); return; } finally { loadingN--; }
        if (!want || mine !== seq || doc.hidden) return;            // 받는 사이 껐거나 화면이 꺼졌다(켜지면 onVis 가 연다)
        const reader = readerEl();
        if (!reader) { off('gone'); return; }
        reader.textContent = '';
        const box = doc.createElement('div');
        box.id = `${o.reader}-cam${++boxNo}`;
        box.style.width = '100%';
        box.style.height = '100%';
        reader.appendChild(box);
        const me = { inst: null, box, first, live: false, hid: false, at: now(), lastT: -1, bad: 0 };
        cur = me;
        try {
            me.inst = new Lib(box.id, o.options ? o.options() : undefined);
            await me.inst.start(o.constraints, o.config, (text) => { if (want && cur === me) o.onText(text); }, () => { /* 이번 장면에는 바코드 없음 */ });
        } catch (e) {
            if (cur !== me) { drop(me); return; }                   // 그새 껐거나 새로 열었다
            dropCur();
            if (first) { off('start', e); return; }
            if (isDenied(e) || tries >= RETRY_MS.length) { off('lost', e); return; }
            plan(RETRY_MS[tries++]);
            return;
        }
        if (cur !== me) { drop(me); return; }                       // 늦게 켜진 옛 카메라
        me.live = true;
        if (doc.hidden) { dropCur(); return; }                      // 켜는 사이 화면이 꺼졌다 — 보일 때 다시
        const track = trackOf(box.querySelector('video'));
        if (track && track.addEventListener) track.addEventListener('ended', () => { if (cur === me) check(); });
        if (o.onLive) o.onLive(me.inst);
    }

    /** 되살리기 — 지금 열어도 되는 때인지 보고 연다 */
    function reopen() {
        if (!want || doc.hidden || resting || held()) return;       // 다음 신호(보임·파일 고름·poke·감시)에 다시
        if (!shown()) { off('gone'); return; }
        if (o.allow && !o.allow()) { off('denied'); return; }
        open(false);
    }
    function watchReopen() {
        reopens = reopens.filter(t => now() - t < REOPEN_WINDOW);
        if (reopens.length >= REOPEN_MAX) { off('lost'); return; }
        reopens.push(now());
        tries = 0;
        reopen();
    }
    /** 지금 카메라가 살아 있는가 — 'ok' | 'dead'(끊김) | 'doubt'(멈춘 듯 — 두 번 이어지면 끊김으로) */
    function health(me) {
        const video = me.box.querySelector('video');
        const track = trackOf(video);
        if (!track || track.readyState === 'ended') return 'dead';
        const t = video.currentTime, moved = t !== me.lastT;
        me.lastT = t;
        return track.muted || video.paused || !moved ? 'doubt' : 'ok';
    }
    function check() {
        if (!want || doc.hidden || resting || timer !== null || held()) return;
        if (!shown()) { if (++hiddenN >= 2) off('gone'); return; }  // 스캐너를 켠 채 창을 닫았다
        hiddenN = 0;
        if (!cur) { if (!loading()) reopen(); return; }
        if (!cur.live) {                                            // 켜는 중 — 사람이 막 켰으면 권한 창을 보고 있을 수 있어 화면이 꺼졌던 때만 다시
            if (now() - cur.at > (cur.hid ? STUCK_MS : cur.first ? Infinity : STUCK_REOPEN_MS)) watchReopen();
            return;
        }
        const h = health(cur);
        cur.bad = h === 'ok' ? 0 : cur.bad + 1;
        if (h === 'ok') tries = 0;
        if (h === 'dead' || cur.bad >= 2) watchReopen();
    }
    function onVis() {
        if (!want) return;
        if (doc.hidden) {
            unplan();
            if (cur && !cur.live) cur.hid = true;                   // 켜는 중이면 그대로(권한 창이 화면을 가리는 기기에서 끝없이 되묻지 않게)
            else dropCur();
            return;
        }
        if (cur && !cur.live) cur.at = now();
        if (resting || cur || loading()) return;
        tries = 0;
        plan(WAKE_MS);
    }
    const onShow = (e) => { if (e.persisted) onVis(); };
    const isFile = (e) => { const t = e.target; return !!(t && t.matches && t.matches('input[type=file]')); };
    const onClick = (e) => { if (isFile(e)) resting = true; };
    function wakeRest() {
        if (!resting) return;
        resting = false;
        if (!want || doc.hidden) return;
        if (!cur && !loading()) { tries = 0; plan(WAKE_MS); }
        else if (cur && cur.live) { const t = trackOf(cur.box.querySelector('video')); if (!t || t.readyState === 'ended' || t.muted) { tries = 0; dropCur(); plan(WAKE_MS); } }
    }
    const onPicked = (e) => { if (isFile(e)) wakeRest(); };

    function listen(on) {
        const f = on ? 'addEventListener' : 'removeEventListener';
        doc[f]('visibilitychange', onVis);
        win[f]('pageshow', onShow);
        doc[f]('click', onClick, true);
        doc[f]('change', onPicked, true);
        doc[f]('cancel', onPicked, true);
        doc[f]('pointerdown', wakeRest, true);                      // 취소 신호가 없는 폰 — 화면을 다시 만지면
        if (on) watch = every(check, WATCH_MS); else { noEvery(watch); watch = null; }
    }
    function end() {
        if (!want) return false;
        want = false;
        seq++;
        unplan();
        listen(false);
        dropCur();
        return true;
    }
    function off(why, err) { if (end() && o.onOff) o.onOff(why, err); }

    return {
        start() {
            if (want) return;
            want = true; resting = false; tries = 0; reopens = []; hiddenN = 0;
            listen(true);
            open(true);
        },
        stop() { end(); return Promise.resolve(); },
        /** hold 가 풀렸다 — 미뤄 둔 되살리기를 지금 */
        poke() { if (want && !cur && timer === null && !loading()) reopen(); },
        wanted: () => want,
        live: () => !!(cur && cur.live),
        inst: () => (cur && cur.live ? cur.inst : null)
    };
}

/** 되살리지 못했을 때 안내(화면마다 같은 말) */
export const LOST_TEXT = '화면이 꺼진 동안 카메라가 멈춰 다시 켜지 못했습니다. [스캔]을 다시 눌러 주세요.';

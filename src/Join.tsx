// Customer check-in from their own phone (QR at the counter -> ?join).
// Step 1 ID number (ת"ז), step 2 who is coming (saved names for a returning customer, or new names), step 3 "go to the cashier".
// The ID number itself is never stored: the database keeps only a salted fingerprint of it (see docs/checkin-id.sql).
import React, { useEffect, useRef, useState } from 'react';
import qrcode from 'qrcode-generator';
import * as Cloud from './cloud';
import * as L from './logic';

// The customer's own check-in on this phone, kept for the day: reopening ?join shows the personal area.
const ME_KEY = 'dankart.join.me.v1';
type Me = { cid: number; name: string; until: number; ticket?: boolean };
function readMe(): Me | null { try { const m = JSON.parse(localStorage.getItem(ME_KEY) || 'null') as Me | null; return m && m.until > Date.now() ? m : null; } catch { return null; } }
// The name typed last time on this phone: next visit it is already filled in (one tap).
const NAME_KEY = 'dankart.join.name.v1';
const lastName = () => { try { return localStorage.getItem(NAME_KEY) || ''; } catch { return ''; } };
/** Ticket number from the address (?t=123, for tickets whose QR is a link to this page) or from a scanned link. */
export function ticketOf(raw: string | null): string {
    if (!raw) return '';
    const v = raw.trim();
    try { const u = new URL(v); const t = u.searchParams.get('t'); if (t) return t.trim(); } catch { /* not a link */ }
    return v;
}
function saveMe(m: Me | null) { try { if (m) localStorage.setItem(ME_KEY, JSON.stringify(m)); else localStorage.removeItem(ME_KEY); } catch { /* memory only */ } }

const LOGO_SRC = 'dan-karting-logo.jpg';
function JoinLogo() {
    const [ok, setOk] = useState(true);
    return ok ? <img className="join-logo" src={LOGO_SRC} alt="Dan Karting" onError={() => setOk(false)} /> : <div className="join-word">DAN KARTING</div>;
}

type Step = 'scan' | 'name' | 'done' | 'id' | 'who' | 'me' | 'hist';

export function JoinPage() {
    const [me, setMe] = useState<Me | null>(() => readMe());
    const idMode = new URLSearchParams(location.search).has('id'); // old ID-number check-in and history: ?join&id
    const urlTicket = ticketOf(new URLSearchParams(location.search).get('t'));
    const [step, setStep] = useState<Step>(() => { const m = readMe(); if (urlTicket && !idMode) return 'name'; return m ? (m.ticket ? 'done' as Step : idMode ? 'me' : 'scan') : idMode ? 'id' : 'scan'; });
    const [code, setCode] = useState(urlTicket);
    const [tname, setTname] = useState(() => lastName());
    const [tz, setTz] = useState('');
    const [saved, setSaved] = useState<string[]>([]);
    const [pick, setPick] = useState<boolean[]>([]);
    const [fresh, setFresh] = useState<string[]>(['']);
    const [minutes, setMinutes] = useState(10);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState('');
    const [sent, setSent] = useState<string[]>([]);
    const [hist, setHist] = useState<Cloud.MyRides | null>(null);
    const idRef = useRef<HTMLInputElement>(null);
    useEffect(() => { idRef.current?.focus(); }, []);

    const reset = () => { setStep(idMode ? 'id' : 'scan'); setTname(lastName()); setCode(''); setTz(''); setSaved([]); setPick([]); setFresh(['']); setMinutes(10); setErr(''); setSent([]); setHist(null); };
    // Customers' area: best lap and rides by ID number. The number stays in this page's memory only (gone on reload).
    const openHist = async () => {
        if (!Cloud.validTz(tz)) { setErr('מספר תעודת הזהות לא תקין. בדקו את כל 9 הספרות.'); return; }
        setBusy(true); setErr('');
        const r = await Cloud.myRides(tz);
        setBusy(false);
        if (typeof r === 'string') { setErr(r); return; }
        setHist(r); setStep('hist');
    };

    const next = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!Cloud.validTz(tz)) { setErr('מספר תעודת הזהות לא תקין. בדקו את כל 9 הספרות.'); return; }
        setBusy(true); setErr('');
        const names = await Cloud.checkinLookupId(tz);
        setBusy(false);
        if (names === null) { setErr('אין חיבור כרגע. נסו שוב או פנו לקופה.'); return; }
        setSaved(names.slice(0, 1)); setPick(names.length ? [true] : []); setFresh(names.length ? [] : ['']); setStep('who');
    };
    const typed = fresh.map(f => f.trim()).filter(Boolean);
    const coming = [...saved.filter((_, i) => pick[i]), ...typed];
    const submit = async () => {
        if (coming.length === 0) { setErr(saved.length ? 'סמנו מי מגיע או הוסיפו שם' : 'כתבו את השם שלכם'); return; }
        setBusy(true); setErr('');
        const m = await Cloud.checkinSubmitId(tz, pick.map((p, i) => (p ? i + 1 : 0)).filter(Boolean), typed, minutes);
        setBusy(false);
        if (typeof m === 'string') { setErr(m); return; }
        const mine = { cid: m.id, name: coming[0], until: Date.now() + 12 * 3600_000 };
        saveMe(mine); setMe(mine); setSent(coming); setStep('me');
    };

    const sendTicket = async (c: string, n: string) => {
        setBusy(true); setErr('');
        const r = await Cloud.ticketJoin(c, n.trim());
        setBusy(false);
        if (typeof r === 'string') { setErr(r); setCode(''); setStep('scan'); return; }
        try { localStorage.setItem(NAME_KEY, n.trim()); } catch { /* fine */ }
        if (urlTicket) history.replaceState(null, '', location.pathname + '?join');
        const mine = { cid: -r.id, name: n.trim(), until: Date.now() + 12 * 3600_000, ticket: true };
        saveMe(mine); setMe(mine); setStep('done');
    };

    return <div className="dk join" dir="rtl">
        <JoinLogo />
        {step === 'scan' && <div className="join-card tj">
            <div className="tj-steps" aria-hidden="true"><i className="on">1</i><b /><i>2</i></div>
            <h1 className="tj-big">📷 סרקו את הכרטיס</h1>
            <p className="tj-hint">שימו את הקוד שעל הכרטיס בתוך המסגרת</p>
            {err && <p className="err" role="alert">{err}</p>}
            {!busy && <TicketScanner onCode={c => { setErr(''); setCode(ticketOf(c)); setStep('name'); }} />}
            <a className="tj-board ghost" href={location.pathname}>📺 לצפייה בלוח הזמנים החי</a>
        </div>}

        {step === 'name' && <form className="join-card tj" onSubmit={e => { e.preventDefault(); if (!tname.trim()) { setErr('כתבו את השם שלכם'); return; } void sendTicket(code, tname); }}>
            <div className="tj-steps" aria-hidden="true"><i className="done">✓</i><b className="on" /><i className="on">2</i></div>
            <h1 className="tj-big">✍️ איך קוראים לך?</h1>
            <input className="inp join-name tj-name" value={tname} maxLength={24} placeholder="השם שלך" aria-label="השם שלך" autoFocus enterKeyHint="go"
                onChange={e => { setErr(''); setTname(e.target.value); }} />
            {err && <p className="err" role="alert">{err}</p>}
            <button type="submit" className="kb primary join-go tj-go" disabled={busy || !tname.trim()}>{busy ? 'רושם…' : '🏁 יאללה!'}</button>
            <button type="button" className="join-link" onClick={() => { setCode(''); setErr(''); setStep('scan'); }}>סריקה מחדש</button>
        </form>}

        {step === 'done' && me && <TicketDone me={me} onAgain={() => { saveMe(null); setMe(null); reset(); }} />}

        {step === 'id' && <form className="join-card" onSubmit={next}>
            <h1>הרשמה למקצה</h1>
            <p className="join-sub">הקלידו מספר תעודת זהות. לקוחות חוזרים מזוהים לבד.</p>
            <label className="field"><span className="flabel">תעודת זהות</span>
                <input ref={idRef} className="inp join-phone" type="text" inputMode="numeric" autoComplete="off" dir="ltr" placeholder="ת״ז" maxLength={9}
                    value={tz} onChange={e => { setErr(''); setTz(e.target.value.replace(/\D/g, '').slice(0, 9)); }} />
            </label>
            {err && <p className="err" role="alert">{err}</p>}
            <button type="submit" className="kb primary join-go" disabled={busy}>{busy ? 'בודק…' : 'הרשמה למקצה'}</button>
            <button type="button" className="kb ghost join-go join-hist-btn" disabled={busy} onClick={() => void openHist()}>🏆 הזמנים וההיסטוריה שלי</button>
            <p className="join-small">מספר הזהות לא נשמר אצלנו, רק משמש לזהות אתכם בפעם הבאה.</p>
        </form>}

        {step === 'who' && <div className="join-card">
            <h1>{saved.length ? `שלום ${saved[0].split(' ')[0]}! 👋` : 'ברוכים הבאים!'}</h1>
            {saved.length > 0
                ? <p className="join-names">{saved[0]}</p>
                : <>
                    <p className="join-sub">כתבו את השם שלכם. בפעם הבאה נזהה אתכם לפי תעודת הזהות.</p>
                    <input className="inp join-name" value={fresh[0] ?? ''} maxLength={24} placeholder="שם מלא" aria-label="שם מלא" autoFocus
                        onChange={e => { setErr(''); setFresh([e.target.value]); }} />
                </>}
            <div className="join-min"><span className="flabel">אורך המקצה</span>
                <div className="chips" role="radiogroup" aria-label="אורך המקצה">
                    {[10, 20].map(m => <button key={m} type="button" role="radio" aria-checked={minutes === m} className={`chip join-chip${minutes === m ? ' sel' : ''}`} onClick={() => setMinutes(m)}>{m} דקות</button>)}
                </div>
            </div>
            {err && <p className="err" role="alert">{err}</p>}
            <button type="button" className="kb primary join-go" disabled={busy} onClick={() => void submit()}>{busy ? 'שולח…' : 'שליחה'}</button>
            <button type="button" className="kb ghost sm" onClick={reset}>{saved.length ? 'זה לא אני' : 'חזרה'}</button>
        </div>}

        {step === 'me' && me && <MyArea me={me} fresh={sent.length > 0} onLeave={() => { saveMe(null); setMe(null); reset(); }}
            onHist={tz ? () => void openHist() : () => { setStep('id'); setErr(''); }} />}

        {step === 'hist' && hist && <MyHistory h={hist} onBack={() => { if (me) setStep('me'); else reset(); }} onOut={reset} />}
    </div>;
}

const fmtLap = (ms: number | null) => (ms == null ? '—' : L.fmt(ms));

/** Personal area: where I stand now (follows the public board live), then a way to the customers' area. */
function MyArea({ me, fresh, onLeave, onHist }: { me: Me; fresh: boolean; onLeave: () => void; onHist: () => void }) {
    const [board, setBoard] = useState<Cloud.BoardPayload | null>(null);
    useEffect(() => { void Cloud.fetchBoard().then(p => { if (p) setBoard(p); }); return Cloud.subscribeBoard(setBoard); }, []);
    const st = board ? L.myStatus(board.core, board.hist ?? [], me.cid) : null;
    const first = me.name.split(' ')[0];
    const view: Record<L.MyStatus['kind'], { icon: string; title: string; sub: string; tone: string }> = {
        pending: { icon: '💳', title: 'ממתינים לתשלום', sub: 'גשו לקופה. אחרי התשלום תיכנסו לתור למקצה.', tone: 'wait' },
        cancelled: { icon: '✕', title: 'ההרשמה בוטלה', sub: 'אם זו טעות, פנו לקופה.', tone: 'bad' },
        waiting: { icon: '✓', title: 'שולם!', sub: 'אנחנו משבצים אתכם למקצה. מספר המקצה יופיע כאן.', tone: 'ok' },
        queued: { icon: '⏳', title: st?.heatNum ? `מקצה ${st.heatNum}` : 'בתור', sub: st?.ahead ? `לפניכם ${st.ahead === 1 ? 'מקצה אחד' : `${st.ahead} מקצים`}. תישארו קרוב.` : 'אתם הבאים בתור! תתכוננו.', tone: 'ok' },
        called: { icon: '📣', title: `מקצה ${st?.heatNum ?? ''}: גשו למסלול!`, sub: 'קוראים לכם עכשיו. גשו לנקודת העלייה.', tone: 'call' },
        racing: { icon: '🏁', title: 'אתם על המסלול!', sub: 'הזמנים מופיעים בלוח החי.', tone: 'call' },
        done: { icon: '🏆', title: 'סיימתם!', sub: 'התוצאות שלכם:', tone: 'ok' },
    };
    if (me.ticket) view.pending = { icon: '✓', title: 'נרשמתם!', sub: 'משבצים אתכם למקצה הפתוח. מספר המקצה יופיע כאן עוד רגע.', tone: 'ok' };
    const v = st ? view[st.kind] : null;
    return <>
        {fresh && <div className="join-toast">{me.ticket ? '✓ נרשמתם למקצה!' : '✓ נרשמתם! גשו לקופה לתשלום.'}</div>}
        <div className="join-card">
            <h1>האזור שלי</h1>
            <p className="join-names">{me.name}</p>
            {!v ? <p className="join-sub">טוען…</p> : <div className={`my-status ${v.tone}`}>
                <div className="my-icon" aria-hidden="true">{v.icon}</div>
                <div><div className="my-title">{v.title}</div><div className="my-sub">{v.sub}</div></div>
            </div>}
            {st && st.kart != null && st.kind !== 'pending' && st.kind !== 'waiting' && <div className="my-facts">
                {st.heatNum != null && <div><span>מקצה</span><b>{st.heatNum}</b></div>}
                {st.kind !== 'queued' && <div><span>קארט</span><b>{st.kart}</b></div>}
                {st.result && <><div><span>מקום</span><b>{st.result.pos}/{st.result.of}</b></div><div><span>הקפה מהירה</span><b dir="ltr">{fmtLap(st.result.best)}</b></div></>}
            </div>}
            <button type="button" className="kb primary join-go" onClick={onHist}>🏆 הזמנים וההיסטוריה שלי</button>
            <a className="kb ghost join-go join-a" href="./">לוח חי ותוצאות של כולם</a>
            <button type="button" className="join-link" onClick={onLeave}>{first ? `לא ${first}? ` : ''}הרשמה חדשה</button>
        </div>
    </>;
}

const fmtDay = (iso: string) => { const d = new Date(iso); return isNaN(+d) ? '' : d.toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric', year: '2-digit' }); };
const fmtHour = (iso: string) => { const d = new Date(iso); return isNaN(+d) ? '' : d.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' }); };

/** Customers' area by ID number: my best lap, number of visits and every ride. */
function MyHistory({ h, onBack, onOut }: { h: Cloud.MyRides; onBack: () => void; onOut: () => void }) {
    if (!h.known) return <div className="join-card">
        <h1>עוד לא נסעתם אצלנו</h1>
        <p className="join-sub">לא מצאנו נסיעות לתעודת הזהות הזו. אחרי שתירשמו כאן ותיסעו, הזמנים יופיעו כאן.</p>
        <button type="button" className="kb primary join-go" onClick={onOut}>הרשמה למקצה</button>
    </div>;
    const rides = h.rides;
    return <div className="join-card">
        <h1>האזור שלי</h1>
        <p className="join-names">{h.name}</p>
        <div className="my-best"><span>🏆 השיא שלי</span><b dir="ltr">{fmtLap(h.best)}</b></div>
        <div className="my-facts">
            <div><span>ביקורים</span><b>{h.visits}</b></div>
            <div><span>נסיעות</span><b>{rides.length}</b></div>
            <div><span>ניצחונות</span><b>{rides.filter(r => r.pos === 1).length}</b></div>
        </div>
        <h2 className="my-h2">הנסיעות שלי</h2>
        {rides.length === 0 ? <p className="join-sub">עוד אין נסיעות שמורות. התוצאות נשמרות אחרי כל מקצה.</p>
            : <ol className="my-rides">{rides.map((r, i) => <li key={i} className={r.best != null && r.best === h.best ? 'pb' : ''}>
                <div className="mr-when"><b>{fmtDay(r.at)}</b><span>{fmtHour(r.at)}</span></div>
                <div className="mr-what"><b>{r.heat != null ? `מקצה ${r.heat}` : 'מקצה'}</b><span>{[r.minutes ? `${r.minutes} דק׳` : '', r.kart != null ? `קארט ${r.kart}` : ''].filter(Boolean).join(' · ')}</span></div>
                <div className="mr-pos">{r.pos != null ? <><b>{r.pos === 1 ? '🥇' : r.pos === 2 ? '🥈' : r.pos === 3 ? '🥉' : r.pos}</b><span>מתוך {r.of}</span></> : null}</div>
                <div className="mr-best"><b dir="ltr">{fmtLap(r.best)}</b><span>{r.best != null && r.best === h.best ? 'שיא!' : 'הקפה מהירה'}</span></div>
            </li>)}</ol>}
        <button type="button" className="kb ghost sm" onClick={onBack}>חזרה</button>
    </div>;
}

/** The check-in address (same site, ?join). */
export const joinUrl = () => `${location.origin}${location.pathname}?join`;

/** QR code as an SVG for the counter sign. */
export function JoinQr({ size = 220, url, label = 'QR להרשמה' }: { size?: number; url?: string; label?: string }) {
    const q = qrcode(0, 'M'); q.addData(url ?? joinUrl()); q.make();
    const n = q.getModuleCount(); const cell = 1; const pad = 2; const dim = n + pad * 2;
    const path: string[] = [];
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) path.push(`M${c + pad} ${r + pad}h${cell}v${cell}h-${cell}z`);
    return <svg className="join-qr" width={size} height={size} viewBox={`0 0 ${dim} ${dim}`} role="img" aria-label={label} shapeRendering="crispEdges">
        <rect width={dim} height={dim} fill="#fff" /><path d={path.join('')} fill="#000" />
    </svg>;
}

/** Printable counter sign: open in a new window and print. */
export function printJoinSign() {
    const w = window.open('', '_blank'); if (!w) return;
    const esc = (x: string) => x.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
    const q = qrcode(0, 'M'); q.addData(joinUrl()); q.make();
    w.document.write(`<!doctype html><html dir="rtl" lang="he"><head><meta charset="utf-8"><title>הרשמה למקצה</title>
<style>body{font-family:system-ui,Arial,sans-serif;text-align:center;margin:40px;color:#111}h1{font-size:54px;margin:0 0 8px}p{font-size:26px;margin:8px 0}.qr img{width:420px;height:420px;image-rendering:pixelated}.u{font-size:16px;color:#555;direction:ltr}</style></head>
<body><h1>נרשמים כאן 🏁</h1><p>סרקו עם המצלמה, הקלידו טלפון, וגשו לקופה</p><div class="qr">${q.createImgTag(10, 20)}</div><p class="u">${esc(joinUrl())}</p>
<script>setTimeout(function(){window.print()},400)</script></body></html>`);
    w.document.close();
}

/** Phone camera QR reader for the ticket. Uses the browser's own detector when it has one, otherwise jsQR. Typing the number works too. */
function TicketScanner({ onCode }: { onCode: (code: string) => void }) {
    const video = useRef<HTMLVideoElement>(null);
    const [camErr, setCamErr] = useState('');
    const [typed, setTyped] = useState('');
    const [typing, setTyping] = useState(false);
    const done = useRef(false);
    const cb = useRef(onCode); cb.current = onCode;
    useEffect(() => {
        let stream: MediaStream | null = null; let timer = 0; let stop = false;
        const canvas = document.createElement('canvas'); const ctx = canvas.getContext('2d', { willReadFrequently: true });
        type BD = { detect: (s: CanvasImageSource) => Promise<{ rawValue: string }[]> };
        const BDc = (window as unknown as { BarcodeDetector?: new (o?: object) => BD }).BarcodeDetector;
        let bd: BD | null = null;
        try { if (BDc) bd = new BDc(); } catch { bd = null; }
        const hit = (code: string) => { if (done.current || !code.trim()) return; done.current = true; if (navigator.vibrate) navigator.vibrate(80); stream?.getTracks().forEach(t => t.stop()); cb.current(code.trim()); };
        const tick = async () => {
            if (stop) return;
            const v = video.current;
            if (v && v.readyState >= 2 && v.videoWidth) {
                try {
                    if (bd) { const r = await bd.detect(v); if (r[0]?.rawValue) { hit(r[0].rawValue); return; } }
                    else if (ctx) {
                        const w = Math.min(640, v.videoWidth), h = Math.round(v.videoHeight * w / v.videoWidth);
                        canvas.width = w; canvas.height = h; ctx.drawImage(v, 0, 0, w, h);
                        const jsQR = (await import('jsqr')).default; // loaded only on phones without a built-in detector
                        const r = jsQR(ctx.getImageData(0, 0, w, h).data, w, h);
                        if (r?.data) { hit(r.data); return; }
                    }
                } catch { /* keep trying */ }
            }
            timer = window.setTimeout(() => void tick(), 200);
        };
        (async () => {
            try {
                stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
                if (stop) { stream.getTracks().forEach(t => t.stop()); return; }
                if (video.current) { video.current.srcObject = stream; await video.current.play().catch(() => undefined); }
                void tick();
            } catch { setCamErr('אין גישה למצלמה. אשרו גישה למצלמה בדפדפן, או הקלידו את המספר שעל הכרטיס.'); }
        })();
        return () => { stop = true; clearTimeout(timer); stream?.getTracks().forEach(t => t.stop()); };
    }, []); // eslint-disable-line react-hooks/exhaustive-deps
    return <div className="scan">
        {!camErr && <div className="scan-view"><video ref={video} playsInline muted /><i className="scan-frame" aria-hidden="true" /></div>}
        {camErr && <p className="err" role="alert">{camErr}</p>}
        {!typing && !camErr ? <button type="button" className="join-link" onClick={() => setTyping(true)}>הקוד לא נסרק? הקלידו את המספר</button> : <form className="scan-type" onSubmit={e => { e.preventDefault(); if (typed.trim().length >= 3) onCode(typed.trim()); }}>
            <input className="inp" dir="ltr" inputMode="numeric" placeholder="או הקלידו את מספר הכרטיס" aria-label="מספר הכרטיס" value={typed} onChange={e => setTyped(e.target.value)} />
            <button type="submit" className="kb ghost" disabled={typed.trim().length < 3}>המשך</button>
        </form>}
    </div>;
}

/** After a ticket check-in: one big answer, which heat, and where it stands (follows the public board live). */
function TicketDone({ me, onAgain }: { me: Me; onAgain: () => void }) {
    const [board, setBoard] = useState<Cloud.BoardPayload | null>(null);
    useEffect(() => { void Cloud.fetchBoard().then(p => { if (p) setBoard(p); }); return Cloud.subscribeBoard(setBoard); }, []);
    const st = board ? L.myStatus(board.core, board.hist ?? [], me.cid) : null;
    const heat = st?.heatNum;
    const line = !st || st.kind === 'pending' || st.kind === 'waiting' ? 'משבצים אתכם למקצה…'
        : st.kind === 'queued' ? (st.ahead ? `לפניכם ${st.ahead === 1 ? 'מקצה אחד' : `${st.ahead} מקצים`}` : 'אתם הבאים! תתכוננו')
        : st.kind === 'called' ? '📣 גשו למסלול עכשיו!' : st.kind === 'racing' ? '🏁 אתם על המסלול' : st.kind === 'done' ? '🏆 סיימתם' : '';
    return <div className="join-card tj-done">
        <div className="tj-check">✓</div>
        <h1>{me.name.split(' ')[0]}, נרשמת!</h1>
        <div className="tj-heat">{heat ? <>מקצה <b>{heat}</b></> : <span>…</span>}</div>
        <p className="join-sub">{line}</p>
        {st?.result && <p className="join-sub">מקום {st.result.pos}/{st.result.of} · הקפה מהירה <bdi>{fmtLap(st.result.best)}</bdi></p>}
        <a className="tj-board" href={location.pathname}>📺 לצפייה בלוח הזמנים החי</a>
        <button type="button" className="join-link" onClick={onAgain}>רישום נוסף</button>
    </div>;
}

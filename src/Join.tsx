// Customer page from their own phone (QR at the venue -> ?join).
// First visit: ID number + first + last name -> personal area, remembered on this phone (docs/members.sql).
// Every visit: scan the ticket from the cashier -> into the open heat; rides land in the personal area.
// The old ID check-in stays at ?join&id. The ID number itself is never stored, only a salted fingerprint.
import React, { useEffect, useRef, useState } from 'react';
import qrcode from 'qrcode-generator';
import * as Cloud from './cloud';
import * as L from './logic';

// The customer's own check-in on this phone, kept for the day: reopening ?join shows the personal area.
const ME_KEY = 'dankart.join.me.v1';
type Me = { cid: number; name: string; until: number; ticket?: boolean };
function readMe(): Me | null { try { const m = JSON.parse(localStorage.getItem(ME_KEY) || 'null') as Me | null; return m && m.until > Date.now() ? m : null; } catch { return null; } }
// The customer's account on this phone (docs/members.sql): signed up once with ID + name, never asked again.
const MEMBER_KEY = 'dankart.member.v1';
function readMember(): Cloud.Member | null { try { const m = JSON.parse(localStorage.getItem(MEMBER_KEY) || 'null') as Cloud.Member | null; return m && m.key ? m : null; } catch { return null; } }
function saveMember(m: Cloud.Member | null) { try { if (m) localStorage.setItem(MEMBER_KEY, JSON.stringify(m)); else localStorage.removeItem(MEMBER_KEY); } catch { /* memory only */ } }
function saveMe(m: Me | null) { try { if (m) localStorage.setItem(ME_KEY, JSON.stringify(m)); else localStorage.removeItem(ME_KEY); } catch { /* memory only */ } }

const LOGO_SRC = 'dan-karting-logo.jpg';
function JoinLogo() {
    const [ok, setOk] = useState(true);
    return ok ? <img className="join-logo" src={LOGO_SRC} alt="Dan Karting" onError={() => setOk(false)} /> : <div className="join-word">DAN KARTING</div>;
}

type Step = 'signup' | 'home' | 'area' | 'name' | 'done' | 'id' | 'who' | 'me' | 'hist';

export function JoinPage() {
    const [me, setMe] = useState<Me | null>(() => readMe());
    const idMode = new URLSearchParams(location.search).has('id'); // old ID-number check-in and history: ?join&id
    const [member, setMember] = useState<Cloud.Member | null>(() => readMember());
    const [step, setStep] = useState<Step>(() => { const m = readMe(); if (idMode) return m && !m.ticket ? 'me' : 'id'; return readMember() ? 'home' : 'signup'; });
    const [first, setFirst] = useState('');
    const [last, setLast] = useState('');
    const [mine, setMine] = useState<Cloud.MemberMe | null>(null);
    const loadMine = async (m: Cloud.Member) => {
        const r = await Cloud.memberMe(m.key);
        if (typeof r !== 'string') { setMine(r); return; }
        if (r === 'no member') { saveMember(null); setMember(null); setMine(null); setStep('signup'); }
    };
    useEffect(() => { if (member) void loadMine(member); }, [member?.key]); // eslint-disable-line react-hooks/exhaustive-deps
    const signup = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!Cloud.validTz(tz)) { setErr('מספר תעודת הזהות לא תקין. בדקו את כל 9 הספרות.'); return; }
        if (!first.trim() || !last.trim()) { setErr('כתבו שם פרטי ושם משפחה'); return; }
        setBusy(true); setErr('');
        const r = await Cloud.memberRegister(tz, first.trim(), last.trim());
        setBusy(false);
        if (typeof r === 'string') { setErr(r); return; }
        saveMember(r); setMember(r); setTz(''); setStep('home');
    };
    const memberScan = async (c: string) => {
        if (!member) return;
        setBusy(true); setErr('');
        const r = await Cloud.memberTicket(member.key, c);
        setBusy(false);
        if (typeof r === 'string') { if (r === 'no member') { saveMember(null); setMember(null); setStep('signup'); } else setErr(r); return; }
        const m = { cid: -r.id, name: `${member.first} ${member.last}`, until: Date.now() + 12 * 3600_000, ticket: true };
        saveMe(m); setMe(m); setStep('done');
    };
    const signOut = () => { saveMember(null); setMember(null); setMine(null); saveMe(null); setMe(null); setFirst(''); setLast(''); setErr(''); setStep('signup'); };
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

    const reset = () => { setStep(idMode ? 'id' : readMember() ? 'home' : 'signup'); setTz(''); setSaved([]); setPick([]); setFresh(['']); setMinutes(10); setErr(''); setSent([]); setHist(null); };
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

    return <div className="dk join" dir="rtl">
        <JoinLogo />
        {step === 'signup' && <form className="join-card tj" onSubmit={signup}>
            <h1>הרשמה 🏁</h1>
            <p className="join-sub">פעם אחת בלבד. אחר כך הטלפון זוכר אתכם, ובכל ביקור רק סורקים את הכרטיס.</p>
            <input className="inp join-phone" type="text" inputMode="numeric" autoComplete="off" dir="ltr" placeholder="תעודת זהות" aria-label="תעודת זהות" maxLength={9}
                value={tz} onChange={e => { setErr(''); setTz(e.target.value.replace(/\D/g, '').slice(0, 9)); }} />
            <input className="inp join-name" value={first} maxLength={20} placeholder="שם פרטי" aria-label="שם פרטי" autoComplete="given-name" onChange={e => { setErr(''); setFirst(e.target.value); }} />
            <input className="inp join-name" value={last} maxLength={24} placeholder="שם משפחה" aria-label="שם משפחה" autoComplete="family-name" onChange={e => { setErr(''); setLast(e.target.value); }} />
            {err && <p className="err" role="alert">{err}</p>}
            <button type="submit" className="kb primary join-go" disabled={busy}>{busy ? 'נרשם…' : 'כניסה'}</button>
            <p className="join-small">מספר הזהות לא נשמר אצלנו, רק משמש לזהות אתכם.</p>
            <a className="tj-board ghost" href={location.pathname}>📺 לצפייה בלוח הזמנים החי</a>
        </form>}

        {step === 'home' && member && <div className="join-card tj">
            <h1>שלום {member.first}! 👋</h1>
            {me?.ticket && <MemberNow me={me} />}
            <h2 className="my-h2">📷 סרקו את הכרטיס מהקופה</h2>
            {err && <p className="err" role="alert">{err}</p>}
            {busy ? <p className="join-sub">רושם…</p> : <TicketScanner onCode={c => void memberScan(c)} />}
            <div className="my-best"><span>🏆 השיא שלי</span><b dir="ltr">{fmtLap(mine?.best ?? null)}</b></div>
            <LevelCard best={mine?.best ?? null} />
            <Podiums memberKey={member.key} />
            {mine && mine.rides.length > 1 && <Progress rides={mine.rides} />}
            <button type="button" className="kb ghost join-go" onClick={() => { setErr(''); setStep('area'); if (member) void loadMine(member); }}>הזמנים וההיסטוריה שלי ({mine?.rides.length ?? 0})</button>
            <a className="tj-board ghost" href={location.pathname}>📺 לצפייה בלוח הזמנים החי</a>
            <button type="button" className="join-link" onClick={signOut}>לא {member.first}? יציאה</button>
        </div>}

        {step === 'area' && member && <MyHistory h={{ known: true, name: `${member.first} ${member.last}`, visits: mine?.visits ?? 0, best: mine?.best ?? null, rides: mine?.rides ?? [] }}
            onBack={() => setStep('home')} onOut={() => setStep('home')} />}

        {step === 'done' && me && <TicketDone me={me} again={member ? 'לאזור האישי' : 'רישום נוסף'} onAgain={() => { if (member) { setErr(''); setStep('home'); void loadMine(member); } else { saveMe(null); setMe(null); reset(); } }} />}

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
export const joinUrl = () => `${location.origin}${location.pathname}?me`;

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
/** Only the cashier's voucher code counts, e.g. "218331-10-1" (number-number-number). */
export const isTicketCode = (raw: string) => /^\d{3,10}-\d{1,4}-\d{1,4}$/.test(raw.trim());
const NOT_TICKET = 'זה לא הקוד של כרטיס מהקופה. סרקו את הקוד שעל השובר.';
function TicketScanner({ onCode }: { onCode: (code: string) => void }) {
    const video = useRef<HTMLVideoElement>(null);
    const [camErr, setCamErr] = useState('');
    const [warn, setWarn] = useState('');
    const [typed, setTyped] = useState('');
    const done = useRef(false);
    const cb = useRef(onCode); cb.current = onCode;
    useEffect(() => {
        let stream: MediaStream | null = null; let timer = 0; let stop = false;
        const canvas = document.createElement('canvas'); const ctx = canvas.getContext('2d', { willReadFrequently: true });
        type BD = { detect: (s: CanvasImageSource) => Promise<{ rawValue: string }[]> };
        const BDc = (window as unknown as { BarcodeDetector?: new (o?: object) => BD }).BarcodeDetector;
        let bd: BD | null = null;
        try { if (BDc) bd = new BDc(); } catch { bd = null; }
        const hit = (code: string) => { if (done.current || !code.trim()) return; if (!isTicketCode(code)) { setWarn(NOT_TICKET); return; } done.current = true; if (navigator.vibrate) navigator.vibrate(80); stream?.getTracks().forEach(t => t.stop()); cb.current(code.trim()); };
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
        {warn && <p className="err" role="alert">{warn}</p>}
        <form className="scan-type" onSubmit={e => { e.preventDefault(); if (!isTicketCode(typed)) { setWarn(NOT_TICKET); return; } onCode(typed.trim()); }}>
            <input className="inp" dir="ltr" inputMode="tel" placeholder="או הקלידו: 218331-10-1" aria-label="מספר הכרטיס" value={typed} onChange={e => { setWarn(''); setTyped(e.target.value); }} />
            <button type="submit" className="kb ghost" disabled={typed.trim().length < 3}>שליחה</button>
        </form>
    </div>;
}

/** After a ticket check-in: one big answer, which heat, and where it stands (follows the public board live). */
function TicketDone({ me, onAgain, again = 'רישום נוסף' }: { me: Me; onAgain: () => void; again?: string }) {
    const [board, setBoard] = useState<Cloud.BoardPayload | null>(null);
    useEffect(() => { void Cloud.fetchBoard().then(p => { if (p) setBoard(p); }); return Cloud.subscribeBoard(setBoard); }, []);
    const st = board ? L.myStatus(board.core, board.hist ?? [], me.cid) : null;
    const heat = st?.heatNum;
    const [slow, setSlow] = useState(false);
    useEffect(() => { const t = setTimeout(() => setSlow(true), 40_000); return () => clearTimeout(t); }, []);
    const line = !st || st.kind === 'pending' || st.kind === 'waiting' ? (slow ? 'זה לוקח יותר מהרגיל. אם עוד דקה לא מופיע מקצה, גשו לקופה.' : 'משבצים אתכם למקצה…')
        : st.kind === 'queued' ? (st.ahead ? `לפניכם ${st.ahead === 1 ? 'מקצה אחד' : `${st.ahead} מקצים`}` : 'אתם הבאים! תתכוננו')
        : st.kind === 'called' ? '📣 גשו למסלול עכשיו!' : st.kind === 'racing' ? '🏁 אתם על המסלול' : st.kind === 'done' ? '🏆 סיימתם' : '';
    return <div className="join-card tj-done">
        <div className="tj-check">✓</div>
        <h1>{me.name.split(' ')[0]}, נרשמת!</h1>
        <div className="tj-heat">{heat ? <>מקצה <b>{heat}</b></> : <span>…</span>}</div>
        {st?.kart && (st.kind === 'queued' || st.kind === 'called') ? <div className="tj-kart">🏎️ לך לקארט מספר <b>{st.kart}</b></div> : null}
        <p className="join-sub">{line}</p>
        {st?.result && <p className="join-sub">מקום {st.result.pos}/{st.result.of} · הקפה מהירה <bdi>{fmtLap(st.result.best)}</bdi></p>}
        <a className="tj-board" href={location.pathname}>📺 לצפייה בלוח הזמנים החי</a>
        <button type="button" className="join-link" onClick={onAgain}>{again}</button>
    </div>;
}

/** My level (by best lap), the ladder, and how much faster to the next one. */
function LevelCard({ best }: { best: number | null }) {
    const lv = L.levelOf(best);
    const nx = L.nextLevel(best);
    return <section className={`lvl${lv ? ` ${lv.id}` : ''}`} aria-label="הרמה שלי">
        <div className="lvl-top"><span className="lvl-ic" aria-hidden="true">{lv?.icon ?? '🏁'}</span><div><small>הרמה שלי</small><b>{lv?.name ?? 'עוד אין זמן'}</b></div></div>
        <ol className="lvl-ladder">{[...L.LEVELS].reverse().map(l => <li key={l.id} className={`${l.id}${lv?.id === l.id ? ' on' : ''}`}><span>{l.icon}</span><b>{l.name}</b><small>{l.under === Infinity ? 'כולם' : <>מתחת ל-<bdi>{(l.under / 1000).toFixed(1)}</bdi></>}</small></li>)}</ol>
        <p className="lvl-next">{!lv ? 'אחרי הנסיעה הראשונה תקבלו רמה.' : nx ? <>עוד <bdi>{(nx.needMs / 1000).toFixed(2)}</bdi> שניות לרמת {nx.level.icon} {nx.level.name}</> : 'הגעתם לרמה הכי גבוהה! 💎'}</p>
    </section>;
}

const PERIODS: [keyof Cloud.Podiums, string][] = [['day', 'היום'], ['week', 'השבוע'], ['month', 'החודש'], ['year', 'השנה'], ['all', 'כל הזמנים']];
/** Podium of the fastest drivers for a period, and where I stand. */
function Podiums({ memberKey }: { memberKey: string }) {
    const [data, setData] = useState<Cloud.Podiums | null | undefined>(undefined);
    const [per, setPer] = useState<keyof Cloud.Podiums>('day');
    useEffect(() => {
        let on = true;
        const load = () => void Cloud.memberPodium(memberKey).then(d => { if (on) setData(d); });
        load(); const i = setInterval(load, 30_000);
        return () => { on = false; clearInterval(i); };
    }, [memberKey]);
    if (data === null) return null;
    const p = data?.[per];
    const top = p?.top ?? [];
    const podium = [top.find(r => r.pos === 2), top.find(r => r.pos === 1), top.find(r => r.pos === 3)];
    const rest = top.filter(r => r.pos > 3);
    const meIn = top.some(r => r.me);
    return <section className="pdm" aria-label="פודיום">
        <h2 className="my-h2">🏆 הפודיום</h2>
        <div className="pdm-tabs" role="tablist">{PERIODS.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={per === k} className={per === k ? 'on' : ''} onClick={() => setPer(k)}>{l}</button>)}</div>
        {!data ? <p className="join-sub">טוען…</p> : top.length === 0 ? <p className="join-sub">עוד אין זמנים {PERIODS.find(x => x[0] === per)![1]}. אולי אתם הראשונים?</p> : <>
            <div className="pdm-stage">{podium.map((r, i) => <div key={i} className={`pdm-col p${[2, 1, 3][i]}${r?.me ? ' me' : ''}`}>
                {r ? <><span className="pdm-name">{L.levelOf(r.best)?.icon} {r.me ? 'אני' : r.name}</span><bdi className="pdm-time">{L.fmt(r.best)}</bdi></> : <span className="pdm-name">—</span>}
                <div className="pdm-block">{[2, 1, 3][i]}</div>
            </div>)}</div>
            {rest.length > 0 && <ol className="pdm-list">{rest.map(r => <li key={r.pos + r.name} className={r.me ? 'me' : ''}><span className="n">{r.pos}</span><span className="who">{L.levelOf(r.best)?.icon} {r.me ? 'אני' : r.name}</span><bdi>{L.fmt(r.best)}</bdi></li>)}</ol>}
            <div className="pdm-mine">{p?.myPos ? <>המקום שלי: <b>{p.myPos}</b> מתוך {p.drivers}{!meIn && p.myBest ? <> · <bdi>{L.fmt(p.myBest)}</bdi></> : null}</> : 'עוד לא נסעתם בתקופה הזו'}</div>
        </>}
    </section>;
}

/** My fastest lap per ride, oldest to newest: am I getting faster? */
function Progress({ rides }: { rides: Cloud.MyRide[] }) {
    const pts = rides.filter(r => r.best != null && r.best > 0).slice(0, 20).reverse();
    if (pts.length < 2) return null;
    const vals = pts.map(r => r.best!);
    const lo = Math.min(...vals), hi = Math.max(...vals), span = Math.max(hi - lo, 1);
    const W = 300, H = 90, pad = 8;
    const xy = vals.map((v, i) => [pad + (i * (W - pad * 2)) / (vals.length - 1), pad + ((v - lo) / span) * (H - pad * 2)]);
    const gain = vals[0] - vals[vals.length - 1];
    return <section className="prg" aria-label="ההתקדמות שלי">
        <h2 className="my-h2">📈 ההתקדמות שלי</h2>
        <svg viewBox={`0 0 ${W} ${H}`} className="prg-svg" role="img" aria-label="הקפה מהירה בכל נסיעה">
            <polyline points={xy.map(p => p.join(',')).join(' ')} fill="none" stroke="#ffd400" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
            {xy.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r={vals[i] === lo ? 5 : 3} fill={vals[i] === lo ? '#c77dff' : '#ffd400'} />)}
        </svg>
        <p className="join-sub">{gain > 0 ? <>השתפרת ב-<bdi>{(gain / 1000).toFixed(2)}</bdi> שניות מהנסיעה הראשונה 💪</> : 'כל נסיעה היא הזדמנות לשבור שיא 💪'}</p>
    </section>;
}

/** Today's registration on the member's home: which heat and where it stands (live). */
function MemberNow({ me }: { me: Me }) {
    const [board, setBoard] = useState<Cloud.BoardPayload | null>(null);
    useEffect(() => { void Cloud.fetchBoard().then(p => { if (p) setBoard(p); }); return Cloud.subscribeBoard(setBoard); }, []);
    const st = board ? L.myStatus(board.core, board.hist ?? [], me.cid) : null;
    if (!st || st.kind === 'done' || st.kind === 'cancelled') return null;
    const line = st.kind === 'pending' || st.kind === 'waiting' ? 'משבצים אתכם למקצה…'
        : st.kind === 'queued' ? (st.ahead ? `לפניכם ${st.ahead === 1 ? 'מקצה אחד' : `${st.ahead} מקצים`}` : 'אתם הבאים! תתכוננו')
        : st.kind === 'called' ? '📣 גשו למסלול עכשיו!' : st.kind === 'racing' ? '🏁 אתם על המסלול' : '';
    return <div className="tj-now">{st.heatNum ? <b>מקצה {st.heatNum}</b> : null}{st.kart && (st.kind === 'queued' || st.kind === 'called') ? <em>🏎️ לך לקארט מספר {st.kart}</em> : null}<span>{line}</span></div>;
}

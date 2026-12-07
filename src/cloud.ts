// Public timing board: the cashier device (signed-in staff) publishes the board state to Supabase,
// and the public page (index.html, no login) reads it and follows changes in real time.
// The publishable key is public by design: Row Level Security lets anyone READ public.live_board,
// and only signed-in staff UPDATE it. New sign-ups are disabled in the Supabase project, so only
// staff accounts created by the owner in the Supabase dashboard can sign in.
import { createClient, type Session } from '@supabase/supabase-js';
import type * as L from './logic';
import type { ExtBoard } from './rentix';

export const SUPABASE_URL = 'https://skfhizzwujtamdbzyikl.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_WPgfIetO20taTN3dITp3fw_dBn_zFVK';
const TABLE = 'live_board';
const ROW = 'main';

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: true, storageKey: 'dankart.staff.session' },
});

/** What the public page receives: only what the venue screen shows. Unpaid form submissions stay on the cashier device. */
/** hist: finished heats (newest first) for the public history view. */
export type BoardPayload = { core: L.Core; sentAt: number; hist?: L.Result[]; ext?: ExtBoard | null };

export const PUBLIC_HISTORY = 150;
export function boardOf(core: L.Core, now: number, hist: L.Result[] = [], ext: ExtBoard | null = null): BoardPayload {
    const { submissions: _unpaid, ...rest } = core;
    // Phone check-ins keep only their number, status and groups (no names), so the customer's personal area can follow them.
    const subs = (core.submissions ?? []).filter(x => x.checkinId != null)
        .map(x => ({ id: x.id, groupName: '', names: [], createdAt: 0, status: x.status, checkinId: x.checkinId, ...(x.groupIds ? { groupIds: x.groupIds } : {}), ...(x.groupId ? { groupId: x.groupId } : {}), ...(x.bestMs ? { bestMs: x.bestMs } : {}) }));
    // Staff notes never leave the staff computers.
    const groups = rest.groups.map(g => ({ ...g, note: '' }));
    return { core: { ...rest, groups, submissions: subs }, sentAt: now, hist: hist.slice(0, PUBLIC_HISTORY), ext };
}

export async function publishBoard(payload: BoardPayload): Promise<string | null> {
    const { data, error } = await supabase.from(TABLE).update({ data: payload, updated_at: new Date(payload.sentAt).toISOString() }).eq('id', ROW).select('id');
    if (error) return error.message;
    if (!data || data.length === 0) return 'אין הרשאת כתיבה (צריך להתחבר כצוות)';
    return null;
}

export async function fetchBoard(): Promise<BoardPayload | null> {
    const { data, error } = await supabase.from(TABLE).select('data').eq('id', ROW).maybeSingle();
    if (error || !data) return null;
    return isPayload(data.data) ? data.data : null;
}

/** Calls back on every board change. Returns an unsubscribe function.
 *  Live channel first; a light check every 3 s as a safety net, so the screen never needs a refresh
 *  if the live channel is slow, blocked by the network or drops while the tab sleeps. */
export function subscribeBoard(cb: (p: BoardPayload) => void, onStatus?: (s: string) => void): () => void {
    let last = 0;
    const take = (p: BoardPayload) => { if (p.sentAt < last) return; last = p.sentAt; cb(p); };
    const ch = supabase.channel(`live_board_main_${Math.random().toString(36).slice(2, 8)}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: TABLE, filter: `id=eq.${ROW}` }, msg => {
            const row = msg.new as { data?: unknown } | undefined;
            if (row && isPayload(row.data)) take(row.data);
        })
        .subscribe(status => onStatus?.(status));
    let off = false;
    const poll = async () => {
        if (off || (typeof document !== 'undefined' && document.hidden)) return;
        const p = await fetchBoard();
        if (!off && p && p.sentAt > last) take(p);
    };
    const i = setInterval(() => void poll(), 3000);
    const onVis = () => { if (!document.hidden) void poll(); };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVis);
    return () => { off = true; clearInterval(i); if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVis); void supabase.removeChannel(ch); };
}

function isPayload(x: unknown): x is BoardPayload {
    const p = x as BoardPayload | null;
    return !!p && typeof p === 'object' && !!p.core && Array.isArray(p.core.heats) && typeof p.sentAt === 'number';
}

// Permanent archive: one row per finished heat in public.heat_history (anyone reads, signed-in staff insert).
const ARCHIVE = 'heat_history';
/** Saves finished heats to the archive. Already-saved heats are skipped. Returns an error message or null. */
export async function archiveHeats(rs: L.Result[]): Promise<string | null> {
    if (rs.length === 0) return null;
    const rows = rs.map(r => ({ id: `${r.heatId}-${r.at}`, at: new Date(r.at).toISOString(), data: r }));
    const { error } = await supabase.from(ARCHIVE).upsert(rows, { onConflict: 'id', ignoreDuplicates: true });
    return error ? error.message : null;
}
/** Newest archived heats first. */
export async function fetchArchive(limit = 2000): Promise<L.Result[] | null> {
    const { data, error } = await supabase.from(ARCHIVE).select('data').order('at', { ascending: false }).limit(limit);
    if (error || !data) return null;
    return data.map(d => d.data as L.Result).filter(r => r && Array.isArray(r.rows));
}

/** Staff sign in with a short user name (e.g. "admin"); Supabase needs an e-mail, so a name maps to <name>@dankarting.app.
 *  A full e-mail address is used as typed. The matching user is created by the owner in Supabase (Authentication -> Users). */
export const STAFF_DOMAIN = 'dankarting.app';
export const staffEmail = (user: string) => (user.includes('@') ? user : `${user}@${STAFF_DOMAIN}`).trim().toLowerCase();

export async function signIn(user: string, password: string): Promise<string | null> {
    const { error } = await supabase.auth.signInWithPassword({ email: staffEmail(user), password });
    return error ? error.message : null;
}

export async function signOut() { await supabase.auth.signOut(); }

export function onSession(cb: (s: Session | null) => void): () => void {
    void supabase.auth.getSession().then(({ data }) => cb(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => cb(s));
    return () => data.subscription.unsubscribe();
}

// ---------------------------------------------------------------- shared staff state
// One row per key in public.staff_state (signed-in staff only: read + write). Every staff computer reads it, follows
// changes in real time and writes with a revision check, so two computers never silently overwrite each other.
const STATE = 'staff_state';
export type StateRow<T> = { data: T | null; rev: number };
/** null = could not reach the cloud (offline, not signed in, or the table does not exist yet). */
export async function loadState<T>(key: string): Promise<StateRow<T> | null> {
    const { data, error } = await supabase.from(STATE).select('data, rev').eq('id', key).maybeSingle();
    if (error || !data) return null;
    return { data: (data.data ?? null) as T | null, rev: Number(data.rev) || 0 };
}
/** Writes only if nobody else wrote since `rev`. 'conflict' = someone did; reload and re-apply. */
export async function saveState<T>(key: string, value: T, rev: number): Promise<'ok' | 'conflict' | 'error'> {
    const { data, error } = await supabase.from(STATE).update({ data: value, rev: rev + 1, updated_at: new Date().toISOString() }).eq('id', key).eq('rev', rev).select('rev');
    if (error) return 'error';
    return data && data.length ? 'ok' : 'conflict';
}
export function subscribeState(cb: (key: string, row: StateRow<unknown>) => void, onStatus?: (s: string) => void): () => void {
    const ch = supabase.channel(`staff_state_all_${Math.random().toString(36).slice(2, 8)}`)
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: STATE }, msg => {
            const r = msg.new as { id?: string; data?: unknown; rev?: number } | undefined;
            if (r?.id) cb(r.id, { data: r.data ?? null, rev: Number(r.rev) || 0 });
        })
        .subscribe(s => onStatus?.(s));
    return () => { void supabase.removeChannel(ch); };
}

// ---------------------------------------------------------------- customer check-in (?join, docs/checkin-id.sql + docs/security.sql)
export type CheckinRow = { id: number; at: string; phone?: string; tz_tail?: string | null; id_hash?: string | null; names: string[]; minutes: number };

// ---- ID number (ת"ז) check-in: the number goes to the database functions only; they keep a salted fingerprint, never the number.
/** Israeli ID check digit (9 digits, shorter numbers padded with zeros). */
export function validTz(raw: string): boolean {
    const d = raw.replace(/\D/g, '');
    if (d.length < 5 || d.length > 9) return false;
    const z = d.padStart(9, '0');
    if (/^0+$/.test(z)) return false;
    let sum = 0;
    for (let i = 0; i < 9; i++) { let n = Number(z[i]) * ((i % 2) + 1); if (n > 9) n -= 9; sum += n; }
    return sum % 10 === 0;
}
const tzOf = (raw: string) => raw.replace(/\D/g, '').padStart(9, '0');
/** Saved short names for this ID ([] = new customer), or null if the cloud could not be reached. */
export async function checkinLookupId(tz: string): Promise<string[] | null> {
    const { data, error } = await supabase.rpc('checkin_lookup_id', { p_tz: tzOf(tz) });
    if (error) return null;
    return Array.isArray(data) ? (data as string[]) : [];
}
export async function checkinSubmitId(tz: string, pick: number[], fresh: string[], minutes: number): Promise<{ id: number } | string> {
    const { data, error } = await supabase.rpc('checkin_submit_id', { p_tz: tzOf(tz), p_pick: pick, p_new: fresh, p_minutes: minutes });
    if (!error) return { id: Number(data) };
    const m = error.message || '';
    if (m.includes('too soon')) return 'כבר נרשמתם עכשיו. גשו לקופה.';
    if (m.includes('bad id')) return 'מספר תעודת הזהות לא תקין';
    if (m.includes('busy')) return 'יש עומס כרגע. נסו שוב בעוד דקה או פנו לקופה.';
    if (m.includes('no names')) return 'צריך לפחות שם אחד';
    if (m.includes('too many')) return 'יותר מדי שמות בהרשמה אחת. פנו לקופה.';
    return 'ההרשמה לא נשלחה. נסו שוב או פנו לקופה.';
}
/** Staff: file finished rides under the customers' ID fingerprints (saving the same heat twice adds nothing). */
export async function saveRides(rows: L.Ride[]): Promise<string | null> {
    if (rows.length === 0) return null;
    const { error } = await supabase.from('rides').upsert(rows, { onConflict: 'id', ignoreDuplicates: true });
    return error ? error.message : null;
}
export type MyRide = { at: string; heat: number | null; minutes: number | null; kart: number | null; pos: number | null; of: number | null; best: number | null; laps: number | null };
export type MyRides = { known: false } | { known: true; name: string; visits: number; best: number | null; rides: MyRide[] };
/** Customers' area: my best lap and rides, by my ID number. A string is an error to show. */
export async function myRides(tz: string): Promise<MyRides | string> {
    const { data, error } = await supabase.rpc('my_rides', { p_tz: tzOf(tz) });
    if (!error && data) return data as MyRides;
    const m = error?.message || '';
    if (m.includes('bad id')) return 'מספר תעודת הזהות לא תקין';
    if (m.includes('busy')) return 'יש עומס כרגע. נסו שוב בעוד דקה.';
    return 'אין חיבור כרגע. נסו שוב.';
}
/** Is the signed-in account on the staff list? null = could not check (offline, or docs/security.sql not run yet). */
export async function amStaff(): Promise<boolean | null> {
    const { data, error } = await supabase.rpc('is_staff');
    if (error) return null;
    return data === true;
}
/** Staff: takes all open check-ins once (null = table not set up yet or offline). */
export async function checkinClaim(): Promise<CheckinRow[] | null> {
    const { data, error } = await supabase.rpc('checkin_claim');
    if (error) return null;
    return (data ?? []) as CheckinRow[];
}
/** Calls back when a new check-in arrives (staff only). */
export function subscribeCheckins(cb: () => void): () => void {
    const ch = supabase.channel(`checkins_new_${Math.random().toString(36).slice(2, 8)}`)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'checkins' }, () => cb())
        .subscribe();
    return () => { void supabase.removeChannel(ch); };
}

// ---------------------------------------------------------------- ticket self check-in (?join, docs/ticket-join.sql)
const TICKET_ERR: Record<string, string> = {
    'bad ticket': 'לא הצלחנו לקרוא את מספר הכרטיס. נסו לסרוק שוב.',
    'bad name': 'כתבו את השם שלכם.',
    used: 'הכרטיס הזה כבר נרשם למקצה. כל כרטיס נכנס למקצה אחד.',
    busy: 'הרבה נרשמים עכשיו. נסו שוב בעוד רגע.',
};
/** Customer: register a ticket for the open heat. Returns the check-in id, or an error in Hebrew. */
export async function ticketJoin(ticket: string, name: string): Promise<{ id: number } | string> {
    const { data, error } = await supabase.rpc('ticket_join', { p_ticket: ticket, p_name: name });
    if (error) {
        const k = Object.keys(TICKET_ERR).find(x => error.message.includes(x));
        return k ? TICKET_ERR[k] : 'אין חיבור כרגע. נסו שוב או פנו לקופה.';
    }
    return { id: Number(data) };
}
// ---- customer personal area (docs/members.sql): ID + name once, then a key kept on the phone
export type Member = { key: string; first: string; last: string };
export type MemberMe = { first: string; last: string; visits: number; best: number | null; rides: MyRide[] };
const MEMBER_ERR: Record<string, string> = {
    'bad id': 'מספר תעודת הזהות לא תקין. בדקו את כל 9 הספרות.',
    'bad name': 'כתבו שם פרטי ושם משפחה',
    'id taken': 'תעודת הזהות הזו כבר רשומה עם שם משפחה אחר',
    'busy': 'יש עומס כרגע. נסו שוב בעוד דקה.',
    'no member': 'no member',
    'bad ticket': 'הקוד לא נקרא. נסו לסרוק שוב.',
    'used': 'הכרטיס הזה כבר נרשם היום',
};
const memberErr = (m: string | undefined) => { const k = Object.keys(MEMBER_ERR).find(x => (m || '').includes(x)); return k ? MEMBER_ERR[k] : 'אין חיבור כרגע. נסו שוב.'; };
export async function memberRegister(tz: string, first: string, last: string): Promise<Member | string> {
    const { data, error } = await supabase.rpc('member_register', { p_tz: tzOf(tz), p_first: first, p_last: last });
    if (error || !data) return memberErr(error?.message);
    return data as Member;
}
export async function memberMe(key: string): Promise<MemberMe | string> {
    const { data, error } = await supabase.rpc('member_me', { p_key: key });
    if (error || !data) return memberErr(error?.message);
    return data as MemberMe;
}
export type PodiumRow = { pos: number; best: number; rides: number; me: boolean; name: string };
export type PodiumPeriod = { top: PodiumRow[]; myBest: number | null; myPos: number | null; drivers: number };
export type Podiums = Record<'day' | 'week' | 'month' | 'year' | 'all', PodiumPeriod>;
/** Leaderboards for the personal area (docs/podium.sql). null = not available (offline or SQL not run yet). */
export async function memberPodium(key: string): Promise<Podiums | null> {
    const { data, error } = await supabase.rpc('member_podium', { p_key: key });
    return error || !data ? null : data as Podiums;
}
export async function memberTicket(key: string, ticket: string): Promise<{ id: number } | string> {
    const { data, error } = await supabase.rpc('member_ticket', { p_key: key, p_ticket: ticket });
    if (error) return memberErr(error.message);
    return { id: Number(data) };
}
/** Staff: takes all new ticket check-ins once (null = table not set up yet or offline). */
export async function ticketClaim(): Promise<{ id: number; at: string; ticket: string; name: string; id_hash?: string | null }[] | null> {
    const { data, error } = await supabase.rpc('ticket_claim');
    if (error) return null;
    return (data ?? []) as { id: number; at: string; ticket: string; name: string; id_hash?: string | null }[];
}
export function subscribeTicketJoins(cb: () => void): () => void {
    const ch = supabase.channel(`ticket_joins_new_${Math.random().toString(36).slice(2, 8)}`)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'ticket_joins' }, () => cb())
        .subscribe();
    return () => { void supabase.removeChannel(ch); };
}

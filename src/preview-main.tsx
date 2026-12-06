import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { TrackScreen } from './App';
import { JoinPage } from './Join';
import * as L from './logic';
import './style.css';
const q = new URLSearchParams(location.search);
const t0 = Date.now() - 300_000;
let core = L.demoSetup(L.initialCore(), t0 - 1000);
core = L.startHeat(core, L.queueOf(core)[0].id, t0, 7, 1);
core = { ...core, heats: core.heats.map(h => h.status === 'approved' && h.id !== core.live!.heatId ? { ...h, status: 'done' as const } : h) };
core = L.addTicketJoins(core, ['רון', 'דנה', 'יואב', 'שי'].map((n, i) => ({ id: i + 1, at: new Date().toISOString(), ticket: `T${i}`, name: n })));
function P() { const [now, setNow] = useState(Date.now()); useEffect(() => { const i = setInterval(() => setNow(Date.now()), 200); return () => clearInterval(i); }, []);
  return <TrackScreen core={core} now={now} onClose={() => {}} hist={[]} />; }
document.documentElement.dir = 'rtl';
createRoot(document.getElementById('root')!).render(q.has('join') ? <JoinPage /> : <P />);

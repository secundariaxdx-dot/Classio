import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { addDays, dayShort, endTime, fmtWeekRange, fromMinutes, fromISO, today, toMinutes, weekDays, weekStart } from '../lib/dates';
import { lessonMoney, occurrencesInRange, paidByLesson, totalPending } from '../lib/domain';
import { euroCompact } from '../lib/money';
import { useStore } from '../lib/store';
import type { Occurrence } from '../lib/types';
import { openSheet, visualOf, VISUAL_LABEL, type Visual } from '../ui/common';
import { Icon, useMedia } from '../ui/kit';

const DEFAULT_FROM = 9 * 60;
const DEFAULT_TO = 21 * 60;

export function WeekView() {
  const db = useStore((s) => s.db);
  const [monday, setMonday] = useState(() => weekStart(today()));
  const [focusDay, setFocusDay] = useState(() => today());
  const isMobile = useMedia('(max-width: 760px)');
  const days = weekDays(monday);
  const todayISO = today();
  const isThisWeek = monday === weekStart(todayISO);

  const occs = useMemo(() => occurrencesInRange(db, monday, addDays(monday, 6)), [db, monday]);
  const paid = useMemo(() => paidByLesson(db), [db]);
  const pending = useMemo(() => totalPending(db), [db]);
  const active = occs.filter((o) => o.status !== 'cancelled');
  const done = occs.filter((o) => o.status === 'done');
  const weekValue = active.reduce((s, o) => s + o.price, 0);

  // Rango horario: 9–21 h por defecto, ampliado si hay clases fuera
  const [from, to] = useMemo(() => {
    let a = DEFAULT_FROM, b = DEFAULT_TO;
    for (const o of occs) {
      const s = toMinutes(o.start_time);
      a = Math.min(a, Math.floor(s / 60) * 60);
      b = Math.max(b, Math.ceil((s + o.duration_min) / 60) * 60);
    }
    return [a, Math.min(b, 24 * 60)];
  }, [occs]);
  const hours = (to - from) / 60;

  // Altura de cada hora: ocupa todo el alto disponible (sin scroll en ordenador)
  const bodyRef = useRef<HTMLDivElement>(null);
  const [hourH, setHourH] = useState(44);
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setHourH(Math.max(isMobile ? 40 : 34, Math.floor(el.clientHeight / hours))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [hours, isMobile]);

  // Al abrir o cambiar de semana: desplaza hasta la hora actual o la primera clase
  const firstMin = occs.length ? Math.min(...occs.map((o) => toMinutes(o.start_time))) : DEFAULT_FROM;
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const now = new Date();
    const target = isThisWeek ? Math.min(now.getHours() * 60 + now.getMinutes() - 60, firstMin) : firstMin;
    el.scrollTo({ top: Math.max(0, ((target - from) / 60) * hourH - 8), behavior: 'smooth' });
  }, [monday, hourH]);

  // Línea de hora actual
  const [nowMin, setNowMin] = useState(() => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); });
  useEffect(() => {
    const t = setInterval(() => { const d = new Date(); setNowMin(d.getHours() * 60 + d.getMinutes()); }, 60_000);
    return () => clearInterval(t);
  }, []);

  const goWeek = (n: number) => { const m = addDays(monday, 7 * n); setMonday(m); setFocusDay(n === 0 ? todayISO : m); };
  const goToday = () => { setMonday(weekStart(todayISO)); setFocusDay(todayISO); };

  // Swipe horizontal en móvil para cambiar de semana
  const touch = useRef<{ x: number; y: number } | null>(null);

  const clickEmpty = (date: string, e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const min = from + Math.floor(((e.clientY - rect.top) / hourH) * 2) * 30;
    openSheet({ kind: 'newLesson', date, time: fromMinutes(Math.min(min, 23 * 60)) });
  };

  return (
    <div className="week">
      <header className="page-head">
        <div className="week-nav">
          <button className="icon-btn" onClick={() => goWeek(-1)} aria-label="Semana anterior"><Icon name="left" /></button>
          <h1>{fmtWeekRange(monday)}</h1>
          <button className="icon-btn" onClick={() => goWeek(1)} aria-label="Semana siguiente"><Icon name="right" /></button>
          {!isThisWeek && <button className="btn small" onClick={goToday}>Hoy</button>}
        </div>
        <div className="kpis">
          <Kpi label="Programadas" value={String(active.length)} sub={euroCompact(weekValue)} />
          <Kpi label="Realizadas" value={`${done.length}`} sub={`de ${active.length}`} />
          <Kpi label="Por cobrar" value={euroCompact(pending)} tone={pending > 0 ? 'warn' : undefined} onClick={() => { location.hash = '#ingresos'; }} />
        </div>
        <button className="btn primary add-btn" onClick={() => openSheet({ kind: 'newLesson', date: isThisWeek ? todayISO : monday })}>
          <Icon name="plus" /><span>Nueva clase</span>
        </button>
      </header>

      <Legend />

      <div
        className="cal"
        style={{ ['--hour-h' as string]: `${hourH}px` }}
        onTouchStart={(e) => { touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }}
        onTouchEnd={(e) => {
          if (!touch.current) return;
          const dx = e.changedTouches[0].clientX - touch.current.x;
          const dy = e.changedTouches[0].clientY - touch.current.y;
          if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.5) goWeek(dx < 0 ? 1 : -1);
          touch.current = null;
        }}
      >
        <div className="cal-head">
          <div className="cal-gutter" />
          {days.map((d, i) => {
            const n = occs.filter((o) => o.date === d && o.status !== 'cancelled').length;
            return (
              <button
                key={d}
                className={`cal-day-head${d === todayISO ? ' today' : ''}${isMobile && d === focusDay ? ' focus' : ''}`}
                onClick={() => setFocusDay(d)}
              >
                <span className="dname">{dayShort(i + 1)}</span>
                <span className="dnum">{fromISO(d).getDate()}</span>
                {isMobile && n > 0 && <span className="dcount">{n}</span>}
              </button>
            );
          })}
        </div>
        <div className="cal-body" ref={bodyRef}>
          <div className="cal-grid" style={{ height: hours * hourH }}>
            <div className="cal-gutter">
              {Array.from({ length: hours }, (_, i) => (
                <div key={i} className="hour-label" style={{ top: i * hourH }}>{fromMinutes(from + i * 60).replace(':00', '')}<small>h</small></div>
              ))}
            </div>
            {days.map((d) => (
              <div
                key={d}
                className={`cal-col${d === todayISO ? ' today' : ''}${isMobile && d === focusDay ? ' focus' : ''}`}
                onClick={(e) => e.target === e.currentTarget && clickEmpty(d, e)}
              >
                {Array.from({ length: hours }, (_, i) => <div key={i} className="hour-line" style={{ top: i * hourH }} />)}
                {d === todayISO && nowMin >= from && nowMin <= to && <div className="now-line" style={{ top: ((nowMin - from) / 60) * hourH }} />}
                {layout(occs.filter((o) => o.date === d)).map(({ o, lane, lanes }) => (
                  <Block
                    key={o.id}
                    o={o}
                    color={db.students[o.student_id]?.color}
                    name={db.students[o.student_id]?.name ?? '—'}
                    visual={visualOf(o.status, o.status === 'done' ? lessonMoney(o, paid) : undefined)}
                    due={o.status === 'done' ? lessonMoney(o, paid).due : 0}
                    style={{
                      top: ((toMinutes(o.start_time) - from) / 60) * hourH,
                      height: Math.max((o.duration_min / 60) * hourH - 2, 20),
                      left: `calc(${(lane / lanes) * 100}% + 2px)`,
                      width: `calc(${100 / lanes}% - 4px)`,
                    }}
                    compact={isMobile && d !== focusDay}
                  />
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function Kpi({ label, value, sub, tone, onClick }: { label: string; value: string; sub?: string; tone?: 'warn'; onClick?: () => void }) {
  const C = onClick ? 'button' : 'div';
  return (
    <C className={`kpi${tone ? ` ${tone}` : ''}`} onClick={onClick}>
      <span className="kpi-label">{label}</span>
      <span className="kpi-value">{value}{sub && <small>{sub}</small>}</span>
    </C>
  );
}

function Legend() {
  const items: Visual[] = ['scheduled', 'rescheduled', 'due', 'partial', 'paid', 'cancelled'];
  return (
    <div className="legend">
      {items.map((v) => <span key={v} className={`legend-item v-${v}`}><i />{VISUAL_LABEL[v]}</span>)}
    </div>
  );
}

function Block({ o, color, name, visual, due, style, compact }: {
  o: Occurrence; color?: string; name: string; visual: Visual; due: number; style: React.CSSProperties; compact: boolean;
}) {
  return (
    <button
      className={`block v-${visual}${compact ? ' compact' : ''}`}
      style={{ ...style, ['--c' as string]: color }}
      onClick={() => openSheet({ kind: 'lesson', occ: o })}
      title={`${name} · ${o.start_time}–${endTime(o.start_time, o.duration_min)} · ${VISUAL_LABEL[visual]}`}
    >
      <span className="b-name">{compact ? initials(name) : name}</span>
      {!compact && (
        <span className="b-meta">
          {o.start_time}
          {(visual === 'due' || visual === 'partial') ? <b> · {euroCompact(due)}</b> : <> · {euroCompact(o.price)}</>}
        </span>
      )}
      {o.series_id && !compact && <span className="b-rep"><Icon name="repeat" size={11} /></span>}
    </button>
  );
}

const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

/** Reparte en carriles las clases que se solapan en un mismo día */
function layout(list: Occurrence[]) {
  const items = list
    .map((o) => ({ o, s: toMinutes(o.start_time), e: toMinutes(o.start_time) + o.duration_min, lane: 0, lanes: 1 }))
    .sort((a, b) => a.s - b.s || (a.o.status === 'cancelled' ? 1 : -1));
  let group: typeof items = [];
  let groupEnd = -1;
  const close = () => { const n = Math.max(...group.map((g) => g.lane)) + 1; group.forEach((g) => (g.lanes = n)); };
  for (const it of items) {
    if (it.s >= groupEnd && group.length) { close(); group = []; }
    const used = new Set(group.filter((g) => g.e > it.s).map((g) => g.lane));
    let lane = 0;
    while (used.has(lane)) lane++;
    it.lane = lane;
    group.push(it);
    groupEnd = Math.max(groupEnd, it.e);
  }
  if (group.length) close();
  return items;
}

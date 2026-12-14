import { useEffect, useRef, useState } from 'react';
import { fmtMin } from './History';

type Day = { date: string; workedMin: number };
const fromKey = (k: string) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };

/**
 * Colunas com as horas da equipa por dia (uma série, cor da marca).
 * Linha de média tracejada com nome e valor; hoje assinalado no eixo; valor em tooltip ao passar/focar.
 */
export function WeekChart({ days, average, today }: { days: Day[]; average: number; today: string }) {
  const [hover, setHover] = useState<number | null>(null);
  // O SVG usa a largura real do contentor: o texto fica sempre a 12px, no telemóvel e no computador
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const W = width, H = 240, padL = 40, padR = 64, padT = 22, padB = 34;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const maxMin = Math.max(average, ...days.map((d) => d.workedMin), 60);
  const stepH = maxMin > 60 * 40 ? 10 : maxMin > 60 * 16 ? 5 : 2; // ticks em horas redondas
  const topH = Math.ceil(maxMin / 60 / stepH) * stepH;
  const y = (min: number) => padT + plotH - (min / 60 / topH) * plotH;
  const band = plotW / days.length;
  const barW = Math.min(24, band * 0.5);
  const ticks = Array.from({ length: topH / stepH + 1 }, (_, i) => i * stepH);
  const todayIdx = days.findIndex((d) => d.date === today);

  return (
    <div className="chart-wrap" ref={ref}>
      <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img"
        aria-label={`Horas da equipa nos últimos 7 dias. Média ${fmtMin(average)} por dia.`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={padL} x2={W - padR} y1={y(t * 60)} y2={y(t * 60)} className="grid" />
            <text x={padL - 8} y={y(t * 60)} className="tick" textAnchor="end" dominantBaseline="middle">{t}h</text>
          </g>
        ))}
        {days.map((d, i) => {
          const x = padL + band * i + band / 2;
          const h = plotH - (y(d.workedMin) - padT);
          const top = y(d.workedMin);
          const r = Math.min(4, h);
          const label = fromKey(d.date).toLocaleDateString('pt-PT', { weekday: 'short' }).replace('.', '').slice(0, band < 60 ? 3 : 9);
          return (
            <g key={d.date} tabIndex={0} role="img"
              aria-label={`${fromKey(d.date).toLocaleDateString('pt-PT', { weekday: 'long', day: 'numeric', month: 'long' })}: ${fmtMin(d.workedMin)}`}
              onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)}
              onFocus={() => setHover(i)} onBlur={() => setHover(null)}>
              {/* área de toque maior do que a barra */}
              <rect x={padL + band * i} y={padT} width={band} height={plotH} fill="transparent" />
              {d.workedMin > 0 && (
                <path className={`bar ${hover === i ? 'bar-hover' : ''}`}
                  d={`M${x - barW / 2},${padT + plotH} V${top + r} Q${x - barW / 2},${top} ${x - barW / 2 + r},${top}
                      H${x + barW / 2 - r} Q${x + barW / 2},${top} ${x + barW / 2},${top + r} V${padT + plotH} Z`} />
              )}
              {i === todayIdx && d.workedMin > 0 && (
                <text x={x} y={top - 7} className="bar-label" textAnchor="middle">{fmtMin(d.workedMin)}</text>
              )}
              <text x={x} y={H - 12} className={`tick ${i === todayIdx ? 'tick-today' : ''}`} textAnchor="middle">
                {i === todayIdx ? 'Hoje' : label}
              </text>
            </g>
          );
        })}
        <line x1={padL} x2={padL} y1={padT} y2={padT + plotH} className="axis" />
        <line x1={padL} x2={W - padR} y1={padT + plotH} y2={padT + plotH} className="axis" />
        {average > 0 && (
          <g pointerEvents="none">
            <line x1={padL} x2={W - padR} y1={y(average)} y2={y(average)} className="ref" />
            {/* nome e valor da média na margem direita, fora das barras */}
            <text x={W - padR + 6} y={y(average) - 3} className="ref-label">Média</text>
            <text x={W - padR + 6} y={y(average) + 11} className="ref-label">{fmtMin(average)}</text>
          </g>
        )}
      </svg>
      {hover !== null && (
        <div className="chart-tip" style={{ left: `${((padL + band * hover + band / 2) / W) * 100}%` }}>
          <strong>{fmtMin(days[hover].workedMin)}</strong>
          <span>{fromKey(days[hover].date).toLocaleDateString('pt-PT', { weekday: 'long', day: 'numeric', month: 'short' })}</span>
        </div>
      )}
    </div>
  );
}

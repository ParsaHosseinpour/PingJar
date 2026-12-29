import type { MonitorCheckRecord } from '../lib/types';
import { formatLatency } from '../lib/uptime';

interface LatencyChartProps {
  checks: readonly Pick<MonitorCheckRecord, 'checked_at' | 'latency_ms' | 'is_up'>[];
}

const CHART_WIDTH = 640;
const CHART_HEIGHT = 170;
const PAD_LEFT = 46;
const PAD_RIGHT = 12;
const PAD_TOP = 14;
const PAD_BOTTOM = 24;

export function LatencyChart({ checks }: LatencyChartProps) {
  const ordered = [...checks]
    .filter(
      (
        check,
      ): check is Pick<MonitorCheckRecord, 'checked_at' | 'latency_ms' | 'is_up'> & {
        latency_ms: number;
      } => check.latency_ms !== null,
    )
    .sort((a, b) => Date.parse(a.checked_at) - Date.parse(b.checked_at));

  if (ordered.length === 0) {
    return (
      <div className="flex h-36 items-center justify-center rounded-[5px] border border-dashed border-line bg-canvas px-4 text-center text-sm text-ink-muted">
        No latency samples yet. Once checks run, raw response times appear here.
      </div>
    );
  }

  const values = ordered.map((item) => item.latency_ms);
  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  const avgVal = Math.round(values.reduce((sum, v) => sum + v, 0) / values.length);
  const chartMax = Math.max(maxVal * 1.15, 50);

  const innerW = CHART_WIDTH - PAD_LEFT - PAD_RIGHT;
  const innerH = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;

  const points = ordered.map((item, idx) => {
    const x =
      ordered.length === 1
        ? PAD_LEFT + innerW / 2
        : PAD_LEFT + (idx / (ordered.length - 1)) * innerW;
    const y = PAD_TOP + innerH - (item.latency_ms / chartMax) * innerH;
    return { x, y, ...item };
  });

  const polyline = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const midTick = Math.round(chartMax / 2);

  return (
    <div className="min-w-0">
      <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs text-ink-muted tabular-nums">
        <span>
          Min: <strong className="font-medium text-ink">{formatLatency(minVal)}</strong>
        </span>
        <span>
          Avg: <strong className="font-medium text-ink">{formatLatency(avgVal)}</strong>
        </span>
        <span>
          Max: <strong className="font-medium text-ink">{formatLatency(maxVal)}</strong>
        </span>
        <span>
          Samples: <strong className="font-medium text-ink">{ordered.length}</strong>
        </span>
      </div>

      <svg
        viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
        className="h-auto w-full rounded-[5px] border border-line bg-canvas"
        role="img"
        aria-label={`Latency chart across ${ordered.length} recent checks. Min ${minVal}ms, average ${avgVal}ms, max ${maxVal}ms.`}
      >
        {[0, 0.5, 1].map((fraction) => {
          const y = PAD_TOP + innerH - fraction * innerH;
          const label =
            fraction === 0 ? '0' : fraction === 0.5 ? `${midTick}` : `${Math.round(chartMax)}`;
          return (
            <g key={fraction}>
              <line
                x1={PAD_LEFT}
                y1={y}
                x2={CHART_WIDTH - PAD_RIGHT}
                y2={y}
                stroke="var(--color-line)"
                strokeDasharray="3 3"
              />
              <text
                x={PAD_LEFT - 8}
                y={y + 4}
                textAnchor="end"
                fill="var(--color-ink-subtle)"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
              >
                {label}
              </text>
            </g>
          );
        })}

        {points.length > 1 && (
          <polyline
            fill="none"
            stroke="var(--color-ink)"
            strokeWidth="1.75"
            strokeLinejoin="round"
            strokeLinecap="round"
            points={polyline}
          />
        )}

        {points.map((point, index) => (
          <circle
            key={`${point.checked_at}-${index}`}
            cx={point.x}
            cy={point.y}
            r="2.75"
            fill={point.is_up ? 'var(--color-up)' : 'var(--color-down)'}
            stroke="var(--color-surface)"
            strokeWidth="1"
          >
            <title>
              {new Date(point.checked_at).toISOString().replace('T', ' ').slice(0, 19)} UTC ·{' '}
              {point.latency_ms} ms ({point.is_up ? 'up' : 'down'})
            </title>
          </circle>
        ))}

        <text
          x={PAD_LEFT}
          y={CHART_HEIGHT - 6}
          fill="var(--color-ink-subtle)"
          fontSize="10"
          fontFamily="JetBrains Mono, monospace"
        >
          Oldest sample
        </text>
        <text
          x={CHART_WIDTH - PAD_RIGHT}
          y={CHART_HEIGHT - 6}
          textAnchor="end"
          fill="var(--color-ink-subtle)"
          fontSize="10"
          fontFamily="JetBrains Mono, monospace"
        >
          Latest
        </text>
      </svg>
    </div>
  );
}

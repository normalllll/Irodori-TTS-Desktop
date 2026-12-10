import { LineChart } from 'echarts/charts'
import { GridComponent, TooltipComponent } from 'echarts/components'
import * as echarts from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { tokenColor, useThemeName } from '@/features/audio/tokens'
import { smoothLoss } from './state'

echarts.use([LineChart, GridComponent, TooltipComponent, CanvasRenderer])

function alpha(color: string, opacity: number): string {
  const hex = /^#([0-9a-f]{6})$/i.exec(color)?.[1]
  if (!hex) return color
  const value = Number.parseInt(hex, 16)
  return `rgba(${value >> 16}, ${(value >> 8) & 255}, ${value & 255}, ${opacity})`
}

/** The loss by step: raw values thin, their moving average thick over a soft area. The x axis
 * spans the whole plan, so the curve ends where training stands. */
export function LossChart({
  points,
  total,
  className,
}: {
  points: readonly (readonly [number, number])[]
  total: number
  className?: string
}) {
  const { t } = useTranslation()
  const host = useRef<HTMLDivElement>(null)
  const chart = useRef<echarts.ECharts | null>(null)
  const theme = useThemeName()

  useEffect(() => {
    if (!host.current) return
    const instance = echarts.init(host.current, undefined, { renderer: 'canvas' })
    chart.current = instance
    const observer = new ResizeObserver(() => instance.resize())
    observer.observe(host.current)
    return () => {
      observer.disconnect()
      instance.dispose()
      chart.current = null
    }
  }, [])

  useEffect(() => {
    const instance = chart.current
    if (!instance) return
    const losses = points.map(([, loss]) => loss)
    const low = losses.length ? Math.min(...losses) : 0
    const high = losses.length ? Math.max(...losses) : 1
    const pad = Math.max((high - low) * 0.15, 0.02)
    const min = Math.max(0, Math.floor((low - pad) * 20) / 20)
    const max = Math.ceil((high + pad) * 20) / 20
    const interval = (max - min) / 2
    const accent = tokenColor('--accent')
    const muted = tokenColor('--muted')
    // A canvas takes no class: the `font-display` stack is read from its variable.
    const display = getComputedStyle(document.documentElement).getPropertyValue('--font-display')
    instance.setOption(
      {
        animation: false,
        // The top label stands above the highest line, clear of the curve.
        grid: { left: 0, right: 0, top: 18, bottom: 0 },
        tooltip: {
          trigger: 'axis',
          backgroundColor: tokenColor('--raised'),
          borderWidth: 0,
          textStyle: { color: tokenColor('--fg'), fontSize: 12 },
          valueFormatter: (value: unknown) => (typeof value === 'number' ? value.toFixed(3) : ''),
          axisPointer: { lineStyle: { color: tokenColor('--border-dashed') } },
        },
        xAxis: {
          type: 'value',
          min: 0,
          max: Math.max(total, points.at(-1)?.[0] ?? 1),
          show: false,
        },
        yAxis: {
          type: 'value',
          min,
          max,
          interval,
          axisLine: { show: false },
          axisTick: { show: false },
          splitLine: { lineStyle: { color: tokenColor('--fill-strong') } },
          axisLabel: {
            inside: true,
            color: muted,
            fontFamily: display,
            fontSize: 11,
            fontWeight: 600,
            verticalAlign: 'bottom',
            // Only the ends are labelled: a label on a middle line would lie under the curve.
            formatter: (value: number) =>
              Math.abs(value - min - interval) < interval / 2
                ? ''
                : value.toFixed(2).replace(/0$/, ''),
          },
        },
        series: [
          {
            name: t('page_models.loss_raw'),
            type: 'line',
            data: points,
            showSymbol: false,
            lineStyle: { color: tokenColor('--track'), width: 1.2 },
            itemStyle: { color: tokenColor('--track') },
            z: 1,
          },
          {
            name: t('page_models.loss_smooth'),
            type: 'line',
            data: smoothLoss(points),
            showSymbol: false,
            lineStyle: { color: accent, width: 2.6, join: 'round' },
            itemStyle: { color: accent },
            areaStyle: { color: alpha(accent, 0.12) },
            z: 2,
          },
        ],
      },
      { notMerge: true },
    )
  }, [points, total, theme, t])

  return (
    <div
      ref={host}
      role="img"
      aria-label={
        points.length
          ? t('page_models.loss_chart_label', {
              from: (points[0]?.[1] ?? 0).toFixed(2),
              to: (points.at(-1)?.[1] ?? 0).toFixed(3),
            })
          : t('page_models.loss_chart_empty')
      }
      className={className}
    />
  )
}

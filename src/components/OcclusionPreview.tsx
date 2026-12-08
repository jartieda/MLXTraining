import { useEffect, useRef, useState } from 'react'

interface OcclusionPreviewProps {
  readonly base: ImageBitmap | HTMLCanvasElement | HTMLImageElement | null
  readonly gridSize: number
  readonly label: string
}

export function OcclusionPreview({ base, gridSize, label }: OcclusionPreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [cell, setCell] = useState(0)

  useEffect(() => {
    const timer = window.setInterval(() => {
      setCell((current) => (current + 1) % (gridSize * gridSize))
    }, 700)
    return () => window.clearInterval(timer)
  }, [gridSize])

  useEffect(() => {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context) return

    const displaySize = 224
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = displaySize * dpr
    canvas.height = displaySize * dpr
    context.clearRect(0, 0, canvas.width, canvas.height)
    if (base) context.drawImage(base, 0, 0, canvas.width, canvas.height)

    const cellSize = canvas.width / gridSize
    const row = Math.floor(cell / gridSize)
    const column = cell % gridSize
    const styles = getComputedStyle(document.documentElement)
    context.fillStyle = styles.getPropertyValue('--tv-ink-muted').trim()
    context.fillRect(column * cellSize, row * cellSize, cellSize, cellSize)
    context.strokeStyle = styles.getPropertyValue('--tv-white').trim()
    context.lineWidth = Math.max(1, dpr)
    context.strokeRect(column * cellSize, row * cellSize, cellSize, cellSize)
  }, [base, cell, gridSize])

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={label}
      className="h-auto w-full max-w-[224px] rounded border border-border-subtle bg-surface-sunken"
      style={{ aspectRatio: '1 / 1' }}
    />
  )
}

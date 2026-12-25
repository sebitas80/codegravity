import { useEffect, useRef } from 'react'

interface Star {
  angle: number
  radius: number
  speed: number
  baseAlpha: number
  twinkleSpeed: number
  phase: number
}

const STAR_COUNT = 140

/**
 * Decorative canvas starfield in the style of the classic "Starfield Simulation"
 * screensaver: stars drift slowly outward from the center and respawn once they
 * pass the edge, twinkling as they go. Speed is kept low and dots small/dim so
 * it reads as subtle motion behind the onboarding form, not a hyperspace jump.
 */
export default function StarfieldBackground() {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return

    const starColor = getComputedStyle(document.documentElement).getPropertyValue('--fg-primary').trim() || '#ffffff'
    let stars: Star[] = []
    let width = 0
    let height = 0
    let centerX = 0
    let centerY = 0
    let maxRadius = 0
    let frameId = 0
    let lastTime = 0

    function spawn(nearCenter: boolean): Star {
      return {
        angle: Math.random() * Math.PI * 2,
        radius: nearCenter ? Math.random() * maxRadius * 0.06 : Math.random() * maxRadius,
        speed: Math.random() * 10 + 6, // px/sec at the center; accelerates outward below
        baseAlpha: Math.random() * 0.5 + 0.15,
        twinkleSpeed: Math.random() * 0.0012 + 0.0003,
        phase: Math.random() * Math.PI * 2
      }
    }

    function resize() {
      const parent = canvas!.parentElement
      width = parent?.clientWidth ?? window.innerWidth
      height = parent?.clientHeight ?? window.innerHeight
      centerX = width / 2
      centerY = height / 2
      maxRadius = Math.hypot(width, height) / 2 + 20
      const dpr = window.devicePixelRatio || 1
      canvas!.width = width * dpr
      canvas!.height = height * dpr
      canvas!.style.width = `${width}px`
      canvas!.style.height = `${height}px`
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0)

      // Scatter existing stars across their whole path so the field starts already
      // "in flight" instead of every star bursting from the center at once.
      stars = Array.from({ length: STAR_COUNT }, () => spawn(false))
    }

    function draw(time: number) {
      const dt = lastTime ? Math.min((time - lastTime) / 1000, 0.05) : 0
      lastTime = time
      ctx!.clearRect(0, 0, width, height)
      ctx!.fillStyle = starColor

      for (let i = 0; i < stars.length; i++) {
        let s = stars[i]
        const progress = s.radius / maxRadius
        s.radius += s.speed * (0.5 + progress) * dt
        if (s.radius > maxRadius) {
          s = spawn(true)
          stars[i] = s
        }

        const x = centerX + Math.cos(s.angle) * s.radius
        const y = centerY + Math.sin(s.angle) * s.radius
        const fadeIn = Math.min(s.radius / (maxRadius * 0.08), 1)
        const twinkle = Math.sin(time * s.twinkleSpeed + s.phase) * 0.5 + 0.5
        const dotRadius = 0.3 + (s.radius / maxRadius) * 0.9

        ctx!.globalAlpha = s.baseAlpha * fadeIn * (0.4 + 0.6 * twinkle)
        ctx!.beginPath()
        ctx!.arc(x, y, dotRadius, 0, Math.PI * 2)
        ctx!.fill()
      }
      frameId = requestAnimationFrame(draw)
    }

    resize()
    frameId = requestAnimationFrame(draw)

    const observer = new ResizeObserver(resize)
    if (canvas.parentElement) observer.observe(canvas.parentElement)

    return () => {
      cancelAnimationFrame(frameId)
      observer.disconnect()
    }
  }, [])

  return <canvas ref={canvasRef} className="absolute inset-0 pointer-events-none" />
}

import { useEffect, useRef } from 'react'

interface ResizeHandleProps {
  direction: 'horizontal' | 'vertical'
  onResize: (deltaPx: number) => void
}

export default function ResizeHandle({ direction, onResize }: ResizeHandleProps) {
  const draggingRef = useRef(false)
  const lastPosRef  = useRef(0)
  const onResizeRef = useRef(onResize)
  onResizeRef.current = onResize

  useEffect(() => {
    function handleMouseMove(e: MouseEvent) {
      if (!draggingRef.current) return
      const pos   = direction === 'horizontal' ? e.clientX : e.clientY
      const delta = pos - lastPosRef.current
      lastPosRef.current = pos
      onResizeRef.current(delta)
    }
    function handleMouseUp() {
      if (!draggingRef.current) return
      draggingRef.current = false
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }
    window.addEventListener('mousemove', handleMouseMove)
    window.addEventListener('mouseup', handleMouseUp)
    return () => {
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('mouseup', handleMouseUp)
    }
  }, [direction])

  function handleMouseDown(e: React.MouseEvent) {
    e.preventDefault()
    draggingRef.current = true
    lastPosRef.current = direction === 'horizontal' ? e.clientX : e.clientY
    document.body.style.cursor = direction === 'horizontal' ? 'col-resize' : 'row-resize'
    document.body.style.userSelect = 'none'
  }

  return (
    <div
      onMouseDown={handleMouseDown}
      className={
        direction === 'horizontal'
          ? 'w-1 h-full shrink-0 cursor-col-resize bg-border-color hover:bg-accent-blue transition-colors'
          : 'h-1 w-full shrink-0 cursor-row-resize bg-border-color hover:bg-accent-blue transition-colors'
      }
    />
  )
}

let locks = 0
let restore: (() => void) | undefined

/** Shared lock: closing a nested modal must not unlock the page behind its parent. */
export function acquireScrollLock(): () => void {
  if (locks++ === 0) {
    const root = document.documentElement
    const previous = root.style.overflow
    root.style.overflow = 'hidden'
    restore = () => {
      root.style.overflow = previous
    }
  }
  let released = false
  return () => {
    if (released) {
      return
    }
    released = true
    if (--locks === 0) {
      restore?.()
      restore = undefined
    }
  }
}

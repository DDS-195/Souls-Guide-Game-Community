export type ResultSnapshot = { id: string; rect: DOMRect }
const activeMotions = new WeakMap<HTMLElement, Animation>()

export function captureResultLayout(element: HTMLElement | null): ResultSnapshot[] {
  if (!element || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    return []
  }
  return Array.from(element.querySelectorAll<HTMLElement>('.article-feed > .card[data-post-id]'))
    .map((card) => ({ id: card.dataset.postId!, rect: card.getBoundingClientRect() }))
    .filter((item) => item.rect.bottom > 0 && item.rect.top < window.innerHeight)
    .slice(0, 12)
}

function animate(target: HTMLElement, frames: Keyframe[], options: KeyframeAnimationOptions) {
  const animation = target.animate(frames, options)
  activeMotions.set(target, animation)
  const release = () => {
    if (activeMotions.get(target) === animation) {
      activeMotions.delete(target)
    }
  }
  void animation.finished.then(release, release)
}

/** Decorative feedback runs only after the latest requested results have committed. */
export function playResultTransition(element: HTMLElement | null, previous: ResultSnapshot[] = []) {
  if (
    !element?.isConnected ||
    typeof element.animate !== 'function' ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    return
  }
  try {
    const allCards = Array.from(element.querySelectorAll<HTMLElement>('.article-feed > .card'))
    // Cancel only animations owned here, in one batch before measuring resting geometry.
    for (const target of [element, ...allCards]) {
      activeMotions.get(target)?.cancel()
      activeMotions.delete(target)
    }
    const measurements = allCards.map((card) => ({ card, rect: card.getBoundingClientRect() }))
    const visible = measurements
      .filter(({ rect }) => rect.bottom > 0 && rect.top < window.innerHeight)
      .slice(0, 6)
    const mobile = window.matchMedia('(max-width: 767px)').matches
    const sources = new Map(previous.map((item) => [item.id, item.rect]))
    const easing = 'cubic-bezier(.2,.7,.3,1)'
    let entering = 0
    // All layout reads are complete. No DOM clones or measurements in the write phase.
    for (const { card, rect } of visible) {
      const source = sources.get(card.dataset.postId || '')
      if (source && !mobile) {
        const x = source.left - rect.left
        const y = source.top - rect.top
        if (Math.abs(x) + Math.abs(y) > 1) {
          animate(
            card,
            [{ transform: `translate(${x}px, ${y}px)` }, { transform: 'translate(0, 0)' }],
            { duration: 180, easing },
          )
        }
        continue
      }
      animate(
        card,
        mobile
          ? [{ opacity: 0 }, { opacity: 1 }]
          : [
              { opacity: 0, transform: 'translateY(5px)' },
              { opacity: 1, transform: 'translateY(0)' },
            ],
        {
          duration: mobile ? 140 : 180,
          delay: mobile ? 0 : entering++ * 12,
          fill: 'backwards',
          easing,
        },
      )
    }
    if (!allCards.length) {
      animate(element, [{ opacity: 0.6 }, { opacity: 1 }], { duration: 140, easing })
    }
  } catch {
    /* Decorative feedback must never prevent reading results. */
  }
}

type ArticleOrigin = { id: string; location: string; time: number }
let origin: ArticleOrigin | null = null

/** Return navigation is functional state, independent of decorative motion. */
export function captureArticleOrigin(event: MouseEvent, id: number | undefined, location: string) {
  if (
    !id ||
    event.button !== 0 ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    event.altKey
  ) {
    return
  }
  origin = { id: String(id), location, time: Date.now() }
}

export function articleReturnLocation(id: string) {
  return origin?.id === id && Date.now() - origin.time < 30 * 60 * 1000 ? origin.location : null
}

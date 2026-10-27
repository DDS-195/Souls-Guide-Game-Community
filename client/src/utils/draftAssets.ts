export function draftAssetUrls(
  content: string,
  cover: string | null,
  video: string | null,
): string[] {
  const images = Array.from(
    content.matchAll(/<img\b[^>]*\bsrc=["']([^"']+)["']/gi),
    (match) => match[1],
  )
  return [
    ...new Set(
      [cover, video, ...images].filter(
        (url): url is string =>
          typeof url === 'string' &&
          /^\/uploads\/(images|videos)\/[A-Za-z0-9/_\-.]+$/.test(url) &&
          !url.includes('..'),
      ),
    ),
  ]
}

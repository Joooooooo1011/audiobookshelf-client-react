'use client'

import { useEffect } from 'react'

interface SubtitlePlayerProps {
  /** Subfolder base path (empty for root deploys). */
  basePath: string
}

/**
 * Loads the subtitle player (public/subtitles/subtitles.js) once. It follows the page's audio element by itself
 * and stays hidden for books without a subtitle file. See docs/subtitles.md.
 */
export default function SubtitlePlayer({ basePath }: SubtitlePlayerProps) {
  useEffect(() => {
    const script = document.createElement('script')
    script.src = `${basePath}/subtitles/subtitles.js`
    script.async = true
    document.head.appendChild(script)
    return () => script.remove()
  }, [basePath])

  return null
}

import { useEffect, useState } from 'react'

const publicImageWorkspaceBasePath = '/image-workspace'
const imageMapUrl = `${publicImageWorkspaceBasePath}/image-map.json`
let cachedImageMap = null
let imageMapLoadPromise = null

const createLocalPlaceholder = (sectionLabel, imageNumber) => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="640" viewBox="0 0 960 640" role="img" aria-label="${sectionLabel} placeholder ${imageNumber}"><rect width="960" height="640" fill="#0f172a" /><rect x="24" y="24" width="912" height="592" fill="none" stroke="#334155" stroke-width="4" /><text x="50%" y="46%" text-anchor="middle" fill="#bfdbfe" font-family="Arial, sans-serif" font-size="48">${sectionLabel}</text><text x="50%" y="56%" text-anchor="middle" fill="#93c5fd" font-family="Arial, sans-serif" font-size="30">Placeholder ${imageNumber}</text></svg>`
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`
}

const normalizeMapPathToPublicUrl = (mapPath) => {
  if (typeof mapPath !== 'string') return ''
  const normalizedPath = mapPath.replace(/^\.\//, '')
  return `${publicImageWorkspaceBasePath}/${normalizedPath}`
}

const buildSectionImages = (imageMap, sectionKey, sectionLabel, count) => {
  const sectionEntries = Array.isArray(imageMap?.[sectionKey]) ? imageMap[sectionKey] : []

  return Array.from({ length: count }, (_, index) => {
    const imageNumber = index + 1
    const fileUrl = normalizeMapPathToPublicUrl(sectionEntries[index])
    return fileUrl || createLocalPlaceholder(sectionLabel, imageNumber)
  })
}

const loadImageMap = async () => {
  if (cachedImageMap) return cachedImageMap
  if (imageMapLoadPromise) return imageMapLoadPromise

  imageMapLoadPromise = fetch(imageMapUrl)
    .then(async (response) => {
      if (!response.ok) {
        throw new Error(`Unable to load workspace image map: ${response.status}`)
      }

      const payload = await response.json()
      cachedImageMap = payload && typeof payload === 'object' ? payload : {}
      return cachedImageMap
    })
    .catch(() => {
      cachedImageMap = {}
      return cachedImageMap
    })
    .finally(() => {
      imageMapLoadPromise = null
    })

  return imageMapLoadPromise
}

export const useSectionWorkspaceImages = (sectionKey, sectionLabel, count = 1) => {
  const [sectionImages, setSectionImages] = useState(() =>
    buildSectionImages(null, sectionKey, sectionLabel, count),
  )

  useEffect(() => {
    let isMounted = true
    setSectionImages(buildSectionImages(cachedImageMap, sectionKey, sectionLabel, count))

    loadImageMap().then((imageMap) => {
      if (!isMounted) return
      setSectionImages(buildSectionImages(imageMap, sectionKey, sectionLabel, count))
    })

    return () => {
      isMounted = false
    }
  }, [sectionKey, sectionLabel, count])

  return sectionImages
}

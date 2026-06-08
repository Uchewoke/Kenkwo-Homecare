import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const publicDir = path.resolve(__dirname, '../public')

const sanitizeSiteUrl = (url) => url.replace(/\/+$/, '')

const parseEnvText = (rawEnv) => {
  const entries = {}

  rawEnv
    .split(/\r?\n/)
    .map((line) => line.trim())
    .forEach((line) => {
      if (!line || line.startsWith('#')) return

      const equalsIndex = line.indexOf('=')
      if (equalsIndex <= 0) return

      const key = line.slice(0, equalsIndex).trim()
      let value = line.slice(equalsIndex + 1).trim()

      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1)
      }

      entries[key] = value
    })

  return entries
}

const readEnvFile = async (filePath) => {
  try {
    const rawEnv = await readFile(filePath, 'utf8')
    return parseEnvText(rawEnv)
  } catch {
    return {}
  }
}

const dotEnvValues = await readEnvFile(path.resolve(__dirname, '../.env'))
const dotEnvProductionValues = await readEnvFile(path.resolve(__dirname, '../.env.production'))

const configuredSiteUrl =
  process.env.VITE_PUBLIC_SITE_URL ||
  dotEnvProductionValues.VITE_PUBLIC_SITE_URL ||
  dotEnvValues.VITE_PUBLIC_SITE_URL ||
  'https://www.example.com'

const siteUrl = sanitizeSiteUrl(configuredSiteUrl)

const xmlEscape = (value) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')

const baseEntries = [
  {
    loc: `${siteUrl}/`,
    changefreq: 'weekly',
    priority: '1.0',
  },
  {
    loc: `${siteUrl}/news`,
    changefreq: 'weekly',
    priority: '0.8',
  },
]

const loadNewsPostsForSitemap = async () => {
  try {
    const module = await import('../src/news/posts.js')
    const sourcePosts = module?.newsPosts

    if (!Array.isArray(sourcePosts)) return []

    return sourcePosts.filter(
      (post) =>
        post &&
        typeof post === 'object' &&
        typeof post.slug === 'string' &&
        post.slug.trim().length > 0,
    )
  } catch (error) {
    console.warn(
      `Sitemap prebuild warning: could not load news posts module. Continuing with base routes only. ${
        error instanceof Error ? error.message : String(error)
      }`,
    )

    return []
  }
}

const generateSitemapArtifacts = async () => {
  const newsPosts = await loadNewsPostsForSitemap()
  const articleEntries = newsPosts.map((post) => ({
    loc: `${siteUrl}/news/${post.slug}`,
    lastmod: post.updatedAt || post.publishedAt,
    changefreq: 'monthly',
    priority: '0.7',
  }))

  const allEntries = [...baseEntries, ...articleEntries]

  const urlXml = allEntries
    .map((entry) => {
      const lines = [
        '  <url>',
        `    <loc>${xmlEscape(entry.loc)}</loc>`,
        entry.lastmod ? `    <lastmod>${xmlEscape(entry.lastmod)}</lastmod>` : '',
        `    <changefreq>${entry.changefreq}</changefreq>`,
        `    <priority>${entry.priority}</priority>`,
        '  </url>',
      ].filter(Boolean)

      return lines.join('\n')
    })
    .join('\n')

  const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urlXml}
</urlset>
`

  const robotsTxt = `User-agent: *
Allow: /

User-agent: GPTBot
Allow: /

Host: ${siteUrl.replace(/^https?:\/\//, '')}
Sitemap: ${siteUrl}/sitemap.xml
`

  await mkdir(publicDir, { recursive: true })
  await writeFile(path.join(publicDir, 'sitemap.xml'), sitemapXml, 'utf8')
  await writeFile(path.join(publicDir, 'robots.txt'), robotsTxt, 'utf8')

  console.log(`Generated sitemap with ${allEntries.length} URLs: ${path.join(publicDir, 'sitemap.xml')}`)
  console.log(`Generated robots file: ${path.join(publicDir, 'robots.txt')}`)
}

try {
  await generateSitemapArtifacts()
} catch (error) {
  console.warn(
    `Sitemap prebuild warning: generation failed, but build will continue. ${
      error instanceof Error ? error.message : String(error)
    }`,
  )
}
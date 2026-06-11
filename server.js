import express from 'express'
import { createServer } from 'http'
import fs from 'fs'
import path from 'path'
import multer from 'multer'
import { DatabaseSync } from 'node:sqlite'
import { Server } from 'socket.io'
import cors from 'cors'
import { fileURLToPath } from 'url'
import dotenv from 'dotenv'
import nodemailer from 'nodemailer'
import { defaultAssistantFaq, findAssistantFaqResponse } from './apps/public/src/components/assistantFaq.js'

dotenv.config()

const app = express()

const defaultAllowedOrigins = ['http://localhost:5173', 'http://localhost:5174']
const adminFaqToken = (process.env.ADMIN_FAQ_TOKEN || '').trim()
const allowedOrigins = (process.env.CORS_ORIGINS || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean)

if (allowedOrigins.length === 0) {
  allowedOrigins.push(...defaultAllowedOrigins)
}

const corsOptions = {
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true)
      return
    }

    callback(new Error(`Origin ${origin} not allowed by CORS`))
  },
}

app.use(cors(corsOptions))
app.use(express.json())

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const uploadsDir = path.join(__dirname, 'uploads', 'career-applications')
const dataDir = path.join(__dirname, 'data')
const applicationsStorePath = path.join(dataDir, 'career-applications.json')
const databasePath = path.join(dataDir, 'career-applications.db')
const assistantFaqPath = path.join(__dirname, 'apps', 'public', 'public', 'assistant-faq.json')
const newsPostsPath = path.join(__dirname, 'apps', 'public', 'public', 'news-posts.json')
const assistantConversationPath = path.join(dataDir, 'assistant-conversations.json')
const assistantHistoryLimitValue = Number.parseInt(
  process.env.ASSISTANT_SESSION_HISTORY_LIMIT || '20',
  10,
)
const assistantHistoryLimit = Number.isFinite(assistantHistoryLimitValue)
  ? Math.min(Math.max(assistantHistoryLimitValue, 6), 100)
  : 20
const openAiApiKey = (process.env.OPENAI_API_KEY || '').trim()
const openAiModel = (process.env.OPENAI_MODEL || 'gpt-4o-mini').trim()
const openAiRealtimeModel = (process.env.OPENAI_REALTIME_MODEL || 'gpt-4o-realtime-preview').trim()
const openAiRealtimeVoice = (process.env.OPENAI_REALTIME_VOICE || 'alloy').trim()

// Email configuration
const emailFromAddress = (process.env.EMAIL_FROM_ADDRESS || 'noreply@kenkwohomecare.com').trim()
const emailSmtpHost = (process.env.EMAIL_SMTP_HOST || '').trim()
const emailSmtpPort = Number.parseInt(process.env.EMAIL_SMTP_PORT || '587', 10)
const emailSmtpUser = (process.env.EMAIL_SMTP_USER || '').trim()
const emailSmtpPassword = (process.env.EMAIL_SMTP_PASSWORD || '').trim()
const emailSmtpSecure = process.env.EMAIL_SMTP_SECURE === 'true'
const adminEmail = (process.env.ADMIN_EMAIL || 'kenkwohealth@gmail.com').trim()

// Initialize email transporter
let emailTransporter = null
if (emailSmtpHost && emailSmtpUser && emailSmtpPassword) {
  emailTransporter = nodemailer.createTransport({
    host: emailSmtpHost,
    port: emailSmtpPort,
    secure: emailSmtpSecure,
    auth: {
      user: emailSmtpUser,
      pass: emailSmtpPassword,
    },
  })
} else if (process.env.NODE_ENV === 'production') {
  console.warn('Email configuration not found. Career application emails will not be sent.')
}

const sendCareerApplicationEmail = async (application, resumePath) => {
  if (!emailTransporter) {
    if (process.env.NODE_ENV === 'production') {
      console.warn('Email transporter not configured. Skipping application emails.')
    }
    return
  }

  try {
    // Email to applicant
    const applicantMailOptions = {
      from: emailFromAddress,
      to: application.email,
      subject: 'Career Application Received - Kenkwo Homecare',
      html: `
        <div style="font-family: Arial, sans-serif; color: #333; line-height: 1.6;">
          <h2 style="color: #0066cc;">Thank You for Your Application</h2>
          <p>Dear ${application.fullName},</p>
          <p>We have successfully received your career application for the <strong>${application.position}</strong> position.</p>
          <h3>Application Details:</h3>
          <ul>
            <li><strong>Position:</strong> ${application.position}</li>
            <li><strong>City:</strong> ${application.city}</li>
            <li><strong>Availability:</strong> ${application.availability}</li>
            <li><strong>Application ID:</strong> ${application.id}</li>
            <li><strong>Submitted:</strong> ${new Date(application.submittedAt).toLocaleString()}</li>
          </ul>
          <p>Our hiring team will review your application and contact you within 3-5 business days if we'd like to move forward.</p>
          <p>If you have any questions, please contact us at <a href="tel:7705447477">770-544-7477</a> or <a href="mailto:kenkwohealth@gmail.com">kenkwohealth@gmail.com</a>.</p>
          <p>Best regards,<br/>Kenkwo Homecare Team</p>
        </div>
      `,
    }

    await emailTransporter.sendMail(applicantMailOptions)
    console.log(`[email] Application confirmation sent to ${application.email}`)

    // Email to admin
    const adminMailOptions = {
      from: emailFromAddress,
      to: adminEmail,
      subject: `New Career Application: ${application.fullName} - ${application.position}`,
      html: `
        <div style="font-family: Arial, sans-serif; color: #333; line-height: 1.6;">
          <h2 style="color: #0066cc;">New Career Application Received</h2>
          <h3>Applicant Information:</h3>
          <ul>
            <li><strong>Name:</strong> ${application.fullName}</li>
            <li><strong>Email:</strong> <a href="mailto:${application.email}">${application.email}</a></li>
            <li><strong>Phone:</strong> <a href="tel:${application.phone}">${application.phone}</a></li>
            <li><strong>Position:</strong> ${application.position}</li>
            <li><strong>City:</strong> ${application.city}</li>
            <li><strong>Availability:</strong> ${application.availability}</li>
            <li><strong>Application ID:</strong> ${application.id}</li>
            <li><strong>Submitted:</strong> ${new Date(application.submittedAt).toLocaleString()}</li>
          </ul>
          <h3>Experience:</h3>
          <p>${application.experience.replace(/\n/g, '<br>')}</p>
          ${application.certifications ? `<h3>Certifications:</h3><p>${application.certifications.replace(/\n/g, '<br>')}</p>` : ''}
          <p style="margin-top: 20px; color: #666; font-size: 12px;">Resume attached to upload folder: ${resumePath}</p>
        </div>
      `,
    }

    await emailTransporter.sendMail(adminMailOptions)
    console.log(`[email] Application notification sent to ${adminEmail}`)
  } catch (error) {
    console.error('[email] Failed to send career application emails:', error)
  }
}

fs.mkdirSync(uploadsDir, { recursive: true })
fs.mkdirSync(dataDir, { recursive: true })
app.use('/uploads', express.static(path.join(__dirname, 'uploads')))

const storage = multer.diskStorage({
  destination: (_req, _file, callback) => {
    callback(null, uploadsDir)
  },
  filename: (_req, file, callback) => {
    const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`
    const extension = path.extname(file.originalname)
    const safeBaseName = path
      .basename(file.originalname, extension)
      .replace(/[^a-zA-Z0-9-_]+/g, '-')
      .slice(0, 50)

    callback(null, `${safeBaseName}-${uniqueSuffix}${extension}`)
  },
})

const upload = multer({
  storage,
  limits: {
    fileSize: 5 * 1024 * 1024,
  },
  fileFilter: (_req, file, callback) => {
    const allowedExtensions = ['.pdf', '.doc', '.docx']
    const extension = path.extname(file.originalname).toLowerCase()
    const mimeTypeAllowed =
      file.mimetype === 'application/pdf' ||
      file.mimetype === 'application/msword' ||
      file.mimetype ===
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

    if (allowedExtensions.includes(extension) && mimeTypeAllowed) {
      callback(null, true)
      return
    }

    callback(new Error('Resume must be a PDF, DOC, or DOCX file.'))
  },
})

const db = new DatabaseSync(databasePath)
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS career_applications (
    id TEXT PRIMARY KEY,
    full_name TEXT NOT NULL,
    email TEXT NOT NULL,
    phone TEXT NOT NULL,
    position TEXT NOT NULL,
    city TEXT NOT NULL,
    availability TEXT NOT NULL,
    experience TEXT NOT NULL,
    certifications TEXT NOT NULL DEFAULT '',
    authorization INTEGER NOT NULL,
    resume_original_name TEXT NOT NULL,
    resume_file_name TEXT NOT NULL,
    resume_path TEXT NOT NULL,
    resume_mime_type TEXT NOT NULL,
    resume_size INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'new',
    reviewer_notes TEXT NOT NULL DEFAULT '',
    submitted_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    reviewed_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_career_applications_status ON career_applications(status);
  CREATE INDEX IF NOT EXISTS idx_career_applications_position ON career_applications(position);
  CREATE INDEX IF NOT EXISTS idx_career_applications_submitted_at ON career_applications(submitted_at DESC);
`)

const insertCareerApplicationStatement = db.prepare(`
  INSERT INTO career_applications (
    id,
    full_name,
    email,
    phone,
    position,
    city,
    availability,
    experience,
    certifications,
    authorization,
    resume_original_name,
    resume_file_name,
    resume_path,
    resume_mime_type,
    resume_size,
    status,
    reviewer_notes,
    submitted_at,
    updated_at,
    reviewed_at
  ) VALUES (
    :id,
    :fullName,
    :email,
    :phone,
    :position,
    :city,
    :availability,
    :experience,
    :certifications,
    :authorization,
    :resumeOriginalName,
    :resumeFileName,
    :resumePath,
    :resumeMimeType,
    :resumeSize,
    :status,
    :reviewerNotes,
    :submittedAt,
    :updatedAt,
    :reviewedAt
  )
`)

const updateCareerApplicationStatement = db.prepare(`
  UPDATE career_applications
  SET status = :status,
      reviewer_notes = :reviewerNotes,
      updated_at = :updatedAt,
      reviewed_at = :reviewedAt
  WHERE id = :id
`)

const deleteCareerApplicationStatement = db.prepare('DELETE FROM career_applications WHERE id = ?')
const getCareerApplicationStatement = db.prepare('SELECT * FROM career_applications WHERE id = ?')

const mapCareerApplication = (row) => ({
  id: row.id,
  fullName: row.full_name,
  email: row.email,
  phone: row.phone,
  position: row.position,
  city: row.city,
  availability: row.availability,
  experience: row.experience,
  certifications: row.certifications,
  authorization: Boolean(row.authorization),
  resume: {
    originalName: row.resume_original_name,
    fileName: row.resume_file_name,
    path: row.resume_path,
    mimeType: row.resume_mime_type,
    size: row.resume_size,
  },
  status: row.status,
  reviewerNotes: row.reviewer_notes,
  submittedAt: row.submitted_at,
  updatedAt: row.updated_at,
  reviewedAt: row.reviewed_at,
})

const normalizeAssistantFaqEntry = (entry) => {
  if (!entry || typeof entry !== 'object') return null

  const keywords = Array.isArray(entry.keywords)
    ? entry.keywords
        .filter((keyword) => typeof keyword === 'string')
        .map((keyword) => keyword.trim().toLowerCase())
        .filter(Boolean)
    : []

  const response = typeof entry.response === 'string' ? entry.response.trim() : ''

  if (keywords.length === 0 || response.length === 0) {
    return null
  }

  return {
    id: typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim() : `faq-${Date.now()}`,
    keywords,
    response,
    leadType: entry.leadType === 'caregiver' ? 'caregiver' : 'client',
  }
}

const normalizeAssistantFaqConfig = (payload) => {
  const sourceItems = Array.isArray(payload) ? payload : payload?.items
  if (!Array.isArray(sourceItems)) {
    return null
  }

  const items = sourceItems.map(normalizeAssistantFaqEntry).filter(Boolean)
  if (items.length === 0) {
    return null
  }

  return {
    version:
      typeof payload?.version === 'string' && payload.version.trim()
        ? payload.version.trim()
        : '1.0',
    lastUpdated: new Date().toISOString().slice(0, 10),
    items,
  }
}

const readAssistantFaqConfig = () => {
  if (!fs.existsSync(assistantFaqPath)) {
    return null
  }

  try {
    const raw = fs.readFileSync(assistantFaqPath, 'utf8')
    const parsed = JSON.parse(raw)
    return normalizeAssistantFaqConfig(parsed)
  } catch {
    return null
  }
}

const normalizeNewsPost = (post) => {
  if (!post || typeof post !== 'object') return null

  const requiredTextFields = [
    'slug',
    'title',
    'excerpt',
    'publishedAt',
    'updatedAt',
    'author',
    'category',
    'heroImage',
  ]

  const hasAllRequiredFields = requiredTextFields.every(
    (field) => typeof post[field] === 'string' && post[field].trim().length > 0,
  )

  const tags = Array.isArray(post.tags)
    ? post.tags.filter((tag) => typeof tag === 'string').map((tag) => tag.trim()).filter(Boolean)
    : []

  const content = Array.isArray(post.content)
    ? post.content
        .filter((paragraph) => typeof paragraph === 'string')
        .map((paragraph) => paragraph.trim())
        .filter(Boolean)
    : []

  if (!hasAllRequiredFields || content.length === 0) {
    return null
  }

  return {
    slug: post.slug.trim(),
    title: post.title.trim(),
    excerpt: post.excerpt.trim(),
    publishedAt: post.publishedAt.trim(),
    updatedAt: post.updatedAt.trim(),
    author: post.author.trim(),
    category: post.category.trim(),
    tags,
    heroImage: post.heroImage.trim(),
    content,
  }
}

const normalizeNewsPostsConfig = (payload) => {
  const sourceItems = Array.isArray(payload) ? payload : payload?.items
  if (!Array.isArray(sourceItems)) {
    return null
  }

  const items = sourceItems.map(normalizeNewsPost).filter(Boolean)
  if (items.length === 0) {
    return null
  }

  return {
    version:
      typeof payload?.version === 'string' && payload.version.trim()
        ? payload.version.trim()
        : '1.0',
    lastUpdated: new Date().toISOString().slice(0, 10),
    items,
  }
}

const readNewsPostsConfig = () => {
  if (!fs.existsSync(newsPostsPath)) {
    return null
  }

  try {
    const raw = fs.readFileSync(newsPostsPath, 'utf8')
    const parsed = JSON.parse(raw)
    return normalizeNewsPostsConfig(parsed)
  } catch {
    return null
  }
}

const readAssistantConversationStore = () => {
  if (!fs.existsSync(assistantConversationPath)) {
    return {}
  }

  try {
    const raw = fs.readFileSync(assistantConversationPath, 'utf8')
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {}
    }

    return parsed
  } catch {
    return {}
  }
}

let assistantConversationStore = readAssistantConversationStore()

const persistAssistantConversationStore = () => {
  fs.writeFileSync(
    assistantConversationPath,
    `${JSON.stringify(assistantConversationStore, null, 2)}\n`,
    'utf8',
  )
}

const trimAssistantHistory = (history) => history.slice(-assistantHistoryLimit)

const buildAssistantSystemPromptLegacy = ({ phoneNumber, bookingEmail }) => `
You are the Kenkwo Homecare voice assistant.
Be warm, concise, and helpful.
Use the client's tone when appropriate and keep responses focused on care services, scheduling, contact details, caregivers, and general support.
If a question is outside the business scope, briefly say you can help with homecare topics and direct them to ${phoneNumber} or ${bookingEmail}.
Do not invent pricing, medical advice, or policy details.
If the user asks for a next step, suggest a consultation, call, or email.
`.trim()

const generateAssistantReplyLegacy = async ({ messageText, sessionId, contactDetails }) => {
  const faqEntries = readAssistantFaqConfig()?.items ?? defaultAssistantFaq
  const faqResponse = findAssistantFaqResponse(messageText, contactDetails, faqEntries)

  if (faqResponse) {
    return { reply: faqResponse, source: 'faq' }
  }

  const fallbackReply = `Thank you for reaching out. For client care support or caregiver opportunities, call ${contactDetails.phoneNumber} or email ${contactDetails.bookingEmail}, and our team will guide you to the right next step.`

  if (!openAiApiKey) {
    return { reply: fallbackReply, source: 'fallback' }
  }

  const history = sessionId ? getAssistantConversationHistory(sessionId) : []
  const messages = [
    { role: 'system', content: buildAssistantSystemPrompt(contactDetails) },
    ...history.map((entry) => ({
      role: entry.role === 'assistant' ? 'assistant' : 'user',
      content: entry.text,
    })),
    { role: 'user', content: messageText },
  ]

  try {
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${openAiApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: openAiModel,
        messages,
        temperature: 0.3,
        max_tokens: 240,
      }),
    })

    if (!response.ok) {
      const errorText = await response.text()
      throw new Error(`OpenAI request failed: ${response.status} ${errorText}`)
    }

    const payload = await response.json()
    const reply = payload?.choices?.[0]?.message?.content?.trim()

    if (!reply) {
      return { reply: fallbackReply, source: 'fallback' }
    }

    return { reply, source: 'openai' }
  } catch (error) {
    console.error('Assistant response generation failed:', error)
    return { reply: fallbackReply, source: 'fallback' }
  }
}

const getAdminTokenFromRequest = (req) => {
  const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : ''
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim()
  }

  const xAdminToken = req.headers['x-admin-token']
  if (typeof xAdminToken === 'string') {
    return xAdminToken.trim()
  }

  const xAdminKey = req.headers['x-admin-key']
  if (typeof xAdminKey === 'string') {
    return xAdminKey.trim()
  }

  return ''
}

const requireAdminFaqAuth = (req, res, next) => {
  if (!adminFaqToken) {
    return res.status(503).json({
      message: 'Admin FAQ auth is not configured. Set ADMIN_FAQ_TOKEN on the server.',
    })
  }

  const providedToken = getAdminTokenFromRequest(req)
  if (!providedToken || providedToken !== adminFaqToken) {
    return res.status(401).json({ message: 'Unauthorized admin token.' })
  }

  return next()
}

const migrateLegacyCareerApplications = () => {
  if (!fs.existsSync(applicationsStorePath)) {
    return
  }

  const existingCount = db.prepare('SELECT COUNT(*) AS count FROM career_applications').get().count
  if (existingCount > 0) {
    return
  }

  try {
    const fileContents = fs.readFileSync(applicationsStorePath, 'utf8')
    const parsed = JSON.parse(fileContents)

    if (!Array.isArray(parsed) || parsed.length === 0) {
      return
    }

    db.exec('BEGIN')
    for (const application of parsed) {
      insertCareerApplicationStatement.run({
        id: application.id,
        fullName: application.fullName ?? '',
        email: application.email ?? '',
        phone: application.phone ?? '',
        position: application.position ?? '',
        city: application.city ?? '',
        availability: application.availability ?? '',
        experience: application.experience ?? '',
        certifications: application.certifications ?? '',
        authorization: application.authorization ? 1 : 0,
        resumeOriginalName: application.resume?.originalName ?? '',
        resumeFileName: application.resume?.fileName ?? '',
        resumePath: application.resume?.path ?? '',
        resumeMimeType: application.resume?.mimeType ?? '',
        resumeSize: application.resume?.size ?? 0,
        status: application.status ?? 'new',
        reviewerNotes: application.reviewerNotes ?? '',
        submittedAt: application.submittedAt ?? new Date().toISOString(),
        updatedAt: application.updatedAt ?? application.submittedAt ?? new Date().toISOString(),
        reviewedAt: application.reviewedAt ?? null,
      })
    }
    db.exec('COMMIT')
    console.log(`Migrated ${parsed.length} career applications into SQLite.`)
  } catch (error) {
    db.exec('ROLLBACK')
    console.error('Failed to migrate legacy career applications:', error)
  }
}

migrateLegacyCareerApplications()

const httpServer = createServer(app)

const io = new Server(httpServer, {
  cors: {
    origin: allowedOrigins,
    methods: ['GET', 'POST'],
  },
})

// In-memory message store per room (session-scoped)
const roomMessages = {}
const assistantSessions = new Map()
const assistantContactDetails = {
  phoneNumber: '770-544-7477',
  bookingEmail: 'kenkwohealth@gmail.com',
}

const trimRoomMessageHistory = (messages, maxMessages = 12) => messages.slice(-maxMessages)

const normalizeAssistantMessage = (message) => {
  if (!message || typeof message !== 'object') return null

  const role = message.role === 'assistant' ? 'assistant' : 'user'
  const content = typeof message.content === 'string' ? message.content.trim() : ''

  if (!content) return null

  return { role, content }
}

const getAssistantSession = (sessionId) => {
  if (!sessionId) return null

  if (!assistantSessions.has(sessionId)) {
    assistantSessions.set(sessionId, {
      history: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })
  }

  return assistantSessions.get(sessionId)
}

const getAssistantConversationHistory = (sessionId) => {
  const session = getAssistantSession(sessionId)
  return session ? trimAssistantHistory(session.history) : []
}

const saveAssistantConversationTurn = (sessionId, role, content) => {
  const session = getAssistantSession(sessionId)
  if (!session || typeof content !== 'string' || !content.trim()) {
    return session
  }

  const normalizedMessage = normalizeAssistantMessage({ role, content })
  if (!normalizedMessage) {
    return session
  }

  session.history.push({
    ...normalizedMessage,
    timestamp: new Date().toISOString(),
  })
  session.history = trimAssistantHistory(session.history)
  session.updatedAt = new Date().toISOString()
  return session
}

const buildAssistantSystemPrompt = ({ phoneNumber, bookingEmail }) => `You are the Kenkwo Homecare voice and chat assistant.
Help patients and family members with home care services, consultations, booking, careers, contact details, and basic website navigation.
Be concise, warm, and practical.
If you do not know something, direct the user to call ${phoneNumber} or email ${bookingEmail}.
Never invent policies, prices, medical advice, or credentials.`

const buildAssistantLocalReply = (messageText, contactDetails) => {
  const faqResponse = findAssistantFaqResponse(messageText, contactDetails, readAssistantFaqConfig()?.items ?? defaultAssistantFaq)
  if (faqResponse) {
    return { reply: faqResponse, source: 'faq' }
  }

  return {
    reply: `Thanks for your question. For care support, booking, or caregiver opportunities, call ${contactDetails.phoneNumber} or email ${contactDetails.bookingEmail}, and we will guide you to the right next step.`,
    source: 'fallback',
  }
}

const callOpenAiAssistant = async ({ messageText, history, contactDetails }) => {
  const apiKey = (process.env.OPENAI_API_KEY || '').trim()
  if (!apiKey) {
    if (process.env.NODE_ENV === 'production') {
      console.warn('OPENAI_API_KEY is not configured. Assistant will use local fallback replies.')
    }
    return null
  }

  const model = (process.env.OPENAI_MODEL || 'gpt-4.1-mini').trim()
  const payload = {
    model,
    input: [
      {
        role: 'system',
        content: [{ type: 'text', text: buildAssistantSystemPrompt(contactDetails) }],
      },
      ...history.map((entry) => ({
        role: entry.role,
        content: [{ type: 'text', text: entry.content }],
      })),
      {
        role: 'user',
        content: [{ type: 'text', text: messageText }],
      },
    ],
  }

  const response = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(payload),
  })

  if (!response.ok) {
    const errorText = await response.text().catch(() => '')
    throw new Error(errorText || `OpenAI request failed with status ${response.status}`)
  }

  const data = await response.json()
  const responseText =
    data.output_text ||
    data.output?.flatMap((item) => item.content || []).find((contentItem) => contentItem.type === 'output_text')?.text ||
    ''

  return typeof responseText === 'string' ? responseText.trim() : ''
}

const generateAssistantReply = async ({ messageText, sessionId, contactDetails }) => {
  const history = sessionId ? getAssistantConversationHistory(sessionId) : []

  try {
    const reply = await callOpenAiAssistant({ messageText, history, contactDetails })
    if (reply) {
      return { reply, source: 'openai' }
    }
  } catch (error) {
    console.error('OpenAI assistant request failed:', error)
  }

  return buildAssistantLocalReply(messageText, contactDetails)
}

const buildRealtimeAssistantInstructions = (purpose) => {
  if (purpose === 'portal') {
    return [
      'You are the Kenkwo Operations Portal voice assistant.',
      'Help staff with portal navigation, messaging workflows, application review, and operational questions.',
      'Keep responses short, practical, and action-oriented.',
      `If a question is outside the portal workflow, direct the user to ${assistantContactDetails.phoneNumber} or ${assistantContactDetails.bookingEmail}.`,
    ].join(' ')
  }

  return [
    'You are the Kenkwo Homecare voice assistant.',
    'Help patients and families with services, booking, contact details, and general support.',
    'Keep responses warm, concise, and easy to follow.',
    `If a question is outside the business scope, direct the user to ${assistantContactDetails.phoneNumber} or ${assistantContactDetails.bookingEmail}.`,
  ].join(' ')
}

const buildCareerApplicationsQuery = ({ search, status, position, limit, offset }) => {
  const whereClauses = []
  const queryParams = {}

  if (status) {
    whereClauses.push('status = :status')
    queryParams.status = status
  }

  if (position) {
    whereClauses.push('position = :position')
    queryParams.position = position
  }

  if (search) {
    whereClauses.push(`(
      LOWER(full_name) LIKE LOWER(:search) OR
      LOWER(email) LIKE LOWER(:search) OR
      LOWER(phone) LIKE LOWER(:search) OR
      LOWER(position) LIKE LOWER(:search) OR
      LOWER(city) LIKE LOWER(:search) OR
      LOWER(availability) LIKE LOWER(:search) OR
      LOWER(experience) LIKE LOWER(:search) OR
      LOWER(certifications) LIKE LOWER(:search)
    )`)
    queryParams.search = `%${search}%`
  }

  const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : ''

  return {
    countSql: `SELECT COUNT(*) AS count FROM career_applications ${whereSql}`,
    countParams: queryParams,
    listSql: `
      SELECT *
      FROM career_applications
      ${whereSql}
      ORDER BY datetime(submitted_at) DESC
      LIMIT :limit OFFSET :offset
    `,
    listParams: {
      ...queryParams,
      limit,
      offset,
    },
  }
}

app.get('/api/career-applications', (req, res) => {
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : ''
  const status = typeof req.query.status === 'string' ? req.query.status.trim() : ''
  const position = typeof req.query.position === 'string' ? req.query.position.trim() : ''
  const limitValue = Number.parseInt(
    typeof req.query.limit === 'string' ? req.query.limit : '25',
    10,
  )
  const offsetValue = Number.parseInt(
    typeof req.query.offset === 'string' ? req.query.offset : '0',
    10,
  )

  const limit = Number.isFinite(limitValue) ? Math.min(Math.max(limitValue, 1), 100) : 25
  const offset = Number.isFinite(offsetValue) ? Math.max(offsetValue, 0) : 0

  const { countSql, countParams, listSql, listParams } = buildCareerApplicationsQuery({
    search,
    status,
    position,
    limit,
    offset,
  })

  const total = db.prepare(countSql).get(countParams).count
  const applications = db.prepare(listSql).all(listParams).map(mapCareerApplication)
  const statusCounts = db
    .prepare('SELECT status, COUNT(*) AS count FROM career_applications GROUP BY status')
    .all()
  const availablePositions = db
    .prepare('SELECT DISTINCT position FROM career_applications ORDER BY position ASC')
    .all()
    .map((row) => row.position)

  res.json({
    applications,
    total,
    statusCounts,
    availablePositions,
    filters: {
      search,
      status,
      position,
      limit,
      offset,
    },
  })
})

app.get('/api/career-applications/:id', (req, res) => {
  const application = getCareerApplicationStatement.get(req.params.id)

  if (!application) {
    return res.status(404).json({ message: 'Career application not found.' })
  }

  return res.json({ application: mapCareerApplication(application) })
})

app.post('/api/career-applications', upload.single('resume'), (req, res) => {
  const now = new Date().toISOString()
  const {
    fullName,
    email,
    phone,
    position,
    city,
    availability,
    experience,
    certifications,
    authorization,
  } = req.body

  const missingFields = []
  if (!fullName?.trim()) missingFields.push('fullName')
  if (!email?.trim()) missingFields.push('email')
  if (!phone?.trim()) missingFields.push('phone')
  if (!position?.trim()) missingFields.push('position')
  if (!city?.trim()) missingFields.push('city')
  if (!availability?.trim()) missingFields.push('availability')
  if (!experience?.trim()) missingFields.push('experience')
  if (!authorization) missingFields.push('authorization')
  if (!req.file) missingFields.push('resume')

  if (missingFields.length > 0) {
    return res.status(400).json({
      message: 'Please complete all required fields.',
      missingFields,
    })
  }

  const emailIsValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  if (!emailIsValid) {
    return res.status(400).json({ message: 'Please enter a valid email address.' })
  }

  const application = {
    id: `care-${Date.now()}`,
    fullName: fullName.trim(),
    email: email.trim(),
    phone: phone.trim(),
    position: position.trim(),
    city: city.trim(),
    availability: availability.trim(),
    experience: experience.trim(),
    certifications: certifications?.trim() || '',
    authorization: authorization === 'on' || authorization === 'true',
    resume: {
      originalName: req.file.originalname,
      fileName: req.file.filename,
      path: `/uploads/career-applications/${req.file.filename}`,
      mimeType: req.file.mimetype,
      size: req.file.size,
    },
    status: 'new',
    reviewerNotes: '',
    submittedAt: now,
    updatedAt: now,
    reviewedAt: null,
  }

  insertCareerApplicationStatement.run({
    id: application.id,
    fullName: application.fullName,
    email: application.email,
    phone: application.phone,
    position: application.position,
    city: application.city,
    availability: application.availability,
    experience: application.experience,
    certifications: application.certifications,
    authorization: application.authorization ? 1 : 0,
    resumeOriginalName: application.resume.originalName,
    resumeFileName: application.resume.fileName,
    resumePath: application.resume.path,
    resumeMimeType: application.resume.mimeType,
    resumeSize: application.resume.size,
    status: application.status,
    reviewerNotes: application.reviewerNotes,
    submittedAt: application.submittedAt,
    updatedAt: application.updatedAt,
    reviewedAt: application.reviewedAt,
  })

  console.log(`[career-application] ${application.fullName} (${application.position})`)

  // Send application emails asynchronously
  sendCareerApplicationEmail(application, application.resume.path).catch((error) => {
    console.error('[career-application] Email sending failed:', error)
  })

  return res.status(201).json({
    message: 'Career application submitted successfully.',
    application,
  })
})

app.patch('/api/career-applications/:id', (req, res) => {
  const existingApplication = getCareerApplicationStatement.get(req.params.id)

  if (!existingApplication) {
    return res.status(404).json({ message: 'Career application not found.' })
  }

  const allowedStatuses = new Set(['new', 'reviewing', 'contacted', 'hired', 'rejected'])
  const nextStatus = typeof req.body.status === 'string' ? req.body.status.trim() : ''
  const nextReviewerNotes =
    typeof req.body.reviewerNotes === 'string' ? req.body.reviewerNotes.trim() : ''

  if (nextStatus && !allowedStatuses.has(nextStatus)) {
    return res.status(400).json({
      message: 'Invalid status value.',
      allowedStatuses: Array.from(allowedStatuses),
    })
  }

  const updatedAt = new Date().toISOString()
  const appliedStatus = nextStatus || existingApplication.status
  const reviewedAt =
    appliedStatus !== 'new' && appliedStatus !== existingApplication.status
      ? updatedAt
      : existingApplication.reviewed_at

  updateCareerApplicationStatement.run({
    id: req.params.id,
    status: appliedStatus,
    reviewerNotes:
      nextReviewerNotes.length > 0 || req.body.reviewerNotes === ''
        ? nextReviewerNotes
        : existingApplication.reviewer_notes,
    updatedAt,
    reviewedAt,
  })

  const updatedApplication = getCareerApplicationStatement.get(req.params.id)

  return res.json({
    message: 'Career application updated successfully.',
    application: mapCareerApplication(updatedApplication),
  })
})

app.delete('/api/career-applications/:id', (req, res) => {
  const existingApplication = getCareerApplicationStatement.get(req.params.id)

  if (!existingApplication) {
    return res.status(404).json({ message: 'Career application not found.' })
  }

  const resumePath = path.join(uploadsDir, existingApplication.resume_file_name)
  if (fs.existsSync(resumePath)) {
    fs.unlinkSync(resumePath)
  }

  deleteCareerApplicationStatement.run(req.params.id)

  return res.json({ message: 'Career application deleted successfully.' })
})

app.get('/api/admin/assistant-faq', requireAdminFaqAuth, (_req, res) => {
  const faqConfig = readAssistantFaqConfig()

  if (!faqConfig) {
    return res.status(404).json({ message: 'Assistant FAQ configuration was not found or is invalid.' })
  }

  return res.json({ config: faqConfig })
})

app.put('/api/admin/assistant-faq', requireAdminFaqAuth, (req, res) => {
  const normalizedConfig = normalizeAssistantFaqConfig(req.body)

  if (!normalizedConfig) {
    return res.status(400).json({
      message:
        'Invalid FAQ payload. Provide items with non-empty keywords arrays and response text.',
    })
  }

  try {
    fs.writeFileSync(assistantFaqPath, `${JSON.stringify(normalizedConfig, null, 2)}\n`, 'utf8')
    return res.json({ message: 'Assistant FAQ configuration updated successfully.', config: normalizedConfig })
  } catch (error) {
    return res.status(500).json({
      message: 'Failed to write assistant FAQ configuration.',
      detail: error instanceof Error ? error.message : 'Unknown error',
    })
  }
})

app.get('/api/admin/blog-posts', requireAdminFaqAuth, (_req, res) => {
  const newsConfig = readNewsPostsConfig()

  if (!newsConfig) {
    return res.status(404).json({ message: 'Blog posts configuration was not found or is invalid.' })
  }

  return res.json({ config: newsConfig })
})

app.put('/api/admin/blog-posts', requireAdminFaqAuth, (req, res) => {
  const normalizedConfig = normalizeNewsPostsConfig(req.body)

  if (!normalizedConfig) {
    return res.status(400).json({
      message:
        'Invalid blog posts payload. Provide items with required text fields, tags, and content paragraphs.',
    })
  }

  try {
    fs.writeFileSync(newsPostsPath, `${JSON.stringify(normalizedConfig, null, 2)}\n`, 'utf8')
    return res.json({ message: 'Blog posts configuration updated successfully.', config: normalizedConfig })
  } catch (error) {
    return res.status(500).json({
      message: 'Failed to write blog posts configuration.',
      detail: error instanceof Error ? error.message : 'Unknown error',
    })
  }
})

app.get('/api/assistant/history/:sessionId', (req, res) => {
  const sessionId = typeof req.params.sessionId === 'string' ? req.params.sessionId.trim() : ''

  if (!sessionId) {
    return res.status(400).json({ message: 'A session id is required.' })
  }

  return res.json({
    sessionId,
    history: getAssistantConversationHistory(sessionId),
  })
})

app.post('/api/assistant/realtime-session', async (req, res) => {
  if (!openAiApiKey) {
    return res.status(503).json({
      message: 'Realtime voice assistant is not configured. Set OPENAI_API_KEY on the server.',
    })
  }

  const purpose = req.body?.purpose === 'portal' ? 'portal' : 'public'
  const selectedModel =
    typeof req.body?.model === 'string' && req.body.model.trim()
      ? req.body.model.trim()
      : openAiRealtimeModel
  const selectedVoice =
    typeof req.body?.voice === 'string' && req.body.voice.trim()
      ? req.body.voice.trim()
      : openAiRealtimeVoice

  try {
    const response = await fetch('https://api.openai.com/v1/realtime/client_secrets', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${openAiApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        expires_after: {
          anchor: 'created_at',
          seconds: 600,
        },
        session: {
          type: 'realtime',
          model: selectedModel,
          voice: selectedVoice,
          instructions: buildRealtimeAssistantInstructions(purpose),
          audio: {
            input: {
              transcription: {
                model: 'gpt-4o-mini-transcribe',
              },
            },
          },
        },
      }),
    })

    const payload = await response.json()
    if (!response.ok) {
      return res.status(response.status).json({
        message: payload?.error?.message || 'Failed to create realtime session.',
      })
    }

    return res.json({
      session: payload,
      model: selectedModel,
      voice: selectedVoice,
      purpose,
    })
  } catch (error) {
    return res.status(500).json({
      message: 'Unable to create realtime session.',
      detail: error instanceof Error ? error.message : 'Unknown error',
    })
  }
})

app.post('/api/assistant/chat', async (req, res) => {
  const messageText = typeof req.body?.message === 'string' ? req.body.message.trim() : ''
  const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim() : ''
  const resolvedSessionId = sessionId || `assistant-${Date.now()}`

  if (!messageText) {
    return res.status(400).json({ message: 'Message text is required.' })
  }

  const contactDetails = {
    phoneNumber: '770-544-7477',
    bookingEmail: 'kenkwohealth@gmail.com',
  }

  saveAssistantConversationTurn(resolvedSessionId, 'user', messageText)

  const assistantReply = await generateAssistantReply({
    messageText,
    sessionId: resolvedSessionId,
    contactDetails,
  })

  saveAssistantConversationTurn(resolvedSessionId, 'assistant', assistantReply.reply)

  res.setHeader('Cache-Control', 'no-store')

  return res.json({
    sessionId: resolvedSessionId,
    reply: assistantReply.reply,
    source: assistantReply.source,
    history: getAssistantConversationHistory(resolvedSessionId),
  })
})

io.on('connection', (socket) => {
  console.log(`[connect] ${socket.id}`)

  socket.on('join_room', ({ room, userName }) => {
    socket.join(room)
    socket.data.room = room
    socket.data.userName = userName

    if (!roomMessages[room]) roomMessages[room] = []

    // Send history to the newly joined client only
    socket.emit('message_history', roomMessages[room])

    // Notify everyone in the room
    io.to(room).emit('system_event', {
      text: `${userName} joined the conversation`,
      timestamp: new Date().toISOString(),
    })

    console.log(`[join] ${userName} → room "${room}"`)
  })

  socket.on('send_message', ({ room, text, userName }) => {
    if (!text || !text.trim()) return

    const message = {
      id: `${Date.now()}-${socket.id}`,
      userName,
      text: text.trim(),
      timestamp: new Date().toISOString(),
    }

    if (!roomMessages[room]) roomMessages[room] = []
    roomMessages[room].push(message)

    io.to(room).emit('receive_message', message)
  })

  socket.on('disconnect', () => {
    const { room, userName } = socket.data || {}
    if (room && userName) {
      io.to(room).emit('system_event', {
        text: `${userName} left the conversation`,
        timestamp: new Date().toISOString(),
      })
    }
    console.log(`[disconnect] ${socket.id}`)
  })
})

const PORT = Number(process.env.PORT || 3001)
httpServer.listen(PORT, () => {
  console.log(`Messaging server ready → http://localhost:${PORT}`)
})

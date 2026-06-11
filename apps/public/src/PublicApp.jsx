import { useEffect, useRef, useState } from 'react'
import CaregiverCareerPortal from './components/CaregiverCareerPortal'
import SeoHead from './seo/SeoHead'
import NewsListPage from './news/NewsListPage'
import NewsArticlePage from './news/NewsArticlePage'
import { buildNewsPostMap, defaultNewsPosts, loadNewsPosts } from './news/posts'
import { defaultAssistantFaq, findAssistantFaqResponse, loadAssistantFaq } from './components/assistantFaq'
import { useSectionWorkspaceImages } from './assets/imageWorkspace'

const portalUrl = (import.meta.env.VITE_PORTAL_URL || '').trim()
const hasPortalLink = portalUrl.length > 0
const siteUrl = import.meta.env.VITE_PUBLIC_SITE_URL || 'http://localhost:5173'
const apiBaseUrl = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3001'
const realtimeModel = import.meta.env.VITE_OPENAI_REALTIME_MODEL || 'gpt-4o-realtime-preview'
const realtimeVoice = import.meta.env.VITE_OPENAI_REALTIME_VOICE || 'alloy'
const isDevMode = import.meta.env.DEV
const assistantSessionStorageKey = 'kenkwo-assistant-session-id'
const assistantVoiceConsentStorageKey = 'kenkwo-assistant-voice-consent'

const parseApiJson = async (response, baseUrl) => {
  const bodyText = await response.text()
  const contentType = response.headers.get('content-type') || ''

  if (!contentType.toLowerCase().includes('application/json')) {
    const snippet = bodyText.trim().slice(0, 80)
    const looksLikeHtml = snippet.startsWith('<!DOCTYPE') || snippet.startsWith('<html')
    const hint =
      looksLikeHtml
        ? `Expected JSON but received HTML. Confirm VITE_API_BASE_URL points to the API server (current: ${baseUrl}).`
        : 'Expected a JSON API response but received a different payload.'

    throw new Error(hint)
  }

  try {
    return JSON.parse(bodyText)
  } catch {
    throw new Error('Received an invalid JSON response from the API server.')
  }
}

function SectionPlaceholderGallery({ sectionKey, sectionLabel }) {
  const sectionImages = useSectionWorkspaceImages(sectionKey, sectionLabel)

  return (
    <div className="mt-10 sm:mt-12 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 sm:gap-6">
      {sectionImages.map((imageUrl, index) => {
        const imageNumber = index + 1

        return (
          <figure
            key={`${sectionLabel}-${imageNumber}`}
            className="bg-slate-900 border border-slate-800 rounded-3xl overflow-hidden"
          >
            <img
              src={imageUrl}
              alt={`${sectionLabel} image`}
              className="h-44 w-full object-cover"
              loading="lazy"
            />
          </figure>
        )
      })}
    </div>
  )
}

export default function PublicApp() {
  const phoneNumber = '770-544-7477'
  const phoneHref = 'tel:+17705447477'
  const bookingEmail = 'kenkwohealth@gmail.com'

  const [messages, setMessages] = useState([
    {
      role: 'assistant',
      text: 'Hello! Welcome to Kenkwo Homecare. Ask me about services, about us, contact details, pricing, or careers.',
    },
  ])

  const [input, setInput] = useState('')
  const [isChatSending, setIsChatSending] = useState(false)
  const [isChatMinimized, setIsChatMinimized] = useState(false)
  const [assistantSessionId, setAssistantSessionId] = useState('')
  const [voiceConsent, setVoiceConsent] = useState(false)
  const [showVoiceConsentPrompt, setShowVoiceConsentPrompt] = useState(false)
  const [isVoiceSupported, setIsVoiceSupported] = useState(false)
  const [isListening, setIsListening] = useState(false)
  const [isSpeaking, setIsSpeaking] = useState(false)
  const [isConnecting, setIsConnecting] = useState(false)
  const [isRealtimeConnected, setIsRealtimeConnected] = useState(false)
  const [pushToTalkMode, setPushToTalkMode] = useState(false)
  const [isHoldingToTalk, setIsHoldingToTalk] = useState(false)
  const [audioLevel, setAudioLevel] = useState(0)
  const [voiceTranscript, setVoiceTranscript] = useState('')
  const [voiceStatus, setVoiceStatus] = useState('Voice assistant is ready.')
  const [voiceError, setVoiceError] = useState('')
  const [assistantFaqEntries, setAssistantFaqEntries] = useState(defaultAssistantFaq)
  const [newsPosts, setNewsPosts] = useState(defaultNewsPosts)
  const chatEndRef = useRef(null)
  const peerConnectionRef = useRef(null)
  const dataChannelRef = useRef(null)
  const localStreamRef = useRef(null)
  const remoteAudioRef = useRef(null)
  const analyserRef = useRef(null)
  const audioContextRef = useRef(null)
  const audioMeterAnimationFrameRef = useRef(null)
  const pendingHoldStartRef = useRef(false)

  const [bookingForm, setBookingForm] = useState({
    fullName: '',
    phone: '',
    email: '',
    date: '',
  })

  const [bookingStatus, setBookingStatus] = useState({
    type: '',
    message: '',
  })
  const bookingSectionRef = useRef(null)

  const buildAssistantReply = (messageText) => {
    const faqResponse = findAssistantFaqResponse(
      messageText,
      { phoneNumber, bookingEmail },
      assistantFaqEntries,
    )
    if (faqResponse) return faqResponse

    return `Thank you for reaching out. For client care support or caregiver opportunities, call ${phoneNumber} or email ${bookingEmail}, and our team will guide you to the right next step.`
  }

  useEffect(() => {
    let isMounted = true

    const hydrateFaq = async () => {
      const externalFaqEntries = await loadAssistantFaq()
      if (isMounted && externalFaqEntries.length > 0) {
        setAssistantFaqEntries(externalFaqEntries)
      }
    }

    hydrateFaq()

    return () => {
      isMounted = false
    }
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined') return

    setIsVoiceSupported(
      'RTCPeerConnection' in window &&
      'mediaDevices' in navigator &&
      typeof navigator.mediaDevices.getUserMedia === 'function',
    )

    const storedSessionId = window.localStorage.getItem(assistantSessionStorageKey)
    const nextSessionId = storedSessionId || `assistant-${Date.now()}`
    window.localStorage.setItem(assistantSessionStorageKey, nextSessionId)
    setAssistantSessionId(nextSessionId)

    const storedConsent = window.localStorage.getItem(assistantVoiceConsentStorageKey) === 'true'
    setVoiceConsent(storedConsent)
  }, [])

  useEffect(() => {
    if (!assistantSessionId) return

    let isMounted = true

    const hydrateAssistantHistory = async () => {
      try {
        const response = await fetch(`${apiBaseUrl}/api/assistant/history/${assistantSessionId}`)
        if (!response.ok) return

        const payload = await parseApiJson(response, apiBaseUrl)
        if (!isMounted || !Array.isArray(payload.history) || payload.history.length === 0) return

        setMessages(
          payload.history.map((entry) => ({
            role: entry.role === 'assistant' ? 'assistant' : 'user',
            text: entry.text,
          })),
        )
      } catch {
        // Keep the default greeting when history cannot be loaded.
      }
    }

    hydrateAssistantHistory()

    return () => {
      isMounted = false
    }
  }, [assistantSessionId])

  useEffect(
    () => () => {
      stopRealtimeVoice()
    },
    [],
  )

  useEffect(() => {
    let isMounted = true

    const hydrateNewsPosts = async () => {
      const externalNewsPosts = await loadNewsPosts()
      if (isMounted && externalNewsPosts.length > 0) {
        setNewsPosts(externalNewsPosts)
      }
    }

    hydrateNewsPosts()

    return () => {
      isMounted = false
    }
  }, [])

  const updateAssistantHistory = (historyItems) => {
    if (!Array.isArray(historyItems) || historyItems.length === 0) return

    setMessages(
      historyItems.map((entry) => ({
        role: entry.role === 'assistant' ? 'assistant' : 'user',
        text: entry.text,
      })),
    )
  }

  const setMicrophoneActive = (isActive) => {
    const stream = localStreamRef.current
    if (!stream) return

    stream.getAudioTracks().forEach((track) => {
      track.enabled = isActive
    })
  }

  const sendRealtimeTurnRequest = () => {
    const dataChannel = dataChannelRef.current
    if (!dataChannel || dataChannel.readyState !== 'open') return

    try {
      dataChannel.send(JSON.stringify({ type: 'input_audio_buffer.commit' }))
      dataChannel.send(JSON.stringify({ type: 'response.create' }))
    } catch {
      // Ignore transient data channel failures.
    }
  }

  const stopAudioMetering = () => {
    if (audioMeterAnimationFrameRef.current) {
      cancelAnimationFrame(audioMeterAnimationFrameRef.current)
      audioMeterAnimationFrameRef.current = null
    }

    if (audioContextRef.current) {
      audioContextRef.current.close().catch(() => {})
      audioContextRef.current = null
    }

    analyserRef.current = null
    setAudioLevel(0)
  }

  const startAudioMetering = (stream) => {
    if (typeof window === 'undefined' || !window.AudioContext) return

    stopAudioMetering()

    const audioContext = new window.AudioContext()
    const analyser = audioContext.createAnalyser()
    analyser.fftSize = 256
    analyser.smoothingTimeConstant = 0.75

    const source = audioContext.createMediaStreamSource(stream)
    source.connect(analyser)

    const sampleBuffer = new Uint8Array(analyser.fftSize)

    const tick = () => {
      analyser.getByteTimeDomainData(sampleBuffer)
      let sum = 0
      for (let index = 0; index < sampleBuffer.length; index += 1) {
        const normalized = (sampleBuffer[index] - 128) / 128
        sum += normalized * normalized
      }

      const rms = Math.sqrt(sum / sampleBuffer.length)
      const noiseFloor = 0.01
      const aboveFloor = Math.max(0, rms - noiseFloor)
      const boosted = Math.min(1, aboveFloor * 10)
      const tunedLevel = Math.pow(boosted, 0.65)
      setAudioLevel(tunedLevel)
      audioMeterAnimationFrameRef.current = requestAnimationFrame(tick)
    }

    audioContextRef.current = audioContext
    analyserRef.current = analyser
    audioMeterAnimationFrameRef.current = requestAnimationFrame(tick)
  }

  const stopRealtimeVoice = () => {
    if (dataChannelRef.current) {
      try {
        dataChannelRef.current.close()
      } catch {
        // ignore close errors
      }
      dataChannelRef.current = null
    }

    if (peerConnectionRef.current) {
      try {
        peerConnectionRef.current.close()
      } catch {
        // ignore close errors
      }
      peerConnectionRef.current = null
    }

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => track.stop())
      localStreamRef.current = null
    }

    stopAudioMetering()

    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = null
    }

    setIsRealtimeConnected(false)
    setIsConnecting(false)
    setIsListening(false)
    setIsSpeaking(false)
    setIsHoldingToTalk(false)
    pendingHoldStartRef.current = false
    setVoiceStatus('Voice assistant is ready.')
  }

  const handleRealtimeEvent = (event) => {
    if (!event || typeof event !== 'object') return

    if (
      event.type === 'conversation.item.input_audio_transcription.completed' &&
      typeof event.transcript === 'string'
    ) {
      const nextTranscript = event.transcript.trim()
      if (nextTranscript) {
        setVoiceTranscript(nextTranscript)
        setMessages((prevMessages) => [...prevMessages, { role: 'user', text: nextTranscript }])
      }
      return
    }

    if (event.type === 'response.audio_transcript.delta' && typeof event.delta === 'string') {
      setIsSpeaking(true)
      setVoiceStatus('Assistant speaking...')
      setVoiceTranscript((previousText) => `${previousText}${event.delta}`)
      return
    }

    if (event.type === 'response.audio_transcript.done') {
      setIsSpeaking(false)
      setVoiceStatus('Listening...')
      if (typeof event.transcript === 'string' && event.transcript.trim()) {
        setMessages((prevMessages) => [...prevMessages, { role: 'assistant', text: event.transcript.trim() }])
      }
      return
    }

    if (event.type === 'input_audio_buffer.speech_started') {
      setIsListening(true)
      setVoiceStatus('Listening...')
      return
    }

    if (event.type === 'input_audio_buffer.speech_stopped') {
      setIsListening(false)
      return
    }

    if (event.type === 'error') {
      setVoiceError(event.error?.message || 'Realtime voice event failed.')
      setVoiceStatus('Voice connection error.')
    }
  }

  const startRealtimeVoice = async () => {
    if (isConnecting || isRealtimeConnected) return

    if (!isVoiceSupported) {
      setVoiceError('Realtime voice requires WebRTC and microphone access in this browser.')
      setVoiceStatus('Voice unavailable.')
      return
    }

    setVoiceError('')
    setVoiceTranscript('')
    setIsConnecting(true)
    setVoiceStatus('Connecting realtime voice...')

    try {
      const sessionResponse = await fetch(`${apiBaseUrl}/api/assistant/realtime-session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          purpose: 'public',
          model: realtimeModel,
          voice: realtimeVoice,
        }),
      })

      const sessionPayload = await parseApiJson(sessionResponse, apiBaseUrl)
      if (!sessionResponse.ok) {
        throw new Error(sessionPayload.message || 'Failed to initialize realtime session.')
      }

      const ephemeralKey = sessionPayload?.session?.client_secret?.value
      if (!ephemeralKey) {
        throw new Error('Realtime session token was not returned by the server.')
      }

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      localStreamRef.current = stream
      startAudioMetering(stream)

      const peerConnection = new RTCPeerConnection()
      peerConnectionRef.current = peerConnection

      const remoteAudioElement = new Audio()
      remoteAudioElement.autoplay = true
      remoteAudioRef.current = remoteAudioElement

      peerConnection.ontrack = (event) => {
        remoteAudioElement.srcObject = event.streams[0]
      }

      stream.getTracks().forEach((track) => {
        peerConnection.addTrack(track, stream)
      })

      const dataChannel = peerConnection.createDataChannel('oai-events')
      dataChannelRef.current = dataChannel

      dataChannel.onopen = () => {
        setIsRealtimeConnected(true)
        setIsConnecting(false)
        const shouldStartMuted = pushToTalkMode && !pendingHoldStartRef.current
        setMicrophoneActive(!shouldStartMuted)
        setVoiceStatus(
          shouldStartMuted
            ? 'Realtime voice connected. Hold the talk button to speak.'
            : 'Realtime voice connected. Start speaking.'
        )

        if (pendingHoldStartRef.current) {
          setIsHoldingToTalk(true)
          setVoiceStatus('Push-to-talk active. Keep holding to speak.')
          pendingHoldStartRef.current = false
        }
      }

      dataChannel.onclose = () => {
        setIsRealtimeConnected(false)
        setIsListening(false)
        setIsSpeaking(false)
        setIsHoldingToTalk(false)
        if (!isConnecting) {
          setVoiceStatus('Realtime voice disconnected.')
        }
      }

      dataChannel.onerror = () => {
        setVoiceError('Realtime data channel encountered an error.')
      }

      dataChannel.onmessage = (messageEvent) => {
        try {
          const event = JSON.parse(messageEvent.data)
          handleRealtimeEvent(event)
        } catch {
          // ignore non-JSON event frames
        }
      }

      const offer = await peerConnection.createOffer()
      await peerConnection.setLocalDescription(offer)

      const sdpResponse = await fetch(
        `https://api.openai.com/v1/realtime?model=${encodeURIComponent(sessionPayload.model || realtimeModel)}`,
        {
          method: 'POST',
          body: offer.sdp,
          headers: {
            Authorization: `Bearer ${ephemeralKey}`,
            'Content-Type': 'application/sdp',
            'OpenAI-Beta': 'realtime=v1',
          },
        },
      )

      if (!sdpResponse.ok) {
        const sdpErrorText = await sdpResponse.text()
        throw new Error(sdpErrorText || 'Failed to establish realtime audio session.')
      }

      const answerSdp = await sdpResponse.text()
      await peerConnection.setRemoteDescription({ type: 'answer', sdp: answerSdp })
    } catch (connectionError) {
      stopRealtimeVoice()
      setVoiceError(
        connectionError instanceof Error ? connectionError.message : 'Realtime voice connection failed.',
      )
      setVoiceStatus('Voice connection failed.')
    } finally {
      setIsConnecting(false)
    }
  }

  const sendMessage = async (messageText = input, options = {}) => {
    const trimmedInput = messageText.trim()
    if (!trimmedInput || isChatSending) return

    if (messageText === input) {
      setInput('')
    }

    setMessages((prevMessages) => [...prevMessages, { role: 'user', text: trimmedInput }])

    setIsChatSending(true)
    setVoiceError('')
    setVoiceStatus('Getting an answer...')

    try {
      const response = await fetch(`${apiBaseUrl}/api/assistant/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message: trimmedInput,
          sessionId: assistantSessionId || undefined,
          source: options.source || 'text',
        }),
      })

      const payload = await parseApiJson(response, apiBaseUrl)

      if (!response.ok) {
        throw new Error(payload.message || 'Unable to reach the assistant right now.')
      }

      if (payload.sessionId && payload.sessionId !== assistantSessionId) {
        setAssistantSessionId(payload.sessionId)
        window.localStorage.setItem(assistantSessionStorageKey, payload.sessionId)
      }

      if (Array.isArray(payload.history) && payload.history.length > 0) {
        updateAssistantHistory(payload.history)
      } else if (payload.reply) {
        setMessages((prevMessages) => [...prevMessages, { role: 'assistant', text: payload.reply }])
      }

      setVoiceStatus('Assistant reply ready.')

      return payload.reply
    } catch (error) {
      const fallbackReply = buildAssistantReply(trimmedInput)
      setMessages((prevMessages) => [...prevMessages, { role: 'assistant', text: fallbackReply }])
      setVoiceError(error instanceof Error ? error.message : 'Voice assistant request failed.')
      setVoiceStatus('Using a local fallback reply.')
      return fallbackReply
    } finally {
      setIsChatSending(false)
    }
  }

  const handleVoicePromptAccept = () => {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(assistantVoiceConsentStorageKey, 'true')
    }
    setVoiceConsent(true)
    setShowVoiceConsentPrompt(false)
    setVoiceStatus('Voice assistant enabled.')
    startRealtimeVoice()
  }

  const handlePushToTalkStart = async () => {
    if (!voiceConsent) {
      setShowVoiceConsentPrompt(true)
      return
    }

    setVoiceError('')
    setIsHoldingToTalk(true)

    if (!isRealtimeConnected) {
      pendingHoldStartRef.current = true
      await startRealtimeVoice()
      return
    }

    setMicrophoneActive(true)
    setVoiceStatus('Push-to-talk active. Keep holding to speak.')
  }

  const handlePushToTalkEnd = () => {
    if (!isHoldingToTalk && !pendingHoldStartRef.current) return

    pendingHoldStartRef.current = false
    setIsHoldingToTalk(false)

    if (!isRealtimeConnected) return

    setMicrophoneActive(false)
    sendRealtimeTurnRequest()
    setVoiceStatus('Processing your request...')
  }

  const handlePushToTalkModeChange = () => {
    setPushToTalkMode((currentValue) => {
      const nextValue = !currentValue

      if (!nextValue) {
        setIsHoldingToTalk(false)
        pendingHoldStartRef.current = false
      }

      if (isRealtimeConnected) {
        setMicrophoneActive(!nextValue)
        setVoiceStatus(
          nextValue
            ? 'Push-to-talk enabled. Hold the talk button to speak.'
            : 'Push-to-talk disabled. Open mic is active.'
        )
      }

      return nextValue
    })
  }

  const handleVoicePromptDecline = () => {
    setShowVoiceConsentPrompt(false)
    setVoiceStatus('Voice assistant remains disabled.')
  }

  const handleVoiceButtonClick = () => {
    if (!voiceConsent) {
      setShowVoiceConsentPrompt(true)
      return
    }

    if (isRealtimeConnected || isConnecting) {
      stopRealtimeVoice()
      return
    }

    startRealtimeVoice()
  }

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, isChatSending])

  const handleBookingChange = (event) => {
    const { name, value } = event.target
    setBookingForm((prev) => ({ ...prev, [name]: value }))
  }

  const handleBookingSubmit = (event) => {
    event.preventDefault()

    const { fullName, phone, email, date } = bookingForm
    if (!fullName || !phone || !email || !date) {
      setBookingStatus({
        type: 'error',
        message: 'Please complete all fields before booking.',
      })
      return
    }

    const isValidEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    if (!isValidEmail) {
      setBookingStatus({
        type: 'error',
        message: 'Please enter a valid email address.',
      })
      return
    }

    const subject = encodeURIComponent('New Care Consultation Booking Request')
    const body = encodeURIComponent(
      `Name: ${fullName}\nPhone: ${phone}\nEmail: ${email}\nPreferred Date: ${date}`,
    )
    window.location.href = `mailto:${bookingEmail}?subject=${subject}&body=${body}`

    setBookingStatus({
      type: 'success',
      message: 'Booking details prepared. Your email app should open to send the request.',
    })

    setBookingForm({
      fullName: '',
      phone: '',
      email: '',
      date: '',
    })
  }

  const handleScheduleConsultationClick = () => {
    bookingSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const normalizePath = (path) => {
    if (!path) return '/'
    if (path.length > 1 && path.endsWith('/')) return path.slice(0, -1)
    return path
  }

  const currentPath = normalizePath(window.location.pathname)
  const activeArticleSlug = currentPath.startsWith('/news/')
    ? currentPath.replace('/news/', '')
    : ''
  const newsPostMap = buildNewsPostMap(newsPosts)
  const primaryNewsImage =
    newsPosts[0]?.heroImage ||
    'https://images.unsplash.com/photo-1584515933487-779824d29309?q=80&w=1200&auto=format&fit=crop'
  const activeArticle = newsPostMap[activeArticleSlug]

  if (currentPath === '/news') {
    const canonicalUrl = `${siteUrl}/news`

    return (
      <div className="min-h-screen bg-slate-950 text-white">
        <SeoHead
          title="Kenkwo Newsroom | Homecare Updates and Family Resources"
          description="Read Kenkwo Homecare news, clinical guidance, and family support articles designed to improve in-home care decisions."
          canonicalUrl={canonicalUrl}
          imageUrl={primaryNewsImage}
          ogType="website"
          jsonLdObject={{
            '@context': 'https://schema.org',
            '@type': 'CollectionPage',
            name: 'Kenkwo Newsroom',
            url: canonicalUrl,
            hasPart: newsPosts.map((post) => ({
              '@type': 'Article',
              headline: post.title,
              url: `${siteUrl}/news/${post.slug}`,
              datePublished: post.publishedAt,
            })),
          }}
        />

        <header className="border-b border-slate-800 bg-slate-900/70 backdrop-blur sticky top-0 z-40">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <a href="/" className="font-semibold text-lg">Kenkwo Homecare</a>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-slate-300">
              <a href="/" className="hover:text-white transition">Home</a>
              <a href="/news" className="text-white">News</a>
              {hasPortalLink ? <a href={portalUrl} className="hover:text-white transition">Portal</a> : null}
            </div>
          </div>
        </header>

        <NewsListPage posts={newsPosts} />
      </div>
    )
  }

  if (activeArticleSlug) {
    const canonicalUrl = `${siteUrl}/news/${activeArticleSlug}`
    const title = activeArticle
      ? `${activeArticle.title} | Kenkwo Newsroom`
      : 'Article Not Found | Kenkwo Newsroom'
    const description = activeArticle
      ? activeArticle.excerpt
      : 'The requested news article could not be found.'
    const imageUrl = activeArticle?.heroImage || primaryNewsImage

    return (
      <div className="min-h-screen bg-slate-950 text-white">
        <SeoHead
          title={title}
          description={description}
          canonicalUrl={canonicalUrl}
          imageUrl={imageUrl}
          ogType={activeArticle ? 'article' : 'website'}
          robots={activeArticle ? 'index,follow' : 'noindex,follow'}
          jsonLdObject={
            activeArticle
              ? {
                  '@context': 'https://schema.org',
                  '@type': 'Article',
                  headline: activeArticle.title,
                  description: activeArticle.excerpt,
                  datePublished: activeArticle.publishedAt,
                  dateModified: activeArticle.updatedAt,
                  author: {
                    '@type': 'Organization',
                    name: activeArticle.author,
                  },
                  image: activeArticle.heroImage,
                  mainEntityOfPage: canonicalUrl,
                }
              : null
          }
        />

        <header className="border-b border-slate-800 bg-slate-900/70 backdrop-blur sticky top-0 z-40">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <a href="/" className="font-semibold text-lg">Kenkwo Homecare</a>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-slate-300">
              <a href="/" className="hover:text-white transition">Home</a>
              <a href="/news" className="hover:text-white transition">News</a>
              {hasPortalLink ? <a href={portalUrl} className="hover:text-white transition">Portal</a> : null}
            </div>
          </div>
        </header>

        <NewsArticlePage slug={activeArticleSlug} posts={newsPosts} />
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-slate-950 text-white">
      <SeoHead
        title="Kenkwo Homecare | Premium In-Home Care Services"
        description="Kenkwo Homecare delivers premium in-home nursing, rehabilitation, and companion care across North Atlanta with responsive caregiver matching."
        canonicalUrl={`${siteUrl}/`}
        imageUrl="https://images.unsplash.com/photo-1584515933487-779824d29309?q=80&w=1200&auto=format&fit=crop"
        ogType="website"
        jsonLdObject={{
          '@context': 'https://schema.org',
          '@type': 'HomeAndConstructionBusiness',
          name: 'Kenkwo Homecare',
          url: `${siteUrl}/`,
          telephone: '+1-770-544-7477',
          areaServed: 'North Atlanta, Georgia',
          sameAs: hasPortalLink ? [portalUrl] : [],
        }}
      />

      <section className="relative overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-br from-blue-900/40 to-slate-950" />

        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 py-16 sm:py-20 lg:py-32">
          <nav className="flex flex-col gap-4 mb-14 sm:mb-16 lg:mb-20 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h1 className="text-2xl font-bold tracking-wide">Kenkwo Homecare</h1>
              <p className="text-sm text-slate-400">Premium In-Home Care Services</p>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-slate-300">
              <a href="#services" className="hover:text-white transition">Services</a>
              <a href="#about" className="hover:text-white transition">About</a>
              <a href="/news" className="hover:text-white transition">News</a>
              <a href="#careers" className="hover:text-white transition">Careers</a>
              {hasPortalLink ? <a href={portalUrl} className="hover:text-white transition">Portal</a> : null}
              <a href="#contact" className="hover:text-white transition">Contact</a>
            </div>
          </nav>

          <div className="grid lg:grid-cols-2 gap-10 lg:gap-14 items-center">
            <div>
              <div className="inline-flex items-center gap-2 bg-blue-500/10 border border-blue-500/20 rounded-full px-4 py-2 text-sm text-blue-300 mb-6">
                Serving North Atlanta Families
              </div>

              <h2 className="text-4xl sm:text-5xl lg:text-7xl font-bold leading-tight mb-6">
                Compassionate Care.
                <span className="block text-blue-400">Luxury-Level Service.</span>
              </h2>

              <p className="text-base sm:text-lg text-slate-300 leading-relaxed mb-8 max-w-xl">
                Kenkwo Homecare provides premium in-home care services designed to help seniors and recovering patients live safely, comfortably, and independently.
              </p>

              <div className="flex flex-col sm:flex-row gap-4">
                <button
                  type="button"
                  onClick={handleScheduleConsultationClick}
                  className="bg-blue-600 hover:bg-blue-700 transition px-6 py-4 rounded-2xl font-semibold shadow-lg shadow-blue-500/20 text-center"
                >
                  Schedule Consultation
                </button>

                <a
                  href={phoneHref}
                  className="border border-slate-700 hover:border-slate-500 transition px-6 py-4 rounded-2xl font-semibold bg-slate-900/40 text-center"
                >
                  Call Now
                </a>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 sm:gap-6 mt-12">
                <div>
                  <h3 className="text-3xl font-bold text-blue-400">24/7</h3>
                  <p className="text-slate-400 text-sm mt-1">Care Availability</p>
                </div>

                <div>
                  <h3 className="text-3xl font-bold text-blue-400">Fast</h3>
                  <p className="text-slate-400 text-sm mt-1">Caregiver Placement</p>
                </div>

                <div>
                  <h3 className="text-3xl font-bold text-blue-400">Premium</h3>
                  <p className="text-slate-400 text-sm mt-1">Personalized Care</p>
                </div>
              </div>
            </div>

            <div>
              <div className="bg-gradient-to-br from-slate-900 to-slate-800 rounded-[32px] p-4 sm:p-6 lg:p-8 border border-slate-800 shadow-2xl">
                <img
                  src="https://images.unsplash.com/photo-1584515933487-779824d29309?q=80&w=1200&auto=format&fit=crop"
                  alt="Homecare"
                  className="rounded-3xl h-[280px] sm:h-[360px] lg:h-[500px] w-full object-cover"
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      <section id="services" className="py-20 lg:py-24 bg-slate-900/50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="text-center mb-12 sm:mb-16">
            <p className="text-blue-400 font-semibold uppercase tracking-widest mb-4">
              Our Services
            </p>
            <h2 className="text-3xl sm:text-4xl lg:text-5xl font-bold mb-6">Complete Homecare Solutions</h2>
            <p className="text-slate-400 max-w-2xl mx-auto text-base sm:text-lg">
              Tailored care plans designed around each client’s health, comfort, and lifestyle needs.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 lg:gap-8">
            {[
              {
                title: 'Skilled Nursing',
                description:
                  'Professional nursing support for medication management, wound care, chronic condition monitoring, and recovery assistance.',
              },
              {
                title: 'Private Duty Nursing Care',
                description:
                  'Experience the concierge nursing care you never knew you needed. Limitations from what insurance covers should never stop you from receiving the care you really need and deserve. After Surgery Care: We will integrate you and your loved one\'s recovery preferences while delivering the same level of care you\'d expect from the hospital, at home.',
              },
              {
                title: 'Companion Care',
                description:
                  'Meaningful companionship and emotional support to improve quality of life and reduce isolation.',
              },
              {
                title: 'Homemaker Services',
                description:
                  'Light housekeeping, meal preparation, errands, and household assistance for daily living.',
              },
              {
                title: 'Respite Care',
                description:
                  'Reliable temporary relief for family caregivers while ensuring continuity of care.',
              },
              {
                title: 'Complex Care',
                description:
                  'From wound and drain care, to in-depth medication management, to IV antibiotics and more, we have your family\'s health concerns covered with our skilled nursing care.',
              },
            ].map((service) => (
              <div
                key={service.title}
                className="bg-slate-900 border border-slate-800 rounded-3xl p-6 lg:p-8 hover:border-blue-500/40 transition-all duration-300"
              >
                <div className="w-14 h-14 rounded-2xl bg-blue-500/10 flex items-center justify-center mb-6">
                  <div className="w-6 h-6 rounded-full bg-blue-400" />
                </div>

                <h3 className="text-2xl font-semibold mb-4">{service.title}</h3>
                <p className="text-slate-400 leading-relaxed">{service.description}</p>
              </div>
            ))}
          </div>

          <SectionPlaceholderGallery sectionKey="services" sectionLabel="Services" />
        </div>
      </section>

      <section id="about" className="py-20 lg:py-24">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 grid lg:grid-cols-2 gap-10 lg:gap-16 items-center">
          <div>
            <img
              src="https://images.unsplash.com/photo-1516574187841-cb9cc2ca948b?q=80&w=1200&auto=format&fit=crop"
              alt="Caregiver"
              className="rounded-[32px] h-[320px] sm:h-[420px] lg:h-[550px] object-cover w-full"
            />
          </div>

          <div>
            <p className="text-blue-400 font-semibold uppercase tracking-widest mb-4">
              Why Families Choose Us
            </p>

            <h2 className="text-3xl sm:text-4xl lg:text-5xl font-bold leading-tight mb-8">
              Personalized Care With Professional Excellence
            </h2>

            <div className="space-y-6 text-slate-300 text-base sm:text-lg leading-relaxed">
              <p>
                At Kenkwo Homecare, we believe exceptional care goes beyond basic assistance. Our mission is to provide compassionate, high-quality support that enhances dignity, independence, and peace of mind.
              </p>

              <p>
                We combine professional healthcare expertise with a luxury-level client experience, ensuring every family receives responsive communication, trusted caregivers, and personalized attention.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6 mt-10">
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6">
                <h3 className="font-bold text-xl mb-2">Trusted Caregivers</h3>
                <p className="text-slate-400">Carefully screened and compassionate professionals.</p>
              </div>

              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6">
                <h3 className="font-bold text-xl mb-2">Flexible Care Plans</h3>
                <p className="text-slate-400">Customized services tailored to each family.</p>
              </div>
            </div>
          </div>
        </div>

        <div className="max-w-7xl mx-auto px-4 sm:px-6">
          <SectionPlaceholderGallery sectionKey="about" sectionLabel="About" />
        </div>
      </section>

      <CaregiverCareerPortal />

      <section id="contact" className="py-20 lg:py-24">
        <div className="max-w-4xl mx-auto px-4 sm:px-6">
          <div className="bg-slate-900 border border-slate-800 rounded-[32px] p-6 sm:p-10 lg:p-14 text-center">
            <h2 className="text-3xl sm:text-4xl font-bold mb-6">Ready to Get Started?</h2>

            <p className="text-slate-400 text-base sm:text-lg mb-10 max-w-2xl mx-auto">
              Contact Kenkwo Homecare today to discuss your care needs and schedule a personalized consultation.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 sm:gap-6 text-left">
              <div className="bg-slate-950 border border-slate-800 rounded-2xl p-6">
                <p className="text-slate-500 text-sm mb-2">Phone</p>
                <h3 className="text-lg font-semibold">{phoneNumber}</h3>
              </div>

              <div className="bg-slate-950 border border-slate-800 rounded-2xl p-6">
                <p className="text-slate-500 text-sm mb-2">Email</p>
                <h3 className="text-lg font-semibold">kenkwohealth@gmail.com</h3>
              </div>

              <div className="bg-slate-950 border border-slate-800 rounded-2xl p-6">
                <p className="text-slate-500 text-sm mb-2">Location</p>
                <h3 className="text-lg font-semibold">North Atlanta, Georgia</h3>
              </div>
            </div>

            <SectionPlaceholderGallery sectionKey="contact" sectionLabel="Contact" />
          </div>
        </div>
      </section>

      <div
        className="fixed right-3 sm:right-6 z-50"
        style={{ bottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
      >
        {isChatMinimized ? (
          <button
            type="button"
            onClick={() => setIsChatMinimized(false)}
            className="h-12 w-12 rounded-full bg-blue-600 hover:bg-blue-700 border border-blue-400/40 shadow-2xl flex items-center justify-center transition"
            aria-label="Maximize chat assistant"
            title="Open AI Care Assistant"
          >
            <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M4 5h16v11H7l-3 3V5z" />
            </svg>
          </button>
        ) : (
          <div className="w-[calc(100vw-1.5rem)] max-w-[360px] bg-slate-900 border border-slate-700 rounded-3xl shadow-2xl overflow-hidden">
            <div className="bg-blue-600 px-4 py-3 sm:px-5 sm:py-4 flex items-center justify-between gap-3">
              <div>
                <h3 className="font-semibold">AI Care Assistant</h3>
                <p className="text-xs text-blue-100">24/7 Patient Support</p>
              </div>

              <div className="flex items-center gap-3">
                <div className="w-3 h-3 rounded-full bg-green-400 animate-pulse" />
                <button
                  type="button"
                  onClick={() => setIsChatMinimized(true)}
                  className="text-xs font-semibold bg-white/15 hover:bg-white/25 rounded-lg px-3 py-1.5 transition"
                  aria-label="Minimize chat assistant"
                >
                  Minimize
                </button>
              </div>
            </div>

            {showVoiceConsentPrompt && (
              <div className="border-b border-slate-800 bg-slate-900 px-4 py-4 space-y-3">
                <p className="text-sm text-slate-200">
                  Enable voice input and spoken replies for the care assistant?
                </p>
                <p className="text-xs text-slate-400">
                  We will ask for microphone permission before listening. You can continue using text chat anytime.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleVoicePromptAccept}
                    className="bg-blue-600 hover:bg-blue-700 px-4 py-2 rounded-xl text-sm font-semibold"
                  >
                    Enable voice
                  </button>
                  <button
                    type="button"
                    onClick={handleVoicePromptDecline}
                    className="bg-slate-800 hover:bg-slate-700 px-4 py-2 rounded-xl text-sm font-semibold"
                  >
                    Not now
                  </button>
                </div>
              </div>
            )}

            <div className="h-[260px] sm:h-[280px] overflow-y-auto p-4 space-y-3 bg-slate-950">
              {messages.map((message, index) => (
                <div
                  key={index}
                  className={`flex ${message.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[80%] px-4 py-3 rounded-2xl text-sm ${
                      message.role === 'user' ? 'bg-blue-600 text-white' : 'bg-slate-800 text-slate-200'
                    }`}
                  >
                    {message.text}
                  </div>
                </div>
              ))}

              {isChatSending && (
                <div className="flex justify-start">
                  <div className="max-w-[80%] px-4 py-3 rounded-2xl text-sm bg-slate-800 text-slate-200">
                    Typing...
                  </div>
                </div>
              )}

              <div ref={chatEndRef} />
            </div>

            <div className="border-t border-slate-800 bg-slate-950 px-4 py-3 space-y-2">
              <div className="flex items-center justify-between gap-3 text-xs text-slate-400">
                <span>{voiceStatus}</span>
                <span>
                  {isVoiceSupported ? (voiceConsent ? 'Realtime voice enabled' : 'Voice available') : 'Voice unsupported'}
                </span>
              </div>

              {isDevMode && (
                <div className="rounded-lg border border-amber-600/40 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-200">
                  <span className="font-semibold">Dev API:</span>{' '}
                  <span className="break-all">{apiBaseUrl}</span>
                </div>
              )}

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span>Live audio level</span>
                  <span>{Math.round(audioLevel * 100)}%</span>
                </div>
                <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-blue-500 transition-all duration-100"
                    style={{ width: `${Math.max(4, Math.round(audioLevel * 100))}%` }}
                  />
                </div>
              </div>

              <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 px-3 py-2 text-xs text-slate-300">
                <span>Push-to-talk mode</span>
                <button
                  type="button"
                  onClick={handlePushToTalkModeChange}
                  className={`px-2.5 py-1 rounded-lg font-semibold ${
                    pushToTalkMode ? 'bg-blue-600 text-white' : 'bg-slate-800 text-slate-300'
                  }`}
                  aria-pressed={pushToTalkMode}
                >
                  {pushToTalkMode ? 'On' : 'Off'}
                </button>
              </label>

              {(voiceTranscript || voiceError) && (
                <div className="space-y-1 rounded-2xl border border-slate-800 bg-slate-900 px-3 py-2">
                  {voiceTranscript && (
                    <p className="text-xs text-slate-300">
                      Transcript: <span className="text-white">{voiceTranscript}</span>
                    </p>
                  )}
                  {voiceError && <p className="text-xs text-red-400">{voiceError}</p>}
                </div>
              )}
            </div>

            <div className="p-4 border-t border-slate-800 flex gap-2">
              <button
                type="button"
                onClick={handleVoiceButtonClick}
                disabled={!isVoiceSupported || isChatSending}
                className={`px-4 rounded-xl text-sm font-semibold transition ${
                  isRealtimeConnected || isConnecting
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-slate-800 hover:bg-slate-700'
                } disabled:opacity-60 disabled:cursor-not-allowed`}
                aria-label={isRealtimeConnected || isConnecting ? 'Stop realtime voice' : 'Start realtime voice'}
                title={isRealtimeConnected || isConnecting ? 'Stop realtime voice' : 'Start realtime voice'}
              >
                {isRealtimeConnected || isConnecting ? 'Stop' : 'Mic'}
              </button>

              {pushToTalkMode && (
                <button
                  type="button"
                  onMouseDown={() => {
                    handlePushToTalkStart()
                  }}
                  onMouseUp={handlePushToTalkEnd}
                  onMouseLeave={handlePushToTalkEnd}
                  onTouchStart={() => {
                    handlePushToTalkStart()
                  }}
                  onTouchEnd={handlePushToTalkEnd}
                  onTouchCancel={handlePushToTalkEnd}
                  disabled={!voiceConsent || !isVoiceSupported || isConnecting}
                  className={`px-4 rounded-xl text-sm font-semibold transition ${
                    isHoldingToTalk ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-slate-800 hover:bg-slate-700'
                  } disabled:opacity-60 disabled:cursor-not-allowed`}
                >
                  {isHoldingToTalk ? 'Talking...' : 'Hold to Talk'}
                </button>
              )}

              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    sendMessage()
                  }
                }}
                placeholder="Ask about care services..."
                className="flex-1 bg-slate-800 border border-slate-700 rounded-xl px-4 py-3 text-sm outline-none"
              />

              <button
                type="button"
                onClick={() => sendMessage()}
                disabled={isChatSending}
                className="bg-blue-600 hover:bg-blue-700 px-5 rounded-xl disabled:opacity-60 disabled:cursor-not-allowed"
              >
                Send
              </button>
            </div>
          </div>
        )}
      </div>

      <section ref={bookingSectionRef} id="booking" className="py-20 lg:py-24 bg-slate-900/40">
        <div className="max-w-6xl mx-auto px-4 sm:px-6">
          <div className="text-center mb-12 sm:mb-14">
            <h2 className="text-3xl sm:text-4xl font-bold mb-4">Book a Care Consultation</h2>
            <p className="text-slate-400 text-sm sm:text-base">Schedule appointments directly online.</p>
          </div>

          <div className="max-w-2xl mx-auto">
            <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8">
              <h3 className="text-xl sm:text-2xl font-semibold mb-6">Appointment Booking</h3>

              <form className="space-y-5" onSubmit={handleBookingSubmit}>
                <input
                  name="fullName"
                  value={bookingForm.fullName}
                  onChange={handleBookingChange}
                  placeholder="Full Name"
                  className="w-full bg-slate-950 border border-slate-700 rounded-2xl px-5 py-4"
                  required
                />
                <input
                  name="phone"
                  value={bookingForm.phone}
                  onChange={handleBookingChange}
                  placeholder="Phone Number"
                  className="w-full bg-slate-950 border border-slate-700 rounded-2xl px-5 py-4"
                  required
                />
                <input
                  name="email"
                  value={bookingForm.email}
                  onChange={handleBookingChange}
                  placeholder="Email Address"
                  className="w-full bg-slate-950 border border-slate-700 rounded-2xl px-5 py-4"
                  required
                />
                <input
                  name="date"
                  value={bookingForm.date}
                  onChange={handleBookingChange}
                  type="date"
                  className="w-full bg-slate-950 border border-slate-700 rounded-2xl px-5 py-4"
                  required
                />

                <button type="submit" className="w-full bg-blue-600 hover:bg-blue-700 py-4 rounded-2xl font-semibold">
                  Confirm Booking
                </button>

                {bookingStatus.message && (
                  <p
                    className={`text-sm ${
                      bookingStatus.type === 'error' ? 'text-red-400' : 'text-green-400'
                    }`}
                  >
                    {bookingStatus.message}
                  </p>
                )}
              </form>
            </div>
          </div>

          <SectionPlaceholderGallery sectionKey="booking" sectionLabel="Booking" />
        </div>
      </section>

      <section id="news" className="py-20 lg:py-24 bg-slate-900/50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4 mb-10">
            <div>
              <p className="text-blue-400 font-semibold uppercase tracking-widest mb-3">Newsroom</p>
              <h2 className="text-3xl sm:text-4xl font-bold mb-3">Latest Homecare Insights</h2>
              <p className="text-slate-400 max-w-2xl text-sm sm:text-base">
                Expert guidance for family caregivers, senior safety, and informed care planning.
              </p>
            </div>
            <a href="/news" className="text-blue-300 hover:text-blue-200 font-medium">
              View All Articles
            </a>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
            {newsPosts.slice(0, 3).map((post) => (
              <article
                key={post.slug}
                className="bg-slate-900 border border-slate-800 rounded-3xl overflow-hidden hover:border-blue-500/40 transition"
              >
                <img src={post.heroImage} alt={post.title} className="h-44 w-full object-cover" />
                <div className="p-6">
                  <p className="text-xs text-blue-300 uppercase tracking-widest mb-3">{post.category}</p>
                  <h3 className="text-xl font-semibold mb-3 leading-tight">{post.title}</h3>
                  <p className="text-slate-400 text-sm leading-relaxed mb-4">{post.excerpt}</p>
                  <a href={`/news/${post.slug}`} className="text-blue-300 hover:text-blue-200 text-sm">
                    Read More
                  </a>
                </div>
              </article>
            ))}
          </div>

          <SectionPlaceholderGallery sectionKey="news" sectionLabel="News" />
        </div>
      </section>

      <section className="py-20 lg:py-24">
        <div className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="grid lg:grid-cols-3 gap-6 lg:gap-8">
            <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8">
              <h3 className="text-xl sm:text-2xl font-semibold mb-4">Patient Portal</h3>
              <p className="text-slate-400 mb-6">
                Patients and families can securely access care plans, invoices, appointments, and updates.
              </p>

              {hasPortalLink ? (
                <a
                  href={portalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block bg-blue-600 hover:bg-blue-700 px-5 py-3 rounded-2xl w-full sm:w-auto text-center"
                >
                  Access Portal
                </a>
              ) : (
                <p className="text-slate-500 text-sm">Portal link is configured on the portal deployment only.</p>
              )}
            </div>

            <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8">
              <h3 className="text-xl sm:text-2xl font-semibold mb-4">Caregiver Careers</h3>
              <p className="text-slate-400 mb-6">
                Apply online and upload certifications directly from the portal.
              </p>

              <button className="bg-blue-600 hover:bg-blue-700 px-5 py-3 rounded-2xl w-full sm:w-auto">
                Apply Now
              </button>
            </div>

            <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8">
              <h3 className="text-xl sm:text-2xl font-semibold mb-4">Secure Payments</h3>
              <p className="text-slate-400 mb-6">
                Stripe integration for invoices, subscriptions, and online payments.
              </p>

              <button className="bg-blue-600 hover:bg-blue-700 px-5 py-3 rounded-2xl w-full sm:w-auto">
                Pay Invoice
              </button>
            </div>
          </div>

          <SectionPlaceholderGallery sectionKey="portal" sectionLabel="Portal" />
        </div>
      </section>

      <footer className="border-t border-slate-800 py-8">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 flex flex-col md:flex-row justify-between gap-4 text-sm text-slate-500">
          <p>© 2026 Kenkwo Homecare. All rights reserved.</p>
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            <a href="/news" className="hover:text-white transition">Newsroom</a>
            {hasPortalLink ? <a href={portalUrl} className="hover:text-white transition">Operations Portal</a> : null}
            <a href="#" className="hover:text-white transition">Privacy Policy</a>
            <a href="#" className="hover:text-white transition">Terms</a>
          </div>
        </div>
      </footer>
    </div>
  )
}
import { useEffect, useRef, useState } from 'react'

const serverUrl = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3001'
const realtimeModel = import.meta.env.VITE_OPENAI_REALTIME_MODEL || 'gpt-4o-realtime-preview'
const realtimeVoice = import.meta.env.VITE_OPENAI_REALTIME_VOICE || 'alloy'
const isDevMode = import.meta.env.DEV
const portalVoiceSessionStorageKey = 'kenkwo.portal.voice.session-id'
const portalVoiceConsentStorageKey = 'kenkwo.portal.voice.consent'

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

const buildLocalFallbackReply = (messageText) =>
  `Thanks for asking about ${messageText}. You can use this portal assistant to get quick guidance on operations, staffing, messaging, and site workflows.`

export default function PortalVoiceAssistant() {
  const [sessionId, setSessionId] = useState('')
  const [consent, setConsent] = useState(false)
  const [showConsentPrompt, setShowConsentPrompt] = useState(false)
  const [messages, setMessages] = useState([
    {
      role: 'assistant',
      text: 'Hello. I can answer portal, messaging, and operations questions. Use voice or text to continue.',
    },
  ])
  const [input, setInput] = useState('')
  const [transcript, setTranscript] = useState('')
  const [status, setStatus] = useState('Voice assistant ready.')
  const [error, setError] = useState('')
  const [isVoiceSupported, setIsVoiceSupported] = useState(false)
  const [isListening, setIsListening] = useState(false)
  const [isSpeaking, setIsSpeaking] = useState(false)
  const [isConnecting, setIsConnecting] = useState(false)
  const [isRealtimeConnected, setIsRealtimeConnected] = useState(false)
  const [pushToTalkMode, setPushToTalkMode] = useState(false)
  const [isHoldingToTalk, setIsHoldingToTalk] = useState(false)
  const [audioLevel, setAudioLevel] = useState(0)
  const [isSending, setIsSending] = useState(false)

  const peerConnectionRef = useRef(null)
  const dataChannelRef = useRef(null)
  const localStreamRef = useRef(null)
  const remoteAudioRef = useRef(null)
  const analyserRef = useRef(null)
  const audioContextRef = useRef(null)
  const audioMeterAnimationFrameRef = useRef(null)
  const pendingHoldStartRef = useRef(false)
  const messagesEndRef = useRef(null)

  useEffect(() => {
    if (typeof window === 'undefined') return

    setIsVoiceSupported(
      'RTCPeerConnection' in window &&
        'mediaDevices' in navigator &&
        typeof navigator.mediaDevices.getUserMedia === 'function',
    )

    const storedSessionId = window.localStorage.getItem(portalVoiceSessionStorageKey)
    const nextSessionId = storedSessionId || `portal-voice-${Date.now()}`
    window.localStorage.setItem(portalVoiceSessionStorageKey, nextSessionId)
    setSessionId(nextSessionId)

    setConsent(window.localStorage.getItem(portalVoiceConsentStorageKey) === 'true')
  }, [])

  useEffect(() => {
    if (!sessionId) return

    let isMounted = true

    const hydrateHistory = async () => {
      try {
        const response = await fetch(`${serverUrl}/api/assistant/history/${sessionId}`)
        if (!response.ok) return

        const payload = await parseApiJson(response, serverUrl)
        if (!isMounted || !Array.isArray(payload.history) || payload.history.length === 0) return

        setMessages(
          payload.history.map((entry) => ({
            role: entry.role === 'assistant' ? 'assistant' : 'user',
            text: entry.text,
          })),
        )
      } catch {
        // keep default welcome message
      }
    }

    hydrateHistory()

    return () => {
      isMounted = false
    }
  }, [sessionId])

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, transcript, isSending])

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

    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = null
    }

    setIsRealtimeConnected(false)
    setIsConnecting(false)
    setIsListening(false)
    setIsSpeaking(false)
    setIsHoldingToTalk(false)
    pendingHoldStartRef.current = false
    setStatus('Voice assistant ready.')
  }

  useEffect(
    () => () => {
      stopRealtimeVoice()
    },
    [],
  )

  const updateHistoryFromServer = (history) => {
    if (!Array.isArray(history) || history.length === 0) return

    setMessages(
      history.map((entry) => ({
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

  const startAudioMetering = (stream) => {
    if (typeof window === 'undefined' || !window.AudioContext) return

    if (audioMeterAnimationFrameRef.current) {
      cancelAnimationFrame(audioMeterAnimationFrameRef.current)
      audioMeterAnimationFrameRef.current = null
    }

    if (audioContextRef.current) {
      audioContextRef.current.close().catch(() => {})
      audioContextRef.current = null
    }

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

  const sendMessage = async (messageText = input, source = 'text') => {
    const trimmed = messageText.trim()
    if (!trimmed || isSending) return

    if (messageText === input) {
      setInput('')
    }

    setMessages((prev) => [...prev, { role: 'user', text: trimmed }])
    setIsSending(true)
    setError('')
    setStatus('Getting a reply...')

    try {
      const response = await fetch(`${serverUrl}/api/assistant/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: trimmed,
          sessionId: sessionId || undefined,
          source,
        }),
      })

      const payload = await parseApiJson(response, serverUrl)
      if (!response.ok) {
        throw new Error(payload.message || 'Unable to contact the assistant.')
      }

      if (payload.sessionId && payload.sessionId !== sessionId) {
        setSessionId(payload.sessionId)
        if (typeof window !== 'undefined') {
          window.localStorage.setItem(portalVoiceSessionStorageKey, payload.sessionId)
        }
      }

      if (Array.isArray(payload.history) && payload.history.length > 0) {
        updateHistoryFromServer(payload.history)
      } else if (payload.reply) {
        setMessages((prev) => [...prev, { role: 'assistant', text: payload.reply }])
      }

      setStatus('Reply ready.')
    } catch (requestError) {
      const fallbackReply = buildLocalFallbackReply(trimmed)
      setMessages((prev) => [...prev, { role: 'assistant', text: fallbackReply }])
      setError(requestError instanceof Error ? requestError.message : 'Request failed.')
      setStatus('Using fallback reply.')
    } finally {
      setIsSending(false)
    }
  }

  const handleRealtimeEvent = (event) => {
    if (!event || typeof event !== 'object') return

    if (
      event.type === 'conversation.item.input_audio_transcription.completed' &&
      typeof event.transcript === 'string'
    ) {
      const nextTranscript = event.transcript.trim()
      if (nextTranscript) {
        setTranscript(nextTranscript)
        setMessages((prev) => [...prev, { role: 'user', text: nextTranscript }])
      }
      return
    }

    if (event.type === 'response.audio_transcript.delta' && typeof event.delta === 'string') {
      setIsSpeaking(true)
      setStatus('Assistant speaking...')
      setTranscript((prev) => `${prev}${event.delta}`)
      return
    }

    if (event.type === 'response.audio_transcript.done') {
      setIsSpeaking(false)
      setStatus('Listening...')
      if (typeof event.transcript === 'string' && event.transcript.trim()) {
        setMessages((prev) => [...prev, { role: 'assistant', text: event.transcript.trim() }])
      }
      return
    }

    if (event.type === 'input_audio_buffer.speech_started') {
      setIsListening(true)
      setStatus('Listening...')
      return
    }

    if (event.type === 'input_audio_buffer.speech_stopped') {
      setIsListening(false)
      return
    }

    if (event.type === 'error') {
      setError(event.error?.message || 'Realtime voice event failed.')
      setStatus('Voice connection error.')
    }
  }

  const startRealtimeVoice = async () => {
    if (isConnecting || isRealtimeConnected) return

    if (!isVoiceSupported) {
      setError('Realtime voice requires WebRTC and microphone access in this browser.')
      setStatus('Voice unavailable.')
      return
    }

    setError('')
    setTranscript('')
    setIsConnecting(true)
    setStatus('Connecting realtime voice...')

    try {
      const sessionResponse = await fetch(`${serverUrl}/api/assistant/realtime-session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          purpose: 'portal',
          model: realtimeModel,
          voice: realtimeVoice,
        }),
      })

      const sessionPayload = await parseApiJson(sessionResponse, serverUrl)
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
        setStatus(
          shouldStartMuted
            ? 'Realtime voice connected. Hold the talk button to speak.'
            : 'Realtime voice connected. Start speaking.'
        )

        if (pendingHoldStartRef.current) {
          setIsHoldingToTalk(true)
          setStatus('Push-to-talk active. Keep holding to speak.')
          pendingHoldStartRef.current = false
        }
      }

      dataChannel.onclose = () => {
        setIsRealtimeConnected(false)
        setIsListening(false)
        setIsSpeaking(false)
        setIsHoldingToTalk(false)
        if (!isConnecting) {
          setStatus('Realtime voice disconnected.')
        }
      }

      dataChannel.onerror = () => {
        setError('Realtime data channel encountered an error.')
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
      setError(connectionError instanceof Error ? connectionError.message : 'Realtime voice failed.')
      setStatus('Voice connection failed.')
    } finally {
      setIsConnecting(false)
    }
  }

  const handleConsentAccept = () => {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(portalVoiceConsentStorageKey, 'true')
    }
    setConsent(true)
    setShowConsentPrompt(false)
    startRealtimeVoice()
  }

  const handlePushToTalkStart = async () => {
    if (!consent) {
      setShowConsentPrompt(true)
      return
    }

    setError('')
    setIsHoldingToTalk(true)

    if (!isRealtimeConnected) {
      pendingHoldStartRef.current = true
      await startRealtimeVoice()
      return
    }

    setMicrophoneActive(true)
    setStatus('Push-to-talk active. Keep holding to speak.')
  }

  const handlePushToTalkEnd = () => {
    if (!isHoldingToTalk && !pendingHoldStartRef.current) return

    pendingHoldStartRef.current = false
    setIsHoldingToTalk(false)

    if (!isRealtimeConnected) return

    setMicrophoneActive(false)
    sendRealtimeTurnRequest()
    setStatus('Processing your request...')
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
        setStatus(
          nextValue
            ? 'Push-to-talk enabled. Hold the talk button to speak.'
            : 'Push-to-talk disabled. Open mic is active.'
        )
      }

      return nextValue
    })
  }

  const handleConsentDecline = () => {
    setShowConsentPrompt(false)
    setStatus('Voice assistant remains disabled.')
  }

  const handleMicClick = () => {
    if (!consent) {
      setShowConsentPrompt(true)
      return
    }

    if (isRealtimeConnected || isConnecting) {
      stopRealtimeVoice()
      return
    }

    startRealtimeVoice()
  }

  return (
    <section id="voice-assistant" className="py-20 sm:py-24 bg-slate-900/30 border-b border-slate-800">
      <div className="max-w-4xl mx-auto px-3 sm:px-6">
        <div className="text-center mb-8 sm:mb-12">
          <p className="text-blue-400 font-semibold uppercase tracking-widest mb-4">Portal Voice Assistant</p>
          <h2 className="text-2xl sm:text-4xl lg:text-5xl font-bold mb-4">Ask questions with voice or text</h2>
          <p className="text-slate-400 text-sm sm:text-lg max-w-2xl mx-auto">
            Provider-backed realtime voice streaming replaces browser speech recognition.
          </p>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-[32px] overflow-hidden shadow-2xl">
          <div className="bg-gradient-to-r from-blue-700 to-blue-600 px-4 sm:px-6 py-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="font-semibold text-base sm:text-lg">Realtime Voice Assistant</h3>
              <p className="text-xs text-blue-100">Provider streaming audio, transcripts, and text fallback</p>
            </div>
            <div className="flex items-center gap-2 text-[11px] sm:text-xs self-start sm:self-auto">
              <div className={`w-2.5 h-2.5 rounded-full ${isRealtimeConnected ? 'bg-green-300 animate-pulse' : isConnecting ? 'bg-yellow-300' : 'bg-slate-300'}`} />
              <span className="text-blue-100">{status}</span>
            </div>
          </div>

          {showConsentPrompt && (
            <div className="border-b border-slate-800 bg-slate-950 px-4 sm:px-6 py-4 space-y-3">
              <p className="text-sm text-slate-200">Enable provider-backed realtime voice for this portal session?</p>
              <p className="text-xs text-slate-400">
                Your browser will request microphone permission. You can keep using text chat instead.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleConsentAccept}
                  className="bg-blue-600 hover:bg-blue-700 px-4 py-2 rounded-xl text-sm font-semibold"
                >
                  Enable voice
                </button>
                <button
                  type="button"
                  onClick={handleConsentDecline}
                  className="bg-slate-800 hover:bg-slate-700 px-4 py-2 rounded-xl text-sm font-semibold"
                >
                  Not now
                </button>
              </div>
            </div>
          )}

          <div className="h-[300px] sm:h-[360px] overflow-y-auto p-3 sm:p-5 space-y-3 bg-slate-950">
            {messages.map((message, index) => (
              <div key={index} className={`flex ${message.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[85%] px-4 py-3 rounded-2xl text-sm leading-relaxed ${
                    message.role === 'user' ? 'bg-blue-600 text-white' : 'bg-slate-800 text-slate-200'
                  }`}
                >
                  {message.text}
                </div>
              </div>
            ))}

            {isSending && (
              <div className="flex justify-start">
                <div className="max-w-[85%] px-4 py-3 rounded-2xl text-sm bg-slate-800 text-slate-200">
                  Thinking...
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          <div className="border-t border-slate-800 bg-slate-950 px-4 sm:px-6 py-3 space-y-2">
            <div className="flex items-center justify-between gap-3 text-xs text-slate-400">
              <span>{isVoiceSupported ? (consent ? 'Voice enabled' : 'Voice available') : 'Voice unsupported'}</span>
              <span>{isSpeaking ? 'Assistant speaking' : isListening ? 'Listening' : 'Idle'}</span>
            </div>

            {isDevMode && (
              <div className="rounded-lg border border-amber-600/40 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-200">
                <span className="font-semibold">Dev API:</span>{' '}
                <span className="break-all">{serverUrl}</span>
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

            {(transcript || error) && (
              <div className="space-y-1 rounded-2xl border border-slate-800 bg-slate-900 px-3 py-2">
                {transcript && (
                  <p className="text-xs text-slate-300">
                    Transcript: <span className="text-white">{transcript}</span>
                  </p>
                )}
                {error && <p className="text-xs text-red-400">{error}</p>}
              </div>
            )}
          </div>

          <div className="p-3 sm:p-4 border-t border-slate-800 flex flex-col sm:flex-row gap-2">
            <button
              type="button"
              onClick={handleMicClick}
              disabled={!isVoiceSupported || isSending}
              className={`px-4 rounded-xl text-sm font-semibold transition min-h-[44px] ${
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
                disabled={!consent || !isVoiceSupported || isConnecting}
                className={`px-4 rounded-xl text-sm font-semibold transition min-h-[44px] ${
                  isHoldingToTalk ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-slate-800 hover:bg-slate-700'
                } disabled:opacity-60 disabled:cursor-not-allowed`}
              >
                {isHoldingToTalk ? 'Talking...' : 'Hold to Talk'}
              </button>
            )}
            <input
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  sendMessage()
                }
              }}
              placeholder="Ask about portal workflows..."
              className="flex-1 bg-slate-800 border border-slate-700 focus:border-blue-500 rounded-xl px-3 py-2.5 sm:py-3 text-sm outline-none transition min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900"
            />
            <button
              type="button"
              onClick={() => sendMessage()}
              disabled={isSending || !input.trim()}
              className="bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed px-6 py-2.5 sm:py-3 rounded-xl font-medium text-sm transition w-full sm:w-auto min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-300 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900"
            >
              Send
            </button>
          </div>
        </div>
      </div>
    </section>
  )
}

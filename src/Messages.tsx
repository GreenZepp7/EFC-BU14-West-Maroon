import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent, PointerEvent as ReactPointerEvent } from 'react'
import { ArrowLeft, BarChart3, Check, Facebook, LogIn, LogOut, Mail, MessageCircle, Mic, MicOff, MoreHorizontal, Pencil, Send, ShieldCheck, SmilePlus, Trash2, X } from 'lucide-react'
import type { Session } from '@supabase/supabase-js'
import type { Database } from './database.types'
import MessagesLoading from './MessagesLoading'
import { supabase } from './supabase'
import { formatTelemetryTimestamp, readJsonResponse, type AiTelemetrySummary } from './telemetryTypes'

type Member = Database['public']['Tables']['beta_members']['Row']
type MemberAccess = Pick<Member, 'user_id' | 'display_name' | 'role' | 'active' | 'created_at'>
type Message = Database['public']['Tables']['beta_messages']['Row']
type MessageReaction = { emoji: string; count: number; reactedByMe: boolean }
type MessageView = Message & {
  author: Pick<Member, 'display_name' | 'role'> | null
  reactions: MessageReaction[]
}
type PushStatus = 'checking' | 'unsupported' | 'off' | 'on' | 'denied' | 'error'
const memberRoles: Member['role'][] = ['parent', 'coach', 'player']
const reactionEmojis = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const

type SpeechRecognitionResultEvent = {
  results: ArrayLike<ArrayLike<{ transcript: string }>>
}

type SpeechRecognitionErrorEvent = {
  error: string
}

type SpeechRecognitionLike = {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((event: SpeechRecognitionResultEvent) => void) | null
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike
type WindowWithSpeechRecognition = Window & {
  SpeechRecognition?: SpeechRecognitionConstructor
  webkitSpeechRecognition?: SpeechRecognitionConstructor
}

function getSpeechRecognitionConstructor() {
  if (typeof window === 'undefined') return undefined
  const speechWindow = window as WindowWithSpeechRecognition
  return speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.'
}

function authErrorExplanation(message: string) {
  const normalized = message.toLowerCase()
  if (normalized.includes('error getting user email from external provider')) {
    return 'Facebook did not return an email address. Add an email to that Facebook account or choose another sign-in method.'
  }
  if (normalized.includes('invalid scopes')) {
    return 'The sign-in provider rejected a requested permission. Check that the required permissions are enabled in its app settings.'
  }
  if (normalized.includes('access_denied') || normalized.includes('cancelled') || normalized.includes('canceled')) {
    return 'Sign-in was canceled or permission was declined. Try again and approve the requested access.'
  }
  if (normalized.includes('expired') || normalized.includes('invalid') && (normalized.includes('otp') || normalized.includes('token'))) {
    return 'This sign-in link or code has expired or was already used. Request a new one and open it once.'
  }
  if (normalized.includes('rate limit') || normalized.includes('too many')) {
    return 'Too many sign-in attempts were made. Wait a little while, then try again.'
  }
  if (normalized.includes('redirect') && (normalized.includes('not allowed') || normalized.includes('invalid'))) {
    return 'The return address is not on Supabase’s redirect allow list. Add this site under Auth URL Configuration and try again.'
  }
  return 'We could not complete sign-in. Check the error details below, then try again.'
}

function takeAuthCallbackError() {
  const url = new URL(window.location.href)
  const hashParams = new URLSearchParams(url.hash.slice(1))
  const queryParams = url.searchParams
  const message = queryParams.get('error_description') ?? hashParams.get('error_description')
  const code = queryParams.get('error_code') ?? hashParams.get('error_code')
  const error = queryParams.get('error') ?? hashParams.get('error')
  if (!message && !code && !error) return null

  for (const params of [queryParams, hashParams]) {
    params.delete('error')
    params.delete('error_code')
    params.delete('error_description')
    params.delete('error_uri')
    params.delete('sb')
  }
  const remainingHash = hashParams.toString()
  url.hash = remainingHash ? remainingHash : ''
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
  return message ?? code ?? error ?? 'The sign-in provider rejected the request.'
}

function messageTime(value: string) {
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(value))
}

function decodeVapidPublicKey(value: string) {
  const padding = '='.repeat((4 - value.length % 4) % 4)
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/')
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))
}

function isIosDevice() {
  return /iPhone|iPad|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
}

function isInstalledApp() {
  return window.matchMedia('(display-mode: standalone)').matches
    || (navigator as Navigator & { standalone?: boolean }).standalone === true
}

async function savePushSubscription(client: NonNullable<typeof supabase>, userId: string, subscription: PushSubscription) {
  const keys = subscription.toJSON().keys
  if (!keys?.p256dh || !keys.auth) throw new Error('The browser returned an incomplete push subscription.')

  const { error } = await client.from('beta_push_subscriptions').upsert({
    user_id: userId,
    endpoint: subscription.endpoint,
    p256dh: keys.p256dh,
    auth: keys.auth,
  }, { onConflict: 'user_id,endpoint' })
  if (error) throw error
}

async function removePushSubscription(
  client: NonNullable<typeof supabase>,
  userId: string,
  subscription: PushSubscription,
) {
  await subscription.unsubscribe()
  const { error } = await client.from('beta_push_subscriptions')
    .delete()
    .eq('user_id', userId)
    .eq('endpoint', subscription.endpoint)
  if (error) throw error
}

function Messages() {
  const client = supabase
  const [session, setSession] = useState<Session | null>(null)
  const [authReady, setAuthReady] = useState(false)
  const [authBusyMethod, setAuthBusyMethod] = useState<'google' | 'facebook' | null>(null)
  const [authError, setAuthError] = useState('')
  const [email, setEmail] = useState('')
  const [emailFormOpen, setEmailFormOpen] = useState(false)
  const [emailSending, setEmailSending] = useState(false)
  const [emailSent, setEmailSent] = useState(false)
  const [member, setMember] = useState<MemberAccess | null>(null)
  const [memberChecked, setMemberChecked] = useState(false)
  const [memberCheckedUserId, setMemberCheckedUserId] = useState<string | null>(null)
  const [memberAttempt, setMemberAttempt] = useState(0)
  const [memberError, setMemberError] = useState('')
  const [pushStatus, setPushStatus] = useState<PushStatus>('checking')
  const [pushError, setPushError] = useState('')
  const [rosterAdmin, setRosterAdmin] = useState(false)
  const [showRoster, setShowRoster] = useState(false)
  const [roster, setRoster] = useState<Member[]>([])
  const [rosterLoading, setRosterLoading] = useState(false)
  const [rosterCheckedUserId, setRosterCheckedUserId] = useState<string | null>(null)
  const [rosterError, setRosterError] = useState('')
  const [rosterActionId, setRosterActionId] = useState<string | null>(null)
  const [aiTelemetry, setAiTelemetry] = useState<AiTelemetrySummary | null>(null)
  const [messages, setMessages] = useState<MessageView[]>([])
  const [messagesLoading, setMessagesLoading] = useState(false)
  const [messagesLoadedUserId, setMessagesLoadedUserId] = useState<string | null>(null)
  const [messagesError, setMessagesError] = useState('')
  const [realtimeError, setRealtimeError] = useState('')
  const [draft, setDraft] = useState('')
  const [isListening, setIsListening] = useState(false)
  const [voiceError, setVoiceError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [deletingId, setDeletingId] = useState<number | null>(null)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [editDraft, setEditDraft] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)
  const [reactingId, setReactingId] = useState<number | null>(null)
  const [openMessageActionsId, setOpenMessageActionsId] = useState<number | null>(null)
  const [openReactionPickerId, setOpenReactionPickerId] = useState<number | null>(null)
  const messageListRef = useRef<HTMLDivElement>(null)
  const messageComposeRef = useRef<HTMLFormElement>(null)
  const authErrorDialogRef = useRef<HTMLDialogElement>(null)
  const lastAutoScrolledMessageIdRef = useRef<number | null>(null)
  const messageActionsRef = useRef<HTMLDivElement>(null)
  const reactionPickerRef = useRef<HTMLDivElement>(null)
  const longPressTimerRef = useRef<number | null>(null)
  const longPressOriginRef = useRef<{ x: number; y: number } | null>(null)
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null)
  const recognitionBaseDraftRef = useRef('')
  const SpeechRecognition = getSpeechRecognitionConstructor()
  const installedApp = isInstalledApp()
  const loadingInitialData = Boolean(client && (
    !authReady
    || (session && (
      memberCheckedUserId !== session.user.id
      || rosterCheckedUserId !== session.user.id
      || (member?.user_id === session.user.id && member.active && messagesLoadedUserId !== session.user.id)
    ))
  ))

  useEffect(() => () => recognitionRef.current?.abort(), [])
  useEffect(() => () => {
    if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current)
  }, [])

  useEffect(() => {
    const callbackError = takeAuthCallbackError()
    if (callbackError) setAuthError(callbackError)
  }, [])

  useEffect(() => {
    const dialog = authErrorDialogRef.current
    if (!dialog) return
    if (authError && !dialog.open) dialog.showModal()
    else if (!authError && dialog.open) dialog.close()
  }, [authError, loadingInitialData])

  useEffect(() => {
    if (openMessageActionsId === null && openReactionPickerId === null) return

    function closeOnOutsideClick(event: PointerEvent) {
      if (!messageActionsRef.current?.contains(event.target as Node)) setOpenMessageActionsId(null)
      if (!reactionPickerRef.current?.contains(event.target as Node)) setOpenReactionPickerId(null)
    }

    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpenMessageActionsId(null)
        setOpenReactionPickerId(null)
      }
    }

    document.addEventListener('pointerdown', closeOnOutsideClick)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [openMessageActionsId, openReactionPickerId])

  useEffect(() => {
    if (!client) return
    let active = true
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, nextSession) => {
      if (!active) return
      if (nextSession) setAuthError('')
      setSession(nextSession)
      setAuthReady(true)
    })

    void client.auth.getSession().then(({ data, error }) => {
      if (!active) return
      if (error) setAuthError(error.message)
      setSession(data.session)
      setAuthReady(true)
    }).catch((error: unknown) => {
      if (active) {
        setAuthError(errorText(error))
        setAuthReady(true)
      }
    })

    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [client])

  useEffect(() => {
    if (!client || !session) {
      setMember(null)
      setMemberChecked(false)
      setMemberCheckedUserId(null)
      setMemberError('')
      return
    }

    let active = true
    setMemberChecked(false)
    setMemberCheckedUserId(null)
    setMemberError('')
    void (async () => {
      try {
        const { data, error } = await client.from('beta_members')
          .select('user_id, display_name, role, active, created_at')
          .eq('user_id', session.user.id)
          .maybeSingle()
        if (!active) return
        if (error) setMemberError(error.message)
        setMember(data?.active ? data : null)
        setMemberChecked(true)
        setMemberCheckedUserId(session.user.id)
      } catch (error) {
        if (active) {
          setMemberError(errorText(error))
          setMemberChecked(true)
          setMemberCheckedUserId(session.user.id)
        }
      }
    })()

    return () => { active = false }
  }, [client, session, memberAttempt])

  useEffect(() => {
    if (!client || !session || !member) {
      setPushStatus('off')
      setPushError('')
      return
    }

    if (!window.isSecureContext || !('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      setPushStatus('unsupported')
      return
    }

    let active = true
    setPushStatus('checking')
    setPushError('')
    void (async () => {
      const registration = await navigator.serviceWorker.register('/sw.js')
      const subscription = await registration.pushManager.getSubscription()
      if (!active) return

      if (Notification.permission === 'denied') {
        setPushStatus('denied')
      } else if (subscription && Notification.permission === 'granted') {
        await savePushSubscription(client, session.user.id, subscription)
        if (active) setPushStatus('on')
      } else {
        setPushStatus('off')
      }
    })().catch((error: unknown) => {
      if (active) {
        setPushError(errorText(error))
        setPushStatus('error')
      }
    })

    return () => { active = false }
  }, [client, member, session])

  const loadRoster = useCallback(async (accessToken: string) => {
    const response = await fetch('/api/admin-members', {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
    if (response.status === 403) {
      setRosterAdmin(false)
      setShowRoster(false)
      setAiTelemetry(null)
      return
    }
    const result = await readJsonResponse<{
      error?: string
      members?: Member[]
      aiTelemetry?: AiTelemetrySummary | null
    }>(response, 'Could not load the admin panel.')
    setRosterAdmin(true)
    setRoster(result.members ?? [])
    setAiTelemetry(result.aiTelemetry ?? null)
  }, [])

  useEffect(() => {
    if (!session) {
      setRosterAdmin(false)
      setShowRoster(false)
      setRoster([])
      setAiTelemetry(null)
      setRosterCheckedUserId(null)
      setRosterError('')
      return
    }

    let active = true
    setRosterLoading(true)
    setRosterCheckedUserId(null)
    setRosterError('')
    void loadRoster(session.access_token).catch((error: unknown) => {
      if (active) setRosterError(errorText(error))
    }).finally(() => {
      if (active) {
        setRosterLoading(false)
        setRosterCheckedUserId(session.user.id)
      }
    })
    return () => { active = false }
  }, [session, loadRoster])

  const loadMessages = useCallback(async () => {
    if (!client || !member) return
    setMessagesLoading(true)
    setMessagesError('')
    try {
      const { data, error } = await client.from('beta_messages')
        .select('id, sender_id, body, created_at')
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(200)
      if (error) throw error

      const rows = [...(data ?? [])].reverse()
      const senderIds = [...new Set(rows.map((message) => message.sender_id))]
      const messageIds = rows.map((message) => message.id)
      let authors: Pick<Member, 'user_id' | 'display_name' | 'role'>[] = []
      let likes: { message_id: number; user_id: string; emoji: string }[] = []
      if (senderIds.length) {
        const { data: memberRows, error: memberRowsError } = await client.from('beta_members')
          .select('user_id, display_name, role')
          .in('user_id', senderIds)
        if (memberRowsError) throw memberRowsError
        authors = memberRows ?? []
      }
      if (messageIds.length) {
        const { data: likeRows, error: likesError } = await client.from('beta_message_likes')
          .select('message_id, user_id, emoji')
          .in('message_id', messageIds)
        if (likesError) throw likesError
        likes = likeRows ?? []
      }
      const authorsById = new Map(authors.map((author) => [author.user_id, author]))
      const reactionsByMessage = new Map<number, Map<string, MessageReaction>>()
      for (const like of likes) {
        const reactions = reactionsByMessage.get(like.message_id) ?? new Map<string, MessageReaction>()
        const reaction = reactions.get(like.emoji) ?? { emoji: like.emoji, count: 0, reactedByMe: false }
        reaction.count += 1
        reaction.reactedByMe ||= like.user_id === session?.user.id
        reactions.set(like.emoji, reaction)
        reactionsByMessage.set(like.message_id, reactions)
      }
      setMessages(rows.map((message) => ({
        ...message,
        author: authorsById.get(message.sender_id) ?? null,
        reactions: Array.from(reactionsByMessage.get(message.id)?.values() ?? []),
      })))
    } catch (error) {
      setMessagesError(errorText(error))
    } finally {
      setMessagesLoading(false)
      setMessagesLoadedUserId(session?.user.id ?? null)
    }
  }, [client, member, session])

  useEffect(() => {
    if (!client || !member) {
      setMessages([])
      setMessagesLoadedUserId(null)
      return
    }

    setRealtimeError('')
    const channel = client.channel('beta-messages')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'beta_messages' }, () => {
        void loadMessages()
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'beta_message_likes' }, () => {
        void loadMessages()
      })
      .subscribe((status) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setRealtimeError('Live updates are unavailable. Reload the page to check for new messages.')
        } else if (status === 'SUBSCRIBED') {
          setRealtimeError('')
        }
      })
    void loadMessages()

    return () => {
      void client.removeChannel(channel)
    }
  }, [client, member, loadMessages])

  useLayoutEffect(() => {
    if (loadingInitialData) {
      lastAutoScrolledMessageIdRef.current = null
      return
    }

    const list = messageListRef.current
    const newestMessageId = messages[messages.length - 1]?.id ?? null
    if (list && newestMessageId !== null && newestMessageId !== lastAutoScrolledMessageIdRef.current) {
      list.scrollTo({ top: list.scrollHeight })
      messageComposeRef.current?.scrollIntoView({ block: 'end' })
    }
    lastAutoScrolledMessageIdRef.current = newestMessageId
  }, [messages, loadingInitialData])

  async function signIn(provider: 'google' | 'facebook') {
    if (!client) return
    setAuthBusyMethod(provider)
    setAuthError('')
    try {
      const { error } = await client.auth.signInWithOAuth({
        provider,
        options: { redirectTo: `${window.location.origin}/?view=messages` },
      })
      if (error) throw error
    } catch (error) {
      setAuthError(errorText(error))
      setAuthBusyMethod(null)
    }
  }

  async function sendEmailSignInLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!client) return
    setEmailSending(true)
    setEmailSent(false)
    setAuthError('')
    try {
      const { error } = await client.auth.signInWithOtp({
        email: email.trim(),
        options: { emailRedirectTo: `${window.location.origin}/?view=messages` },
      })
      if (error) throw error
      setEmailSent(true)
    } catch (error) {
      setAuthError(errorText(error))
    } finally {
      setEmailSending(false)
    }
  }

  async function signOut() {
    if (!client) return
    setAuthError('')
    try {
      const { error } = await client.auth.signOut()
      if (error) setAuthError(error.message)
    } catch (error) {
      setAuthError(errorText(error))
    }
  }

  async function enablePushNotifications() {
    if (!client || !session || !member) return
    setPushError('')

    if (isIosDevice() && !isInstalledApp()) {
      setPushError('On iPhone or iPad, add this site to your Home Screen and open the installed app first. Web push requires iOS 16.4 or newer.')
      return
    }

    const publicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY?.trim()
    if (!publicKey) {
      setPushError('Push notifications are not configured on this site yet.')
      return
    }

    setPushStatus('checking')
    try {
      const permission = Notification.permission === 'granted'
        ? 'granted'
        : await Notification.requestPermission()
      if (permission !== 'granted') {
        setPushStatus(permission === 'denied' ? 'denied' : 'off')
        return
      }

      const registration = await navigator.serviceWorker.register('/sw.js')
      const existingSubscription = await registration.pushManager.getSubscription()
      const subscription = existingSubscription ?? await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: decodeVapidPublicKey(publicKey),
      })
      await savePushSubscription(client, session.user.id, subscription)
      setPushStatus('on')
    } catch (error) {
      setPushError(errorText(error))
      setPushStatus('error')
    }
  }

  async function disablePushNotifications() {
    if (!client || !session) return
    setPushStatus('checking')
    setPushError('')
    try {
      const registration = await navigator.serviceWorker.getRegistration('/')
      const subscription = await registration?.pushManager.getSubscription()
      if (subscription) await removePushSubscription(client, session.user.id, subscription)
      setPushStatus('off')
    } catch (error) {
      setPushError(errorText(error))
      setPushStatus('error')
    }
  }

  function toggleVoiceInput() {
    if (recognitionRef.current) {
      recognitionRef.current.stop()
      return
    }

    if (!SpeechRecognition) return

    const recognition = new SpeechRecognition()
    recognition.lang = navigator.language || 'en-US'
    recognition.continuous = false
    recognition.interimResults = true
    recognitionBaseDraftRef.current = draft.trimEnd()
    setVoiceError(null)

    recognition.onresult = (event) => {
      if (recognitionRef.current !== recognition) return
      const transcript = Array.from(event.results, (result) => result[0]?.transcript ?? '').join('')
      setDraft([recognitionBaseDraftRef.current, transcript].filter(Boolean).join(' '))
    }
    recognition.onerror = (event) => {
      if (recognitionRef.current !== recognition) return
      const errorMessages: Record<string, string> = {
        'audio-capture': 'No microphone was found.',
        'not-allowed': 'Microphone access was denied. Allow access and try again.',
        'service-not-allowed': 'Voice input is blocked by the browser.',
        'no-speech': 'No speech was detected. Try again.',
      }
      setVoiceError(errorMessages[event.error] ?? 'Voice input failed. Please try again.')
      setIsListening(false)
      recognitionRef.current = null
    }
    recognition.onend = () => {
      if (recognitionRef.current === recognition) recognitionRef.current = null
      setIsListening(false)
    }
    recognitionRef.current = recognition

    try {
      recognition.start()
      setIsListening(true)
    } catch {
      recognitionRef.current = null
      setIsListening(false)
      setVoiceError('Could not start voice input. Please try again.')
    }
  }

  async function updateRosterMember(userId: string, role: Member['role'], active: boolean) {
    if (!session || rosterActionId) return
    setRosterActionId(userId)
    setRosterError('')
    try {
      const response = await fetch('/api/admin-members', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ user_id: userId, role, active }),
      })
      const result = await readJsonResponse<{ error?: string; member?: Member }>(
        response,
        'Could not update messaging access.',
      )
      if (!result.member) throw new Error('Could not update messaging access.')
      setRoster((current) => current.map((item) => item.user_id === userId ? result.member! : item))
      if (userId === session.user.id) {
        setMember(result.member)
        setMemberChecked(true)
      }
    } catch (error) {
      setRosterError(errorText(error))
    } finally {
      setRosterActionId(null)
    }
  }

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const body = draft.trim()
    if (!client || !session || !member || !body || sending) return

    setSending(true)
    setMessagesError('')
    try {
      const { error } = await client.from('beta_messages').insert({
        sender_id: session.user.id,
        body,
      })
      if (error) throw error
      setDraft('')
    } catch (error) {
      setMessagesError(errorText(error))
    } finally {
      setSending(false)
    }
  }

  async function deleteMessage(messageId: number) {
    const message = messages.find((item) => item.id === messageId)
    if (!client || !session || !member || !message ||
      (message.sender_id !== session.user.id && member.role !== 'coach') || deletingId !== null) return
    if (!window.confirm('Delete this message for everyone?')) return

    setDeletingId(messageId)
    setMessagesError('')
    try {
      const { error } = await client.from('beta_messages').delete().eq('id', messageId)
      if (error) throw error
      await loadMessages()
    } catch (error) {
      setMessagesError(errorText(error))
    } finally {
      setDeletingId(null)
    }
  }

  async function saveMessageEdit(messageId: number) {
    const body = editDraft.trim()
    if (!client || !session || !member || !body || savingEdit) return
    const message = messages.find((item) => item.id === messageId)
    if (!message || message.sender_id !== session.user.id) return

    setSavingEdit(true)
    setMessagesError('')
    try {
      const { error } = await client.from('beta_messages').update({ body }).eq('id', messageId)
      if (error) throw error
      setEditingId(null)
      setEditDraft('')
      await loadMessages()
    } catch (error) {
      setMessagesError(errorText(error))
    } finally {
      setSavingEdit(false)
    }
  }

  async function toggleReaction(message: MessageView, emoji: string) {
    if (!client || !session || reactingId !== null) return
    const currentReaction = message.reactions.find((reaction) => reaction.reactedByMe)
    setReactingId(message.id)
    setMessagesError('')
    try {
      const result = currentReaction?.emoji === emoji
        ? await client.from('beta_message_likes').delete()
          .eq('message_id', message.id).eq('user_id', session.user.id)
        : currentReaction
          ? await client.from('beta_message_likes').update({ emoji })
            .eq('message_id', message.id).eq('user_id', session.user.id)
          : await client.from('beta_message_likes').insert({
          message_id: message.id,
          user_id: session.user.id,
          emoji,
        })
      if (result.error) throw result.error
      await loadMessages()
    } catch (error) {
      setMessagesError(errorText(error))
    } finally {
      setReactingId(null)
    }
  }

  function cancelMessageLongPress() {
    if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current)
    longPressTimerRef.current = null
    longPressOriginRef.current = null
  }

  function startMessageLongPress(messageId: number, event: ReactPointerEvent<HTMLParagraphElement>) {
    cancelMessageLongPress()
    if (!installedApp || event.pointerType !== 'touch') return

    longPressOriginRef.current = { x: event.clientX, y: event.clientY }
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null
      longPressOriginRef.current = null
      setOpenMessageActionsId(null)
      setOpenReactionPickerId(messageId)
    }, 500)
  }

  function moveMessageLongPress(event: ReactPointerEvent<HTMLParagraphElement>) {
    const origin = longPressOriginRef.current
    if (origin && Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 10) {
      cancelMessageLongPress()
    }
  }

  function openMessageReactions(messageId: number) {
    if (!installedApp) return
    cancelMessageLongPress()
    setOpenMessageActionsId(null)
    setOpenReactionPickerId(messageId)
  }

  if (loadingInitialData) return <MessagesLoading />

  return <div className={`messages-shell${installedApp ? ' installed-app' : ''}`}>
    <header className="topbar">
      <a className="brand" href="/" aria-label="Eastside FC season dashboard">
        <img className="brand-logo" src="/eastside-fc-wordmark.png" alt="Eastside FC" />
        <span className="brand-label"><small>Season tracker</small></span>
      </a>
      <div className="topbar-actions">
        <a className="source-link" href="/"><ArrowLeft size={14} />Season dashboard</a>
        <a className="source-link messages-tab-link active" href="/?view=messages" aria-current="page">
          <MessageCircle size={14} />Team messages <span className="beta-label">BETA</span>
        </a>
      </div>
    </header>

    <main className="messages-page">
      <section className="messages-title">
        <div>
          <div className="eyebrow"><span />PARENTS, COACHES &amp; PLAYERS <b>·</b> BETA</div>
          <h1>Team messages</h1>
          <p>A private group space for approved parents, coaches, and players.</p>
        </div>
        <ShieldCheck size={25} aria-hidden="true" />
      </section>

      {session && rosterAdmin && <section className="panel messages-access-panel">
        <button className="messages-secondary-button" type="button" onClick={() => setShowRoster((visible) => !visible)}>
          {showRoster ? 'Hide admin panel' : 'Manage parent and coach access'}
        </button>
        {showRoster && <div className="messages-admin-panel">
          <div className="admin-telemetry-summary">
            <div className="admin-telemetry-header">
              <div>
                <h2>AI assistant telemetry</h2>
                <p>Distinct anonymous browser IDs using Jonas. No questions or responses are stored.</p>
              </div>
              <a className="messages-secondary-button" href="/?view=telemetry">
                <BarChart3 size={14} />Open telemetry page
              </a>
            </div>
            {aiTelemetry === null ? (
              <p>Telemetry summary unavailable.</p>
            ) : !aiTelemetry.tableReady ? (
              <p>Run <code>supabase/enable-ai-telemetry.sql</code> in the Supabase SQL Editor to enable AI assistant telemetry.</p>
            ) : (
              <div className="admin-telemetry-stats">
                <div className="admin-telemetry-stat">
                  <span>DISTINCT USERS</span>
                  <strong>{aiTelemetry.distinctUsers}</strong>
                </div>
                <div className="admin-telemetry-stat">
                  <span>ACTIVE (7D)</span>
                  <strong>{aiTelemetry.activeLast7Days}</strong>
                </div>
                <div className="admin-telemetry-stat">
                  <span>TOTAL REQUESTS</span>
                  <strong>{aiTelemetry.totalRequests}</strong>
                </div>
                <div className="admin-telemetry-stat">
                  <span>LAST USED</span>
                  <strong>{formatTelemetryTimestamp(aiTelemetry.lastUsedAt)}</strong>
                </div>
              </div>
            )}
          </div>

          <h2>Messaging access</h2>
          <p>Approve a signed-in user as a parent, coach, or player, or change/revoke their access.</p>
          {rosterError && <p className="messages-inline-error" role="alert">{rosterError}</p>}
          {rosterLoading ? <p role="status">Loading accounts…</p> : roster.length ? roster.map((candidate) =>
            <div className="messages-admin-member" key={candidate.user_id}>
              <div>
                <strong>{candidate.display_name}</strong>
                <span>{candidate.email ?? 'No email'} · {candidate.active ? candidate.role : 'Pending'}</span>
              </div>
              {candidate.active ? <>
                {memberRoles.filter((role) => role !== candidate.role).map((role) => <button
                  className="messages-secondary-button" type="button" key={role} disabled={rosterActionId !== null}
                  onClick={() => void updateRosterMember(candidate.user_id, role, true)}>
                  Make {role}
                </button>)}
                <button className="messages-secondary-button" type="button" disabled={rosterActionId !== null}
                  onClick={() => void updateRosterMember(candidate.user_id, candidate.role, false)}>
                  Revoke
                </button>
              </> : <>
                {memberRoles.map((role) => <button className="messages-primary-button" type="button" key={role}
                  disabled={rosterActionId !== null}
                  onClick={() => void updateRosterMember(candidate.user_id, role, true)}>
                  Approve {role}
                </button>)}
              </>}
            </div>
          ) : !rosterLoading ? <p>No signed-in users yet.</p> : null}
        </div>}
      </section>}
      {session && rosterError && !rosterAdmin && <p className="messages-inline-error messages-page-error" role="alert">{rosterError}</p>}

      {!client ? <section className="panel messages-access-panel">
        <h2>Messaging is not configured yet</h2>
        <p>Add <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_PUBLISHABLE_KEY</code> to the environment, apply the Supabase schema, and enable Google, Facebook, and email sign-in.</p>
      </section> : !authReady ? <section className="panel messages-access-panel" role="status">
        <p>Checking sign-in…</p>
      </section> : !session ? <section className="panel messages-access-panel">
        <h2>Parent and coach messages</h2>
        <p>Sign in with the Google or Facebook account, or email address, approved for the team. Only approved parents, coaches, and players can read or send messages.</p>
        <div className="messages-auth-methods">
          <button className="messages-primary-button" type="button" onClick={() => void signIn('google')} disabled={authBusyMethod === 'google'}>
            <LogIn size={16} />{authBusyMethod === 'google' ? 'Connecting…' : 'Continue with Google'}
          </button>
          <button className="messages-primary-button" type="button" onClick={() => void signIn('facebook')} disabled={authBusyMethod === 'facebook'}>
            <Facebook size={16} />{authBusyMethod === 'facebook' ? 'Connecting…' : 'Continue with Facebook'}
          </button>
          <button
            className="messages-primary-button"
            type="button"
            aria-expanded={emailFormOpen}
            aria-controls="messages-email-sign-in"
            onClick={() => setEmailFormOpen((open) => !open)}
          >
            <Mail size={16} />Continue with email
          </button>
        </div>
        {emailFormOpen && <form id="messages-email-sign-in" className="messages-email-sign-in" onSubmit={(event) => void sendEmailSignInLink(event)}>
          <label htmlFor="messages-sign-in-email">Email address</label>
          <input
            id="messages-sign-in-email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => {
              setEmail(event.target.value)
              setEmailSent(false)
            }}
          />
          <button className="messages-primary-button" type="submit" disabled={emailSending || !email.trim()}>
            <Mail size={16} />{emailSending ? 'Sending link…' : 'Send sign-in link'}
          </button>
          {emailSent && <p className="messages-email-sign-in-status" role="status">Check your inbox for a sign-in link.</p>}
        </form>}
      </section> : !memberChecked ? <section className="panel messages-access-panel" role="status">
        <p>Checking your beta access…</p>
      </section> : memberError ? <section className="panel messages-access-panel">
        <h2>Could not check beta access</h2>
        <p>{memberError}</p>
        <button className="messages-secondary-button" type="button" onClick={() => setMemberAttempt((attempt) => attempt + 1)}>Try again</button>
        <button className="messages-secondary-button" type="button" onClick={() => void signOut()}><LogOut size={15} />Sign out</button>
      </section> : !member ? <section className="panel messages-access-panel">
        <h2>Access is pending</h2>
        <p><strong>{session.user.email ?? 'This account'}</strong> is signed in, but is not on the approved parent-and-coach roster yet. Ask a messaging admin to approve this account.</p>
        <button className="messages-secondary-button" type="button" onClick={() => setMemberAttempt((attempt) => attempt + 1)}>Check access again</button>
        <button className="messages-secondary-button" type="button" onClick={() => void signOut()}><LogOut size={15} />Sign out</button>
      </section> : <>
        <section className="panel messages-panel">
          <div className="messages-panel-heading">
            <div>
              <h2>Team group</h2>
              <p>Signed in as {member.display_name} · {member.role}</p>
            </div>
            <button className="messages-secondary-button" type="button" onClick={() => void signOut()}><LogOut size={15} />Sign out</button>
          </div>
          <p className="messages-safety-note">Parents and coaches only. Keep messages team-related; don’t share sensitive information. Not monitored for emergencies.</p>
          <div className="messages-push-controls">
            {isIosDevice() && !isInstalledApp() && <p>On iPhone or iPad, add this site to your Home Screen and open it there to enable push notifications (iOS 16.4+).</p>}
            <button
              className="messages-secondary-button"
              type="button"
              onClick={() => void (pushStatus === 'on' ? disablePushNotifications() : enablePushNotifications())}
              disabled={pushStatus === 'checking' || pushStatus === 'denied' || pushStatus === 'unsupported' || (isIosDevice() && !isInstalledApp())}
            >
              {pushStatus === 'checking' ? 'Checking notifications…' :
                pushStatus === 'on' ? 'Turn off notifications' :
                  pushStatus === 'denied' ? 'Notifications blocked in browser settings' :
                    pushStatus === 'unsupported' ? 'Push notifications unsupported' : 'Enable notifications'}
            </button>
            {pushStatus === 'unsupported' && <p>Use a supported browser on HTTPS. iPhone and iPad require iOS 16.4+ and the Home Screen app.</p>}
            {pushError && <p className="messages-inline-error" role="alert">{pushError}</p>}
          </div>
          {realtimeError && <p className="messages-inline-error" role="status">{realtimeError}</p>}
          {messagesError && <p className="messages-inline-error" role="alert">{messagesError}</p>}
          <div className="messages-list" ref={messageListRef} role="region" aria-label="Team messages" aria-live="polite">
            {messagesLoading && messages.length === 0 ? <p className="messages-empty">Loading messages…</p> :
              messages.length ? messages.map((message) => <article
                className={`message-item ${message.sender_id === session.user.id ? 'own' : ''}${message.reactions.length ? ' has-reactions' : ''}`}
                key={message.id}
              >
                <div className="message-item-heading">
                  <strong>{message.author?.display_name ?? 'Former member'}</strong>
                  <span>{message.author?.role ?? 'member'} · {messageTime(message.created_at)}</span>
                  {(message.sender_id === session.user.id || member.role === 'coach') && <div
                    className="message-actions"
                    ref={openMessageActionsId === message.id ? messageActionsRef : null}
                  >
                    <button
                      className="message-menu-button"
                      type="button"
                      aria-label={`Message actions for ${message.author?.display_name ?? 'former member'}`}
                      aria-expanded={openMessageActionsId === message.id}
                      disabled={deletingId === message.id || savingEdit}
                      onClick={() => {
                        setOpenReactionPickerId(null)
                        setOpenMessageActionsId((current) => current === message.id ? null : message.id)
                      }}
                    ><MoreHorizontal size={16} /></button>
                    {openMessageActionsId === message.id && <div className="message-actions-menu">
                      {message.sender_id === session.user.id && editingId !== message.id && <button
                        type="button"
                        disabled={deletingId !== null || savingEdit}
                        onClick={() => {
                          setOpenMessageActionsId(null)
                          setEditingId(message.id)
                          setEditDraft(message.body)
                        }}
                      ><Pencil size={14} />Edit message</button>}
                      <button
                        type="button"
                        disabled={deletingId !== null}
                        onClick={() => {
                          setOpenMessageActionsId(null)
                          void deleteMessage(message.id)
                        }}
                      ><Trash2 size={14} />Delete message</button>
                    </div>}
                  </div>}
                </div>
                {editingId === message.id ? <>
                  <textarea
                    className="message-edit-input"
                    aria-label="Edit message"
                    maxLength={2000}
                    rows={3}
                    value={editDraft}
                    onChange={(event) => setEditDraft(event.target.value)}
                    disabled={savingEdit}
                  />
                  <div className="message-edit-actions">
                    <button className="message-action-button" type="button" disabled={!editDraft.trim() || savingEdit}
                      onClick={() => void saveMessageEdit(message.id)}><Check size={13} />{savingEdit ? 'Saving…' : 'Save'}</button>
                    <button className="message-action-button" type="button" disabled={savingEdit}
                      onClick={() => { setEditingId(null); setEditDraft('') }}><X size={13} />Cancel</button>
                  </div>
                </> : <p
                  className="message-body"
                  onPointerDown={(event) => startMessageLongPress(message.id, event)}
                  onPointerMove={moveMessageLongPress}
                  onPointerUp={cancelMessageLongPress}
                  onPointerLeave={cancelMessageLongPress}
                  onPointerCancel={cancelMessageLongPress}
                  onContextMenu={(event) => {
                    if (installedApp) {
                      event.preventDefault()
                      openMessageReactions(message.id)
                    }
                  }}
                >{message.body}</p>}
                {message.reactions.length > 0 && <div className="message-reactions">
                  {message.reactions.map((reaction) => <button
                    className={`message-reaction-chip${reaction.reactedByMe ? ' selected' : ''}`}
                    type="button"
                    key={reaction.emoji}
                    aria-label={`${reaction.emoji}, ${reaction.count} ${reaction.count === 1 ? 'reaction' : 'reactions'}`}
                    aria-pressed={reaction.reactedByMe}
                    disabled={reactingId !== null}
                    onClick={() => void toggleReaction(message, reaction.emoji)}
                  ><span>{reaction.emoji}</span><span>{reaction.count}</span></button>)}
                </div>}
                <div
                  className="message-reaction-picker"
                  ref={openReactionPickerId === message.id ? reactionPickerRef : null}
                >
                  <button
                    className="message-add-reaction"
                    type="button"
                    aria-label="Add reaction"
                    aria-expanded={openReactionPickerId === message.id}
                    disabled={reactingId === message.id}
                    onClick={() => {
                      setOpenMessageActionsId(null)
                      setOpenReactionPickerId((current) => current === message.id ? null : message.id)
                    }}
                  ><SmilePlus size={16} /></button>
                  {openReactionPickerId === message.id && <div className="message-reaction-picker-popup" aria-label="Choose a reaction">
                    {reactionEmojis.map((emoji) => <button
                      type="button"
                      key={emoji}
                      aria-label={`React with ${emoji}`}
                      aria-pressed={message.reactions.some((reaction) => reaction.emoji === emoji && reaction.reactedByMe)}
                      disabled={reactingId !== null}
                      onClick={() => {
                        setOpenReactionPickerId(null)
                        void toggleReaction(message, emoji)
                      }}
                    >{emoji}</button>)}
                  </div>}
                </div>
              </article>) : <p className="messages-empty">{messagesLoading ? 'Loading messages…' : 'No messages yet. Start the conversation.'}</p>}
          </div>
          <form className="messages-compose" ref={messageComposeRef} onSubmit={(event) => void sendMessage(event)}>
            <label className="visually-hidden" htmlFor="message-draft">Write a team message</label>
            <textarea
              id="message-draft"
              maxLength={2000}
              rows={2}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="Write a team message…"
              required
            />
            <button
              className={`messages-mic-button${isListening ? ' listening' : ''}`}
              type="button"
              onClick={toggleVoiceInput}
              disabled={!SpeechRecognition}
              aria-label={isListening ? 'Stop voice input' : 'Start voice input'}
              aria-pressed={isListening}
              title={!SpeechRecognition ? 'Voice input is not supported in this browser' : undefined}
            >
              {isListening ? <MicOff size={17} /> : <Mic size={17} />}
            </button>
            <button className="messages-primary-button" type="submit" aria-label={sending ? 'Sending message' : 'Send message'} disabled={!draft.trim() || sending}>
              <Send size={17} />
            </button>
          </form>
          {(isListening || voiceError || !SpeechRecognition) && <p
            className={`messages-voice-status${voiceError ? ' error' : ''}`}
            role="status"
            aria-live="polite"
          >
            {voiceError || (!SpeechRecognition
              ? 'Voice input is not supported in this browser.'
              : 'Listening… Tap the microphone to stop.')}
          </p>}
          <p className="messages-character-count">{draft.length}/2000</p>
        </section>
      </>}

      <dialog
        ref={authErrorDialogRef}
        className="messages-auth-error-dialog"
        aria-labelledby="messages-auth-error-title"
        aria-describedby="messages-auth-error-description"
        onClose={() => setAuthError('')}
        onClick={(event) => {
          if (event.target === event.currentTarget) event.currentTarget.close()
        }}
      >
        <div className="messages-auth-error-heading">
          <h2 id="messages-auth-error-title">Sign-in failed</h2>
          <button
            type="button"
            className="messages-auth-error-close"
            aria-label="Dismiss sign-in error"
            onClick={() => authErrorDialogRef.current?.close()}
          >
            <X size={18} />
          </button>
        </div>
        <p id="messages-auth-error-description">{authErrorExplanation(authError)}</p>
        <details>
          <summary>Error details</summary>
          <pre>{authError}</pre>
        </details>
      </dialog>
      <footer className="messages-footer">
        {session && <span>Signed in as {session.user.email}</span>}
        <a href="/">Back to season dashboard</a>
      </footer>
    </main>
  </div>
}

export default Messages

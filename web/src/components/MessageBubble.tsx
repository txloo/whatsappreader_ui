import { api } from '../api'
import type { NormalizedMessage } from '../types'
import { formatTime, shortNumber } from '../utils'

const STUB_LABELS: Record<string, string> = {
  REVOKE: 'message deleted',
  GROUP_CREATE: 'group created',
  GROUP_PARTICIPANT_ADD: 'member added',
  E2E_ENCRYPTED: 'end-to-end encrypted',
  '': '(system message)',
}

interface MessageBubbleProps {
  msg: NormalizedMessage
  isGroup: boolean
  jid: string
  translatedText?: string
  onTranslate?: (msg: NormalizedMessage) => void
}

export function MessageBubble({ msg, isGroup, jid, translatedText, onTranslate }: MessageBubbleProps) {
  if (msg.type === 'system' || msg.type === 'protocolMessage' || !msg.type || msg.type in STUB_LABELS) {
    return (
      <div className="flex justify-center my-1">
        <span className="px-3 py-1 rounded-full bg-slate-800 text-slate-400 text-xs">
          {STUB_LABELS[msg.type] ?? (msg.text || '(system message)')}
        </span>
      </div>
    )
  }

  if (msg.type === 'image' && msg.mediaFile) {
    const hasCaption = !!msg.text
    const canTranslateCaption = hasCaption && onTranslate
    return (
      <div className={`flex ${msg.fromMe ? 'justify-end' : 'justify-start'} px-3 my-1 group`}>
        <div
          className={`max-w-[80%] rounded-2xl overflow-hidden shadow ${
            msg.fromMe ? 'bg-emerald-700 rounded-br-sm' : 'bg-slate-800 rounded-bl-sm'
          }`}
        >
          <img
            src={api.mediaUrl(jid, msg.id)}
            alt={msg.text || 'image'}
            className="max-w-full max-h-80 object-contain"
            loading="lazy"
          />
          {hasCaption && (
            <div className={`px-3 py-1.5 text-sm whitespace-pre-wrap break-words ${msg.fromMe ? 'text-emerald-50' : 'text-slate-100'}`}>
              {msg.text}
            </div>
          )}
          {translatedText && (
            <div className="px-3 pb-1.5 text-xs italic text-slate-300 whitespace-pre-wrap break-words border-t border-white/10 pt-1">
              {translatedText}
            </div>
          )}
          <div className={`px-3 pb-1.5 flex items-center justify-between text-[10px] ${msg.fromMe ? 'text-emerald-200/70' : 'text-slate-400'}`}>
            <span>{formatTime(msg.ts)}</span>
            {canTranslateCaption && !translatedText && (
              <button
                onClick={() => onTranslate(msg)}
                className="opacity-0 group-hover:opacity-100 transition-opacity hover:text-slate-200"
                title="Translate caption"
              >
                🌐
              </button>
            )}
            {translatedText && <span>🌐</span>}
          </div>
        </div>
      </div>
    )
  }

  if (msg.type === 'video' && msg.mediaFile) {
    const hasCaption = !!msg.text
    const canTranslateCaption = hasCaption && onTranslate
    return (
      <div className={`flex ${msg.fromMe ? 'justify-end' : 'justify-start'} px-3 my-1 group`}>
        <div
          className={`max-w-[80%] rounded-2xl overflow-hidden shadow ${
            msg.fromMe ? 'bg-emerald-700 rounded-br-sm' : 'bg-slate-800 rounded-bl-sm'
          }`}
        >
          <video
            src={api.mediaUrl(jid, msg.id)}
            controls
            className="max-w-full max-h-80"
            preload="metadata"
          />
          {hasCaption && (
            <div className={`px-3 py-1.5 text-sm whitespace-pre-wrap break-words ${msg.fromMe ? 'text-emerald-50' : 'text-slate-100'}`}>
              {msg.text}
            </div>
          )}
          {translatedText && (
            <div className="px-3 pb-1.5 text-xs italic text-slate-300 whitespace-pre-wrap break-words border-t border-white/10 pt-1">
              {translatedText}
            </div>
          )}
          <div className={`px-3 pb-1.5 flex items-center justify-between text-[10px] ${msg.fromMe ? 'text-emerald-200/70' : 'text-slate-400'}`}>
            <span>{formatTime(msg.ts)}</span>
            {canTranslateCaption && !translatedText && (
              <button
                onClick={() => onTranslate(msg)}
                className="opacity-0 group-hover:opacity-100 transition-opacity hover:text-slate-200"
                title="Translate caption"
              >
                🌐
              </button>
            )}
            {translatedText && <span>🌐</span>}
          </div>
        </div>
      </div>
    )
  }

  if (msg.type === 'audio' && msg.mediaFile) {
    const isVoice = msg.text === '(voice message)'
    return (
      <div className={`flex ${msg.fromMe ? 'justify-end' : 'justify-start'} px-3 my-1 group`}>
        <div
          className={`max-w-[80%] rounded-2xl overflow-hidden shadow ${
            msg.fromMe ? 'bg-emerald-700 rounded-br-sm' : 'bg-slate-800 rounded-bl-sm'
          }`}
        >
          <div className="px-3 py-2 flex items-center gap-2">
            <span className="text-xs opacity-60">{isVoice ? '🎤' : '🔊'}</span>
            <audio controls src={api.mediaUrl(jid, msg.id)} className="h-8 flex-1 min-w-0" preload="metadata" />
          </div>
          {translatedText && (
            <div className="px-3 pb-1.5 text-xs italic text-slate-300 whitespace-pre-wrap break-words border-t border-white/10 pt-1">
              {translatedText}
            </div>
          )}
          <div className={`px-3 pb-1.5 flex items-center justify-between text-[10px] ${msg.fromMe ? 'text-emerald-200/70' : 'text-slate-400'}`}>
            <span>{formatTime(msg.ts)}</span>
          </div>
        </div>
      </div>
    )
  }

  const isText = msg.type === 'text' || msg.type === 'conversation' || msg.type === 'extendedTextMessage'
  const hasText = isText && msg.text
  const canTranslate = hasText && onTranslate

  return (
    <div className={`flex ${msg.fromMe ? 'justify-end' : 'justify-start'} px-3 my-1 group`}>
      <div
        className={`max-w-[80%] rounded-2xl px-3 py-1.5 shadow ${
          msg.fromMe ? 'bg-emerald-700 text-emerald-50 rounded-br-sm' : 'bg-slate-800 text-slate-100 rounded-bl-sm'
        }`}
      >
        {isGroup && !msg.fromMe && msg.participant && (
          <div className="text-[11px] font-medium text-cyan-300 mb-0.5">
            {shortNumber(msg.participant)}
          </div>
        )}
        <div className="text-sm whitespace-pre-wrap break-words">
          {isText && msg.text}
          {!isText && msg.type && (
            <>
              <span className="opacity-80 font-medium">
                {msg.type === 'image' && '🖼 image'}
                {msg.type === 'video' && '🎬 video'}
                {msg.type === 'audio' && '🎵 audio'}
                {msg.type === 'sticker' && '🏷 sticker'}
                {msg.type === 'document' && '📄 document'}
                {!['image', 'video', 'audio', 'sticker', 'document'].includes(msg.type) && `[${msg.type}]`}
              </span>
              {msg.text ? ` ${msg.text}` : ''}
            </>
          )}
        </div>
        {translatedText && (
          <div className="mt-1 pt-1 border-t border-white/10 text-xs italic text-slate-300 whitespace-pre-wrap break-words">
            {translatedText}
          </div>
        )}
        <div className="flex items-center justify-between gap-2 mt-0.5">
          <div className={`text-[10px] ${msg.fromMe ? 'text-emerald-200/70' : 'text-slate-400'}`}>
            {formatTime(msg.ts)}
          </div>
          {canTranslate && !translatedText && (
            <button
              onClick={() => onTranslate(msg)}
              className="opacity-0 group-hover:opacity-100 transition-opacity text-[10px] text-slate-400 hover:text-slate-200"
              title="Translate this message"
            >
              🌐
            </button>
          )}
          {translatedText && (
            <span className="text-[10px] text-slate-500">🌐</span>
          )}
        </div>
      </div>
    </div>
  )
}

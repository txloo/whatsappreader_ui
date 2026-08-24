import { initials } from '../utils'

const COLORS = [
  '#0ea5e9',
  '#8b5cf6',
  '#ec4899',
  '#f59e0b',
  '#10b981',
  '#f43f5e',
  '#14b8a6',
  '#6366f1',
  '#e11d48',
  '#84cc16',
]

function colorFor(name: string): string {
  let hash = 0
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0
  return COLORS[hash % COLORS.length]
}

interface AvatarProps {
  name: string
  avatarUrl?: string
  size?: number
}

export function Avatar({ name, avatarUrl, size = 40 }: AvatarProps) {
  const dim = { width: size, height: size, fontSize: Math.max(size * 0.4, 10) }
  if (avatarUrl) {
    return (
      <img
        src={avatarUrl}
        alt={name}
        className="rounded-full shrink-0 object-cover bg-slate-200"
        style={dim}
        onError={(e) => {
          e.currentTarget.style.display = 'none'
        }}
      />
    )
  }
  return (
    <div
      className="rounded-full shrink-0 flex items-center justify-center text-white font-semibold select-none"
      style={{ ...dim, backgroundColor: colorFor(name) }}
      title={name}
    >
      {initials(name)}
    </div>
  )
}

export function formatTime(ts: number): string {
  if (!ts) return ''
  const d = new Date(ts * 1000)
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

export function formatDate(ts: number): string {
  if (!ts) return ''
  const d = new Date(ts * 1000)
  const today = new Date()
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()
  if (d.getTime() >= startOfToday) return formatTime(ts)
  return d.toLocaleDateString([], { day: '2-digit', month: 'short' })
}

export function initials(name: string): string {
  const clean = name.replace(/@\w+\.\w+$/, '').trim()
  if (!clean) return '?'
  const parts = clean.split(/[\s+]+/).filter(Boolean)
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase()
  return clean.slice(0, 2).toUpperCase()
}

export function shortNumber(jid: string): string {
  const match = jid.match(/^(\d+)/)
  return match ? `+${match[1]}` : jid
}

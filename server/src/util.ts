/** Coerce a protobuf Long / number / bigint into a JS number. */
export function toNumber(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0
  if (typeof value === 'bigint') return Number(value)
  if (typeof value === 'string') {
    const n = Number(value)
    return Number.isFinite(n) ? n : 0
  }
  if (value !== null && typeof value === 'object') {
    const anyValue = value as { toNumber?: () => number; low?: number; high?: number }
    if (typeof anyValue.toNumber === 'function') return anyValue.toNumber()
    if (typeof anyValue.low === 'number' && typeof anyValue.high === 'number') {
      return anyValue.low + anyValue.high * 0x100000000
    }
  }
  return 0
}

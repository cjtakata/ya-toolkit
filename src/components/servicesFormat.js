// Dates and times for the Services tab, always in the ministry's own time zone
// (a leader travelling still sees Thursday at 7:00 PM).
import { MINISTRY } from '../../ministry.config.js'

const TZ = MINISTRY.pco.services?.timeZone || 'America/Los_Angeles'
const fmt = opts => new Intl.DateTimeFormat('en-US', { timeZone: TZ, ...opts })

const weekday  = fmt({ weekday: 'long' })
const month    = fmt({ month: 'short' })
const day      = fmt({ day: 'numeric' })
const longDate = fmt({ weekday: 'long', month: 'short', day: 'numeric' })
const clock    = fmt({ hour: 'numeric', minute: '2-digit' })

const d = iso => (iso ? new Date(iso) : null)

export const weekdayOf = iso => (iso ? weekday.format(d(iso)) : '')
export const monthOf   = iso => (iso ? month.format(d(iso)).toUpperCase() : '')
export const dayOf     = iso => (iso ? day.format(d(iso)) : '')
export const dateTitle = iso => (iso ? longDate.format(d(iso)) : 'Date not set')
export const timeOf    = iso => (iso ? clock.format(d(iso)) : '')
// "7:05", no AM/PM, for the order's time column
export const shortTime = iso => (iso ? clock.format(d(iso)).replace(/\s?[AP]M$/, '') : '')

// 378 seconds → "6 min"; under a minute → "" (not worth a label)
export function minutes(seconds) {
  const m = Math.round((seconds || 0) / 60)
  return m >= 1 ? `${m} min` : ''
}

// "Vocals", "Vocals and Lighting", "Vocals, Keys and Lighting"
export function listOf(words = []) {
  const w = words.filter(Boolean)
  return w.length <= 1 ? (w[0] || '') : `${w.slice(0, -1).join(', ')} and ${w[w.length - 1]}`
}

// "Dec 10 at 3:12 PM", for when a request was made, sent or answered
const shortDate = fmt({ month: 'short', day: 'numeric' })
export const stampOf = iso => (iso ? `${shortDate.format(d(iso))} at ${clock.format(d(iso))}` : '')

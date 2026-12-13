import { useRef } from 'react'
import { House, Users, CalendarCheck, ChevronLeft, ListOrdered, MessageSquare } from 'lucide-react'
import { initialsOf } from './Avatar.jsx'
import { thumbStyle } from './useSwipeTabs.js'

// Floating tab bar: Home · People · Services · Profile, a pill that floats just above the
// bottom of the screen with the pages scrolling under it. Leaders open the
// installed app from push notifications, so the bottom of the screen is ours.
// It lives inside the swipe pager (App.jsx), so on wide screens it centres over
// the list, not the person panel. Pages leave --tabbar-clear at their end so
// the last item scrolls clear of it (index.css).
//
// Like Forma's tab bar, the tab you're on opens wider into the pill with its
// name beside the icon; the others show only their icon.
//
// The order here is the order of the pages in App.jsx's swipe track. To add a
// tab, add an entry and a matching page in App.jsx (TABS and a tab-view).
//
// Profile shows the leader's photo (`avatar: true`) in place of an icon.
//
// A service's page open (`service`): the same bar morphs into that page's bar,
// a round Back button and Order · Team · Comments. The pill narrows as Back
// grows out on its left, and the four tabs cross-fade into the three. One CSS
// number, --m (0 = tabs, 1 = service), drives every part of it (index.css), so
// the morph runs as the page slides in and out, and a swipe back on the page
// moves it with the finger (useSwipeBack.js sets --m on [data-morph-bar]).
export const NAV_TABS = [
  { key: 'home',     label: 'Home',     Icon: House },
  { key: 'search',   label: 'People',   Icon: Users },
  { key: 'services', label: 'Services', Icon: CalendarCheck },
  { key: 'profile',  label: 'Profile',  avatar: true },
]

export const SERVICE_VIEWS = [
  { key: 'order',    label: 'Order',    Icon: ListOrdered },
  { key: 'team',     label: 'Team',     Icon: Users },
  { key: 'comments', label: 'Comments', Icon: MessageSquare },
]

// How many times wider the current tab is than the others. Forma's dock uses 2.2;
// 1.8 keeps the current tab's pill snug around its icon and name.
const GROW = 1.8

// badge: guests waiting on me (Home). serviceBadge: requests to serve waiting
// on my answer (Services). service: { view, onView, onBack, count, fresh } while
// a service's page is open, else null. count: its comments; fresh: some are new to me.
export default function TabBar({ tab, onChange, user, badge = 0, serviceBadge = 0, service = null }) {
  const name     = user.global_name || user.username || '?'
  const initials = initialsOf(name)
  const index    = Math.max(0, NAV_TABS.findIndex(t => t.key === tab))

  // Keep showing the service's last tab while the bar morphs back.
  const last = useRef({ view: 'order', count: 0, fresh: false })
  if (service) last.current = { view: service.view, count: service.count, fresh: service.fresh }
  const svc = last.current
  const svcIndex = Math.max(0, SERVICE_VIEWS.findIndex(v => v.key === svc.view))
  const inService = !!service

  return (
    <nav className={`tabbar${inService ? ' in-service' : ''}`} data-morph-bar
      aria-label={inService ? 'This service' : 'Sections'}>
      <button className="bar-back" onClick={() => service?.onBack()} aria-label="Back to Services"
        aria-hidden={inService ? undefined : true} tabIndex={inService ? 0 : -1}>
        <ChevronLeft size={24} strokeWidth={2.4} />
      </button>
      <div className="tabbar-row">
        <div className="bar-set bar-main" role="tablist" aria-hidden={inService || undefined} inert={inService ? '' : undefined}>
          <span className="tabbar-thumb" data-tab-thumb data-grow={GROW} aria-hidden="true" style={thumbStyle(index, NAV_TABS.length, 4, GROW)} />
          {NAV_TABS.map(({ key, label, Icon, avatar }) => {
            const on = tab === key
            return (
              <button key={key} role="tab" aria-selected={on} aria-label={label}
                style={{ flexGrow: on ? GROW : 1 }}
                className={`tabbar-btn${on ? ' active' : ''}`} onClick={() => onChange(key)}>
                {/* Icon and name ride together, and the badge hangs off the end of the
                    pair: at the icon's top-right when the name is hidden, just past the
                    name when the tab is open, so it never sits on the text. */}
                <span className="tabbar-content">
                  <span className="tabbar-icon">
                    {avatar
                      ? <span className="tabbar-avatar">{user.avatar ? <img src={user.avatar} alt="" /> : initials}</span>
                      : <Icon size={22} strokeWidth={on ? 2.4 : 2} />}
                  </span>
                  <span className="tabbar-label" aria-hidden="true">{label}</span>
                  {key === 'home' && badge > 0 && <span className="tabbar-badge">{badge > 99 ? '99+' : badge}</span>}
                  {key === 'services' && serviceBadge > 0 && <span className="tabbar-badge">{serviceBadge > 99 ? '99+' : serviceBadge}</span>}
                </span>
              </button>
            )
          })}
        </div>
        <div className="bar-set bar-svc" role="tablist" aria-label="Service" aria-hidden={inService ? undefined : true} inert={inService ? undefined : ''}>
          <span className="tabbar-thumb" data-view-thumb data-grow={GROW} aria-hidden="true" style={thumbStyle(svcIndex, SERVICE_VIEWS.length, 4, GROW)} />
          {SERVICE_VIEWS.map(({ key, label, Icon }) => {
            const on = svc.view === key
            return (
              <button key={key} role="tab" aria-selected={on} aria-label={label}
                style={{ flexGrow: on ? GROW : 1 }}
                className={`tabbar-btn${on ? ' active' : ''}`} onClick={() => service?.onView(key)}>
                <span className="tabbar-content">
                  <span className="tabbar-icon"><Icon size={22} strokeWidth={on ? 2.4 : 2} /></span>
                  <span className="tabbar-label" aria-hidden="true">{label}</span>
                  {key === 'comments' && svc.count > 0 && (
                    <span className={`tabbar-badge bar-count${svc.fresh ? ' bar-count-new' : ''}`}
                      aria-label={svc.fresh ? `${svc.count} comments, new ones waiting` : `${svc.count} comments`}>{svc.count > 99 ? '99+' : svc.count}</span>
                  )}
                </span>
              </button>
            )
          })}
        </div>
      </div>
    </nav>
  )
}

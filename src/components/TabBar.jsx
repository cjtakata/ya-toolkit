import { House, Users, CalendarCheck } from 'lucide-react'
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
// `away`: a service's page is open, so its own bar (Order · Team · Comments,
// ServiceBar in ServicesTab.jsx) takes this spot. The tab bar slides down out
// of the way and comes back when you leave the page, like an iPhone app that
// hides its tab bar on a page you open from a list.
export const NAV_TABS = [
  { key: 'home',     label: 'Home',     Icon: House },
  { key: 'search',   label: 'People',   Icon: Users },
  { key: 'services', label: 'Services', Icon: CalendarCheck },
  { key: 'profile',  label: 'Profile',  avatar: true },
]

// How many times wider the current tab is than the others. Forma's dock uses 2.2;
// 1.8 keeps the current tab's pill snug around its icon and name.
const GROW = 1.8

// badge: guests waiting on me (Home). serviceBadge: requests to serve waiting
// on my answer (Services).
export default function TabBar({ tab, onChange, user, badge = 0, serviceBadge = 0, away = false }) {
  const name     = user.global_name || user.username || '?'
  const initials = initialsOf(name)
  const index    = Math.max(0, NAV_TABS.findIndex(t => t.key === tab))

  return (
    <nav className={`tabbar${away ? ' tabbar-away' : ''}`} aria-label="Sections" aria-hidden={away || undefined} inert={away ? '' : undefined}>
      <div className="tabbar-row" role="tablist">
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
    </nav>
  )
}

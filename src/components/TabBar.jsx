import { House, Users, Search } from 'lucide-react'
import { initialsOf } from './Avatar.jsx'
import { thumbStyle } from './useSwipeTabs.js'

// Floating tab bar: Home · People · Profile, a pill that floats just above the
// bottom of the screen with the pages scrolling under it. Leaders open the
// installed app from push notifications, so the bottom of the screen is ours.
// It lives inside the swipe pager (App.jsx), so on wide screens it centres over
// the list, not the person panel. Pages leave --tabbar-clear at their end so
// the last item scrolls clear of it (index.css).
//
// To its right, a round search button (not a tab, so it never shows as the one
// you're on) opens people search (SearchLayer.jsx), which takes the bar's place
// at the bottom of the screen until you close it.
//
// Like Forma's tab bar, the tab you're on opens wider into the pill with its
// name beside the icon; the others show only their icon.
//
// The order here is the order of the pages in App.jsx's swipe track. To add a
// tab, add an entry and a matching page in App.jsx (TABS and a tab-view).
//
// Planned: a Services tab (each service's attendance and details). When it
// comes, add { key: 'services', label: 'Services', Icon: CalendarCheck } after
// People, and move Profile back to an avatar button in the top-right corner so
// the bar stays at three tabs: drop the 'profile' entry here and in App.jsx's
// TABS, and open ProfileTab from that button (as a Sheet, like before this bar).
export const NAV_TABS = [
  { key: 'home',    label: 'Home',    Icon: House },
  { key: 'search',  label: 'People',  Icon: Users },
  { key: 'profile', label: 'Profile', avatar: true },
]

// How many times wider the current tab is than the others. Forma's dock uses 2.2;
// 1.8 keeps the current tab's pill snug around its icon and name.
const GROW = 1.8

export default function TabBar({ tab, onChange, user, badge = 0, onSearch }) {
  const name     = user.global_name || user.username || '?'
  const initials = initialsOf(name)
  const index    = Math.max(0, NAV_TABS.findIndex(t => t.key === tab))

  return (
    <nav className="tabbar" aria-label="Sections">
      <div className="tabbar-row" role="tablist">
        <span className="tabbar-thumb" data-tab-thumb data-grow={GROW} aria-hidden="true" style={thumbStyle(index, NAV_TABS.length, 4, GROW)} />
        {NAV_TABS.map(({ key, label, Icon, avatar }) => {
          const on = tab === key
          return (
            <button key={key} role="tab" aria-selected={on} aria-label={label}
              style={{ flexGrow: on ? GROW : 1 }}
              className={`tabbar-btn${on ? ' active' : ''}`} onClick={() => onChange(key)}>
              <span className="tabbar-icon">
                {avatar
                  ? <span className="tabbar-avatar">{user.avatar ? <img src={user.avatar} alt="" /> : initials}</span>
                  : <Icon size={22} strokeWidth={on ? 2.4 : 2} />}
                {key === 'home' && badge > 0 && <span className="tabbar-badge">{badge > 99 ? '99+' : badge}</span>}
              </span>
              <span className="tabbar-label" aria-hidden="true">{label}</span>
            </button>
          )
        })}
      </div>
      {onSearch && (
        <button className="tabbar-search" aria-label="Search people" onClick={onSearch}>
          <Search size={23} strokeWidth={2.2} />
        </button>
      )}
    </nav>
  )
}

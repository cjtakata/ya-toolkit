import { initialsOf } from './Avatar.jsx'

// The leader's photo (or initials) in the top-right corner of each page.
// Opens Profile as a sheet; Profile used to be the third tab, which is now Services.
export default function ProfileButton({ user, onOpen }) {
  const name = user.global_name || user.username || '?'
  return (
    <button type="button" className="profile-btn" onClick={onOpen} aria-label="Profile">
      {user.avatar ? <img src={user.avatar} alt="" /> : initialsOf(name)}
    </button>
  )
}

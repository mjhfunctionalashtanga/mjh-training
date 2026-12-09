// MJH Training's lockup for the sign-in and welcome screens: the elephant mark (the app icon) and
// the name. BrandLogo.jsx hands its default export here, so Login and MobileOnboarding are untouched.
// Theme text colour, not the accent: the accent is the user's. Never mirrored in RTL.
import { APP_NAME } from '../brand.js'

export default function MjhLogo({ size = 34, as: Tag = 'span', className = '', style }) {
  const [first, ...rest] = APP_NAME.split(' ')
  return (
    <Tag className={('brand-lockup ' + className).trim()} dir="ltr"
      style={{ fontSize: size, display: 'inline-flex', alignItems: 'center', gap: '.32em', ...style }}>
      <img src="icon-180.png" alt="" draggable="false"
        style={{ width: '1.5em', height: '1.5em', borderRadius: '.34em', flex: 'none' }} />
      <span><span style={{ fontWeight: 800 }}>{first}</span>{rest.length ? <span style={{ fontWeight: 500 }}>{' ' + rest.join(' ')}</span> : null}</span>
    </Tag>
  )
}

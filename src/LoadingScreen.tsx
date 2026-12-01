import type { ReactNode } from 'react'

type LoadingScreenProps = {
  label: string
  children?: ReactNode
}

function LoadingScreen({ label, children }: LoadingScreenProps) {
  return <main className="loading-screen" role="status" aria-label={label}>
    <img src="/eastside-fc-wordmark.png" alt="Eastside FC" />
    {children && <div className="loading-screen-content">{children}</div>}
    <p>{label}…</p>
  </main>
}

export default LoadingScreen

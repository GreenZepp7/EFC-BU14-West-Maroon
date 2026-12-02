type LoadingScreenProps = {
  label: string
}

function LoadingScreen({ label }: LoadingScreenProps) {
  return <main className="loading-screen" role="status" aria-label={label}>
    <img src="/pwa-icon-192.png" alt="Eastside FC app icon" />
    <div className="loading-screen-indicator" aria-hidden="true">
      <span className="skeleton-block" />
      <span className="skeleton-block" />
      <span className="skeleton-block" />
    </div>
    <p>Loading…</p>
  </main>
}

export default LoadingScreen

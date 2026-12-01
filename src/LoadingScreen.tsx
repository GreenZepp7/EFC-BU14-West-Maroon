type LoadingScreenProps = {
  label: string
}

function LoadingScreen({ label }: LoadingScreenProps) {
  return <main className="loading-screen" role="status" aria-label={label}>
    <img src="/eastside-fc-wordmark.png" alt="Eastside FC" />
    <div className="loading-screen-indicator" aria-hidden="true">
      <span className="skeleton-block" />
      <span className="skeleton-block" />
      <span className="skeleton-block" />
    </div>
    <p>Loading…</p>
  </main>
}

export default LoadingScreen

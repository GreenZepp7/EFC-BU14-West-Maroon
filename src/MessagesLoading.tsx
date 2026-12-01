function MessagesLoading() {
  return <main className="messages-loading-screen" role="status" aria-label="Loading team messages">
    <img src="/eastside-fc-wordmark.png" alt="Eastside FC" />
    <div className="messages-loading-shimmer" aria-hidden="true">
      <span className="skeleton-block messages-loading-author" />
      <span className="skeleton-block messages-loading-bubble" />
      <span className="skeleton-block messages-loading-bubble own" />
      <span className="skeleton-block messages-loading-bubble short" />
    </div>
    <p>Loading team messages…</p>
  </main>
}

export default MessagesLoading

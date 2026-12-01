function MessagesLoading() {
  return <main className="messages-loading-screen" role="status" aria-label="Loading team messages">
    <img src="/eastside-fc-wordmark.png" alt="Eastside FC" />
    <span className="messages-loading-spinner" aria-hidden="true" />
    <p>Loading team messages…</p>
  </main>
}

export default MessagesLoading

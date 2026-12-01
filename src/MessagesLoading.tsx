import LoadingScreen from './LoadingScreen'

function MessagesLoading() {
  return <LoadingScreen label="Loading team messages">
    <div className="messages-loading-shimmer" aria-hidden="true">
      <span className="skeleton-block messages-loading-author" />
      <span className="skeleton-block messages-loading-bubble" />
      <span className="skeleton-block messages-loading-bubble own" />
      <span className="skeleton-block messages-loading-bubble short" />
    </div>
  </LoadingScreen>
}

export default MessagesLoading

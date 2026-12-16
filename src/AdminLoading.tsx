import { ArrowLeft, MessageCircle } from 'lucide-react'

function AdminLoading() {
  return <div className="messages-shell">
    <header className="topbar">
      <a className="brand" href="/" aria-label="Eastside FC season dashboard">
        <img className="brand-logo" src="/eastside-fc-wordmark.png" alt="Eastside FC" />
        <span className="brand-label"><small>Season tracker</small></span>
      </a>
      <div className="topbar-actions">
        <a className="source-link" href="/"><ArrowLeft size={14} />Season dashboard</a>
        <a className="source-link messages-tab-link" href="/?view=messages">
          <MessageCircle size={14} />Team messages <span className="beta-label">BETA</span>
        </a>
      </div>
    </header>

    <main className="messages-page admin-page admin-loading" role="status" aria-label="Loading admin settings">
      <section className="messages-title">
        <div className="admin-loading-copy">
          <div className="eyebrow"><span />SEASON TRACKER <b>·</b> ADMINISTRATION</div>
          <h1>Settings</h1>
          <span className="skeleton-block admin-loading-line admin-loading-description" />
        </div>
        <span className="skeleton-block admin-loading-icon" />
      </section>

      <div className="admin-page-toolbar">
        <span className="skeleton-block admin-loading-button" />
      </div>

      <section className="panel admin-section">
        <div className="section-heading">
          <div className="admin-loading-copy">
            <span className="skeleton-block admin-loading-line admin-loading-heading" />
            <span className="skeleton-block admin-loading-line admin-loading-subheading" />
          </div>
          <span className="skeleton-block admin-loading-icon-small" />
        </div>
        <div className="metric-grid telemetry-metric-grid" aria-hidden="true">
          {Array.from({ length: 4 }, (_, index) => <span className="skeleton-block admin-loading-metric" key={index} />)}
        </div>
        <div className="admin-loading-table">
          {Array.from({ length: 4 }, (_, index) => <span className="skeleton-block admin-loading-table-row" key={index} />)}
        </div>
      </section>

      <section className="panel admin-section">
        <div className="section-heading">
          <div className="admin-loading-copy">
            <span className="skeleton-block admin-loading-line admin-loading-heading" />
            <span className="skeleton-block admin-loading-line admin-loading-subheading" />
          </div>
        </div>
        <div className="admin-loading-table">
          {Array.from({ length: 6 }, (_, index) => <span className="skeleton-block admin-loading-table-row" key={index} />)}
        </div>
      </section>

      <section className="panel admin-section">
        <div className="section-heading">
          <div className="admin-loading-copy">
            <span className="skeleton-block admin-loading-line admin-loading-heading" />
            <span className="skeleton-block admin-loading-line admin-loading-subheading" />
          </div>
        </div>
        <div className="admin-loading-table">
          {Array.from({ length: 5 }, (_, index) => <span className="skeleton-block admin-loading-member" key={index} />)}
        </div>
      </section>
    </main>
  </div>
}

export default AdminLoading

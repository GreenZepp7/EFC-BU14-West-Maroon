import { useEffect, useRef, useState } from 'react'
import { RefreshCw, Settings } from 'lucide-react'

function AdminSettingsLink() {
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null)
  const checkId = useRef(0)

  useEffect(() => {
    let active = true
    let unsubscribeAuth: (() => void) | undefined

    const checkAdmin = async (accessToken: string | null) => {
      const currentCheckId = ++checkId.current
      if (!accessToken) {
        setIsAdmin(false)
        return
      }

      setIsAdmin(null)
      try {
        const response = await fetch('/api/admin-members', {
          headers: { Authorization: `Bearer ${accessToken}` },
        })
        if (active && currentCheckId === checkId.current) setIsAdmin(response.ok)
      } catch {
        if (active && currentCheckId === checkId.current) setIsAdmin(false)
      }
    }

    void import('./supabase').then(({ supabase }) => {
      if (!active || !supabase) {
        if (active) setIsAdmin(false)
        return
      }

      void supabase.auth.getSession().then(({ data }) => {
        if (active) void checkAdmin(data.session?.access_token ?? null)
      })

      const { data: subscription } = supabase.auth.onAuthStateChange((_event, session) => {
        void checkAdmin(session?.access_token ?? null)
      })
      unsubscribeAuth = () => subscription.subscription.unsubscribe()
    })

    return () => {
      active = false
      checkId.current += 1
      unsubscribeAuth?.()
    }
  }, [])

  if (isAdmin === null) return <span className="source-link admin-settings-loading" role="status" aria-label="Checking administrator access">
    <RefreshCw size={14} className="telemetry-spin" aria-hidden="true" />Settings
  </span>
  if (!isAdmin) return null

  return <a className="source-link" href="/?view=admin" aria-label="Admin settings">
    <Settings size={14} />Settings
  </a>
}

export default AdminSettingsLink

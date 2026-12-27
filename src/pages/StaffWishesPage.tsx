import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertCircle, RefreshCw, ShieldCheck } from 'lucide-react'
import { supabase } from '../lib/supabase'
import LocalWishBuilder from '../components/LocalWishBuilder'

interface StaffSampleVersion {
  id: string
  wish_id: string
  version_number: number
  provider: string
  model: string
  generation_instructions: string
  generation_started_at: string | null
  generation_completed_at: string
  generation_duration_ms: number | null
  instruction_revision: number
  status: 'internal_testing' | 'approved' | 'published' | 'superseded' | 'revoked'
  created_at: string
  approved_at: string | null
  published_at: string | null
  expires_at: string | null
}

interface StaffWish {
  id: string
  wish_number: string
  customer_user_id: string | null
  title: string
  category_name: string | null
  description: string
  name: string
  email: string
  company: string | null
  status: string
  created_at: string
  features: string[]
  target_users: string | null
  inspiration: string | null
  budget_range: string | null
  timeline: string | null
  sample_versions: StaffSampleVersion[]
}

interface WishQueueResponse {
  wishes: StaffWish[]
  pagination: { limit: number; offset: number; hasMore: boolean }
}

type WishStatus = 'new' | 'reviewing' | 'accepted' | 'planned' | 'built' | 'declined'

const WISH_STATUS_LABELS: Record<WishStatus, string> = {
  new: 'New',
  reviewing: 'In Review',
  accepted: 'Accepted',
  planned: 'Planned',
  built: 'Built',
  declined: 'Declined',
}

export function StaffWishesPage() {
  const [wishes, setWishes] = useState<StaffWish[]>([])
  const [offset, setOffset] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [pendingStatuses, setPendingStatuses] = useState<Record<string, WishStatus>>({})
  const [savingWishId, setSavingWishId] = useState('')
  const [saveError, setSaveError] = useState<Record<string, string>>({})
  const [savedWishId, setSavedWishId] = useState('')

  const loadWishes = useCallback(async (nextOffset = 0) => {
    setLoading(true)
    setError('')

    if (!supabase) {
      setError('Supabase is not configured for this local app.')
      setLoading(false)
      return
    }

    const { data: { session }, error: sessionError } = await supabase.auth.getSession()
    if (sessionError || !session?.access_token) {
      setError('Sign in with your AppsDepot staff account to view the wish queue.')
      setLoading(false)
      return
    }

    try {
      const response = await fetch(`/.netlify/functions/staff-wishes?limit=25&offset=${nextOffset}`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      })
      const result = await response.json() as WishQueueResponse | { error?: string }
      if (!response.ok) {
        const message = 'error' in result ? result.error : undefined
        if (response.status === 403) {
          throw new Error('This account is signed in but does not have staff access.')
        }
        if (response.status === 401) {
          throw new Error('Your sign-in session is missing or expired. Sign in again and retry.')
        }
        throw new Error(message || `Wish queue request failed (${response.status}).`)
      }

      const queue = result as WishQueueResponse
      setWishes(current => nextOffset === 0 ? queue.wishes : [...current, ...queue.wishes])
      setOffset(nextOffset + queue.wishes.length)
      setHasMore(queue.pagination.hasMore)
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not load the wish queue.')
    } finally {
      setLoading(false)
    }
  }, [])

  async function saveWishStatus(wish: StaffWish) {
    const status = pendingStatuses[wish.id]
    if (!status || status === wish.status || !supabase) return

    setSavingWishId(wish.id)
    setSavedWishId('')
    setSaveError(current => ({ ...current, [wish.id]: '' }))

    try {
      const { data: { session }, error: sessionError } = await supabase.auth.getSession()
      if (sessionError || !session?.access_token) throw new Error('Your local sign-in session is missing or expired.')

      const response = await fetch('/.netlify/functions/staff-wish-status', {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ wishId: wish.id, status }),
      })
      const result = await response.json() as { wish?: { id: string; status: WishStatus; updated_at: string }; error?: string }
      if (!response.ok || !result.wish) {
        throw new Error(result.error || `Status update failed (${response.status}).`)
      }

      setWishes(current => current.map(item => item.id === wish.id
        ? { ...item, status: result.wish!.status, updated_at: result.wish!.updated_at }
        : item))
      setPendingStatuses(current => {
        const next = { ...current }
        delete next[wish.id]
        return next
      })
      setSavedWishId(wish.id)
    } catch (requestError) {
      setSaveError(current => ({
        ...current,
        [wish.id]: requestError instanceof Error ? requestError.message : 'Could not update wish status.',
      }))
    } finally {
      setSavingWishId('')
    }
  }

  useEffect(() => { void loadWishes() }, [loadWishes])

  return (
    <main className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
      <div className="flex items-start justify-between gap-4 mb-8">
        <div>
            <p className="flex items-center gap-2 text-sm font-semibold text-emerald-700 mb-2">
            <ShieldCheck size={16} /> Staff-only wish management
          </p>
          <h1 className="text-3xl font-black text-depot-black">App wishes</h1>
          <p className="text-stone-500 mt-1">Review incoming requests and update their fulfillment status.</p>
        </div>
        <button
          onClick={() => void loadWishes()}
          disabled={loading}
          className="inline-flex items-center gap-2 border border-stone-200 rounded-lg px-4 py-2 text-sm font-semibold hover:bg-stone-50 disabled:opacity-50"
        >
          <RefreshCw size={15} className={loading ? 'animate-spin' : ''} /> Refresh
        </button>
      </div>

      {error && (
        <div role="alert" className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 mb-6">
          <AlertCircle size={18} className="mt-0.5 shrink-0" />
          <div>
            <p className="font-semibold">Could not open the staff wish queue</p>
            <p className="mt-1">{error}</p>
            <p className="mt-2">Check that the account has the admin role and local Netlify environment variables are configured.</p>
          </div>
        </div>
      )}

      {loading && <p className="text-stone-500">Loading wishes…</p>}

      {!loading && !error && wishes.length === 0 && (
        <div className="rounded-xl border border-stone-200 bg-white p-8 text-center text-stone-500">
          No app wishes have been submitted yet.
        </div>
      )}

      <div className="space-y-4">
        {wishes.map(wish => (
          <article key={wish.id} className="rounded-xl border border-stone-200 bg-white p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-xs text-stone-500">{wish.wish_number} · {new Date(wish.created_at).toLocaleString()}</p>
                <h2 className="mt-1 text-lg font-bold text-depot-black">{wish.title}</h2>
                {wish.category_name && <p className="text-sm text-stone-500">{wish.category_name}</p>}
              </div>
              <span className="rounded-full bg-stone-100 px-3 py-1 text-xs font-semibold text-stone-700">
                {WISH_STATUS_LABELS[wish.status as WishStatus] ?? wish.status}
              </span>
            </div>
            <p className="mt-4 whitespace-pre-wrap text-sm leading-6 text-stone-700">{wish.description}</p>
            <details className="mt-3 rounded-lg border border-stone-200 bg-stone-50 p-3 text-sm">
              <summary className="cursor-pointer font-semibold text-stone-700">Additional client requirements</summary>
              <dl className="mt-2 grid gap-2 text-stone-600 sm:grid-cols-2">
                {wish.features?.length > 0 && <div><dt className="font-medium">Requested features</dt><dd>{wish.features.join(' · ')}</dd></div>}
                {wish.target_users && <div><dt className="font-medium">Target users</dt><dd>{wish.target_users}</dd></div>}
                {wish.inspiration && <div><dt className="font-medium">Inspiration</dt><dd>{wish.inspiration}</dd></div>}
                {wish.budget_range && <div><dt className="font-medium">Budget</dt><dd>{wish.budget_range}</dd></div>}
                {wish.timeline && <div><dt className="font-medium">Timeline</dt><dd>{wish.timeline}</dd></div>}
              </dl>
            </details>
            <div className="mt-4 border-t border-stone-100 pt-3 text-sm text-stone-600">
              <a className="font-medium text-depot-orange hover:underline" href={`mailto:${encodeURIComponent(wish.email)}`}>{wish.name}</a>
              {wish.company && <span> · {wish.company}</span>}
              <span> · {wish.email}</span>
            </div>
            {!wish.customer_user_id && (
              <p className="mt-3 rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
                This wish is not linked to a signed-in customer account. It can be generated and reviewed locally, but it cannot be published to a private client sandbox until staff securely associates the correct account.
              </p>
            )}
            <div className="mt-4">
              <LocalWishBuilder
                wishId={wish.id}
                wishNumber={wish.wish_number}
                sampleVersions={wish.sample_versions ?? []}
                onSamplesChanged={() => { void loadWishes(0) }}
                allowLocalGeneration={import.meta.env.DEV}
                brief={{
                  title: wish.title,
                  description: wish.description,
                  features: wish.features ?? [],
                  categoryName: wish.category_name ?? undefined,
                  targetUsers: wish.target_users ?? '',
                  inspiration: wish.inspiration ?? '',
                }}
              />
            </div>
            <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-stone-100 pt-4">
              <label className="flex flex-col gap-1 text-xs font-semibold text-stone-600">
                Staff status
                <select
                  value={pendingStatuses[wish.id] ?? wish.status}
                  onChange={event => {
                    setPendingStatuses(current => ({ ...current, [wish.id]: event.target.value as WishStatus }))
                    setSaveError(current => ({ ...current, [wish.id]: '' }))
                    setSavedWishId('')
                  }}
                  disabled={savingWishId === wish.id}
                  className="min-w-40 rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm font-medium text-stone-800"
                >
                  {Object.entries(WISH_STATUS_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
              </label>
              <button
                onClick={() => void saveWishStatus(wish)}
                disabled={savingWishId === wish.id || !pendingStatuses[wish.id] || pendingStatuses[wish.id] === wish.status}
                className="rounded-lg bg-depot-orange px-4 py-2 text-sm font-semibold text-white hover:bg-depot-orange-dark disabled:cursor-not-allowed disabled:opacity-50"
              >
                {savingWishId === wish.id ? 'Saving…' : 'Save status'}
              </button>
              {savedWishId === wish.id && <span role="status" className="text-sm text-emerald-700">Status saved</span>}
              {saveError[wish.id] && <span role="alert" className="text-sm text-red-700">{saveError[wish.id]}</span>}
            </div>
          </article>
        ))}
      </div>

      {hasMore && !loading && !error && (
        <div className="mt-6 text-center">
          <button
            onClick={() => void loadWishes(offset)}
            className="rounded-lg bg-depot-black px-5 py-2.5 text-sm font-semibold text-white hover:bg-stone-800"
          >
            Load more wishes
          </button>
        </div>
      )}

      <p className="mt-8 text-sm text-stone-500"><Link to="/dashboard" className="text-depot-orange hover:underline">Back to My Projects</Link></p>
    </main>
  )
}

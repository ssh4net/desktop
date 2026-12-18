import { IAheadBehind } from '../../../models/branch'
import { normalizePathForMatching } from '../../../models/sync-settings'
import { getObject, setObject } from '../../local-storage'

export interface IRepositorySyncRecord {
  /** Timestamp (ms) when the user last selected/focused this repository. */
  readonly lastFocusedAt: number | null
  /** Timestamp (ms) of the last successful status check. */
  readonly lastStatusAt: number | null
  /** Timestamp (ms) of the last successful remote check / fetch (local UTC clock). */
  readonly lastFetchAt: number | null
  /** Short description of the most recent sync failure, or null if healthy. */
  readonly lastError: string | null
  /** Number of consecutive transient sync failures. */
  readonly consecutiveFailures: number
  /** Earliest timestamp (ms) to retry after transient failures. */
  readonly nextRetryAt: number | null
  /** Persisted ahead/behind indicator for instant sidebar hydration on launch. */
  readonly cachedAheadBehind: IAheadBehind | null
  /** Persisted changed files count for instant sidebar hydration on launch. */
  readonly cachedChangedFilesCount: number | null
}

const EmptyRecord: IRepositorySyncRecord = {
  lastFocusedAt: null,
  lastStatusAt: null,
  lastFetchAt: null,
  lastError: null,
  consecutiveFailures: 0,
  nextRetryAt: null,
  cachedAheadBehind: null,
  cachedChangedFilesCount: null,
}

const MetadataStorageKey = 'repository-sync-metadata-v1'
const PersistDebounceMs = 1500

/** Capped exponential retry backoff schedule for transient failures (ms). */
const FailureBackoffStepsMs = [
  2 * 60_000,
  5 * 60_000,
  15 * 60_000,
  30 * 60_000,
  60 * 60_000,
]

export function computeFailureBackoffMs(consecutiveFailures: number): number {
  const index = Math.max(
    0,
    Math.min(FailureBackoffStepsMs.length - 1, consecutiveFailures - 1)
  )
  return FailureBackoffStepsMs[index]
}

/**
 * Persisted per-repository sync metadata store keyed by normalized repo path
 * (so it survives repository DB ID changes and app restarts).
 */
export class RepositorySyncMetadataStore {
  private readonly records = new Map<string, IRepositorySyncRecord>()
  private persistTimer: number | null = null

  public constructor() {
    this.load()
  }

  private load() {
    try {
      const raw =
        getObject<Record<string, Partial<IRepositorySyncRecord>>>(
          MetadataStorageKey
        )
      if (!raw || typeof raw !== 'object') {
        return
      }
      for (const [k, v] of Object.entries(raw)) {
        if (!v || typeof v !== 'object') {
          continue
        }
        const key = normalizePathForMatching(k)
        if (!key) {
          continue
        }
        this.records.set(key, {
          lastFocusedAt:
            typeof v.lastFocusedAt === 'number' ? v.lastFocusedAt : null,
          lastStatusAt:
            typeof v.lastStatusAt === 'number' ? v.lastStatusAt : null,
          lastFetchAt: typeof v.lastFetchAt === 'number' ? v.lastFetchAt : null,
          lastError: typeof v.lastError === 'string' ? v.lastError : null,
          consecutiveFailures:
            typeof v.consecutiveFailures === 'number'
              ? v.consecutiveFailures
              : 0,
          nextRetryAt: typeof v.nextRetryAt === 'number' ? v.nextRetryAt : null,
          cachedAheadBehind:
            v.cachedAheadBehind &&
            typeof v.cachedAheadBehind.ahead === 'number' &&
            typeof v.cachedAheadBehind.behind === 'number'
              ? {
                  ahead: v.cachedAheadBehind.ahead,
                  behind: v.cachedAheadBehind.behind,
                }
              : null,
          cachedChangedFilesCount:
            typeof v.cachedChangedFilesCount === 'number'
              ? v.cachedChangedFilesCount
              : null,
        })
      }
    } catch (e) {
      log.warn('[RepositorySyncMetadataStore] Failed to load metadata', e)
    }
  }

  private schedulePersist() {
    if (this.persistTimer !== null) {
      return
    }
    this.persistTimer = window.setTimeout(() => {
      this.persistTimer = null
      this.flush()
    }, PersistDebounceMs)
  }

  public flush() {
    if (this.persistTimer !== null) {
      window.clearTimeout(this.persistTimer)
      this.persistTimer = null
    }
    try {
      const out: Record<string, IRepositorySyncRecord> = {}
      for (const [k, v] of this.records.entries()) {
        out[k] = v
      }
      setObject(MetadataStorageKey, out)
    } catch (e) {
      log.warn('[RepositorySyncMetadataStore] Failed to save metadata', e)
    }
  }

  public get(repoPath: string): IRepositorySyncRecord {
    const key = normalizePathForMatching(repoPath)
    return this.records.get(key) ?? EmptyRecord
  }

  private update(
    repoPath: string,
    updater: (prev: IRepositorySyncRecord) => IRepositorySyncRecord
  ): IRepositorySyncRecord {
    const key = normalizePathForMatching(repoPath)
    if (!key) {
      return EmptyRecord
    }
    const prev = this.records.get(key) ?? EmptyRecord
    const next = updater(prev)
    this.records.set(key, next)
    this.schedulePersist()
    return next
  }

  public recordFocused(repoPath: string, now = Date.now()): void {
    this.update(repoPath, prev => ({
      ...prev,
      lastFocusedAt: now,
    }))
  }

  public recordStatusSuccess(
    repoPath: string,
    aheadBehind: IAheadBehind | null,
    changedFilesCount: number,
    now = Date.now()
  ): void {
    this.update(repoPath, prev => ({
      ...prev,
      lastStatusAt: now,
      lastError: null,
      consecutiveFailures: 0,
      nextRetryAt: null,
      cachedAheadBehind: aheadBehind,
      cachedChangedFilesCount: changedFilesCount,
    }))
  }

  public recordFetchSuccess(
    repoPath: string,
    aheadBehind: IAheadBehind | null | undefined,
    now = Date.now()
  ): void {
    this.update(repoPath, prev => ({
      ...prev,
      lastFetchAt: now,
      lastError: null,
      consecutiveFailures: 0,
      nextRetryAt: null,
      cachedAheadBehind:
        aheadBehind !== undefined ? aheadBehind : prev.cachedAheadBehind,
    }))
  }

  public recordFailure(
    repoPath: string,
    errorMessage: string,
    now = Date.now()
  ): IRepositorySyncRecord {
    return this.update(repoPath, prev => {
      const failures = prev.consecutiveFailures + 1
      const backoffMs = computeFailureBackoffMs(failures)
      return {
        ...prev,
        lastError: errorMessage,
        consecutiveFailures: failures,
        nextRetryAt: now + backoffMs,
      }
    })
  }

  public clearBackoff(repoPath: string): void {
    this.update(repoPath, prev => ({
      ...prev,
      nextRetryAt: null,
    }))
  }

  public pruneMissingPaths(activePaths: ReadonlyArray<string>): void {
    const active = new Set(activePaths.map(normalizePathForMatching))
    let changed = false
    for (const key of this.records.keys()) {
      if (!active.has(key)) {
        this.records.delete(key)
        changed = true
      }
    }
    if (changed) {
      this.schedulePersist()
    }
  }
}

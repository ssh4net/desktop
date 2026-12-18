import { Emitter, Disposable } from 'event-kit'
import { StorageLane } from '../models/sync-settings'

export type SyncActivityKind =
  | 'sync'
  | 'status'
  | 'ls-remote'
  | 'fetch'
  | 'push'
  | 'pull'
  | 'refresh'

export type SyncActivityOutcome =
  | 'running'
  | 'ok'
  | 'skipped'
  | 'cancelled'
  | 'timeout'
  | 'error'

export interface IActiveTaskEntry {
  readonly id: number
  readonly repositoryId: number
  readonly repositoryName: string
  readonly repositoryPath: string
  readonly lane: StorageLane
  readonly kind: SyncActivityKind
  readonly label: string
  readonly startedAt: number
  readonly isBackground: boolean
  readonly canCancel: boolean
}

export interface ISyncLogEntry {
  readonly id: number
  readonly timestamp: number
  readonly repositoryId: number
  readonly repositoryName: string
  readonly lane: StorageLane
  readonly kind: SyncActivityKind
  readonly label: string
  readonly outcome: SyncActivityOutcome
  readonly durationMs: number
  readonly detail?: string
}

export interface ISyncActivitySnapshot {
  readonly active: ReadonlyArray<IActiveTaskEntry>
  readonly history: ReadonlyArray<ISyncLogEntry>
}

interface IActiveTaskInternal {
  entry: IActiveTaskEntry
  readonly onCancel?: () => void
}

const MaxHistoryEntries = 250

/**
 * Live activity tracker and ring-buffer log for background sync jobs and
 * foreground Git network/refresh operations.
 */
export class SyncActivityLog {
  private readonly emitter = new Emitter()
  private nextId = 1
  private readonly active = new Map<number, IActiveTaskInternal>()
  private readonly history: ISyncLogEntry[] = []

  public onDidChange(fn: () => void): Disposable {
    return this.emitter.on('did-change', fn)
  }

  private emitChange() {
    this.emitter.emit('did-change', {})
  }

  public beginTask(
    params: {
      readonly repositoryId: number
      readonly repositoryName: string
      readonly repositoryPath: string
      readonly lane: StorageLane
      readonly kind: SyncActivityKind
      readonly label: string
      readonly isBackground: boolean
    },
    onCancel?: () => void
  ): number {
    const id = this.nextId++
    const entry: IActiveTaskEntry = {
      id,
      repositoryId: params.repositoryId,
      repositoryName: params.repositoryName,
      repositoryPath: params.repositoryPath,
      lane: params.lane,
      kind: params.kind,
      label: params.label,
      startedAt: Date.now(),
      isBackground: params.isBackground,
      canCancel: typeof onCancel === 'function',
    }
    this.active.set(id, { entry, onCancel })
    this.emitChange()
    return id
  }

  public updateTask(
    id: number,
    patch: { readonly label?: string; readonly kind?: SyncActivityKind }
  ): void {
    const existing = this.active.get(id)
    if (!existing) {
      return
    }
    existing.entry = {
      ...existing.entry,
      ...(patch.label !== undefined ? { label: patch.label } : {}),
      ...(patch.kind !== undefined ? { kind: patch.kind } : {}),
    }
    this.emitChange()
  }

  public endTask(
    id: number,
    outcome: Exclude<SyncActivityOutcome, 'running'>,
    detail?: string
  ): void {
    const existing = this.active.get(id)
    if (!existing) {
      return
    }
    this.active.delete(id)
    const now = Date.now()
    const logEntry: ISyncLogEntry = {
      id: existing.entry.id,
      timestamp: now,
      repositoryId: existing.entry.repositoryId,
      repositoryName: existing.entry.repositoryName,
      lane: existing.entry.lane,
      kind: existing.entry.kind,
      label: existing.entry.label,
      outcome,
      durationMs: Math.max(0, now - existing.entry.startedAt),
      detail,
    }
    this.history.unshift(logEntry)
    if (this.history.length > MaxHistoryEntries) {
      this.history.length = MaxHistoryEntries
    }
    this.emitChange()
  }

  public cancelTask(id: number): void {
    const existing = this.active.get(id)
    if (!existing || !existing.onCancel) {
      return
    }
    existing.onCancel()
  }

  public clearHistory(): void {
    if (this.history.length === 0) {
      return
    }
    this.history.length = 0
    this.emitChange()
  }

  public getSnapshot(): ISyncActivitySnapshot {
    return {
      active: Array.from(this.active.values()).map(v => v.entry),
      history: [...this.history],
    }
  }
}

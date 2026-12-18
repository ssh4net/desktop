import * as React from 'react'
import { Disposable } from 'event-kit'
import { Dialog, DialogContent, DialogFooter } from '../dialog'
import { Button } from '../lib/button'
import { Octicon } from '../octicons'
import * as octicons from '../octicons/octicons.generated'
import { Repository } from '../../models/repository'
import { AppStore } from '../../lib/stores'
import { Dispatcher } from '../dispatcher'
import {
  IActiveTaskEntry,
  ISyncLogEntry,
  SyncActivityOutcome,
} from '../../lib/sync-activity-log'
import { ISyncQueueEntry } from '../../lib/stores/helpers/repository-sync-scheduler'
import { formatRelative } from '../../lib/format-relative'
import { writeClipboardText } from '../main-process-proxy'

interface ISyncActivityDialogProps {
  readonly appStore: AppStore
  readonly dispatcher: Dispatcher
  readonly onDismissed: () => void
}

type ActivityTab = 'queue' | 'log'
type LogFilter = 'all' | 'errors'

interface ISyncActivityDialogState {
  readonly activeTab: ActivityTab
  readonly logFilter: LogFilter
  readonly activeTasks: ReadonlyArray<IActiveTaskEntry>
  readonly history: ReadonlyArray<ISyncLogEntry>
  readonly queue: ReadonlyArray<ISyncQueueEntry>
  readonly now: number
  readonly copied: boolean
}

function formatElapsed(ms: number): string {
  if (ms < 1000) {
    return `${ms}ms`
  }
  const secs = ms / 1000
  if (secs < 60) {
    return `${secs.toFixed(1)}s`
  }
  const mins = Math.floor(secs / 60)
  const remSecs = Math.round(secs % 60)
  return `${mins}m ${remSecs}s`
}

function formatDueCountdown(nextDueAt: number, now: number): string {
  if (nextDueAt <= now) {
    return 'Due now'
  }
  const diffSec = Math.ceil((nextDueAt - now) / 1000)
  if (diffSec < 60) {
    return `In ${diffSec}s`
  }
  const diffMin = Math.ceil(diffSec / 60)
  if (diffMin < 60) {
    return `In ${diffMin}m`
  }
  const hours = Math.floor(diffMin / 60)
  const mins = diffMin % 60
  return mins === 0 ? `In ${hours}h` : `In ${hours}h ${mins}m`
}

function formatClock(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

function outcomeLabel(outcome: SyncActivityOutcome): string {
  switch (outcome) {
    case 'ok':
      return 'OK'
    case 'skipped':
      return 'SKIP'
    case 'cancelled':
      return 'CANCEL'
    case 'timeout':
      return 'TIMEOUT'
    case 'error':
      return 'ERR'
    case 'running':
      return 'RUN'
  }
}

interface IActiveTaskRowProps {
  readonly task: IActiveTaskEntry
  readonly now: number
  readonly onCancel: (id: number) => void
}

class ActiveTaskRow extends React.Component<IActiveTaskRowProps> {
  private onCancelClick = () => {
    this.props.onCancel(this.props.task.id)
  }

  public render() {
    const { task, now } = this.props
    const elapsed = Math.max(0, now - task.startedAt)
    return (
      <div className="sync-activity-row sync-activity-active-row">
        <Octicon className="sync-activity-spin" symbol={octicons.sync} />
        <div className="sync-activity-main">
          <div className="sync-activity-title-line">
            <strong>{task.repositoryName}</strong>
            <span
              className={`sync-activity-badge sync-activity-lane-${task.lane}`}
            >
              {task.lane === 'network' ? 'Network' : 'Local'}
            </span>
            <span className="sync-activity-elapsed">
              {formatElapsed(elapsed)}
            </span>
          </div>
          <div className="sync-activity-sub">{task.label}</div>
        </div>
        {task.canCancel && <Button onClick={this.onCancelClick}>Cancel</Button>}
      </div>
    )
  }
}

interface IQueueRowProps {
  readonly entry: ISyncQueueEntry
  readonly now: number
  readonly onRefreshNow: (repository: Repository) => void
}

class QueueRow extends React.Component<IQueueRowProps> {
  private onRefreshClick = () => {
    this.props.onRefreshNow(this.props.entry.repository)
  }

  public render() {
    const { entry, now } = this.props
    const lastChecked = entry.lastFetchAt ?? entry.lastStatusAt
    const dueText = entry.isSyncing
      ? 'Running…'
      : entry.forced
      ? 'Queued (forced)'
      : entry.consecutiveFailures > 0
      ? `Retry ${formatDueCountdown(entry.nextDueAt, now).toLowerCase()}`
      : formatDueCountdown(entry.nextDueAt, now)

    return (
      <div className="sync-activity-row">
        <div className="sync-activity-main">
          <div className="sync-activity-title-line">
            <strong>{entry.repository.alias ?? entry.repository.name}</strong>
            <span
              className={`sync-activity-badge sync-activity-lane-${entry.lane}`}
            >
              {entry.lane === 'network' ? 'Network' : 'Local'}
            </span>
            {entry.isSelected && (
              <span className="sync-activity-badge sync-activity-selected">
                Active
              </span>
            )}
            <span className="sync-activity-due">{dueText}</span>
          </div>
          <div className="sync-activity-sub">
            {entry.repository.path} ·{' '}
            {lastChecked !== null
              ? `Last checked ${formatRelative(lastChecked - now)}`
              : 'Not checked yet'}
          </div>
          {entry.lastError && (
            <div className="sync-activity-error">Error: {entry.lastError}</div>
          )}
        </div>
        <Button disabled={entry.isSyncing} onClick={this.onRefreshClick}>
          {entry.isSyncing ? 'Running…' : 'Sync Now'}
        </Button>
      </div>
    )
  }
}

export class SyncActivityDialog extends React.Component<
  ISyncActivityDialogProps,
  ISyncActivityDialogState
> {
  private logSubscription: Disposable | null = null
  private storeSubscription: Disposable | null = null
  private tickTimer: number | null = null

  public constructor(props: ISyncActivityDialogProps) {
    super(props)

    const snapshot = props.appStore.syncActivityLog.getSnapshot()
    this.state = {
      activeTab: 'queue',
      logFilter: 'all',
      activeTasks: snapshot.active,
      history: snapshot.history,
      queue: props.appStore.getSyncQueueSnapshot(),
      now: Date.now(),
      copied: false,
    }
  }

  public componentDidMount() {
    this.logSubscription = this.props.appStore.syncActivityLog.onDidChange(
      this.refreshSnapshot
    )
    this.storeSubscription = this.props.appStore.onDidUpdate(
      this.refreshSnapshot
    )
    this.tickTimer = window.setInterval(this.onTick, 1000)
  }

  public componentWillUnmount() {
    this.logSubscription?.dispose()
    this.logSubscription = null
    this.storeSubscription?.dispose()
    this.storeSubscription = null
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer)
      this.tickTimer = null
    }
  }

  private refreshSnapshot = () => {
    const now = Date.now()
    const snapshot = this.props.appStore.syncActivityLog.getSnapshot()
    this.setState({
      activeTasks: snapshot.active,
      history: snapshot.history,
      queue: this.props.appStore.getSyncQueueSnapshot(),
      now,
    })
  }

  private onTick = () => {
    const now = Date.now()
    this.setState({
      now,
      queue: this.props.appStore.getSyncQueueSnapshot(),
    })
  }

  private onSelectQueueTab = () => {
    this.setState({ activeTab: 'queue' })
  }

  private onSelectLogTab = () => {
    this.setState({ activeTab: 'log' })
  }

  private onFilterAll = () => {
    this.setState({ logFilter: 'all' })
  }

  private onFilterErrors = () => {
    this.setState({ logFilter: 'errors' })
  }

  private onRefreshAll = () => {
    this.props.dispatcher.refreshAllRepositories()
    this.refreshSnapshot()
  }

  private onRefreshOne = (repository: Repository) => {
    this.props.dispatcher.refreshRepositoryNow(repository)
    this.refreshSnapshot()
  }

  private onCancelTask = (taskId: number) => {
    this.props.dispatcher.cancelSyncTask(taskId)
  }

  private onClearLog = () => {
    this.props.dispatcher.clearSyncActivityLog()
  }

  private onCopyLog = () => {
    const lines = this.state.history.map(
      entry =>
        `[${formatClock(
          entry.timestamp
        )}] [${entry.lane.toUpperCase()}] [${outcomeLabel(entry.outcome)}] ${
          entry.repositoryName
        } (${formatElapsed(entry.durationMs)}): ${entry.detail ?? entry.label}`
    )
    writeClipboardText(lines.join('\n'))
    this.setState({ copied: true })
    window.setTimeout(() => {
      this.setState({ copied: false })
    }, 1500)
  }

  private renderActiveSection() {
    const { activeTasks, now } = this.state
    return (
      <div className="sync-activity-active-section">
        <div className="sync-activity-section-header">
          <h3>Active processes ({activeTasks.length})</h3>
          <Button onClick={this.onRefreshAll}>Refresh All Now</Button>
        </div>
        {activeTasks.length === 0 ? (
          <div className="sync-activity-empty">
            Idle — no background sync tasks running right now.
          </div>
        ) : (
          <div className="sync-activity-list">
            {activeTasks.map(task => (
              <ActiveTaskRow
                key={task.id}
                task={task}
                now={now}
                onCancel={this.onCancelTask}
              />
            ))}
          </div>
        )}
      </div>
    )
  }

  private renderQueueTab() {
    const { queue, now } = this.state
    if (queue.length === 0) {
      return (
        <div className="sync-activity-empty">No repositories tracked yet.</div>
      )
    }

    return (
      <div className="sync-activity-list sync-activity-scroll">
        {queue.map(entry => (
          <QueueRow
            key={entry.repository.id}
            entry={entry}
            now={now}
            onRefreshNow={this.onRefreshOne}
          />
        ))}
      </div>
    )
  }

  private renderLogTab() {
    const { history, logFilter, copied } = this.state
    const filtered =
      logFilter === 'errors'
        ? history.filter(e => e.outcome === 'error' || e.outcome === 'timeout')
        : history

    return (
      <div>
        <div className="sync-activity-log-toolbar">
          <div className="sync-activity-filter-group">
            <Button
              className={logFilter === 'all' ? 'active' : undefined}
              onClick={this.onFilterAll}
            >
              All ({history.length})
            </Button>
            <Button
              className={logFilter === 'errors' ? 'active' : undefined}
              onClick={this.onFilterErrors}
            >
              Errors (
              {
                history.filter(
                  e => e.outcome === 'error' || e.outcome === 'timeout'
                ).length
              }
              )
            </Button>
          </div>
          <div className="sync-activity-filter-group">
            <Button disabled={history.length === 0} onClick={this.onCopyLog}>
              {copied ? 'Copied' : 'Copy Log'}
            </Button>
            <Button disabled={history.length === 0} onClick={this.onClearLog}>
              Clear
            </Button>
          </div>
        </div>
        {filtered.length === 0 ? (
          <div className="sync-activity-empty">
            {logFilter === 'errors'
              ? 'No errors or timeouts recorded.'
              : 'No completed background activity yet.'}
          </div>
        ) : (
          <div className="sync-activity-log-list sync-activity-scroll">
            {filtered.map(entry => (
              <div key={entry.id} className="sync-activity-log-row">
                <span className="sync-activity-time">
                  {formatClock(entry.timestamp)}
                </span>
                <span
                  className={`sync-activity-badge sync-activity-outcome-${entry.outcome}`}
                >
                  {outcomeLabel(entry.outcome)}
                </span>
                <span
                  className={`sync-activity-badge sync-activity-lane-${entry.lane}`}
                >
                  {entry.lane === 'network' ? 'Net' : 'Loc'}
                </span>
                <strong className="sync-activity-repo">
                  {entry.repositoryName}
                </strong>
                <span className="sync-activity-detail">
                  {entry.detail ?? entry.label}
                </span>
                <span className="sync-activity-dur">
                  {formatElapsed(entry.durationMs)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    )
  }

  public render() {
    const { activeTab, queue, history } = this.state
    const errorCount = queue.filter(q => q.lastError !== null).length

    return (
      <Dialog
        id="sync-activity-dialog"
        title="Background Activity & Queue"
        onDismissed={this.props.onDismissed}
        onSubmit={this.props.onDismissed}
      >
        <DialogContent className="sync-activity-content">
          {this.renderActiveSection()}

          <div className="sync-activity-tabs">
            <Button
              className={activeTab === 'queue' ? 'active' : undefined}
              onClick={this.onSelectQueueTab}
            >
              Scheduled Queue ({queue.length}
              {errorCount > 0 ? `, ${errorCount} err` : ''})
            </Button>
            <Button
              className={activeTab === 'log' ? 'active' : undefined}
              onClick={this.onSelectLogTab}
            >
              Activity Log ({history.length})
            </Button>
          </div>

          {activeTab === 'queue' ? this.renderQueueTab() : this.renderLogTab()}
        </DialogContent>
        <DialogFooter>
          <Button type="submit">Close</Button>
        </DialogFooter>
      </Dialog>
    )
  }
}

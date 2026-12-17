import { StatsDatabase, ILaunchStats, IDailyMeasures } from './stats-database'
import { Account } from '../../models/account'
import { Repository } from '../../models/repository'
import { IUiActivityMonitor } from '../../ui/lib/ui-activity-monitor'
import { PushOptions } from '../git'
import { CredentialOutcome } from './multi-account-stats'
import { MultiCommitOperationKind } from '../../models/multi-commit-operation'
import { ValidNotificationPullRequestReviewState } from '../valid-notification-pull-request-review'
import { TokenRefreshEvent } from '../credential-sessions'

export type NumericMeasures = {
  readonly [K in keyof IDailyMeasures as IDailyMeasures[K] extends number
    ? K
    : never]: IDailyMeasures[K]
}

export interface IStatsStore {
  increment: (k: keyof NumericMeasures, n?: number) => Promise<void>
}

const noopAsync = async (): Promise<void> => {}

export function buildStatsPayload(_body: unknown): {
  readonly events: ReadonlyArray<unknown>
} {
  return { events: [] }
}

/**
 * No-op stats store: usage telemetry has been completely removed from GitHub
 * Desktop Lite (zero network requests, zero IndexedDB metric writes, zero UI
 * activity tracking).
 */
export class StatsStore implements IStatsStore {
  public constructor(
    protected readonly db: StatsDatabase,
    _uiActivityMonitor: IUiActivityMonitor,
    _post?: unknown
  ) {}

  public setUsesShortLivedToken(_value: boolean): void {}

  public recordTokenRefreshEvent(_event: TokenRefreshEvent): Promise<void> {
    return noopAsync()
  }

  public async reportStats(
    _accounts: ReadonlyArray<Account>,
    _repositories: ReadonlyArray<Repository>
  ): Promise<void> {}

  public async sendStats(
    _accounts: ReadonlyArray<Account>,
    _repositories: ReadonlyArray<Repository>
  ): Promise<boolean> {
    return false
  }

  public async recordLaunchStats(_stats: ILaunchStats): Promise<void> {}

  public async clearDailyStats(): Promise<void> {}

  public async recordCommit(): Promise<void> {}

  public recordCommitUndone = (
    _cleanWorkingDirectory: boolean
  ): Promise<void> => noopAsync()

  public recordAmendCommitSuccessful = (
    _withFileChanges: boolean
  ): Promise<void> => noopAsync()

  public recordMenuInitiatedMerge = (
    _isSquash: boolean = false
  ): Promise<void> => noopAsync()

  public recordRepoClicked = (_repoHasIndicator: boolean): Promise<void> =>
    noopAsync()

  public async setOptOut(
    _optOut: boolean,
    _userViewedPrompt: boolean
  ): Promise<void> {}

  public getOptOut(): boolean {
    return true
  }

  public async recordPush(
    _account: Account | null,
    _options?: PushOptions
  ): Promise<void> {}

  public recordWelcomeWizardInitiated(): void {}
  public recordWelcomeWizardTerminated(): void {}
  public recordAddExistingRepository(): void {}
  public recordCloneRepository(): void {}
  public recordCredentialOutcome(_outcome: CredentialOutcome): void {}
  public recordCreateRepository(): void {}
  public recordNonDefaultBranchCheckout(): void {}

  public addStashEntriesCreatedOutsideDesktop = (
    _stashCount: number
  ): Promise<void> => noopAsync()

  public recordTutorialStarted(): void {}
  public recordTutorialRepoCreated(): void {}
  public recordTutorialEditorInstalled(): void {}
  public recordTutorialBranchCreated(): void {}
  public recordTutorialFileEdited(): void {}
  public recordTutorialCommitCreated(): void {}
  public recordTutorialBranchPushed(): void {}
  public recordTutorialPrCreated(): void {}
  public recordTutorialCompleted(): void {}
  public recordHighestTutorialStepCompleted(_step: number): void {}
  public recordRepositoryCommitedInWithoutWriteAccess(
    _repositoryId: number
  ): void {}

  public async recordOperationConflictsEncounteredCount(
    _operation: MultiCommitOperationKind
  ): Promise<void> {}

  public async recordOperationSuccessful(
    _operation: MultiCommitOperationKind
  ): Promise<void> {}

  public async recordOperationSuccessfulWithConflicts(
    _operation: MultiCommitOperationKind
  ): Promise<void> {}

  public async recordOperationUndone(
    _operation: MultiCommitOperationKind
  ): Promise<void> {}

  public recordPullRequestReviewNotification(
    _state: ValidNotificationPullRequestReviewState
  ): Promise<void> {
    return noopAsync()
  }

  public recordPullRequestReviewNotificationShown(
    _state: ValidNotificationPullRequestReviewState
  ): Promise<void> {
    return noopAsync()
  }

  public recordPullRequestReviewNotificationClicked(
    _state: ValidNotificationPullRequestReviewState
  ): Promise<void> {
    return noopAsync()
  }

  public recordPullRequestReviewDialogSwitchToPullRequest(
    _state: ValidNotificationPullRequestReviewState
  ): Promise<void> {
    return noopAsync()
  }

  public async recordWorktreeCount(_count: number): Promise<void> {}

  public increment = (_k: keyof NumericMeasures, _n = 1): Promise<void> =>
    noopAsync()

  protected async getDailyMeasures(): Promise<IDailyMeasures> {
    void this.db
    return {} as IDailyMeasures
  }
}

/** Usage stats are permanently disabled. */
export function getHasOptedOutOfStats(): boolean {
  return true
}

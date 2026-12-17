export type ExceptionKinds =
  | 'invalidListSelection'
  | 'TooManyPopups'
  | 'remoteNameMismatch'
  | 'tutorialRepoCreation'
  | 'multiCommitOperation'
  | 'PullRequestState'
  | 'trampolineCommandParser'
  | 'trampolineServer'
  | 'PopupNoId'
  | 'FailedToStartPullRequest'
  | 'unhandledRejection'
  | 'rebaseConflictsWithBranchAlreadyUpToDate'
  | 'forkCreation'
  | 'NoSuggestedActionsProvided'
  | 'resizeObserverLoopCompleted'
  | 'copilotConflictResolution'

/** Non-fatal telemetry reporting is disabled in GitHub Desktop Lite. */
export function sendNonFatalException(
  _kind: ExceptionKinds,
  _error: Error
): void {}

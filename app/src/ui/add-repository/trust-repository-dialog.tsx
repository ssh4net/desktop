import * as React from 'react'
import { Dialog, DialogContent, DialogFooter } from '../dialog'
import { OkCancelButtonGroup } from '../dialog/ok-cancel-button-group'
import { Dispatcher } from '../dispatcher'
import { addSafeDirectory, formatSafeDirectoryValue } from '../../lib/git'
import { Ref } from '../lib/ref'

interface ITrustRepositoryDialogProps {
  readonly path: string
  readonly dispatcher: Dispatcher
  readonly onTrust: () => void | Promise<void>
  readonly onDecline?: () => void
  readonly onDismissed: () => void
  readonly actionLabel?: string
}

interface ITrustRepositoryDialogState {
  readonly isTrusting: boolean
}

/**
 * Explicit confirmation dialog prompting the user to either add a Git
 * `safe.directory` exception for an untrusted repository directory or decline.
 */
export class TrustRepositoryDialog extends React.Component<
  ITrustRepositoryDialogProps,
  ITrustRepositoryDialogState
> {
  private isMountedComponent = false

  public constructor(props: ITrustRepositoryDialogProps) {
    super(props)
    this.state = { isTrusting: false }
  }

  public componentDidMount() {
    this.isMountedComponent = true
  }

  public componentWillUnmount() {
    this.isMountedComponent = false
  }

  private onTrust = async () => {
    if (this.state.isTrusting) {
      return
    }

    this.setState({ isTrusting: true })

    try {
      await addSafeDirectory(this.props.path)
      this.props.onDismissed()
      await this.props.onTrust()
    } catch (error) {
      this.props.dispatcher.postError(error)
      if (this.isMountedComponent) {
        this.setState({ isTrusting: false })
      }
    }
  }

  private onDecline = () => {
    if (this.state.isTrusting) {
      return
    }
    this.props.onDecline?.()
    this.props.onDismissed()
  }

  public render() {
    const { path, actionLabel } = this.props
    const { isTrusting } = this.state
    const safeDirectoryValue = formatSafeDirectoryValue(path)
    const okText =
      actionLabel ??
      (__DARWIN__ ? 'Trust & Add Exception' : 'Trust & add exception')

    return (
      <Dialog
        id="trust-repository-dialog"
        type="warning"
        title={
          __DARWIN__
            ? 'Trust Repository Directory?'
            : 'Trust repository directory?'
        }
        onSubmit={this.onTrust}
        onDismissed={this.onDecline}
        loading={isTrusting}
        disabled={isTrusting}
      >
        <DialogContent>
          <p>
            Git blocked access to the repository at <Ref>{path}</Ref> because
            its owner differs from your current user account. This commonly
            happens for repositories stored on a NAS, SMB network share, or
            shared drive.
          </p>
          <p>
            Opening an untrusted repository can automatically execute Git hooks
            or configuration from that directory. Only add an exception if you
            trust this location and its owner.
          </p>
          <div className="trust-repository-command-box">
            <div className="trust-repository-command-label">
              Git global exception to add:
            </div>
            <pre className="trust-repository-command">
              <code>
                {`git config --global --add safe.directory "${safeDirectoryValue}"`}
              </code>
            </pre>
          </div>
        </DialogContent>
        <DialogFooter>
          <OkCancelButtonGroup
            okButtonText={okText}
            cancelButtonText="Decline"
            okButtonDisabled={isTrusting}
            cancelButtonDisabled={isTrusting}
          />
        </DialogFooter>
      </Dialog>
    )
  }
}

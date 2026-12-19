import * as React from 'react'
import * as Path from 'path'
import { Dispatcher } from '../dispatcher'
import { getRepositoryType, RepositoryType } from '../../lib/git'
import { Button } from '../lib/button'
import { TextBox } from '../lib/text-box'
import { Row } from '../lib/row'
import { Dialog, DialogContent, DialogFooter } from '../dialog'
import { LinkButton } from '../lib/link-button'
import { PopupType } from '../../models/popup'
import { OkCancelButtonGroup } from '../dialog/ok-cancel-button-group'
import { FoldoutType } from '../../lib/app-state'

import untildify from 'untildify'
import { showOpenDialog } from '../main-process-proxy'
import { Ref } from '../lib/ref'
import { InputError } from '../lib/input-description/input-error'
import { IAccessibleMessage } from '../../models/accessible-message'

interface IAddExistingRepositoryProps {
  readonly dispatcher: Dispatcher
  readonly onDismissed: () => void

  /** An optional path to prefill the path text box with.
   * Defaults to the empty string if not defined.
   */
  readonly path?: string
}

interface IAddExistingRepositoryState {
  readonly path: string

  /**
   * Indicates whether or not to render a warning message about the entered path
   * not containing a valid Git repository. This value differs from `isGitRepository` in that it holds
   * its value when the path changes until we've gotten a definitive answer from the asynchronous
   * method that the path is, or isn't, a valid repository path. Separating the two means that
   * we don't toggle visibility of the warning message until it's really necessary, preventing
   * flickering for our users as they type in a path.
   */
  readonly showNonGitRepositoryWarning: boolean
  readonly isRepositoryBare: boolean
  readonly isRepositoryUnsafe: boolean
  readonly repositoryUnsafePath?: string
  readonly didDeclineTrust: boolean
  readonly isValidating: boolean
}

/** The component for adding an existing local repository. */
export class AddExistingRepository extends React.Component<
  IAddExistingRepositoryProps,
  IAddExistingRepositoryState
> {
  private pathTextBoxRef = React.createRef<TextBox>()
  private isMountedComponent = false

  public constructor(props: IAddExistingRepositoryProps) {
    super(props)

    const path = this.props.path ? this.props.path : ''

    this.state = {
      path,
      showNonGitRepositoryWarning: false,
      isRepositoryBare: false,
      isRepositoryUnsafe: false,
      didDeclineTrust: false,
      isValidating: false,
    }
  }

  public componentDidMount() {
    this.isMountedComponent = true
    if (this.state.path.length > 0) {
      void this.validateAndPromptIfUnsafe(this.state.path)
    }
  }

  public componentWillUnmount() {
    this.isMountedComponent = false
  }

  private openTrustRepositoryDialog(unsafePath: string, originalPath: string) {
    this.props.dispatcher.showPopup({
      type: PopupType.TrustRepository,
      path: unsafePath,
      actionLabel: __DARWIN__
        ? 'Trust & Add Repository'
        : 'Trust & add repository',
      onTrust: async () => {
        const type = await this.validatePath(originalPath)
        if (type !== null && type.kind === 'regular') {
          await this.completeAddRepository(originalPath)
        }
      },
      onDecline: () => {
        if (!this.isMountedComponent) {
          return
        }
        this.setState(state =>
          state.path === originalPath ? { didDeclineTrust: true } : null
        )
      },
    })
  }

  private onReviewUntrustedDirectory = () => {
    const { repositoryUnsafePath, path } = this.state
    if (repositoryUnsafePath !== undefined) {
      this.openTrustRepositoryDialog(repositoryUnsafePath, path)
    }
  }

  private updatePath(path: string) {
    this.setState({ path, didDeclineTrust: false })
  }

  private async validatePath(path: string): Promise<RepositoryType | null> {
    const repositoryPath = this.unquotePath(path)

    if (repositoryPath.length === 0) {
      if (this.isMountedComponent) {
        this.setState({
          isRepositoryBare: false,
          isRepositoryUnsafe: false,
          repositoryUnsafePath: undefined,
          showNonGitRepositoryWarning: false,
          didDeclineTrust: false,
        })
      }
      return null
    }

    if (this.isMountedComponent) {
      this.setState({ isValidating: true })
    }

    try {
      const type = await getRepositoryType(repositoryPath)

      const isRepository = type.kind !== 'missing' && type.kind !== 'unsafe'
      const isRepositoryUnsafe = type.kind === 'unsafe'
      const isRepositoryBare = type.kind === 'bare'
      const showNonGitRepositoryWarning = !isRepository || isRepositoryBare
      const repositoryUnsafePath =
        type.kind === 'unsafe' ? type.path : undefined

      if (this.isMountedComponent) {
        this.setState(state =>
          path === state.path
            ? {
                isRepositoryBare,
                isRepositoryUnsafe,
                showNonGitRepositoryWarning,
                repositoryUnsafePath,
                didDeclineTrust: isRepositoryUnsafe
                  ? state.didDeclineTrust
                  : false,
              }
            : null
        )
      }

      return type
    } catch (error) {
      log.error('Unable to validate repository path', error)
      this.props.dispatcher.postError(error)
      return null
    } finally {
      if (this.isMountedComponent) {
        this.setState({ isValidating: false })
      }
    }
  }

  private async validateAndPromptIfUnsafe(path: string) {
    const type = await this.validatePath(path)
    if (
      this.isMountedComponent &&
      this.state.path === path &&
      type?.kind === 'unsafe'
    ) {
      this.openTrustRepositoryDialog(type.path, path)
    }
  }

  private buildBareRepositoryError() {
    if (
      !this.state.path.length ||
      !this.state.showNonGitRepositoryWarning ||
      !this.state.isRepositoryBare
    ) {
      return null
    }

    const msg =
      'This directory appears to be a bare repository. Bare repositories are not currently supported.'

    return { screenReaderMessage: msg, displayedMessage: msg }
  }

  private buildRepositoryUnsafeError() {
    const { repositoryUnsafePath, path, didDeclineTrust } = this.state
    if (
      !this.state.path.length ||
      !this.state.showNonGitRepositoryWarning ||
      !this.state.isRepositoryUnsafe ||
      repositoryUnsafePath === undefined
    ) {
      return null
    }

    // Git for Windows will replace backslashes with slashes in the error
    // message so we'll do the same to not show "the repo at path c:/repo"
    // when the entered path is `c:\repo`.
    const convertedPath = __WIN32__ ? path.replaceAll('\\', '/') : path

    const displayedMessage = (
      <>
        <p>
          {didDeclineTrust
            ? 'You declined to add a Git trust exception for this directory. '
            : null}
          The Git repository
          {repositoryUnsafePath !== convertedPath && (
            <>
              {' at '}
              <Ref>{repositoryUnsafePath}</Ref>
            </>
          )}{' '}
          is flagged by Git as untrusted (different owner or network/NAS share)
          and cannot be opened until an exception is added.
        </p>
        <div className="untrusted-directory-actions">
          <Button onClick={this.onReviewUntrustedDirectory}>
            {__DARWIN__
              ? 'Review & Trust Directory…'
              : 'Review & trust directory…'}
          </Button>
        </div>
      </>
    )

    const screenReaderMessage =
      'This Git repository is flagged by Git as untrusted (different owner or network/NAS share) and cannot be opened until an exception is added. Use Review and trust directory to confirm or decline.'

    return { screenReaderMessage, displayedMessage }
  }

  private buildNotAGitRepositoryError(): IAccessibleMessage | null {
    if (!this.state.path.length || !this.state.showNonGitRepositoryWarning) {
      return null
    }

    const displayedMessage = (
      <>
        <p>This directory does not appear to be a Git repository.</p>
        <p>
          Would you like to{' '}
          <LinkButton onClick={this.onCreateRepositoryClicked}>
            create a repository
          </LinkButton>{' '}
          here instead?
        </p>
      </>
    )

    const screenReaderMessage =
      'This directory does not appear to be a Git repository. Would you like to create a repository here instead?'

    return { screenReaderMessage, displayedMessage }
  }

  private renderErrors() {
    const msg: IAccessibleMessage | null =
      this.buildBareRepositoryError() ??
      this.buildRepositoryUnsafeError() ??
      this.buildNotAGitRepositoryError()

    if (msg === null) {
      return null
    }

    return (
      <Row>
        <InputError
          id="add-existing-repository-path-error"
          ariaLiveMessage={msg.screenReaderMessage}
        >
          {msg.displayedMessage}
        </InputError>
      </Row>
    )
  }

  public render() {
    return (
      <Dialog
        id="add-existing-repository"
        title={__DARWIN__ ? 'Add Local Repository' : 'Add local repository'}
        onSubmit={this.addRepository}
        onDismissed={this.props.onDismissed}
        loading={this.state.isValidating}
      >
        <DialogContent>
          <Row>
            <TextBox
              ref={this.pathTextBoxRef}
              value={this.state.path}
              label={__DARWIN__ ? 'Local Path' : 'Local path'}
              placeholder="repository path"
              onValueChanged={this.onPathChanged}
              ariaDescribedBy="add-existing-repository-path-error"
            />
            <Button onClick={this.showFilePicker}>Choose…</Button>
          </Row>
          {this.renderErrors()}
        </DialogContent>

        <DialogFooter>
          <OkCancelButtonGroup
            okButtonText={__DARWIN__ ? 'Add Repository' : 'Add repository'}
            okButtonDisabled={this.state.isValidating}
          />
        </DialogFooter>
      </Dialog>
    )
  }

  private onPathChanged = async (path: string) => {
    if (this.state.path !== path) {
      this.updatePath(path)
    }
  }

  private showFilePicker = async () => {
    const path = await showOpenDialog({
      properties: ['createDirectory', 'openDirectory'],
    })

    if (path === null) {
      return
    }

    this.updatePath(path)
    void this.validateAndPromptIfUnsafe(path)
  }

  private resolvedPath(path: string): string {
    return Path.resolve('/', untildify(this.unquotePath(path)))
  }

  private unquotePath(path: string): string {
    return path.startsWith('"') && path.endsWith('"') ? path.slice(1, -1) : path
  }

  private async completeAddRepository(path: string) {
    this.props.onDismissed()
    const { dispatcher } = this.props

    const resolvedPath = this.resolvedPath(path)
    const repositories = await dispatcher.addRepositories([resolvedPath])

    if (repositories.length > 0) {
      dispatcher.closeFoldout(FoldoutType.Repository)
      dispatcher.selectRepository(repositories[0])
      dispatcher.recordAddExistingRepository()
    }
  }

  private addRepository = async () => {
    const { path } = this.state
    const type = await this.validatePath(path)

    if (type?.kind === 'unsafe') {
      this.openTrustRepositoryDialog(type.path, path)
      return
    }

    if (type === null || type.kind !== 'regular') {
      this.pathTextBoxRef.current?.focus()
      return
    }

    await this.completeAddRepository(path)
  }

  private onCreateRepositoryClicked = () => {
    this.props.onDismissed()

    const resolvedPath = this.resolvedPath(this.state.path)

    return this.props.dispatcher.showPopup({
      type: PopupType.CreateRepository,
      path: resolvedPath,
    })
  }
}

interface ISidecarGlobals {
  __DEV__?: boolean
  __TEST__?: boolean
  __DEV_SECRETS__?: boolean
  __APP_NAME__?: string
  __APP_VERSION__?: string
  __RELEASE_CHANNEL__?: string
  __UPDATES_URL__?: string
  __CHANGELOG_URL__?: string
  __SHA__?: string
  __DARWIN__?: boolean
  __WIN32__?: boolean
  __LINUX__?: boolean
  __OAUTH_CLIENT_ID__?: string
  __OAUTH_SECRET__?: string
  __ERROR_REPORTING_ENDPOINT__?: string
  __NON_FATAL_ERROR_REPORTING_ENDPOINT__?: string
  /** Only `href` is read, to detect a locale in the query string. */
  location?: { href: string }
  log?: {
    error: (...args: ReadonlyArray<unknown>) => void
    warn: (...args: ReadonlyArray<unknown>) => void
    info: (...args: ReadonlyArray<unknown>) => void
    debug: (...args: ReadonlyArray<unknown>) => void
  }
}

/**
 * Provide the globals Webpack normally injects at build time.
 *
 * Several modules read them while they are being loaded, so this module has to
 * be imported before anything that touches the Git layer. It therefore assigns
 * as a side effect instead of exposing a function the host could forget to call.
 */
function install(): void {
  const globals = globalThis as unknown as ISidecarGlobals

  globals.__DEV__ ??= false
  globals.__TEST__ ??= false
  globals.__DEV_SECRETS__ ??= false
  globals.__APP_NAME__ ??= 'GitHub Desktop'
  globals.__APP_VERSION__ ??= '0.0.0'
  globals.__RELEASE_CHANNEL__ ??= 'development'
  globals.__UPDATES_URL__ ??= ''
  globals.__CHANGELOG_URL__ ??= ''
  globals.__SHA__ ??= 'unknown'
  globals.__DARWIN__ ??= process.platform === 'darwin'
  globals.__WIN32__ ??= process.platform === 'win32'
  globals.__LINUX__ ??= process.platform === 'linux'

  // The sidecar has no GitHub credentials yet, so OAuth stays unconfigured and
  // error reporting is disabled rather than pointed at the desktop endpoints.
  globals.__OAUTH_CLIENT_ID__ ??= ''
  globals.__OAUTH_SECRET__ ??= ''
  globals.__ERROR_REPORTING_ENDPOINT__ ??= undefined
  globals.__NON_FATAL_ERROR_REPORTING_ENDPOINT__ ??= undefined

  // A few model modules read `location.href` while loading to detect a locale.
  // The sidecar has no document, so it provides the one property it needs.
  globals.location ??= { href: 'https://desktop.github.com/' }

  globals.log ??= {
    error: (...args) => console.error(...args),
    warn: (...args) => console.warn(...args),
    info: (...args) => console.info(...args),
    debug: (...args) => console.debug(...args),
  }
}

install()

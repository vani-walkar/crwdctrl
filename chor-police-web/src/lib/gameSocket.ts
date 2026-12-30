import { io } from 'socket.io-client'

const { VITE_SOCKET_URL, VITE_API_URL, VITE_FIREBASE_API_KEY, VITE_FIREBASE_AUTH_DOMAIN, VITE_FIREBASE_PROJECT_ID, VITE_FIREBASE_APP_ID } = import.meta.env

export const isDuoApi = Boolean(VITE_SOCKET_URL?.trim())
export const isLocalDemo = !isDuoApi && !VITE_API_URL?.trim()
export const gameApiUrl = (VITE_SOCKET_URL?.trim() || VITE_API_URL ||
  (import.meta.env.DEV ? 'http://127.0.0.1:3001' : window.location.origin)).replace(/\/+$/, '')

async function firebaseToken() {
  const [{ initializeApp, getApps, getApp }, { getAuth, signInAnonymously }] = await Promise.all([
    import('firebase/app'), import('firebase/auth'),
  ])
  const app = getApps().length ? getApp() : initializeApp({
    apiKey: VITE_FIREBASE_API_KEY,
    authDomain: VITE_FIREBASE_AUTH_DOMAIN,
    projectId: VITE_FIREBASE_PROJECT_ID,
    appId: VITE_FIREBASE_APP_ID,
  })
  const auth = getAuth(app)
  await auth.authStateReady()
  const user = auth.currentUser ?? (await signInAnonymously(auth)).user
  return user.getIdToken()
}

let pendingToken: Promise<string> | undefined

export async function gameIdentity() {
  if (VITE_FIREBASE_API_KEY) {
    pendingToken ??= firebaseToken().finally(() => { pendingToken = undefined })
    return { token: await pendingToken }
  }
  if (!import.meta.env.DEV) throw new Error('Firebase Auth is not configured.')

  let localId = sessionStorage.getItem('chor-police-local-id')
  if (!localId) {
    localId = crypto.randomUUID()
    sessionStorage.setItem('chor-police-local-id', localId)
  }
  return isDuoApi ? { devUserId: localId } : { localId }
}

export function createGameSocket(onAuthError: (error: string) => void) {
  return io(gameApiUrl, {
    autoConnect: false,
    auth: async (done) => {
      try {
        done(await gameIdentity())
      } catch (error) {
        onAuthError(error instanceof Error ? error.message : 'Sign-in failed.')
        done({})
      }
    },
  })
}

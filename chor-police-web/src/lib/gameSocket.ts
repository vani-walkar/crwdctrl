import { io } from 'socket.io-client'

const { VITE_API_URL, VITE_FIREBASE_API_KEY, VITE_FIREBASE_AUTH_DOMAIN, VITE_FIREBASE_PROJECT_ID, VITE_FIREBASE_APP_ID } = import.meta.env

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

export function createGameSocket(onAuthError: (error: string) => void) {
  let identity: Promise<string> | undefined
  return io(VITE_API_URL || (import.meta.env.DEV ? 'http://127.0.0.1:3001' : window.location.origin), {
    autoConnect: false,
    auth: async (done) => {
      try {
        if (VITE_FIREBASE_API_KEY) {
          identity ??= firebaseToken()
          done({ token: await identity })
        } else if (import.meta.env.DEV) {
          let localId = sessionStorage.getItem('chor-police-local-id')
          if (!localId) {
            localId = crypto.randomUUID()
            sessionStorage.setItem('chor-police-local-id', localId)
          }
          done({ localId })
        } else {
          throw new Error('Firebase Auth is not configured.')
        }
      } catch (error) {
        onAuthError(error instanceof Error ? error.message : 'Sign-in failed.')
        done({})
      } finally {
        identity = undefined
      }
    },
  })
}

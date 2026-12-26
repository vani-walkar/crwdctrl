import type { RequestHandler } from 'express'
import { cert, getApps, initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { env } from '../config/env'

const app = env.DEV_BYPASS_AUTH ? undefined : getApps()[0] ?? initializeApp({
  credential: cert({
    projectId: env.FIREBASE_PROJECT_ID,
    clientEmail: env.FIREBASE_CLIENT_EMAIL,
    privateKey: env.FIREBASE_PRIVATE_KEY,
  }),
})
const auth = app && getAuth(app)

export async function verifyIdentity(token: unknown, devUserId: unknown): Promise<string> {
  if (env.DEV_BYPASS_AUTH && typeof devUserId === 'string' && /^[\w-]{1,128}$/.test(devUserId)) {
    return devUserId
  }
  if (!auth || typeof token !== 'string' || !token) throw new Error('Sign in to continue.')
  return (await auth.verifyIdToken(token)).uid
}

export const verifyAuth: RequestHandler = async (request, response, next) => {
  const token = /^Bearer\s+(\S+)$/i.exec(request.get('Authorization') ?? '')?.[1]
  try {
    response.locals.userId = await verifyIdentity(token, request.get('x-dev-user-id'))
  } catch {
    response.status(401).json({ error: 'Sign in to continue.' })
    return
  }
  next()
}

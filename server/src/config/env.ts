import { config } from 'dotenv'
import { z } from 'zod'

config({ quiet: true })

const flag = z.enum(['true', 'false']).default('false').transform((value) => value === 'true')
const optionalText = z.string().trim().transform((value) => value || undefined).optional()

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  MONGODB_URI: optionalText.refine((value) => !value || /^mongodb(?:\+srv)?:\/\//.test(value), 'Use a MongoDB connection URI.'),
  CAMPUS_HUBS_JSON: optionalText,
  GAME_PIN_SECRET: optionalText.refine((value) => !value || value.length >= 32, 'Use at least 32 characters.'),
  CLIENT_ORIGIN: z.string().trim().default('http://localhost:5173').refine((value) => {
    const url = URL.parse(value)
    return Boolean(url && ['http:', 'https:'].includes(url.protocol) && url.origin === value)
  }, 'Use an HTTP or HTTPS origin with no path or trailing slash.'),
  FIREBASE_PROJECT_ID: optionalText,
  FIREBASE_CLIENT_EMAIL: optionalText.refine((value) => !value || z.email().safeParse(value).success, 'Use a Firebase service account email.'),
  FIREBASE_PRIVATE_KEY: optionalText.transform((value) => value?.replace(/\\n/g, '\n')),
  DEV_BYPASS_AUTH: flag,
  DEV_SKIP_QUORUM: flag,
}).superRefine((settings, ctx) => {
  if (settings.NODE_ENV === 'production') {
    for (const key of ['DEV_BYPASS_AUTH', 'DEV_SKIP_QUORUM'] as const) {
      if (settings[key]) ctx.addIssue({ code: 'custom', path: [key], message: 'Must be false in production.' })
    }
    if (!settings.MONGODB_URI) ctx.addIssue({ code: 'custom', path: ['MONGODB_URI'], message: 'Required in production.' })
    if (!settings.GAME_PIN_SECRET) ctx.addIssue({ code: 'custom', path: ['GAME_PIN_SECRET'], message: 'Required in production.' })
    if (!settings.CLIENT_ORIGIN.startsWith('https://')) {
      ctx.addIssue({ code: 'custom', path: ['CLIENT_ORIGIN'], message: 'Use the deployed HTTPS web origin in production.' })
    }
  }

  if (!settings.DEV_BYPASS_AUTH || settings.NODE_ENV === 'production') {
    for (const key of ['FIREBASE_PROJECT_ID', 'FIREBASE_CLIENT_EMAIL', 'FIREBASE_PRIVATE_KEY'] as const) {
      if (!settings[key]) ctx.addIssue({ code: 'custom', path: [key], message: 'Required when Firebase authentication is enabled.' })
    }
  }
})

const result = schema.safeParse(process.env)
if (!result.success) {
  const issues = result.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`)
  throw new Error(`Invalid server environment:\n${issues.join('\n')}`)
}

export const env = result.data

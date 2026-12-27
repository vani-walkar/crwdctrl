import { z } from 'zod'
import { env } from './env'
import { hubIds } from './gameConfig'

const campusHub = z.strictObject({
  hubId: z.enum(hubIds),
  name: z.string().trim().min(1).max(80),
  zone: z.string().trim().min(1).max(80),
  coordinates: z.strictObject({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) }),
  status: z.enum(['active', 'offline']).default('active'),
  isReserve: z.boolean().default(false),
  golden: z.boolean().default(false),
  vaultPool: z.number().int().nonnegative().default(0),
})

const campusSchema = z.array(campusHub).length(hubIds.length)
  .refine((hubs) => new Set(hubs.map(({ hubId }) => hubId)).size === hubIds.length, 'Include H1–H6 exactly once.')

function loadCampus() {
  if (!env.CAMPUS_HUBS_JSON) {
    return hubIds.map((hubId) => ({ hubId, name: `Hub ${hubId}`, zone: 'Campus', golden: false }))
  }

  let input: unknown
  try {
    input = JSON.parse(env.CAMPUS_HUBS_JSON)
  } catch {
    throw new Error('CAMPUS_HUBS_JSON must contain valid JSON.')
  }
  const result = campusSchema.safeParse(input)
  if (!result.success) {
    const issues = result.error.issues.map(({ path, message }) => `${path.join('.')} ${message}`)
    throw new Error(`Invalid CAMPUS_HUBS_JSON. ${issues.join(' ')}`)
  }
  return result.data.sort((a, b) => a.hubId.localeCompare(b.hubId))
}

export const campusHubs = loadCampus()

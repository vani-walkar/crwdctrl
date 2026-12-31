import { hubIds, type HubId } from './gameConfig'

const supplies: Record<HubId, { items: string; container: string }> = {
  H1: { items: 'books', container: 'shelf' },
  H2: { items: 'cones', container: 'rack' },
  H3: { items: 'cups', container: 'tray' },
  H4: { items: 'bolts', container: 'bin' },
  H5: { items: 'seed packets', container: 'basket' },
  H6: { items: 'badges', container: 'box' },
}

type Puzzle = (stock: typeof supplies[HubId], n: bigint) => { question: string; answer: bigint }

// Each hub uses all ten prompts in random order, with fresh numbers in each round.
export const riddleTemplates: readonly Puzzle[] = [
  ({ items, container }, n) => ({
    question: `A ${container} holds ${n + 5n} ${items}. You add 4. How many are there now?`, answer: n + 9n,
  }),
  ({ items, container }, n) => ({
    question: `A ${container} holds ${n + 12n} ${items}. You take 5. How many are left?`, answer: n + 7n,
  }),
  ({ items, container }, n) => ({
    question: `There are ${n + 3n} ${items} in each of 4 stacks. How many are on the ${container} altogether?`, answer: (n + 3n) * 4n,
  }),
  ({ items, container }, n) => ({
    question: `A ${container} holds ${(n + 5n) * 3n} ${items}. Three players split them equally. How many does each player get?`, answer: n + 5n,
  }),
  ({ items, container }, n) => ({
    question: `One ${container} holds ${n + 6n} ${items}. Another holds twice as many. How many are in the two together?`, answer: (n + 6n) * 3n,
  }),
  ({ items, container }, n) => ({
    question: `After you add 7 ${items} to a ${container}, there are ${n + 18n}. How many were there before?`, answer: n + 11n,
  }),
  ({ items }, n) => ({
    question: `Start with ${n + 8n} ${items}. Take 3 away, then return 2. How many are there now?`, answer: n + 7n,
  }),
  ({ items, container }, n) => ({
    question: `A ${container} holds ${(n + 3n) * 2n} ${items}. You give away half, then add 3. How many are there now?`, answer: n + 6n,
  }),
  ({ items }, n) => ({
    question: `Two stacks contain ${n + 9n} and 4 ${items}. How many more are in the larger stack?`, answer: n + 5n,
  }),
  ({ items, container }, n) => ({
    question: `A ${container} can hold ${n + 20n} ${items}. It has 6 in it. How many more will fit?`, answer: n + 14n,
  }),
]

export function renderRiddle(hubId: HubId, template: number, round: number) {
  const variant = BigInt(round) * BigInt(hubIds.length) + BigInt(hubIds.indexOf(hubId))
  const { question, answer } = riddleTemplates[template](supplies[hubId], variant)
  return { question, answer: String(answer) }
}

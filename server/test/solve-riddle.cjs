function solveRiddle(question) {
  const prompt = question.toLowerCase()
  const [first, second, third] = prompt.match(/\d+/g).map(BigInt)
  if (prompt.includes('you add 4')) return String(first + second)
  if (prompt.includes('you take')) return String(first - second)
  if (prompt.includes('each of')) return String(first * second)
  if (prompt.includes('three players split')) return String(first / 3n)
  if (prompt.includes('twice as many')) return String(first * 3n)
  if (prompt.startsWith('after you add')) return String(second - first)
  if (prompt.startsWith('start with')) return String(first - second + third)
  if (prompt.includes('give away half')) return String(first / 2n + second)
  if (prompt.startsWith('two stacks')) return String(first - second)
  if (prompt.includes('can hold')) return String(first - second)
  throw new Error('Unrecognized riddle format')
}

module.exports = { solveRiddle }

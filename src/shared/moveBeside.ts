/** Insert beside a stable target even when removing the source shifts its index. */
export function moveBeside<T>(order: readonly T[], source: T, target: T, after: boolean) {
  const rest = order.filter(item => item !== source)
  const index = rest.indexOf(target)
  if (index < 0 || rest.length === order.length) return [...order]
  rest.splice(index + Number(after), 0, source)
  return rest
}

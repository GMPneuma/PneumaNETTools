/** A horizontal center for range checks and persisted map coordinates. */
export function tokenCenter(token: TokenDocument): {x: number; y: number} {
  const {x, y} = (token as TokenDocument & {getCenterPoint(): {x: number; y: number}}).getCenterPoint();
  return {x, y};
}

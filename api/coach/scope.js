/* Who may use the server's AI Coach (COACH_AI_SCOPE, docs/AI_COACH.md "Who may use it").

   all      (default) every signed-in profile, as before.
   clients  the admins, and the people connected to an admin as that coach's client: a trainer
            connection (trainers/org-store.js grant, kind 'trainer') that is active, whose trainer
            is an admin, and that is not paused (pausedWhy: the gym is off, the trainer left it or
            is no longer a free trainer, or the Training Pass ended). Everyone else gets no server
            Coach; on the phone they can still bring their own API key.

   Pure and synchronous: it reads the org copy in memory on every call and caches nothing, like
   permissions.js, so a new connection or an ended one counts from the next request. */

export const COACH_SCOPES = ['all', 'clients'];

/** The scope from the environment. Anything unknown is the default, so a typo never locks people out. */
export function coachScopeOf(env = process.env) {
  const v = String(env.COACH_AI_SCOPE || '').trim().toLowerCase();
  return COACH_SCOPES.includes(v) ? v : 'all';
}

/**
 * `(user) -> boolean`: may this profile use the Coach that runs on this server.
 * `grants()` the org's grants; `pausedWhy(g)` a reason an active grant does nothing now, or null.
 * With the trainer feature off there are no connections, so only admins qualify under 'clients'.
 */
export function createCoachAccess({ scope = 'all', isAdmin, userById, grants = () => [], pausedWhy = () => null, trainersOn = () => true }) {
  return function mayUseServerCoach(user) {
    if (!user || user.disabled) return false;
    if (scope !== 'clients') return true;
    if (isAdmin(user)) return true;
    if (!trainersOn()) return false;
    for (const g of grants() || []) {
      if (g.memberId !== user.id || g.kind !== 'trainer' || g.status !== 'active') continue;
      if (!isAdmin(userById(g.granteeId))) continue;
      if (pausedWhy(g)) continue;
      return true;
    }
    return false;
  };
}

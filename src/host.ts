/**
 * Host half of dsh-schulte-grid.
 *
 * The plugin is a browser UI plugin: all training logic and data live in the
 * page. This host entry exists only so the bundle patch has a module to mount.
 */
export const inject = [] as const;

export function apply(): void {
  // Intentionally empty: no host-side capability is needed.
}

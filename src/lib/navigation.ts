/**
 * Navigation helpers shared by screens and components. `go` pushes a path built at run time
 * (`/panel/${id}`, `/library?tab=ideas`): expo-router's typed routes only type literal hrefs.
 */
import { router, type Href } from 'expo-router';

export function go(path: string): void {
  router.push(path as Href);
}

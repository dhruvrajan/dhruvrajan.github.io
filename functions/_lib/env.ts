import type { AccessEnv } from './access';
import type { FitnessAccessEnv } from './fitness-access';

export interface LibraryEnv extends AccessEnv, FitnessAccessEnv {
  LIBRARY_DB?: D1Database;
  LYRICS_PASSPHRASE?: string;
  /** Workers AI binding for workout/plan text structuring. */
  AI?: Ai;
}

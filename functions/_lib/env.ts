import type { AccessEnv } from './access';

export interface LibraryEnv extends AccessEnv {
  LIBRARY_DB?: D1Database;
  LYRICS_PASSPHRASE?: string;
}

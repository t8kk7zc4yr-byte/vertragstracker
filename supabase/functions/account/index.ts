import { start } from '../_shared/server.ts';
import { handle } from './handler.ts';

start(handle);

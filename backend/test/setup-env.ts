import { testEnv } from './env';

// Runs in every test file before anything else is imported.
Object.assign(process.env, testEnv(Number(process.env.JEST_WORKER_ID ?? 1)).env);

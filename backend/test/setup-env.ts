import { testEnv } from './env';

// Runs in every test file before anything else is imported.
Object.assign(process.env, testEnv().env);

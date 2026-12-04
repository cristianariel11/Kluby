// Entrada para Vercel: la API Express corre como una función serverless.
// En local se sigue usando src/index.ts (npm run dev:api).
import { createApp } from "../src/app";

export default createApp();

// Función serverless de Vercel: la app Express de apps/api, compilada por `npm run vercel-build`
// (prisma generate + tsc → apps/api/dist). vercel.json reescribe /api/* hacia esta función.
// Es .mjs porque el package.json de la raíz no es "type": "module".
export { default } from "../apps/api/dist/src/index.js";

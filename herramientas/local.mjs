import {prepare} from './preparar.mjs';
import {wrangler,secrets} from './comun.mjs';
await secrets();await prepare();
await wrangler(['d1','execute','inagrocord-contenido','--local','--file','servidor/schema.sql']);
await wrangler(['dev','--port','8787']);

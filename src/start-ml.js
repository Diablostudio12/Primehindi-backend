// Entry point: adds the multi-language layer on top of the existing start.js.
// If the multi-language module fails to load, the site still starts exactly as before.
import express from 'express';

let ml = null;
try {
  ml = await import('./multilang.js');
  ml.installMultilangQueryPatch();
} catch (e) {
  console.error('Multilanguage feature failed to load:', e.message);
  ml = null;
}

if (ml) {
  const previousListen = express.application.listen;
  express.application.listen = function multilangListen(...args) {
    express.application.listen = previousListen;
    try {
      ml.registerMultilang(this);
    } catch (e) {
      console.error('Multilanguage feature failed to register:', e.message);
    }
    return previousListen.apply(this, args);
  };
}

await import('./start.js');

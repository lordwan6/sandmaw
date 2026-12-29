// Bütün sesleri arka planda hesaplar; menü ve oyun kareleri takılmaz.
import { BEDS, ECHO, RECIPES, renderEcho, renderRecipe } from './buffers.js';

self.onmessage = ({ data: { echoRate } }) => {
  const post = (kind, name, data) => self.postMessage({ kind, name, data }, [data.buffer]);
  for (const [name, bed] of Object.entries(BEDS)) post('bed', name, bed.make(bed.rate));
  for (let ear = 0; ear < ECHO.ears; ear++) renderEcho(echoRate, ear).forEach((data, part) => post('echo', ear * ECHO.parts + part, data));
  for (const [name, recipe] of Object.entries(RECIPES)) {
    for (let v = 0; v < (recipe.variants || 1); v++) post('shot', name, renderRecipe(name, v));
  }
  self.close();
};

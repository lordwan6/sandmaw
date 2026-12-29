// sim-fair.test.js'teki sınamanın 7-12 tohumları; ayrı süreçte, onunla paralel koşar.
globalThis.fairSeeds = [7, 8, 9, 10, 11, 12];
await import('./sim-fair.test.js?ikinci');

// Küçük sayı yardımcıları. Math.hypot her çağrıda bellek ayırır; bu kısa işlevler derleyicide satır içine açılır.
export const len2 = (x, z) => Math.sqrt(x * x + z * z);
export const len3 = (x, y, z) => Math.sqrt(x * x + y * y + z * z);
